import assert from 'node:assert/strict';
import { live, calculate, normalizeState, liveSubscriptionSymbols, marketStatus, positionMatchesManagement } from './server.mjs';

// Synthetic regular-session tape. Run the production calculator without
// broker connections, persistent state, or dependence on the host clock.
const now = Date.parse('2026-12-16T15:35:15Z');
const stamp = new Date(now).toISOString();
const stale = new Date(now - 300_000).toISOString();
const minute = Math.floor(now / 60_000);
const call = '.SLV261218C50';
const put = '.SLV261218P50';
const tick = (price, prevClose) => ({
  bid:price, ask:price, prevClose, quoteAt:stamp, summaryAt:stamp, bidSize:50, askSize:50
});

function fixture(direction = 1) {
  const price = 50 + direction * 0.15;
  const silver = 55 + direction * 0.20;
  const moves = [-0.05,-0.04,-0.07,-0.03,0,-0.02,0,0.01,0.02,0.03,0.04,0.05,0.12,0.13,0.15];
  const bars = moves.map((move,i) => {
    const close = 50 + direction * move;
    const age = moves.length - 1 - i;
    return {
      minute:minute-age, open:close, high:close+0.01, low:close-0.01, close,
      volume:age===0 ? 2500 : age===1 ? 15000 : age===2 ? 14000 : 10000
    };
  });
  const options = [call,put].map(symbol => ({
    symbol, streamerSymbol:symbol, type:symbol===call?'C':'P', expiration:'2026-12-18', strike:50
  }));
  const quote = {
    quoteAt:stamp, greeksAt:stamp, tradeAt:stamp, summaryAt:stamp, updatedAt:stamp,
    bid:0.48, ask:0.50, bidSize:50, askSize:50, gamma:0.2, theta:-0.05, vega:0.02,
    iv:0.4, volume:1500, openInterest:3000
  };
  Object.assign(live, {
    connected:true, mode:'dxlink', status:'DXLink live', calendar:{},
    symbols:{
      SLV:{...tick(price,50),last:price,tradeAt:stamp,volume:15000000,high:50.50,low:49.50},
      [call]:{...quote,delta:0.55}, [put]:{...quote,delta:-0.55},
      [process.env.SLV_DXY_SYMBOL || 'DXY']:tick(100-direction,100),
      [process.env.SLV_10Y_SYMBOL || 'TNX']:tick(4-direction*0.1,4),
      [process.env.SLV_WTI_SYMBOL || '/CL']:tick(69,70)
    },
    session:{
      date:'2026-12-16', firstMinute:570, bars, slvVwapShares:1000000, slvVwapDollars:50000000,
      slvOpeningRangeHigh:50.10, slvOpeningRangeLow:49.90
    },
    spotProvider:{price:silver,source:'MetalPriceAPI',timestamp:stamp,valid:true},
    silverSamples:[
      {time:now-180000,price:55-direction*0.05}, {time:now-60000,price:55},
      {time:now-30000,price:55+direction*0.05}, {time:now,price:silver}
    ],
    ivHistory:{[call]:[{time:now-120000,iv:0.4}], [put]:[{time:now-120000,iv:0.4}]}
  });
  return normalizeState({
    inputs:{slvPrice:price,slvVolume:18500000,avgSlvVolume:22000000,atr:1,optionType:'C',contracts:1},
    config:{paperRoundTripFee:1,provider:'TASTYTRADE_LIVE',expectedSilverMin:45,expectedSilverMax:75},
    optionChain:{options,fetchedAt:stamp,status:'Loaded 2 SLV options'},
    positionsState:{fetchedAt:stamp,status:'Loaded 0 tastytrade positions',count:0,accountNumber:'test'}
  });
}

const evaluate = state => calculate(state.inputs, state);
function holdCall(state) {
  state.tastytradePositions = [{
    symbol:call, quantity:1, 'quantity-direction':'Long', 'average-open-price':0.50
  }];
  state.positionsState.count = 1;
  state.positionsState.status = 'Loaded 1 tastytrade positions';
}

function blocked(state, name) {
  const result = evaluate(state);
  assert.doesNotMatch(result.action, /^ENTER/, name);
  assert.notEqual(result.contractRecommendation.finalDecision, 'BUY', name);
  assert.equal(result.contractRecommendation.stage, 'WAIT', name);
  assert.equal(result.contractRecommendation.sizeFraction, 0, name);
}

function run() {
  assert.equal(marketStatus(new Date('2026-12-24T17:59:59Z')), 'OPEN');
  assert.equal(marketStatus(new Date('2026-12-24T18:00:00Z')), 'CLOSED');
  assert.equal(marketStatus(new Date('2026-12-25T15:30:00Z')), 'CLOSED');
  const held = {type:'C',strike:50,expiration:'2026-12-18'};
  const other = {...held,expiration:'2026-12-24'};
  const management = {active:true,position:held};
  assert.equal(positionMatchesManagement(held,management,[held,other]),true);
  assert.equal(positionMatchesManagement(other,management,[held,other]),false);

  for (const direction of [1,-1]) {
    const state = fixture(direction);
    const result = evaluate(state);
    const rec = result.contractRecommendation;
    assert.equal(rec.finalDecision, 'BUY', rec.reason);
    assert.equal(result.action, direction===1?'ENTER CALLS':'ENTER PUTS');
    assert.ok(result.tradeScore>70, result.action + ' requires a supportive directional score');
    assert.equal(rec.recommended.streamerSymbol, direction===1?call:put);
    assert.ok(rec.recommended.rr >= 1.5);
    const {trim1Premium,firstTrimNet,ask,bid} = rec.recommended;
    const exitBid = trim1Premium - (ask-bid)/2;
    assert.ok(firstTrimNet > 0 && Math.abs(firstTrimNet - ((exitBid-ask)*100-1))<0.01,
      'first trim covers the ask, exit spread and round-trip fee');
    assert.ok((rec.recommended.trim1SLV-result.market.slv.price)*direction > 0);
    assert.ok((result.market.slv.price-rec.recommended.stopSLV)*direction > 0);

    // Nearest-nickel rounding used to trigger buys at 50.11 under a 50.12
    // high, and 49.89 above a 49.88 low. Neither pair of closes broke out.
    const before = live.session.bars.at(-4);
    before.high = 50.12;
    before.low = 49.88;
    for (const bar of live.session.bars.slice(-3)) {
      bar.close = bar.open = 50 + direction*0.11;
      bar.high = bar.close + 0.01;
      bar.low = bar.close - 0.01;
    }
    live.symbols.SLV.last = 50 + direction*0.11;
    blocked(state, 'unbroken prior extreme, direction ' + direction);
  }

  const cases = [
    ['stored volume alone', () => { delete live.symbols.SLV.volume; }],
    ['weak recent volume', () => {
      for (const bar of live.session.bars.slice(-3)) bar.volume = 500;
    }],
    ['stale SLV trade', () => { live.symbols.SLV.tradeAt = stale; }],
    ['stale spot', () => { live.spotProvider.timestamp = stale; }],
    ['stale contract quote', () => { live.symbols[call].quoteAt = stale; }],
    ['stale Greeks', () => { live.symbols[call].greeksAt = stale; }],
    ['delta alone', () => {
      for (const field of ['gamma','theta','vega','iv']) delete live.symbols[call][field];
    }],
    ['wrong delta sign', () => { live.symbols[call].delta = -0.55; }],
    ['theta drag already in the roll zone', () => { live.symbols[call].theta = -0.08; }],
    ['IV expansion', () => { live.ivHistory[call][0].iv = 0.30; }],
    ['unverified positions', state => { state.positionsState.error = 'Unavailable'; }],
    ['active event', state => { state.config.economicEvents = [{timestamp:stamp,title:'Test event'}]; }],
    ['tracked position', state => { state.inputs.trackPosition = true; }]
  ];
  for (const [name,change] of cases) {
    const state = fixture();
    change(state);
    blocked(state, name);
  }

  const broker = fixture();
  holdCall(broker);
  const holding = evaluate(broker);
  assert.equal(holding.positionManagement.active,true);
  assert.equal(holding.action,'HOLD','a fresh purchase should not immediately trigger a roll or exit');
  assert.notEqual(holding.contractRecommendation.finalDecision,'BUY');
  live.connected = false;
  assert.equal(evaluate(broker).action,'VERIFY','a disconnect alone must not trigger an exit');

  const earlier = fixture();
  earlier.paperEntries = [{
    symbol:call, stage:'STARTER', date:'2026-12-16', time:now-35*60000,
    ask:0.4, expiration:'2026-12-18', closed:false
  }];
  const independent = evaluate(earlier).contractRecommendation;
  assert.equal(independent.finalDecision, 'BUY');
  assert.equal(independent.stage, 'CONFIRMED', 'a paper starter is not a broker position');
  assert.equal(independent.sizeFraction, 1);
  live.symbols[call].quoteAt = stale;
  blocked(earlier, 'paper starter never bypasses quote freshness');
  assert.notEqual(evaluate(earlier).contractRecommendation.stage, 'ADD CONFIRMATION');

  const reversal = fixture();
  live.session.slvVwapDollars = 50350000;
  const reclaim = [
    [50.5,50.1,50.2],[50.25,49.9,50],[50.05,49.7,49.75],[49.88,49.73,49.85],
    [49.98,49.8,49.94],[49.97,49.93,49.95]
  ];
  live.session.bars.slice(-6).forEach((bar,i) => {
    const [high,low,close] = reclaim[i];
    Object.assign(bar,{high,low,close,open:close});
  });
  Object.assign(live.symbols.SLV, {last:49.95,bid:49.94,ask:49.96});
  const reversalSignal = evaluate(reversal);
  const starter = reversalSignal.contractRecommendation;
  assert.equal(starter.finalDecision,'BUY',starter.reason);
  assert.equal(starter.stage,'STARTER');
  assert.equal(starter.sizeFraction,0.25);
  assert.equal(starter.recommended.stopSLV,49.7);

  // A below-VWAP starter and a normal breakout have different stops.
  // A paper signal by itself cannot establish which plan the owner traded.
  holdCall(reversal);
  assert.equal(evaluate(reversal).action,'VERIFY','same-tick starter and ordinary stop disagree');
  reversal.paperEntries = [{
    symbol:call, stage:'STARTER', date:'2026-12-16', time:now-2*60000, version:reversalSignal.algorithmVersion,
    ask:0.50, expiration:'2026-12-18', closed:false, stopSLV:starter.recommended.stopSLV
  }];
  Object.assign(live.symbols.SLV,{last:49.85,bid:49.84,ask:49.86});
  assert.equal(evaluate(reversal).action,'VERIFY','between the starter stop and ordinary stop');
  Object.assign(live.symbols.SLV,{last:49.65,bid:49.64,ask:49.66});
  assert.equal(evaluate(reversal).action,'EXIT','both the starter and ordinary stops have been breached');

  // More than ten high-scoring strikes can fail the IV stress check. A
  // display cap must not hide the first eligible contract from the engine.
  const deepChain = fixture();
  for (const day of [21,23,24,28]) {
    for (const strike of [49.5,50,50.5]) {
      const symbol = '.SLV2612' + day + 'C' + strike;
      deepChain.optionChain.options.unshift({
        symbol, streamerSymbol:symbol, type:'C', expiration:'2026-12-' + day, strike
      });
      live.symbols[symbol] = {...live.symbols[call],bid:0.77,ask:0.79};
      live.ivHistory[symbol] = [{time:now-120000,iv:0.30}];
    }
  }
  const ranked = evaluate(deepChain).contractRecommendation;
  assert.equal(ranked.finalDecision,'BUY', ranked.reason);
  assert.equal(ranked.recommended.streamerSymbol,call);

  // On initial connection the stored SLV price can be far from the tape.
  const state = fixture();
  state.inputs.slvPrice = 27.10;
  const symbols = liveSubscriptionSymbols(state);
  assert.ok(symbols.includes(call) && symbols.includes(put), 'subscribe around actual SLV on both sides');
  console.log(`${cases.length+19} synthetic engine scenarios passed`);
}

const RealDate = Date;
const previous = {...live};
try {
  globalThis.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  };
  run();
} finally {
  globalThis.Date = RealDate;
  Object.assign(live, previous);
}
