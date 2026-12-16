import assert from 'node:assert/strict';
import { calculate, normalizeState } from './server.mjs';
import { estimateOptionAtTarget, expiryItmEstimate, planningDecision, touchEstimate } from './plan-model.mjs';

const call = { type:'C', symbol:'SLV-C', strike:50, iv:0.40, dte:7, mid:1, delta:0.5, gamma:0.2, theta:-0.08, vega:0.02 };
const put = { ...call, type:'P', symbol:'SLV-P', delta:-0.5 };
const expiration = new Date(Date.now() + 7 * 86400000).toISOString().slice(0,10);

// Feed synthetic options through the same planner as the local terminal.
for (const option of [call, put]) {
  const sign = option.type === 'P' ? -1 : 1;
  const state = normalizeState({
    inputs:{slvPrice:50, priorSlvClose:50, vwap:50, atr:1.07, optionType:option.type, optionEntry:2, contracts:2},
    config:{selectedOptionSymbol:option.symbol},
    optionChain:{options:[{...option, expiration, streamerSymbol:option.symbol, bid:0.99, ask:1.01}]}
  });
  const { tradePlan:p, options:projection, bullTrigger, bearTrigger, targetOdds } = calculate(state.inputs, state);
  assert.equal(p.trigger, sign === 1 ? bullTrigger : bearTrigger);
  const ordered = [p.stopSLV, p.trigger, p.trim1SLV, p.trim2SLV, p.runnerSLV];
  assert.ok(ordered.slice(1).every((x,i) => sign * (x - ordered[i]) > 0));
  assert.equal(p.maxLoss, 200, 'the old stored entry must not override the selected mid');
  assert.equal(projection.breakeven, 50 + sign);
  assert.equal(p.pnlTrim2, projection.projection.find(row => row.slv === p.trim2SLV).pnl);
  assert.ok(p.pnlRunner > p.pnlTrim2 && p.pnlTrim2 > p.pnlTrim1 && p.pnlTrim1 > 0);
  assert.equal(projection.projection.find(row => row.slv === p.stopSLV).action, 'STOP ZONE');
  assert.ok(projection.projection.every(row => !row.action.includes('ENTER')));
  assert.ok(targetOdds.every(row => row.probability > 0 && row.probability < 1));
  assert.ok(p.odds > 0 && p.odds < 1);
  assert.equal(p.odds, targetOdds.find(row => row.target === p.trim2SLV).probability);

  const adverse = [0,1,2,3,4,5,6].map(n => estimateOptionAtTarget(option, 50 - sign * n, 50));
  assert.ok(adverse.slice(1).every((price,i) => price <= adverse[i]), 'gamma must not create adverse-move profits');
  assert.equal(estimateOptionAtTarget(option, 50, 50, 0.25, -2), 0.94);
  assert.equal(estimateOptionAtTarget({...option,dte:1}, 50 + sign * 2, 50, 1), 2);
  assert.equal(estimateOptionAtTarget({...option,dte:0}, 50, 50, 1), null);
  assert.equal(estimateOptionAtTarget({...option,delta:-option.delta}, 50, 50), null);
}

assert.equal(touchEstimate(50, put, 50), 1);
assert.ok(touchEstimate(50, put, 49) > touchEstimate(50, put, 48));
assert.ok(touchEstimate(50, call, 51) > touchEstimate(50, call, 52));
assert.ok(expiryItmEstimate(50, put) > 0.5 && expiryItmEstimate(50, put) < 0.55);
assert.equal(expiryItmEstimate(50, put) + expiryItmEstimate(50, call), 1);
assert.equal(expiryItmEstimate(50, {...put,iv:null}), null);
assert.equal(touchEstimate(50, {...call,dte:0}, 51), null);
assert.equal(touchEstimate(50, {...call,iv:null}, 51), null);

const recommendation = {finalDecision:'BUY', recommended:put};
assert.equal(planningDecision(put, recommendation, 'ENTER PUTS', false), 'ENTER PUT');
assert.equal(planningDecision(call, recommendation, 'ENTER PUTS', false), 'WAIT');
assert.equal(planningDecision({...put,symbol:'another put'}, recommendation, 'ENTER PUTS', false), 'WAIT');
assert.equal(planningDecision(put, recommendation, 'WAIT', false), 'WAIT');
assert.equal(planningDecision(put, recommendation, 'ENTER PUTS', true), 'WAIT');
assert.equal(planningDecision(put, {...recommendation,finalDecision:'WAIT'}, 'ENTER PUTS', false), 'WAIT');
console.log('Directional plans, estimates and contract isolation passed');
