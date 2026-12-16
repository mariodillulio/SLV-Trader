import assert from 'node:assert/strict';
import { delayedFeed, dxEvents, dxUpdate, slvSession } from './dx-feed.mjs';
import { isFresh } from './entry-context.mjs';
import { live, normalizeState, reconcileDxSubscriptions } from './server.mjs';

const now = Date.parse('2026-12-16T14:30:59Z');
const iso = time => new Date(time).toISOString();
const trade = ['Trade', 'SLV', 50, 100, 5000, now, 250000, false];
const quote = ['Quote', '.SLV261218C50', 0.65, 0.67, 50, 12, now - 2000, now];
const batch = [...dxEvents(['Trade', trade, 'Quote', [...quote, ...quote.with(1, '.SLV261218P50')]])];
assert.deepEqual(batch.map(x => x.eventSymbol), ['SLV','.SLV261218C50','.SLV261218P50']);
assert.deepEqual([...dxEvents([trade, quote])], batch.slice(0,2));
assert.deepEqual([...dxEvents([batch[0]])], [batch[0]]);
assert.deepEqual([...dxEvents(['Trade', ['SLV',50,now]], {Trade:['eventSymbol','price','time']})],
  [{eventType:'Trade', eventSymbol:'SLV', price:50, time:now}]);
assert.deepEqual([...dxEvents(['Trade', trade.slice(1), 'Quote', trade, 'Unknown', quote, null, {}, [true]])], []);
assert.equal(delayedFeed({level:'demo'}, 'wss://example.com/realtime'), true);
assert.equal(delayedFeed({level:'api'}, 'wss://example.com/delayed'), true);
assert.equal(delayedFeed({level:'api'}, 'wss://delayed.example.com/realtime'), true);
assert.equal(delayedFeed({level:'api'}, 'wss://example.com/realtime'), false);

const getQuote = patch => dxUpdate({...batch[1], ...patch}, now);
assert.equal(getQuote().quoteAt, iso(now-2000));
assert.equal(getQuote({bidPrice:0,bidSize:0}).quoteAt, iso(now-2000), 'explicit zero is observable');
assert.equal(getQuote({bidPrice:'NaN'}).bid, null);
assert.equal(getQuote({askTime:now+2000}).quoteAt, iso(now-2000));
assert.equal(isFresh(getQuote({bidTime:now-60000}).quoteAt, now, 45), false, 'a new ask cannot refresh an old bid');
for (const patch of [{askPrice:0.40},{bidPrice:null},{bidPrice:false},{askPrice:'NaN'},{bidTime:0},
  {askTime:now+6000},{bidSize:0},{askSize:0}]) assert.equal(getQuote(patch).quoteAt, null);

const [greeks] = [...dxEvents(['Greeks', ['Greeks', quote[1], 0.66, 0.41, 0.52, 0.24, -0.13, 0.01, 0.05, now]])];
assert.equal(dxUpdate(greeks, now).greeksAt, iso(now));
assert.equal(dxUpdate({...greeks, vega:null}, now).greeksAt, null);
assert.equal(dxUpdate({...greeks, time:0}, now).greeksAt, null);
assert.equal(dxUpdate({...greeks, time:now-300000}, now).greeksAt, iso(now-300000));

const getTrade = (patch={}, received=now) => dxUpdate({...batch[0], ...patch}, received);
for (const patch of [{price:'NaN'},{time:null},{extendedTradingHours:true},{dayVolume:null}]) {
  assert.equal(getTrade(patch).tradeAt, null);
}
assert.deepEqual(slvSession({}, getTrade(), now+46000), {}, 'stale snapshot cannot form a bar');
assert.equal(slvSession({}, getTrade(), now-1000).firstMinute, 570, 'minor clock skew within a minute');
assert.deepEqual(slvSession({}, getTrade({time:now+2000}), now), {}, 'no future bars');
let session = slvSession({}, getTrade(), now+1500);
assert.equal(session.firstMinute, 570, 'use exchange minute across a receipt boundary');
assert.equal(session.slvVwapShares, 100);
slvSession(session, getTrade(), now+1800);
assert.equal(session.slvVwapShares, 100, 'resubscription cannot double-count the same trade');
const next = getTrade({time:now+2000, price:51, dayVolume:5300, dayTurnover:265150}, now+2500);
session = slvSession(session, next, now+2500);
assert.equal(session.slvVwapShares, 400);
assert.equal(session.slvVwapDollars, 20150, 'volume and turnover include intermediate trades');
assert.equal(session.bars[1].volume, 300);
assert.equal(session.bars.length, 2);
slvSession(session, getTrade(), now+3000);
assert.equal(session.bars.length, 2, 'no out-of-order bars');
const later = now+300000;
slvSession(session, getTrade({time:later, dayVolume:5500, dayTurnover:null}, later), later);
assert.equal(session.firstMinute, null, 'gap revokes VWAP readiness');
assert.equal(session.slvVwapDollars, 30150, 'estimate from volume increment only when turnover unavailable');
const tomorrow = now + 86400000;
session = slvSession(session, getTrade({time:tomorrow}, tomorrow), tomorrow);
assert.equal(session.slvVwapShares, 100, 'new day clears previous session');

// Exercise the server-side delta subscription against a socket stub.
const saved = { ...live };
try {
  const frames = [], stamp = Date.now();
  const expiration = iso(stamp + 5 * 86400000).slice(0,10);
  const root = '.SLV' + expiration.slice(2).replaceAll('-','');
  const options = ['C','P'].map(type => ({
    expiration, type, strike:50, symbol:root+type+'50', streamerSymbol:root+type+'50'
  }));
  const old = root+'P27', paper = root+'C28';
  const state = normalizeState({inputs:{slvPrice:27.10},optionChain:{options},paperEntries:[{symbol:paper}]});
  Object.assign(live, {
    connected:true, requestedSymbols:['SLV',old,paper],
    symbols:{SLV:{last:50,tradeAt:iso(stamp-300000)}, [old]:{}, [paper]:{}},
    dxlink:{readyState:1, send:frame => frames.push(JSON.parse(frame))}
  });
  reconcileDxSubscriptions(state);
  assert.equal(frames.length, 0, 'stale SLV cannot shift the strike window');
  live.symbols.SLV.tradeAt = iso(stamp);
  reconcileDxSubscriptions(state);
  assert.equal(frames[0].type, 'FEED_SUBSCRIPTION');
  for (const option of options) assert.ok(frames[0].add.some(x=>x.type==='Quote' && x.symbol===option.symbol));
  assert.deepEqual([...new Set(frames[0].remove.map(x=>x.symbol))], [old]);
  assert.ok(live.symbols[paper] && live.requestedSymbols.includes(paper), 'preserve open paper options');
  assert.equal(live.symbols[old], undefined);
  reconcileDxSubscriptions(state);
  assert.equal(frames.length, 1, 'no duplicate subscriptions');
} finally {
  Object.assign(live, saved);
}
console.log('DXLink batch, quote, timestamp, session and strike subscription checks passed');
