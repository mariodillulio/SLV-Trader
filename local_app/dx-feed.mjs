import { eastern, isFresh } from './entry-context.mjs';

// DXLink COMPACT uses the field order agreed in FEED_CONFIG. A tagged
// payload can contain several consecutive records in a single flat array.
export const dxFields = {
  Quote: ['eventType', 'eventSymbol', 'bidPrice', 'askPrice', 'bidSize', 'askSize', 'bidTime', 'askTime'],
  Trade: ['eventType', 'eventSymbol', 'price', 'size', 'dayVolume', 'time', 'dayTurnover', 'extendedTradingHours'],
  Summary: ['eventType', 'eventSymbol', 'dayOpenPrice', 'dayHighPrice', 'dayLowPrice', 'prevDayClosePrice', 'openInterest'],
  Greeks: ['eventType', 'eventSymbol', 'price', 'volatility', 'delta', 'gamma', 'theta', 'rho', 'vega', 'time']
};

export function delayedFeed(token, url) {
  const endpoint = new URL(url);
  return /demo|delayed/i.test(String(token.level || '')) || /delayed|demo/i.test(endpoint.hostname + endpoint.pathname)
    || token.delayed === true || token['is-delayed'] === true;
}

export function* dxEvents(data, fields = dxFields) {
  if (!Array.isArray(data)) return;
  let label;
  for (const item of data) {
    if (typeof item === 'string') { label = item; continue; }
    const type = label ?? (Array.isArray(item) ? item[0] : item?.eventType);
    label = undefined;
    if (typeof type !== 'string' || !Object.hasOwn(dxFields, type)) continue;
    if (!Array.isArray(item)) {
      if (item?.eventType === type && typeof item.eventSymbol === 'string') yield item;
      continue;
    }
    const names = fields?.[type];
    if (!Array.isArray(names) || !names.includes('eventSymbol') || item.length % names.length) continue;
    for (let i = 0; i < item.length; i += names.length) {
      const event = Object.fromEntries(names.map((name, j) => [name, item[i + j]]));
      if (names.includes('eventType') && event.eventType !== type) continue;
      if (typeof event.eventSymbol === 'string' && event.eventSymbol) yield { ...event, eventType: type };
    }
  }
}

function numeric(raw) {
  if (typeof raw === 'string' && raw.trim()) raw = Number(raw);
  return Number.isFinite(raw) ? raw : null;
}

// dxFeed reports Unix milliseconds. Reject invalid timestamps instead of
// making an old snapshot look fresh on connection or on receipt of a Greek.
function providerTime(raw, now) {
  const time = numeric(raw);
  return time > 0 && time <= now + 5000 ? time : null;
}
const iso = time => time === null ? null : new Date(time).toISOString();

export function dxUpdate(event, now) {
  if (event.eventType === 'Quote') {
    const bid = numeric(event.bidPrice), ask = numeric(event.askPrice);
    const bidSize = numeric(event.bidSize), askSize = numeric(event.askSize);
    const bidTime = providerTime(event.bidTime, now), askTime = providerTime(event.askTime, now);
    // An explicit zero bid is a paper mark only. Missing or malformed bids
    // never become zero, and the entry gate separately requires a positive bid.
    const valid = bid !== null && bid >= 0 && ask > 0 && ask >= bid && askSize > 0 &&
      (bid === 0 || bidSize > 0) && bidTime && askTime;
    return { bid, ask, bidSize, askSize, quoteAt: valid ? iso(Math.min(bidTime, askTime)) : null,
      lastQuoteChange: bidTime && askTime ? Math.max(bidTime, askTime) : null };
  }
  if (event.eventType === 'Trade') {
    const last = numeric(event.price), lastSize = numeric(event.size), volume = numeric(event.dayVolume);
    const valid = last > 0 && (event.eventSymbol !== 'SLV' || (volume > 0 &&
      !/^(true|1)$/i.test(String(event.extendedTradingHours))));
    return { last, lastSize, volume, dayTurnover: numeric(event.dayTurnover),
      tradeAt: valid ? iso(providerTime(event.time, now)) : null };
  }
  if (event.eventType === 'Summary') {
    return { summaryAt: iso(now), open: numeric(event.dayOpenPrice), high: numeric(event.dayHighPrice),
      low: numeric(event.dayLowPrice), prevClose: numeric(event.prevDayClosePrice), openInterest: numeric(event.openInterest) };
  }
  if (event.eventType === 'Greeks') {
    const iv = numeric(event.volatility), delta = numeric(event.delta), gamma = numeric(event.gamma);
    const theta = numeric(event.theta), vega = numeric(event.vega);
    const valid = iv > 0 && [delta, gamma, theta, vega].every(Number.isFinite) && Math.abs(delta) <= 1 && gamma >= 0 && vega >= 0;
    return { greeksAt: valid ? iso(providerTime(event.time, now)) : null, greeksPrice: numeric(event.price),
      iv: iv > 3 ? iv / 100 : iv, delta, gamma, theta, vega, rho: numeric(event.rho) };
  }
}

// Only call in regular trading hours. Anchor bars to exchange minutes,
// including a final tick that arrives just after the minute boundary.
export function slvSession(session, quote, now) {
  if (!isFresh(quote.tradeAt, now, 45) || !(quote.last > 0 && quote.volume > 0)) return session;
  const time = Date.parse(quote.tradeAt), minute = Math.floor(time / 60000);
  const { date, minute: minutes } = eastern(time);
  if (minute > Math.floor(now / 60000) || minutes < 570 || minutes >= 960) return session;
  if (session.date !== date) {
    session = { date, firstMinute: minutes, bars: [], slvVwapDollars: 0, slvVwapShares: 0,
      slvOpeningRangeHigh: null, slvOpeningRangeLow: null };
  }
  if (time < session.lastTime || quote.volume <= session.lastVolume) return session;
  const bar = session.bars.at(-1), price = quote.last;
  if (bar && minute - bar.minute > 3) session.firstMinute = null;

  // Trade is a conflated snapshot. Use differences in cumulative totals to
  // capture unseen prints, excluding volume before we began tracking RTH.
  const initialShares = quote.lastSize > 0 && quote.lastSize <= quote.volume ? quote.lastSize : 0;
  const shares = session.lastVolume ? quote.volume - session.lastVolume : initialShares;
  if (shares > 0) {
    const dollars = quote.dayTurnover > 0 && session.lastTurnover > 0 ? quote.dayTurnover - session.lastTurnover : null;
    session.slvVwapDollars += dollars > 0 ? dollars : shares * price;
    session.slvVwapShares += shares;
  }
  session.lastTime = time;
  session.lastVolume = quote.volume;
  session.lastTurnover = quote.dayTurnover;
  if (bar?.minute === minute) {
    bar.close = price;
    bar.high = Math.max(bar.high, price);
    bar.low = Math.min(bar.low, price);
    bar.volume += shares;
  } else {
    session.bars.push({ minute, open: price, high: price, low: price, close: price, volume: shares });
    if (session.bars.length > 30) session.bars.shift();
  }
  if (minutes < 585) {
    session.slvOpeningRangeHigh = Math.max(session.slvOpeningRangeHigh ?? price, price);
    session.slvOpeningRangeLow = Math.min(session.slvOpeningRangeLow ?? price, price);
  }
  return session;
}
