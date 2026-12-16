import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readFile, symlink, rm, truncate} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {saveJournalEvent, journalView, mergeFills, downloadFills, saveBrief, runnerSummary} from './journal.mjs';
import {legacyLedger, localLegacy} from './journal-legacy.mjs';

const now=Date.parse('2026-12-15T16:00:00Z'), iso=t=>new Date(t).toISOString();
const contract='SLV   261218C00060000';
const state={otherSettings:{preserved:true}}, base={contract,type:'CALL',strategy:'Breakout'};
const add=(action,qty,price,fees=1)=>saveJournalEvent(state,{...base,action,qty,price,fees},now);
add('START');
assert.equal(journalView(state).fills.length,0);
assert.throws(()=>add('BUY_FILL',1.5,1),/whole/);
assert.throws(()=>add('BUY_FILL',1,0),/premium/);
assert.throws(()=>add('BUY_FILL',1,1,-3),/Fees/);
add('BUY_FILL',20,1);
add('BUY_FILL',10,1.30);
assert.throws(()=>add('SCALE_OUT',30,1.50),/leave contracts/);
add('SCALE_OUT',10,1.50);
add('BUY_FILL',10,.8);
assert.throws(()=>add('CLOSE',29,1.2),/entire/);
add('CLOSE',30,1.2);
const journal=journalView(state);
const t=journal.completedTrades[0];
assert.equal(journal.openTrades.length,0);
assert.equal(t.qty,40);
assert.equal(t.avgEntry,1.025);
assert.equal(t.avgExit,1.275);
assert.equal(t.grossPnl,1000);
assert.equal(t.netPnl,995);
assert.equal(journal.scaleOuts[0].realizedPnl,400);
assert.equal(t.grade,null);
saveJournalEvent(state,{action:'NOTE',tradeId:t.id,reason:'Wait for silver',grade:'B'},now);
assert.equal(journalView(state).completedTrades[0].grade,'B');
assert.equal(state.otherSettings.preserved,true);
assert.throws(()=>saveJournalEvent({astraJournal:{old:true}},base,now),/valid journal action|not supported/);
const spread = {type:'PUT_SPREAD',contract:'SLV Dec 18 60/58'};
saveJournalEvent(state,{...spread,action:'START',qty:5,price:.80},now);
saveJournalEvent(state,{...spread,action:'CLOSE',qty:5,price:0},now+500);
assert.equal(journalView(state).completedTrades[0].grossPnl,-400);
assert.equal(journalView(state).completedTrades[0].netPnl,null);
const brief={generatedAt:iso(now),type:'Morning',title:'SLV',text:'Watch silver.'};
saveBrief(state,brief,now);
saveBrief(state,brief,now);
assert.equal(journalView(state).savedBriefs.length,1);

// Simulate a lost reply, process restart, reordered body keys and an
// intentional repeat of an identical fill with a distinct request ID.
const retry = {action:'BUY_FILL',type:'CALL',contract,qty:3,price:.85,clientRequestId:'save-one'};
const first = {};
assert.equal(saveJournalEvent(first,retry,now),true);
const resumed=JSON.parse(JSON.stringify(first));
assert.equal(saveJournalEvent(resumed,Object.fromEntries(Object.entries(retry).reverse()),now+1),false);
assert.equal(journalView(resumed).openTrades[0].qty,3);
assert.throws(()=>saveJournalEvent(resumed,{...retry,qty:4},now+2),/different journal event/);
assert.throws(()=>saveJournalEvent(resumed,{...retry,clientRequestId:''},now+2),/Invalid journal request/);
assert.equal(saveJournalEvent(resumed,{...retry,clientRequestId:'save-two'},now+3),true);
assert.equal(journalView(resumed).openTrades[0].qty,6);
const close = {...retry,action:'CLOSE',qty:6,clientRequestId:'close-one',tradeId:journalView(resumed).openTrades[0].id};
assert.equal(saveJournalEvent(resumed,close,now+4),true);
assert.equal(saveJournalEvent(resumed,close,now+5),false);
assert.equal(journalView(resumed).completedTrades.length,1);
assert.doesNotMatch(JSON.stringify(journalView(resumed)),/clientRequestId|requestHash/);

const account='PRIVATE_ID';
function transaction(id,action,quantity,price,fees=1) {
  const value=quantity*price*100;
  const buy=action==='Buy to Open';
  return {id,symbol:contract,'instrument-type':'Equity Option','transaction-type':'Trade', action,
    'executed-at':iso(now-10000+id), 'underlying-symbol':'SLV', currency:'USD', 'leg-count':1,
    quantity:String(quantity),price:String(price),value:String(value),'value-effect':buy?'Debit':'Credit',
    'net-value':String(value+(buy?fees:-fees)),'net-value-effect':buy?'Debit':'Credit'};
}
const buys=transaction(1,'Buy to Open',20,1), sold=transaction(2,'Sell to Close',10,1.30);
let page=0;
const batch=await downloadFills(async path=>{
  const url=new URL('https://example.test'+path), params=url.searchParams;
  assert.equal(url.pathname,'/accounts/'+account+'/transactions');
  assert.equal(params.get('page-offset'),String(page));
  assert.equal(params.get('type'),'Trade');
  assert.equal(params.get('underlying-symbol'),'SLV');
  return {data:{items:[page? sold:buys]},pagination:{'total-pages':2,'page-offset':page++}};
},account,now);
assert.equal(page,2);
const broker={positionsState:{accountNumber:account,status:'Loaded 1 tastytrade positions',fetchedAt:iso(now)}};
assert.equal(mergeFills(broker,batch,account,now).added,2);
assert.equal(mergeFills(broker,batch,account,now).added,0);
const position={source:'tastytrade',isOption:true,multiplier:100,quantity:10,entryPrice:1,occSymbol:contract};
const runner=runnerSummary(broker,position,1.5,now);
assert.equal(runner.status,'Matched');
assert.equal(runner.originalQty,20);
assert.equal(runner.remainingQty,10);
assert.equal(runner.soldQty,10);
assert.equal(runner.realized,300);
assert.equal(runner.unrealized,500);
assert.equal(runner.total,800);
for (const change of [{quantity:8},{multiplier:1},{source:'tracked'},{entryPrice:.61},{occSymbol:'SLV  261218P00060000'}])
  assert.equal(runnerSummary(broker,{...position,...change},1.5,now).status,'Unverified');
assert.equal(runnerSummary(broker,position,null,now).total,null);
assert.equal(runnerSummary(broker,position,1.5,now+121000).total,null);
mergeFills(broker,[transaction(3,'Sell to Close',10,.90)],account,now);
assert.equal(journalView(broker).completedTrades[0].netPnl,197);
assert.doesNotMatch(JSON.stringify(journalView(broker)),/PRIVATE_ID/);
const unsupported={};
mergeFills(unsupported,[{...buys,'leg-count':2},sold],account,now);
assert.equal(journalView(unsupported).completedTrades.length,0);
assert.equal(journalView(unsupported).fills.length,2);
await assert.rejects(downloadFills(async()=>({data:{}}),account,now),/Unexpected/);

const v2Id=id=>createHash('sha256').update(String(id)).digest('hex').slice(0,24);
const original={id:'legacy-id',symbol:'SLV',type:'CALL',contract,status:'CLOSED',originalQty:20,
  openedAt:iso(now-5000),closedAt:iso(now),averageEntry:1,grade:'A+',strategy:'Tastytrade Sync',
  stats:{averageExit:1.10,realizedPnl:200},fills:[{rawId:v2Id(1),side:'BUY',qty:20,price:1,timestamp:iso(now-5000)}],
  scaleOuts:[{rawId:v2Id(2),side:'SELL',qty:10,price:1.30,timestamp:iso(now-2000)},{rawId:v2Id(3),side:'SELL',qty:10,price:.9,timestamp:iso(now)}]};
const history={tradeHistory:{completedTrades:[original],timeline:[{timestamp:iso(now),type:'CLOSE',message:'Trade closed',data:{token:account}}]}};
const legacy=legacyLedger([history,history,history.tradeHistory,[original]]);
assert.equal(legacy.trades.length,1);
assert.equal(legacy.timeline.length,1);
const imported=journalView(broker,legacy);
assert.equal(imported.completedTrades.length,1);
assert.equal(imported.fills.length,3);
assert.equal(imported.completedTrades[0].grade,null);
assert.equal(imported.completedTrades[0].netPnl,null);
assert.equal(imported.completedTrades[0].reportedPnl,200);
assert.doesNotMatch(JSON.stringify(imported),/PRIVATE_ID|legacy-id/);
saveJournalEvent(broker,{action:'NOTE',tradeId:imported.completedTrades[0].id,reason:'Personal review'},now,legacy);
assert.equal(journalView(broker,legacy).completedTrades[0].notes.length,1);
assert.equal(legacy.trades[0].notes.length,0);
const manualSell={side:'SELL',timestamp:iso(now),qty:10,price:1};
const mirrored=legacyLedger([{completedTrades:[{...original, fills:[...original.fills,manualSell,manualSell],
  scaleOuts:[manualSell,manualSell], notes:[{message:'V2 review note',timestamp:iso(now)}]}],
  timeline:[{type:'BRIEF',timestamp:iso(now),message:'Saved',data:{summary:['Line 1',{token:account},'Line 2']}}]}]);
assert.equal(mirrored.fills.length,3);
assert.equal(mirrored.scaleOuts.length,2);
assert.equal(mirrored.trades[0].notes[0].reason,'V2 review note');
assert.equal(mirrored.briefs[0].text,'Line 1\nLine 2');
const dir=await mkdtemp(join(tmpdir(),'astra-ledger-'));
try {
  await mkdir(join(dir,'legacy-v2'));
  const file=join(dir,'legacy-v2/trade-history.json'), contents=JSON.stringify(history.tradeHistory);
  await writeFile(file,contents);
  await writeFile(join(dir,'token.json'),JSON.stringify([{...original,id:'another'}]));
  await symlink(join(dir,'token.json'),join(dir,'linked.json'));
  assert.equal((await localLegacy({},dir)).trades.length,1);
  assert.equal(await readFile(file,'utf8'),contents);
  const fresh=join(dir,'trade-history.json');
  await writeFile(fresh,contents);
  assert.equal((await localLegacy({},dir)).trades.length,1,'Same records in two preserved copies should display once');
  await writeFile(fresh,'{');
  assert.match((await localLegacy({},dir)).warnings[0],/parse/);
  await truncate(fresh,32*1024*1024+1);
  assert.match((await localLegacy({},dir)).warnings[0],/32 MiB/);
  await rm(fresh);
  await symlink(file,fresh);
  assert.match((await localLegacy({},dir)).warnings[0],/link/);
  await rm(file);
  assert.equal((await localLegacy({},dir)).trades.length,0,'Unrelated files are ignored');
} finally { await rm(dir,{recursive:true,force:true}); }
console.log('Manual ledger, broker reconciliation, runner, brief and V2 history checks passed');
