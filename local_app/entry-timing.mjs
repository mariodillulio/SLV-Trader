function fresh(timestamp, now, maxSeconds) {
  const age = (now - Date.parse(timestamp || '')) / 1000;
  return Number.isFinite(age) && age >= -5 && age <= maxSeconds;
}

// Compare with both the wider move and the latest independent observation.
// A large earlier move must not mask a reversal into the proposed entry.
export function spotMomentum(silver, silverSamples = [], now = Date.now()) {
  if (!silver?.valid || !fresh(silver.timestamp, now, 120) || !Number.isFinite(silver.price) || silver.price <= 0) return null;
  const t = Date.parse(silver.timestamp);
  const samples = silverSamples.filter(s => Number.isFinite(s.time) && Number.isFinite(s.price) && s.price > 0
      && s.time <= t - 15000 && s.time >= t - 300000).sort((a,b) => a.time-b.time);
  if (!samples.length || samples.at(-1).time < t - 90000) return null;
  const move = silver.price / samples[0].price - 1;
  const recent = silver.price / samples.at(-1).price - 1;
  return move * recent < 0 ? 0 : move;
}

export function entryEvidence({now, marketStatus, connected, tradeAt, silver, silverSamples = [], bars = [], price, vwap, vwapReady, atr, volumeScore, bull, bear, setupId}) {
  const fail = reason => ({score: 55, label:'WAIT', reason});
  if (marketStatus !== 'OPEN' || connected !== true) return fail('Regular-session live data required.');
  if (!fresh(tradeAt, now, 45)) return fail('SLV trade data is stale or missing.');
  if (!silver?.valid || !fresh(silver.timestamp, now, 120)) return fail('Fresh, valid spot silver required.');
  if (!vwapReady || ![price,vwap,atr].every(x => Number.isFinite(x) && x>0)) return fail('Session VWAP and usable volatility scale required.');
  if (!Number.isFinite(volumeScore) || volumeScore < 6 || volumeScore > 10) return fail('Volume confirmation is weak or missing.');
  const move = spotMomentum(silver, silverSamples, now);
  if (move === null) return fail('Collecting distinct recent silver observations.');
  const bearish = ['bearishPutSpread','bearishBreakdown'].includes(setupId);
  const bounce = setupId === 'vwapBounce';
  if (!bearish && !bounce && setupId !== 'bullishCallMomentum') return fail('Unknown setup.');
  const direction = bearish ? -1 : 1;
  const spotMove = direction * move;
  if (spotMove < 0.0002) return fail('Recent spot silver momentum does not confirm the direction.');
  const minute = Math.floor(now / 60000);
  const closed = bars.filter(b => b.minute < minute && b.minute >= minute - 5);
  const [a,b,c] = closed.slice(-3);
  if (![a,b,c].every((bar,i) => bar?.minute === minute - 3 + i && Number.isFinite(bar.close) && bar.close > 0)) return fail('Need three consecutive completed one-minute SLV bars.');
  const level = bounce ? vwap : bearish ? bear : bull;
  if (!Number.isFinite(level) || level <= 0) return fail('Entry trigger unavailable.');
  if ([b.close,c.close,price].some(p=>direction*(p-vwap)<=0)) return fail('Need two closes and a live price on the correct side of VWAP.');
  const extension = direction * (price - level);
  if (extension <= 0) return fail('Price has not cleared the setup trigger.');
  if (extension > Math.max(0.10, atr * (bounce ? 0.25 : 0.35)) || direction * (price - vwap) > Math.max(0.20, atr * 0.65)) return fail('Extended move. Wait for a pullback.');
  if (bounce) {
    if (!(a.close <= vwap && [b,c].every(x=>Number.isFinite(x.low) && x.low>0 && x.low<=x.close) && c.low > b.low && price >= c.low)) return fail('VWAP reclaim needs a higher low and two closes above VWAP.');
  } else {
    if ([b.close,c.close].some(p=>direction*(p-level)<=0)) return fail('Breakout needs two completed closes beyond the trigger.');
    if (direction*(c.close-b.close)<0 && direction*(price-c.close)<0) return fail('Breakout is fading through the latest close.');
  }
  return {score:80,label:'ENTER',direction,reason:bounce?'VWAP reclaim and higher low with fresh silver confirmation.':'Confirmed breakout with fresh silver momentum.',spotMove};
}

export function contractGate({now, quote, recommended, timing, action, positionActive}) {
  const wait = reason => ({decision:'WAIT',reason});
  if (positionActive) return wait('Existing position takes priority.');
  if (timing?.label !== 'ENTER') return wait(timing?.reason || 'Timing confirmation required.');
  const type = action === 'ENTER CALLS' ? 'C' : action === 'ENTER PUTS' ? 'P' : null;
  if (!type || (timing.direction && timing.direction !== (type === 'P' ? -1 : 1))) return wait('Strategy has not authorized this direction.');
  if (recommended?.meetsMinimumStandards !== true || !Number.isFinite(recommended.contractScore) || recommended.contractScore < 75) {
    return {decision:'AVOID',reason:recommended?.whyRejected || 'Contract does not meet minimum quality.'};
  }
  if (recommended.type !== type || !Number.isInteger(recommended.dte) || recommended.dte<2 || recommended.dte>14) return wait('Check option direction and 2–14 day expiration.');
  if (!fresh(quote?.quoteAt,now,45) || ![quote.bid,quote.ask].every(Number.isFinite) || quote.bid <= 0 || quote.ask < quote.bid) return wait('Fresh, valid two-sided option quote required.');
  if (!fresh(recommended.greeksAt,now,120)) return wait('Current option Greeks required.');
  if (recommended.volatilityContext?.blocked) return wait('Volatility stress exceeds limit.');
  const spread=(quote.ask-quote.bid)/((quote.ask+quote.bid)/2);
  if (spread>0.12) return wait('Option bid/ask spread exceeds 12%.');
  if (!Number.isFinite(recommended.rr) || recommended.rr < 1.5) return wait('Estimated reward/risk below 1.5 after spread and fees.');
  if (recommended.firstTrimNet != null && recommended.firstTrimNet <= 0) return wait('First target does not cover spread and fees.');
  return {decision:'BUY',reason:timing.reason};
}
