import {readFile} from 'node:fs/promises';
import {entryEvidence,contractGate} from './entry-timing.mjs';
import {starterEvidence,ivContext,paperTick,paperReport} from './entry-context.mjs';

const file=process.argv[2];
if(!file)throw Error('Usage: npm run replay -- path/to/normalized-frames.json');
const input=JSON.parse(await readFile(file,'utf8'));
if(!Array.isArray(input.frames))throw Error('Expected an object with a frames array; see README.');
const fee=Number.isFinite(input.roundTripFee)&&input.roundTripFee>=0?input.roundTripFee:1;
const records=[],baseline=[];
let last=-Infinity, eligible=0,missing=0;
for(const f of input.frames){
  const now=Date.parse(f.timestamp);
  if(!Number.isFinite(now)||now<=last)throw Error('Frames must have strictly increasing timestamps.');
  last=now;
  const quotes=f.quotes||{},r=f.recommended,symbol=r?.symbol,q=quotes[symbol];
  const context={...f.evidence,now};
  if(context.bars?.some(b=>b.minute>=Math.floor(now/60000)))throw Error('Only completed bars are allowed in replay evidence.');
  if(context.silverSamples?.some(s=>s.time>now)||Date.parse(context.silver?.timestamp)>now)throw Error('Future silver observations are not allowed.');
  if(f.ivHistory?.some(s=>s.time>now))throw Error('Future IV history is not allowed.');
  if(Object.values(quotes).some(q=>Date.parse(q.quoteAt)>now))throw Error('Future option quotes are not allowed.');
  let timing=entryEvidence(context),action=f.action;
  if(f.starter===true){
    const early=starterEvidence({...f.starterContext,...context,macro:f.macro,event:f.event});
    if(early){timing=early;action='ENTER CALLS';}
  }
  const opposed=(context.setupId==='bearishPutSpread'||context.setupId==='bearishBreakdown')?f.macro?.bias==='tailwind':f.macro?.bias==='headwind';
  const v=ivContext(r,f.ivHistory||[],now);
  if(f.event?.blocked||opposed&&context.volumeScore<8||v.blocked)timing={score:55,label:'WAIT'};
  const gate=contractGate({now,quote:q,recommended:r,timing,action,positionActive:f.positionActive});
  if(gate.decision==='BUY')eligible++;
  if(!q)missing++;
  const candidate=r&&symbol?{symbol,ask:q?.ask,allowed:gate.decision==='BUY',stage:timing.stage||'CONFIRMED',setup:context.setupId,dte:r.dte,expiration:r.expiration,delta:r.delta,volume:context.volumeScore,score:f.tradeScore}:null;
  paperTick(records,candidate,quotes,now,fee);
  // A baseline must come from a logged contemporaneous decision, not reconstructed with hindsight.
  const old=f.baseline;
  const oq=quotes[old?.symbol];
  paperTick(baseline,old&&oq&&Date.parse(oq.quoteAt)<=now&&now-Date.parse(oq.quoteAt)<=45000&&oq.bid>0&&oq.ask>=oq.bid?{...old,ask:oq.ask,allowed:old.decision==='BUY',stage:'BASELINE'}:null,quotes,now,fee);
}
console.log(JSON.stringify({frames:input.frames.length,eligibleFrames:eligible,missingCandidateQuotes:missing,roundTripFee:fee,v2:paperReport(records,input.frames.length),baseline:paperReport(baseline,input.frames.length),limitations:'Normalized historical evidence and archived executable quotes are required. This replays V2 entry guards, not the entire legacy scoring engine. No missing outcome is estimated.'},null,2));
