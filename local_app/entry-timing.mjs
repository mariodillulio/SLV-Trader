function fresh(timestamp, now, maxSeconds) {
  const age = (now - Date.parse(timestamp || '')) / 1000;
  return Number.isFinite(age) && age >= -5 && age <= maxSeconds;
}

export function entryEvidence({now, marketStatus, connected, tradeAt, silver, silverSamples = [], bars = [], price, vwap, vwapReady, atr, volumeScore, bull, bear, setupId}) {
  const fail = reason => ({score: 55, label:'WAIT', reason});
  if (marketStatus !== 'OPEN' || !connected) return fail('Regular-session live data required.');
  if (!fresh(tradeAt, now, 45)) return fail('SLV trade data is stale or missing.');
  if (!silver?.valid || !fresh(silver.timestamp, now, 120)) return fail('Fresh, valid spot silver required.');
  if (!vwapReady || ![price,vwap,atr].every(Number.isFinite) || atr <= 0) return fail('Session VWAP and usable volatility scale required.');
  if (volumeScore < 6) return fail('Volume confirmation is weak.');
  const sampleTime = Date.parse(silver.timestamp);
  const baseline = silverSamples.filter(s => Number.isFinite(s.price) && s.price > 0 && s.time <= sampleTime - 15000 && s.time >= sampleTime - 300000).at(0);
  if (!baseline || !Number.isFinite(silver.price)) return fail('Collecting distinct spot silver observations.');
  const bearish = ['bearishPutSpread','bearishBreakdown'].includes(setupId);
  const bounce = setupId === 'vwapBounce';
  const direction = bearish ? -1 : 1;
  const spotMove = direction * (silver.price / baseline.price - 1);
  if (spotMove < 0.0002) return fail('Recent spot silver momentum does not confirm the direction.');
  const minute = Math.floor(now / 60000);
  const closed = bars.filter(b => b.minute < minute && b.minute >= minute - 5);
  const [a,b,c] = closed.slice(-3);
  if (!a || !b || !c || c.minute !== minute - 1 || b.minute !== c.minute - 1 || a.minute !== b.minute - 1) return fail('Need three consecutive completed one-minute SLV bars.');
  const level = bounce ? vwap : bearish ? bear : bull;
  if (!Number.isFinite(level)) return fail('Entry trigger unavailable.');
  if (direction * (price - vwap) <= 0) return fail('Price is on the wrong side of session VWAP.');
  const extension = direction * (price - level);
  if (extension <= 0) return fail('Price has not cleared the setup trigger.');
  if (extension > Math.max(0.10, atr * (bounce ? 0.25 : 0.35)) || direction * (price - vwap) > Math.max(0.20, atr * 0.65)) return fail('Extended move: wait for a pullback instead of chasing.');
  if (bounce) {
    if (!(a.close <= vwap && b.close > vwap && c.close > vwap && c.low >= b.low && price >= c.low)) return fail('VWAP reclaim needs a confirmed higher low and two closes above VWAP.');
  } else if (!(direction * (b.close - level) > 0 && direction * (c.close - level) > 0 && direction * (price - level) > 0)) {
    return fail('Breakout needs two completed closes beyond the trigger.');
  }
  return {score:80,label:'ENTER',reason:bounce?'VWAP reclaim and higher low with fresh silver confirmation.':'Confirmed breakout with fresh silver momentum; not extended.',spotMove};
}

export function contractGate({now, quote, recommended, timing, action, positionActive}) {
  if (positionActive) return {decision:'WAIT',reason:'Existing-position mode: fresh entry disabled.'};
  if (!String(action || '').startsWith('ENTER') || timing?.label !== 'ENTER') return {decision:'WAIT',reason:timing?.reason || 'Strategy has not authorized an entry.'};
  if (!recommended?.meetsMinimumStandards || recommended.contractScore < 75) return {decision:'AVOID',reason:'Contract does not meet minimum quality.'};
  if (!fresh(quote?.quoteAt,now,45) || ![quote.bid,quote.ask].every(Number.isFinite) || quote.bid <= 0 || quote.ask < quote.bid) return {decision:'WAIT',reason:'Fresh, valid two-sided option quote required.'};
  const spread=(quote.ask-quote.bid)/((quote.ask+quote.bid)/2);
  if (spread>0.12) return {decision:'WAIT',reason:'Option bid/ask spread exceeds 12%.'};
  if (!Number.isFinite(recommended.rr) || recommended.rr < 1.5) return {decision:'WAIT',reason:'Estimated reward/risk below 1.5 after spread allowance.'};
  return {decision:'BUY',reason:timing.reason};
}
