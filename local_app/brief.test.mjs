import assert from 'node:assert/strict';
import test from 'node:test';
import { buildBrief, BRIEF_TYPES } from './brief.mjs';

const now = Date.parse('2026-12-16T15:35:15Z');
const stamp = (seconds = 0) => new Date(now + 1000 * seconds).toISOString();
const call = '.SLV261218C50', put = '.SLV261218P50';
const NA = 'unavailable';
const brief = (payload, options) => buildBrief(payload, {now, type:'Intraday', ...options});
function fixture() {
  const quote = {
    bid:0.48, ask:0.50, quoteAt:stamp(-5), greeksAt:stamp(-15),
    delta:0.55, gamma:0.2, theta:-0.05, vega:0.02, iv:0.4
  };
  return {
    timestamp:stamp(-1), marketStatus:'OPEN', inputs:{contracts:2}, auth:{token:'SECRET_TOKEN'},
    live:{connected:true, session:{date:'2026-12-16'}, symbols:{
      SLV:{last:49.85,tradeAt:stamp(-4)}, [call]:{...quote}, [put]:{...quote,delta:-0.55}
    }},
    calculated:{
      market:{slv:{price:49.85,timestamp:stamp(-4)},contracts:2},
      sessionReadiness:'Tracking session VWAP', silver:{price:54.8,valid:true,timestamp:stamp(-20)},
      action:'ENTER PUTS', tradeScore:84, confidencePercent:97, activeSetup:'Bearish Put Momentum',
      vwap:{value:50,status:'live estimated from ticks'}, bullTrigger:50.05, bearTrigger:49.94,
      openingRange:{low:49.9,high:50.1,status:'confirmed'}, volumePace:1.35,
      selectedOption:{streamerSymbol:call,type:'C'}, options:{inputsCurrent:true,greekBased:true,entry:0.49},
      tradePlan:{stopSLV:49.94,trim1SLV:50.8,trim2SLV:51.3,maxLoss:98,pnlTrim1:122,pnlTrim2:202},
      contractRecommendation:{finalDecision:'BUY',stage:'CONFIRMED',sizeFraction:1,
        recommended:{streamerSymbol:put,type:'P',liveExecutable:true,stopSLV:50.05,trim1SLV:49.19,trim2SLV:48.69,
          stopNet:-19,firstTrimNet:32,targetNet:79}},
      positions:{status:'Loaded 0 tastytrade positions',accountNumber:'SECRET_ACCOUNT',fetchedAt:stamp(-60)},
      positionManagement:{active:false},
      macro:{complete:true,bias:'headwind',rows:[
        {name:'DXY',direction:'up',change:0.01},{name:'10Y',direction:'up',change:0.025},
        {name:'WTI',direction:'down',change:-0.01},{name:'Brent',direction:'unavailable',change:null}
      ]},
      economicEvent:{calendarStatus:'Calendar coverage incomplete',blocked:false,reason:'No known active event window',
        next:{title:'Scheduled release',time:now + 3600000}}
    }
  };
}

test('all eight brief types produce stable JSON, readable text and a copy-ready prompt', () => {
  assert.deepEqual(BRIEF_TYPES,['Morning','Opening Range','Intraday','Power Hour','End of Day','Position','Post Trade','Tomorrow Prep']);
  const payload = fixture(), before = structuredClone(payload);
  for (const type of BRIEF_TYPES) {
    const result = brief(payload,{type});
    assert.equal(result.type,type);
    assert.equal(result.generatedAt,stamp());
    assert.equal(result.sourceAt,stamp(-4));
    assert.equal(result.quant.snapshotAt,stamp(-1));
    assert.ok(result.prompt.includes(result.text));
    assert.equal(result.chatGPTPackage.chatGPTPromptText,result.prompt);
    assert.equal(result.quantBrief.currentDecision,result.quant.model.action);
    assert.equal(result.quantBrief.playTicket,NA);
    assert.ok(result.text.includes(type));
    assert.deepEqual(JSON.parse(JSON.stringify(result)),result);
    assert.deepEqual(brief(payload,{type:type.toLowerCase().replaceAll(' ','-')}),result);
    assert.doesNotMatch(JSON.stringify(result),/SECRET_|confidence|97%|NaN|undefined|Infinity/i);
  }
  assert.deepEqual(payload,before);
});

test('independent selected call and recommended put retain correct costs, quantities and sources', () => {
  const {quant:q,text} = brief(fixture());
  assert.equal(q.model.action,'ENTER PUTS');
  assert.equal(q.model.tradeScore,84);
  assert.match(text,/84\/100.*No win probability/);
  assert.equal(q.selected.symbol,call);
  assert.equal(q.selectedProjection.plannedQty,2);
  assert.equal(q.selectedProjection.entry,0.49);
  assert.equal(q.selectedProjection.debit,98);
  assert.equal(q.selectedProjection.grossTrim2,202);
  assert.equal(q.recommended.symbol,put);
  assert.equal(q.recommended.quoteAt,stamp(-5));
  assert.equal(q.recommended.greeksAt,stamp(-15));
  assert.equal(q.candidatePlan.netStop,-19);
  assert.equal(q.candidatePlan.trim1SLV,49.19);
  assert.equal(q.macro.DXY.direction,'up');
  assert.equal(q.macro['10Y'].direction,'up');
  assert.equal(q.macro.WTI.direction,'down');
  assert.equal(q.macro.Brent.change,NA);
  assert.equal(q.events.nextAt,stamp(3600));
  assert.match(text,/Calendar coverage incomplete/);
});

test('offline and untimestamped data never create a quote, score, zero level or fill', () => {
  const payload = fixture();
  delete payload.live.symbols.SLV.tradeAt;
  delete payload.calculated.market.slv.timestamp;
  for (const p of [payload,{}, {calculated:{market:{slv:{price:27.1}},tradeScore:20,bullTrigger:63}}]) {
    const b = brief(p);
    assert.equal(b.sourceAt,NA);
    assert.equal(b.quant.feed.slv,NA);
    assert.equal(b.quant.levels.bullTrigger,NA);
    assert.equal(b.quant.model.tradeScore,NA);
    assert.equal(b.quant.selectedProjection.entry,NA);
    assert.doesNotMatch(b.text,/\$0\.00|ENTER |BUY |\$63\.00/);
  }
  assert.doesNotMatch(brief({}).text,/0%|0\/100/);
});

test('closed, disconnected or stale observations have no live trade or modeled entry', () => {
  for (const alter of [
    p=>p.marketStatus='CLOSED', p=>p.live.connected=false, p=>p.timestamp=stamp(-100),
    p=>p.calculated.market.slv.timestamp=p.live.symbols.SLV.tradeAt=stamp(-46)
  ]) {
    const p = fixture(); alter(p);
    const b = brief(p);
    assert.match(b.text,/historical only/);
    assert.equal(b.quant.model.action,'WAIT');
    assert.equal(b.quant.model.tradeScore,NA);
    assert.equal(b.quant.selectedProjection.entry,NA);
    assert.equal(b.quant.candidatePlan.netStop,NA);
    assert.doesNotMatch(b.prompt,/ENTER PUTS|BUY |limit order/i);
  }
  assert.equal(brief(fixture(),{now:Date.parse('2026-12-16T21:00:00Z')}).quant.feed.status,'CLOSED');
});

test('contradictory levels, mismatched session and mark fallback cannot validate the map', () => {
  for (const alter of [
    p=>p.calculated.bullTrigger=63, p=>p.calculated.bearTrigger=0,
    p=>p.calculated.vwap.status='estimated from current mark', p=>p.live.session.date='2026-12-15',
    p=>p.live.symbols.SLV.last=36.92
  ]) {
    const p = fixture(); alter(p);
    const b = brief(p);
    assert.equal(b.quant.levels.use,NA);
    assert.equal(b.quant.levels.bullTrigger,NA);
    assert.equal(b.quant.model.action,'WAIT');
    assert.doesNotMatch(b.text,/\$63\.00/);
  }
});

test('quote, Greek, calendar, silver and position checks veto an inconsistent entry', () => {
  for (const alter of [
    p=>p.live.symbols[put].quoteAt=stamp(-46), p=>p.live.symbols[put].bid=null,
    p=>p.live.symbols[put].greeksAt=stamp(-121), p=>p.live.symbols[put].vega=null,
    p=>p.calculated.economicEvent.blocked=true, p=>p.calculated.silver.valid=false,
    p=>p.calculated.positions.error='SECRET_BROKER_ERROR'
  ]) {
    const p = fixture(); alter(p);
    const b = brief(p);
    assert.equal(b.quant.model.action,'WAIT');
    assert.ok(b.quant.blockers.length);
    assert.doesNotMatch(b.text,/SECRET_|ENTER PUTS/);
  }
  const p = fixture();
  p.live.symbols[call].bid = 0;
  assert.equal(brief(p).quant.selected.bid,NA);
  assert.equal(brief(p).quant.selectedProjection.entry,NA);
  assert.equal(brief(p).quant.model.action,'ENTER PUTS');
});

test('broker and paper management take priority with no implicit basis or stale P/L', () => {
  const p = fixture();
  const held = {symbol:call,isOption:true,quantity:2,currentMid:0.49,entryPrice:0.49,pnl:0,source:'tracked'};
  p.calculated.positionManagement = {active:true,position:held,signal:'HOLD',reason:'Watching VWAP',levels:{stopSLV:49.8}};
  const position = () => brief(p,{type:'Position'}).quant.position;
  assert.equal(position().source,'PAPER');
  assert.equal(position().signal,'HOLD');
  assert.equal(position().pnl,NA);
  assert.equal(position().stopSLV,49.8);
  held.source='tastytrade';
  p.calculated.positions.rows=[{managementSignal:true,averagePrice:0.49}];
  assert.equal(position().source,'Broker');
  assert.equal(position().pnl,0);
  p.calculated.positions.fetchedAt=stamp(-121);
  assert.equal(position().signal,'VERIFY');
  assert.equal(position().pnl,NA);
  assert.equal(position().quantity,NA);
});

test('post-trade review uses one closed curated trade, preserves known zero and leaves unknown costs pending', () => {
  const row = {source:'Manual',status:'Closed',contract:call,type:'CALL',qty:2,entryTime:stamp(-3600),exitTime:stamp(-60),
    avgEntry:0.5,avgExit:0,grossPnl:-100,fees:null,netPnl:null,notes:['SECRET_NOTE']};
  const review = journal => brief(fixture(),{type:'Post Trade',journal});
  assert.match(review([]).text,/pending/i);
  assert.equal(review([{...row,source:'PAPER'},{...row,status:'Open'}]).quant.postTrade.status,'pending');
  const b = review([row,{...row,exitTime:stamp(-120),grossPnl:500}]);
  assert.equal(b.quant.postTrade.avgExit,0);
  assert.equal(b.quant.postTrade.grossPnl,-100);
  assert.equal(b.quant.postTrade.fees,NA);
  assert.equal(b.quant.postTrade.netPnl,NA);
  assert.doesNotMatch(JSON.stringify(b),/SECRET_|grade|500\.00|ENTER PUTS/);
  assert.equal(review([{...row,fees:0,netPnl:-100}]).quant.postTrade.netPnl,-100);
  const historical = review([{...row,source:'V2',grossPnl:null,reportedPnl:79.5}]);
  assert.match(historical.text,/V2 reported P\/L \$79\.50 · fee treatment unverified/);
  assert.equal(historical.quant.postTrade.netPnl,NA);
});

test('preparation and review modes issue no new entry or forecast', () => {
  for (const type of ['End of Day','Post Trade','Tomorrow Prep','Position']) {
    assert.equal(brief(fixture(),{type}).quant.model.action,'WAIT');
  }
  assert.match(brief(fixture(),{type:'Tomorrow Prep'}).text,/No forecast/);
});

test('session-specific brief modes distinguish opening range, close risk and journal records by ET date', () => {
  const p = fixture();
  assert.equal(buildBrief(p,{now}).type,'Intraday');
  const range = brief(p,{type:'OPENING_RANGE'}).quantBrief.openingRange;
  assert.equal(range.position,'below');
  assert.equal(range.earlyVolumePace,1.35);
  p.calculated.positions.error='SECRET_ERROR';
  assert.match(brief(p,{type:'POWER_HOUR'}).text,/Broker exposure unverified/);
  const row = {contract:call,status:'Closed',source:'Manual',exitTime:stamp(-20)};
  const journal = [{...row,exitTime:'2026-12-16T01:00:00Z'},row,{...row,source:'Tastytrade',exitTime:stamp(-10)}];
  const end = brief(p,{type:'END_OF_DAY',journal});
  assert.deepEqual(end.quant.journalSummary.bySource,{Manual:1,Tastytrade:1});
  assert.equal(end.quant.journalSummary.latest.source,'Tastytrade');
  assert.match(end.text,/Journal records closed on 2026-12-16 ET/);
  assert.doesNotMatch(end.text,/SECRET_/);
});

test('runner P/L is shown only for a fresh matched broker partial sale', () => {
  const p = fixture();
  const held = {source:'tastytrade',symbol:put,quantity:2,isOption:true,currentMid:0.49,pnl:8};
  p.calculated.positionManagement = {active:true,position:held,signal:'HOLD',levels:{runnerSLV:47,exitBelowOption:0.3}};
  p.calculated.positions.rows = [{managementSignal:true,averagePrice:0.45}];
  p.calculated.runner = {status:'Matched',originalQty:3,soldQty:1,remainingQty:2,realized:12,unrealized:6,total:18};
  const review = () => brief(p,{type:'Position'});
  assert.equal(review().quant.runnerPlan.optionStop,0.3);
  assert.match(review().text,/1 sold, 2 remaining/);
  assert.match(review().text,/combined \$18\.00 assuming a bid of \$0\.48/);
  held.source='tracked';
  assert.equal(review().quant.runnerPlan.status,NA);
  held.source='tastytrade';
  held.quantity=3;
  assert.equal(review().quant.runnerPlan.status,NA);
  held.quantity=2;
  p.live.symbols[put].quoteAt=stamp(-46);
  assert.equal(review().quant.runnerPlan.status,NA);
});
