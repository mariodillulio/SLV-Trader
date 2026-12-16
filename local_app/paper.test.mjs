import assert from 'node:assert/strict';
import {VERSION, paperTick, paperReport} from './entry-context.mjs';
import {replay} from './replay.mjs';
import {manualSnapshots, paperJournal} from './server.mjs';

const at = Date.parse('2026-12-15T16:15:00Z'), min = 60000, m = at / min;
const iso = t => new Date(t).toISOString();
const symbol = '.SLV261218C60', expiration = '2026-12-18';
const candidate = {
  symbol, expiration, setup:'vwapBounce', stage:'STARTER', allowed:true, ask:0.01,
  planContracts:25, selectedSymbol:'.SLV261218C61', entryReason:'Confirmed reclaim'
};
const quote = (time, bid=.98, ask=bid+.02) => ({bid, ask, quoteAt:iso(time)});
const entry = (now=at) => {
  const rows = [];
  paperTick(rows, candidate, {[symbol]:quote(now)}, now, 1);
  return rows;
};
const rows = entry();
assert.equal(rows[0].ask, 1, 'Observed ask wins over any planned price');
assert.equal(rows[0].version, VERSION);
const other = '.SLV261218C61';
paperTick(rows, {...candidate, stage:'CONFIRMED',symbol:other}, {[other]:quote(at+min)}, at+min);
assert.equal(rows.length, 1, 'No duplicate opportunity after stage or strike change');
const due = at+30*min, later = at+60*min;
for (const q of [quote(due-1), quote(due+1), quote(due,1.2,1), {...quote(due),bidSize:0}, {...quote(due),delayed:true}]) {
  paperTick(rows, null, {[symbol]:q}, due);
  assert.equal(rows[0].p30, null, 'No stale, crossed, size-zero, delayed or future mark');
}
paperTick(rows, null, {[symbol]:quote(due,1.12)}, due);
paperTick(rows, null, {[symbol]:quote(due+min,1.50)}, due+min);
assert.equal(rows[0].p30, 11, 'First observed bid, net of recorded round-trip fee');
paperTick(rows, null, {[symbol]:quote(later,0)}, later);
paperTick(rows, null, {[symbol]:quote(later+min,1.50)}, later+min);
assert.equal(rows[0].p60, null);
assert.equal(rows[0].noBid.p60, true, 'A zero bid cannot be replaced with a subsequent gain');

const [journal] = paperJournal(rows, later+min);
assert.equal(journal.direction,'CALL');
assert.match(journal.label,/SLV.*60.*Call/);
assert.equal(journal.entryAsk,1);
assert.equal(journal.planContracts,25);
assert.equal(journal.reason,'Confirmed reclaim');
assert.equal(journal.selectedSymbol,other);
assert.equal(journal.horizon,'30m');
assert.equal(journal.status,'Win');
assert.equal(journal.exitBid,1.12);
assert.equal(journal.exitTime,due);
assert.equal(journal.netPerContract,11);
assert.equal(journal.netPlan,275);
assert.deepEqual(journal.outcomes[1],{horizon:'60m',status:'No bid',exitBid:0,exitTime:later,netPerContract:null,netPlan:null});
assert.equal(paperJournal(entry(),at)[0].status,'Pending');
assert.equal(paperJournal(entry(),due+3*min)[0].status,'Missing quote');
const old = {time:at, date:'2026-12-15', symbol:'.SLV261218P60', p30:-8, ask:1, token:'private', notes:'private'};
const [legacy] = paperJournal([old],later);
assert.equal(legacy.direction,'PUT');
assert.equal(legacy.status,'Loss');
assert.equal(legacy.netPerContract,-8);
for (const key of ['exitTime','exitBid','netPlan','planContracts','reason']) assert.equal(legacy[key],null);
assert.doesNotMatch(JSON.stringify(legacy),/private/);
const history = Array.from({length:105},(_,i)=>({...old,time:at+i,timestamp:iso(at+i),notes:'Logged from local dashboard',slvPrice:60+i}));
assert.equal(paperJournal(history,later).length,100);
assert.equal(paperJournal(history,later)[0].time,at+104);
const manual = manualSnapshots([...history,{notes:'private runtime error'}]);
assert.equal(manual.length,100);
assert.equal(manual[0].slvPrice,65);
assert.equal(manual.at(-1).timestamp,iso(at+104));
assert.doesNotMatch(JSON.stringify(manual),/private|token|notes/);

const r = rows[0];
const sample = [r, {...r,p30:-5}, {...r,p30:0}, {...r,p30:null}, {...r,p30:null,noBid:{p30:true}}, {...r,p30:100,version:'2.1.0'}];
const report = paperReport(sample, 0, later+min);
const stats = report.reports.find(x=>x.label===VERSION+' · 30m').stats;
assert.deepEqual(stats, {entries:5, due:5, n:3, wins:1, losses:1, flat:1, winPct:33.3, avgNet:2, avgWin:11, avgLoss:-5, pending:0, unavailable:0, noBid:1, missing:1});
assert.equal(report.reports.find(x=>x.label==='2.1.0 · 30m').stats.avgNet,100);
assert.equal(paperReport(entry(),0,at).reports[0].stats.pending,1);
assert.equal(paperReport(entry(),0,due+3*min).reports[0].stats.missing,1);

const partial = Date.parse('2026-12-24T17:50:00Z');
const short = entry(partial); // The regular test contract has already expired.
assert.equal(short.length,0);
paperTick(short,{...candidate,expiration:'2026-12-24'}, {[symbol]:quote(partial)}, partial);
paperTick(short,null,{[symbol]:quote(partial+5*min,.91)},partial+5*min);
paperTick(short,null,{[symbol]:quote(partial+10*min,1.25)},partial+10*min);
assert.equal(short[0].eod,-10);
assert.equal(short[0].expiry,-10);
assert.equal(short[0].closed,true);
const [earlyClose] = paperJournal(short,partial+10*min);
assert.equal(earlyClose.status,'N/A');
assert.equal(earlyClose.outcomes[2].netPlan,-250);
assert.equal(earlyClose.outcomes[3].exitBid,.91);
assert.equal(paperReport(short,0,partial+10*min).reports[0].stats.unavailable,1, '30m beyond early close');
assert.equal(entry(Date.parse('2026-12-12T16:15:00Z')).length,0, 'Weekend');
assert.equal(entry(Date.parse('2026-12-15T21:15:00Z')).length,0, 'After-hours');
for (const q of [undefined,quote(at-46000),quote(at+1),quote(at,0),quote(at,1,.99)]) {
  assert.equal(paperTick([],candidate,{[symbol]:q},at),false, 'Entry requires fresh, valid quote');
}

const frame = {
  timestamp:iso(at), action:'ENTER CALLS', quotes:{[symbol]:quote(at)},
  evidence:{
    marketStatus:'OPEN', connected:true, tradeAt:iso(at), silver:{valid:true, price:65.1,timestamp:iso(at)},
    silverSamples:[{time:at-min,price:65}], volumeScore:7, vwapReady:true,
    price:60.14, vwap:60, atr:1, bull:60.05, setupId:'vwapBounce',
    bars:[{minute:m-3,close:59.98,low:59.9},{minute:m-2,close:60.08,low:59.95},{minute:m-1,close:60.13,low:60.05}]
  },
  recommended:{symbol,type:'C',expiration,dte:3,ask:1,contractScore:85,meetsMinimumStandards:true,rr:1.6,
    firstTrimNet:10,iv:.45,delta:.5,vega:.02,theta:-.04,gamma:.2,greeksAt:iso(at)},
  baseline:{decision:'BUY',symbol,expiration,version:'old',p30:99999}
};
const run = f => replay({frames:[f,{timestamp:iso(due),quotes:{[symbol]:quote(due,.85)}}]});
const comparison = run(frame);
assert.equal(comparison.v2.paperCount,1);
assert.equal(comparison.v2.reports[0].stats.avgNet,-16);
assert.equal(comparison.baseline.reports[0].stats.avgNet,-16, 'Ignore supplied outcomes and use the same observed bid and fees');
assert.equal(comparison.missingCandidateQuotes,0,'Quote-only frames are not missing candidates');
const starter = {
  ...frame, starter:true, macro:{bias:'tailwind'}, starterContext:{ready:true,spotMove:1},
  evidence:{
    ...frame.evidence, price:60.23, vwap:60.5, bars:[
      {minute:m-5,high:60.8,low:60.6,close:60.6}, {minute:m-4,high:60.6,low:60.2,close:60.3},
      {minute:m-3,high:60.3,low:59.9,close:60}, {minute:m-2,high:60.15,low:60.02,close:60.1},
      {minute:m-1,high:60.25,low:60.03,close:60.2}
    ]
  }
};
assert.equal(run(starter).v2.paperCount,1);
assert.equal(run({...starter,evidence:{...starter.evidence, silverSamples:[]}}).v2.paperCount,0);
assert.equal(run({...starter,evidence:{...starter.evidence, tradeAt:iso(at-46000)}}).v2.paperCount,0);
assert.equal(run({...starter,action:'WAIT'}).v2.paperCount,0);
for (const change of [
  {action:'WAIT'}, {event:{blocked:true}}, {positionActive:true}, {macro:{bias:'headwind'}},
  {recommended:{...frame.recommended,greeksAt:iso(at-121000)}}, {recommended:{...frame.recommended,dte:4}},
  {starter:true, starterContext:{ready:true, spotMove:1},evidence:{...frame.evidence,connected:false}}
]) assert.equal(run({...frame,...change}).v2.paperCount,0);
for (const change of [
  {quotes:{[symbol]:quote(at+1)}}, {ivHistory:[{time:at+1,iv:.5}]},
  {evidence:{...frame.evidence,tradeAt:iso(at+1)}}, {evidence:{...frame.evidence,bars:[{minute:m}]}},
  {recommended:{...frame.recommended,greeksAt:iso(at+1)}}, {evidence:{...frame.evidence,silverSamples:[{time:at+1,price:65}]}}
]) assert.throws(()=>run({...frame,...change}), /Future|chronological/);
assert.throws(()=>replay({frames:[frame, frame]}), /increasing/);
console.log('Paper outcomes, coverage, session boundaries and replay integrity checks passed');
