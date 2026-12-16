// Planning estimates only. Neither an expiry ITM estimate nor a touch estimate
// is the chance of a profitable option trade or of hitting a target before a stop.
const cents = x => Math.round(x * 100) / 100;
const probability = x => Math.round(Math.min(1, Math.max(0, x)) * 10000) / 10000;
const positive = x => Number.isFinite(x) && x > 0;

function normalCdf(x) {
  return 0.5 * (1 + erf(x / Math.SQRT2));
}

function erf(x) {
  const sign = Math.sign(x);
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-ax * ax);
  return sign * y;
}

// Constant-IV geometric Brownian motion with zero net carry. DTE is in
// calendar days. Suppress 0DTE and missing inputs instead of adding a day
// or substituting an arbitrary IV or an intraday high-low range.
function volatilityScale(option) {
  return positive(option?.iv) && positive(option.dte) ? option.iv * Math.sqrt(option.dte / 365) : null;
}

export function expiryItmEstimate(spot, option) {
  const sd = volatilityScale(option);
  if (!positive(sd) || !positive(spot) || !positive(option.strike) || !['P', 'C'].includes(option.type)) return null;
  const d2 = Math.log(spot / option.strike) / sd - sd / 2;
  return probability(normalCdf(option.type === 'P' ? -d2 : d2));
}

export function touchEstimate(spot, option, target) {
  const sd = volatilityScale(option);
  if (!positive(sd) || !positive(spot) || !positive(target)) return null;
  // First passage of log(S/S0), with drift -IV^2/2. Reverse the sign
  // for a lower barrier so a downside target requires an actual move.
  const barrier = Math.log(target / spot);
  const distance = Math.abs(barrier) / sd;
  const drift = -Math.sign(barrier) * sd / 2;
  return probability(normalCdf(drift - distance) + (spot / target) * normalCdf(-drift - distance));
}

export function estimateOptionAtTarget(option, target, current, daysElapsed = 0, ivChangePoints = 0) {
  if (!positive(current) || !positive(target) || !positive(option?.strike) ||
      !['P', 'C'].includes(option.type) || !Number.isFinite(option.dte) ||
      !Number.isFinite(daysElapsed) || daysElapsed < 0 || option.dte < daysElapsed) return null;
  const sign = option.type === 'P' ? -1 : 1;
  const intrinsic = Math.max(0, sign * (target - option.strike));
  if (daysElapsed > 0 && daysElapsed === option.dte) return cents(intrinsic);
  const { mid, delta, gamma, theta, vega } = option;
  if (!positive(mid) || !Number.isFinite(delta) || sign * delta < 0 || Math.abs(delta) > 1 ||
      !Number.isFinite(gamma) || gamma < 0 || (daysElapsed > 0 && !Number.isFinite(theta)) ||
      (ivChangePoints !== 0 && (!Number.isFinite(vega) || vega < 0))) return null;

  // Integrate the local delta/gamma approximation only until |delta| hits
  // zero or one. Unbounded quadratic gamma can make a long option appreciate
  // on a large adverse move and overstate the value at the stop.
  const move = sign * (target - current);
  const slope = sign * delta;
  const curved = gamma ? Math.max(-slope / gamma, Math.min((1 - slope) / gamma, move)) : move;
  const change = slope * curved + gamma * curved ** 2 / 2 + Math.max(0, move - curved);
  const estimate = mid + change + (theta ?? 0) * daysElapsed + (vega ?? 0) * ivChangePoints;
  const cap = option.type === 'P' ? option.strike : target;
  return cents(Math.max(intrinsic, Math.min(cap, estimate)));
}

export function projectionTargets(current, triggers, levels) {
  if (!positive(current)) return [];
  const base = [current, triggers.bullTrigger, triggers.bearTrigger, levels.stopSLV, levels.trim1SLV, levels.trim2SLV, levels.runnerSLV];
  // Center around current SLV, preserving exact plan levels between rows.
  const center = Math.round(current * 2) / 2;
  for (let i = -12; i <= 12; i++) base.push(center + i * 0.50);
  return [...new Set(base.filter(positive).map(cents))].sort((a, b) => a - b);
}

export function projectionZone(target, levels) {
  const sign = levels.direction === 'bearish' ? -1 : 1;
  if (positive(levels.stopSLV) && sign * (target - levels.stopSLV) <= 0) return 'STOP ZONE';
  if (positive(levels.runnerSLV) && sign * (target - levels.runnerSLV) >= 0) return 'RUNNER';
  if (positive(levels.trim2SLV) && sign * (target - levels.trim2SLV) >= 0) return 'TRIM 2';
  if (positive(levels.trim1SLV) && sign * (target - levels.trim1SLV) >= 0) return 'TRIM 1';
  return 'WATCH';
}

// An engine decision for a different contract (or an older secondary
// setup during position management) must never activate the selected plan.
export function planningDecision(selected, recommendation, action, positionActive) {
  const best = recommendation?.recommended;
  const symbol = selected?.streamerSymbol || selected?.symbol;
  if (positionActive || !symbol || symbol !== (best?.streamerSymbol || best?.symbol) || selected.type !== best?.type) return 'WAIT';
  if (recommendation.finalDecision === 'AVOID') return 'AVOID';
  const put = selected.type === 'P';
  if (recommendation.finalDecision !== 'BUY' || !String(action).startsWith(put ? 'ENTER PUT' : 'ENTER CALL')) return 'WAIT';
  return put ? 'ENTER PUT' : recommendation.stage === 'STARTER' ? 'STARTER CALL' : 'ENTER CALL';
}
