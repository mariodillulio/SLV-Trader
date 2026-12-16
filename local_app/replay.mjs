import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {entryEvidence,contractGate,spotMomentum} from './entry-timing.mjs';
import {VERSION, eastern, eventContext, isFresh, starterEvidence, ivContext, paperTick, paperReport} from './entry-context.mjs';
import {closeMinute} from './session.mjs';

function timestamp(raw) {
  if (typeof raw !== 'string' || !/(?:Z|[+-]\d{2}:\d{2})$/.test(raw) || !Number.isFinite(Date.parse(raw))) {
    throw Error('Replay timestamps must be ISO strings with an explicit time zone.');
  }
  return Date.parse(raw);
}

function checkObservations(f, now) {
  const info = f.evidence || {};
  function checkSeries(rows, field, limit, label) {
    let prev = -Infinity;
    for (const row of rows || []) {
      const t = row?.[field];
      if (!Number.isSafeInteger(t) || t <= prev || t > limit) {
        throw Error(label + ' must be chronological, complete and available by the frame time.');
      }
      prev = t;
    }
  }
  checkSeries(info.bars, 'minute', Math.floor(now / 60000) - 1, 'Bars');
  checkSeries(info.silverSamples, 'time', now, 'Silver samples');
  checkSeries(f.ivHistory, 'time', now, 'IV history');
  const checks = [info.tradeAt, info.silver?.timestamp, f.recommended?.greeksAt,
    f.recommended?.quoteAt, f.baseline?.timestamp, f.macro?.timestamp, f.event?.asOf];
  for (const q of Object.values(f.quotes || {})) checks.push(q?.quoteAt, q?.greeksAt);
  if (checks.some(t => t != null && timestamp(t) > now)) throw Error('Future observations are not allowed.');
}

function replayStarter(context, macro, event) {
  const {silver, silverSamples=[], tradeAt, now} = context;
  const ready = context.connected === true && context.marketStatus === 'OPEN' && context.vwapReady === true
    && isFresh(tradeAt, now, 45) && silver?.valid === true && isFresh(silver.timestamp, now, 120);
  const spotMove = spotMomentum(silver, silverSamples, now);
  return starterEvidence({...context, macro, event, ready, spotMove});
}

function candidateForFrame(f, now, quote) {
  const r = f.recommended;
  if (!r?.symbol || !quote || quote.delayed || f.dataQuality?.status === 'BAD' || !String(f.action).startsWith('ENTER')) return null;
  const e = eastern(now);
  if (e.minute < 570 || e.minute >= closeMinute(e.date)) return null;
  const days = (Date.parse(r.expiration + 'T00:00:00Z') - Date.parse(e.date + 'T00:00:00Z')) / 86400000;
  if (days !== r.dte || (r.ask != null && r.ask !== quote.ask)) return null;
  const context = {...f.evidence, now};
  const bearish = ['bearishPutSpread','bearishBreakdown'].includes(context.setupId);
  if (!bearish && !['vwapBounce','bullishCallMomentum'].includes(context.setupId)) return null;
  if (r.type !== (bearish ? 'P' : 'C')) return null;
  if (![r.iv, r.vega, r.delta, r.firstTrimNet].every(Number.isFinite)
    || r.iv <= 0 || r.vega < 0 || Math.abs(r.delta) > 1 || (bearish ? r.delta >= 0 : r.delta <= 0)) return null;
  const opposed = f.macro?.bias === (bearish ? 'tailwind' : 'headwind');
  if (f.event?.blocked || eventContext(now).blocked || (opposed && context.volumeScore < 8)) return null;
  if (ivContext({...r,ask:quote.ask}, f.ivHistory || [], now).blocked) return null;
  // Reconstruct starter readiness only from admissible evidence. Never let a
  // caller-supplied ready flag or move replace live freshness and spot checks.
  const timing = f.starter === true
    ? context.setupId === 'vwapBounce' && replayStarter(context, f.macro, f.event)
    : entryEvidence(context);
  if (!timing || contractGate({now, quote, recommended:r, timing, action:f.action, positionActive:f.positionActive}).decision !== 'BUY') return null;
  return {
    symbol:r.symbol, allowed:true, stage:timing.stage || 'CONFIRMED', setup:context.setupId,
    dte:r.dte, expiration:r.expiration, delta:r.delta, volume:context.volumeScore, score:f.tradeScore, version:VERSION
  };
}

export function replay(input) {
  if (!Array.isArray(input?.frames) || !input.frames.length) throw Error('Expected a nonempty frames array. See README.');
  const fee = input.roundTripFee ?? 1;
  if (!Number.isFinite(fee) || fee < 0) throw Error('Expected a non-negative roundTripFee.');
  const records = [], baseline = [];
  let last = -Infinity, eligible = 0, missing = 0, logged = 0;
  for (const f of input.frames) {
    const now = timestamp(f.timestamp);
    if (now <= last) throw Error('Frames must have strictly increasing timestamps.');
    checkObservations(f, now);
    last = now;
    const quotes = f.quotes || {}, symbol = f.recommended?.symbol, q = quotes[symbol];
    if (symbol && !q) missing++;
    const candidate = candidateForFrame(f, now, q);
    if (candidate) eligible++;
    paperTick(records, candidate, quotes, now, fee);
    // Both comparators use the same entry quote, fee, session and cooldown
    // rules. Only an explicitly logged BUY may create a baseline observation.
    const old = f.baseline;
    const buy = old?.decision === 'BUY' && old.symbol && (!old.timestamp || timestamp(old.timestamp) === now);
    if (buy) logged++;
    paperTick(baseline, buy ? {
      symbol:old.symbol, allowed:true, stage:'BASELINE', setup:old.setup, expiration:old.expiration, version:old.version || 'Logged baseline'
    } : null, quotes, now, fee);
  }
  return {
    version:VERSION, frames:input.frames.length, eligibleFrames:eligible, loggedBaselineBuys:logged, missingCandidateQuotes:missing,
    roundTripFee:fee, v2:paperReport(records,input.frames.length,last), baseline:paperReport(baseline,input.frames.length,last),
    limitations:'Entry filters on recorded evidence only. Upstream scores and baseline decisions must be contemporaneous. Each observation tracks one long option. Results exclude unobserved and zero-bid exits. No order fills or spread execution are simulated.'
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw Error('Usage: npm run replay -- path/to/normalized-frames.json');
  console.log(JSON.stringify(replay(JSON.parse(await readFile(process.argv[2],'utf8'))), null, 2));
}
