import {closeMinute} from './session.mjs';
// V2: conservative context checks and observable paper outcomes. No order routing.
export const VERSION = '2.3.0';
export function isFresh(t, now, sec=60) {
  const age=(now-Date.parse(t||''))/1000;
  return Number.isFinite(age)&&age>=-5&&age<=sec;
}
export function macroContext(symbols={}, mapping={}, now=Date.now()) {
  const rows=Object.entries(mapping).map(([name,symbol])=>{
    const q=symbols[symbol]||{};
    const price=isFresh(q.quoteAt,now,120)&&q.bid>0&&q.ask>=q.bid?(q.bid+q.ask)/2:isFresh(q.tradeAt,now,120)?q.last:null;
    const change=Number.isFinite(price)&&q.prevClose>0&&isFresh(q.summaryAt,now,86400)?price/q.prevClose-1:null;
    return {name,symbol,price:Number.isFinite(price)?price:null,change, direction:change===null?'unavailable':Math.abs(change)<0.0002?'flat':change>0?'up':'down'};
  });
  const core=rows.filter(r=>['DXY','10Y'].includes(r.name));
  const oil=rows.filter(r=>['WTI','Brent'].includes(r.name));
  const complete=core.length===2&&core.every(r=>r.change!==null)&&oil.some(r=>r.change!==null);
  // Oil's direction is context, not a fixed silver predictor.
  const bias=complete?(core.every(r=>r.direction==='down')?'tailwind':core.every(r=>r.direction==='up')?'headwind':'mixed'):'unknown';
  return {rows,complete,bias,reason:'Dollar and yield direction drive the bias; oil is shown separately as inflation/growth context.'};
}
const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
export function eastern(now) {
  const p=Object.fromEntries(fmt.formatToParts(new Date(now)).map(x=>[x.type,x.value]));
  return {date:p.year+'-'+p.month+'-'+p.day,minute:+p.hour*60 + +p.minute};
}
export function easternEpoch(date,minute) {
  const guess=Date.parse(date+'T00:00:00Z')+minute*60000;
  for (const offset of [4,5]) {const t=guess+offset*3600000;const e=eastern(t);if(e.date===date&&e.minute===minute)return t;}
  return NaN;
}
export function parseCalendar(ics) {
  const result=[];
  for(const block of ics.replace(/\r?\n[ \t]/g,'').split('BEGIN:VEVENT').slice(1)){
    if(!block.includes('END:VEVENT')||/STATUS:CANCELLED/i.test(block))continue;
    const title=block.match(/^SUMMARY(?:;[^:\r\n]+)?:([^\r\n]+)/m)?.[1];
    const dt=block.match(/^DTSTART([^:\r\n]*):(\d{8})T(\d{4})\d{2}(Z?)/m);
    if(!title||!dt||!/(employment situation|consumer price index|producer price index|job openings|personal income and outlays|gross domestic product|retail sales|jobless claims|purchasing managers|PMI|ISM|FOMC|Federal Reserve|ADP)/i.test(title))continue;
    const date=dt[2].replace(/(\d{4})(\d{2})(\d{2})/,'$1-$2-$3');
    const minute=+dt[3].slice(0,2)*60 + +dt[3].slice(2);
    const time=dt[4]==='Z'?Date.parse(date+'T'+dt[3].slice(0,2)+':'+dt[3].slice(2)+':00Z'):(!dt[1]||/America\/New_York|US\/Eastern/i.test(dt[1]))?easternEpoch(date,minute):NaN;
    if(Number.isFinite(time))result.push({time,title});
  }
  return result;
}
export const calendarFeeds=['https://www.bls.gov/schedule/news_release/bls.ics','https://www.bea.gov/news/schedule/ics/online-calendar-subscription.ics'];
export async function refreshCalendar(cache={}, now=Date.now(), fetchImpl=fetch) {
  if(now<(cache.next||0))return cache;
  const previous=cache.feeds||{};
  const feeds={...previous};
  await Promise.all(calendarFeeds.map(async url=>{
    try {
      const response=await fetchImpl(url,{signal:AbortSignal.timeout(5000),headers:{'user-agent':'SLV-Trader/2.3 economic calendar'}});
      if(!response.ok)throw Error('HTTP '+response.status);
      const events=parseCalendar(await response.text());
      if(!events.some(e=>e.time>=now-86400000))throw Error('No current or future covered events');
      feeds[url]={events,updated:now,error:null};
    }catch(e){feeds[url]={...previous[url],error:String(e.message)};}
  }));
  return {feeds,next:now+3600000};
}
export function eventContext(now,cache={},manual=[]) {
  const e=eastern(now);
  // Federal Reserve revised calendar https://www.federalreserve.gov/newsevents/pressreleases/monetary20261112a.htm
  const fedDates=['2026-01-28','2026-03-18','2026-04-29','2026-06-17','2026-07-29','2026-09-16','2026-10-28','2026-12-09','2027-01-27','2027-03-17','2027-04-28','2027-06-09','2027-07-28','2027-09-15','2027-11-17','2028-01-26'];
  const fed=fedDates.map(d=>({time:easternEpoch(d,840),title:'Scheduled FOMC decision (verify changes)',after:45}));
  const known=[...Object.values(cache.feeds||{}).flatMap(f=>f.events||[]),...fed,...manual.map(x=>({time:Date.parse(x.timestamp),title:String(x.title||'Manual economic event'),after:30}))].filter(x=>Number.isFinite(x.time));
  const active=known.find(x=>now>=x.time-10*60000&&now<=x.time+(x.after||15)*60000);
  // Conservative daily guard, not an assertion that an event is scheduled.
  const routine=[510,585,600,840].find(m=>e.minute>=m-3&&e.minute<=m+5);
  const available=calendarFeeds.every(url=>cache.feeds?.[url]?.updated&&now-cache.feeds[url].updated<86400000);
  return {blocked:!!active||routine!==undefined,reason:active?.title||(routine!==undefined?'Precautionary scheduled-release time window (not a confirmed event)':'No known active event window'),calendarStatus:available?'BLS/BEA current':'Calendar coverage incomplete',next:known.filter(x=>x.time>now).sort((a,b)=>a.time-b.time)[0]||null};
}
export function ivContext(option={}, history=[], now=Date.now()) {
  const iv=option.iv;
  const base=history.find(x=>x.time>=now-15*60000&&x.time<=now-60000&&Number.isFinite(x.iv));
  const change=Number.isFinite(iv)&&base?iv-base.iv:null;
  const vega=option.vega, ask=option.ask;
  const crush=Number.isFinite(iv)&&Number.isFinite(vega)&&ask>0?Math.abs(vega)*Math.min(iv*100,5)/ask:null;
  return {iv:Number.isFinite(iv)?iv:null,change,crush,regime:change===null?'unknown':change>=0.04?'expanding':change<=-0.04?'contracting':'stable',blocked:(change!==null&&change>=0.06)||(crush!==null&&crush>0.25)};
}
export function starterEvidence({now,bars=[],price,vwap,atr,spotMove,volumeScore,macro,event,ready}) {
  if(!ready||event?.blocked||macro?.bias!=='tailwind'||!Number.isFinite(spotMove)||spotMove<0.0005||!Number.isFinite(volumeScore)||volumeScore<6||volumeScore>10||![price,vwap,atr].every(Number.isFinite)||atr<=0)return null;
  const m=Math.floor(now/60000),b=bars.filter(x=>x.minute<m&&x.minute>=m-8);
  if(b.length<5||b.some(x=>![x.low,x.high,x.close].every(v=>Number.isFinite(v)&&v>0)||x.low>x.close||x.high<x.close)||b.at(-1).minute!==m-1||b.some((x,i)=>i&&x.minute!==b[i-1].minute+1))return null;
  const a=b.at(-3),r=b.at(-2),h=b.at(-1),peak=Math.max(...b.slice(0,-2).map(x=>x.high));
  if(peak-a.low<atr*0.55||a.low>=r.low||h.low<r.low||h.close<=r.high||price<h.close||price>h.close+atr*0.12||price>=vwap||price<a.low+atr*0.12||price-a.low>atr*0.5)return null;
  return {score:76,label:'ENTER',direction:1,stage:'STARTER',fraction:0.25,stop:a.low,reason:'Washout, higher lows and reclaim of local resistance; silver and macro confirm. Starter only.'};
}
const MINUTE = 60000;
const dollars = value => (value < 0 ? '-$' : '$') + Math.abs(value).toFixed(2);
const horizons = [['p30','30m'], ['p60','60m'], ['eod','Entry near close'], ['expiry','Expiry near close']];

// A fresh, explicit zero bid is observable, but supplies no executable exit.
function paperQuoteTime(q, now) {
  const t = Date.parse(q?.quoteAt || '');
  if (!(t <= now && t >= now - 45000) || !Number.isFinite(q?.bid) || !Number.isFinite(q.ask)
    || q.ask <= 0 || q.bid < 0 || q.bid > q.ask || q.delayed === true) return NaN;
  if ((q.askSize != null && !(q.askSize > 0)) || (q.bid > 0 && q.bidSize != null && !(q.bidSize > 0))) return NaN;
  return t;
}

export function paperTick(records=[], candidate, quotes={}, now=Date.now(), fee=1) {
  let changed = false;
  const e = eastern(now), close = closeMinute(e.date);
  const inSession = e.minute >= 570 && e.minute < close;
  const openAt = (Math.floor(now / MINUTE) - e.minute + 570) * MINUTE;
  const closeAt = openAt + (close - 570) * MINUTE;
  for (const r of records) {
    if (r.closed) continue;
    const end = r.expiration || r.date;
    if (!Number.isFinite(r.time) || !r.date || e.date > end || (e.date === end && e.minute >= close)) {
      r.closed = true;
      changed = true;
      continue;
    }
    if (!inSession || (e.date !== r.date && e.date !== r.expiration)) continue;
    const q = quotes[r.symbol], at = paperQuoteTime(q, now);
    if (!(at > r.time && at >= openAt)) continue;
    const pnl = Math.round(((q.bid - r.ask) * 100 - (r.fee ?? fee)) * 100) / 100;
    if (!Number.isFinite(pnl)) continue;

    // Fix each reading at the first observed quote in its window, including a
    // no-bid quote. Never substitute a later, more favorable mark.
    function capture(key, due) {
      if (Number.isFinite(r[key]) || r.noBid?.[key] || at < due) return;
      if (q.bid === 0) (r.noBid ??= {})[key] = true;
      else r[key] = pnl;
      (r.observedAt ??= {})[key] = at;
      (r.observedBid ??= {})[key] = q.bid;
      changed = true;
    }
    if (e.date === r.date) {
      if (q.bid > 0) {
        if (r.best == null || pnl > r.best) { r.best = pnl; changed = true; }
        if (r.worst == null || pnl < r.worst) { r.worst = pnl; changed = true; }
      }
      for (const [key, mins] of [['p30',30], ['p60',60]]) {
        const due = r.time + mins * MINUTE;
        if (now <= due + 2 * MINUTE) capture(key, due);
      }
      capture('eod', closeAt - 5 * MINUTE);
    }
    if (e.date === r.expiration) capture('expiry', closeAt - 5 * MINUTE);
  }

  if (candidate?.allowed !== true || typeof candidate.symbol !== 'string' || !candidate.symbol.trim() || !inSession || !Number.isFinite(fee) || fee < 0) return changed;
  const {symbol, stage, setup, dte, expiration, delta, volume, score, stopSLV, version=VERSION} = candidate;
  const q = candidate.quote ?? quotes[symbol];
  const at = paperQuoteTime(q, now);
  if (!(at >= openAt && q.bid > 0) || (expiration && expiration < e.date)) return changed;
  // This is a single-underlying terminal. Switching contracts or stages within
  // one 30-minute opportunity must not inflate either comparison sample.
  if (records.some(r => r.version === version && now - r.time < 30 * MINUTE)) return changed;
  records.push({
    symbol, stage, setup, dte, expiration, delta, volume, score, stopSLV, version,
    ask:q.ask, bid:q.bid, quoteAt:q.quoteAt, time:now, date:e.date, closeAt, fee,
    planContracts:Number.isSafeInteger(candidate.planContracts) && candidate.planContracts > 0 ? candidate.planContracts : null,
    entryReason:typeof candidate.entryReason === 'string' ? candidate.entryReason.slice(0,350) : null,
    selectedSymbol:typeof candidate.selectedSymbol === 'string' ? candidate.selectedSymbol.slice(0,64) : null,
    p30:null, p60:null, eod:null, expiry:null, best:null, worst:null, closed:false
  });
  return true;
}

function horizonStats(rows, key, now, e) {
  let pending = 0, unavailable = 0, noBid = 0, missing = 0;
  const values = [];
  for (const r of rows) {
    if (Number.isFinite(r[key])) { values.push(r[key]); continue; }
    if (r.noBid?.[key]) { noBid++; continue; }
    if (key === 'p30' || key === 'p60') {
      const due = r.time + (key === 'p30' ? 30 : 60) * MINUTE;
      if (due >= r.closeAt) { unavailable++; continue; }
      if (now <= due + 2 * MINUTE && now < r.closeAt) { pending++; continue; }
    } else {
      const date = key === 'expiry' ? r.expiration : r.date;
      if (!date) { unavailable++; continue; }
      if (e.date < date || (e.date === date && e.minute < closeMinute(date))) { pending++; continue; }
    }
    missing++;
  }
  const wins = values.filter(x => x > 0), losses = values.filter(x => x < 0);
  const avg = a => a.length ? Number((a.reduce((sum,x) => sum + x, 0) / a.length).toFixed(2)) : null;
  const n = values.length, due = n + missing + noBid;
  const pct = (count, total) => Number((100 * count / total).toFixed(1));
  const stats = {
    entries:rows.length, due, n, wins:wins.length, losses:losses.length, flat:n - wins.length - losses.length,
    winPct:n ? pct(wins.length, n) : null, avgNet:avg(values), avgWin:avg(wins), avgLoss:avg(losses),
    pending, unavailable, noBid, missing
  };
  const parts = ['n=' + n + '/' + due + ' due'];
  if (n) {
    parts.push('win ' + stats.winPct + '% (' + wins.length + '/' + n + ')', 'avg net ' + dollars(stats.avgNet));
    if (wins.length) parts.push('avg win ' + dollars(stats.avgWin));
    if (losses.length) parts.push('avg loss ' + dollars(stats.avgLoss));
  }
  if (noBid) parts.push(noBid + ' no bid');
  if (missing) parts.push(missing + ' missing');
  if (n && n < due) parts.push('wins across all due ' + pct(wins.length,due) + '–' + pct(wins.length + due - n,due) + '%');
  if (pending) parts.push(pending + ' pending');
  if (unavailable) parts.push(unavailable + ' N/A');
  return {status:parts.join(' · '), stats};
}

export function paperReport(records=[], snapshotCount=0, now=Date.now()) {
  const e = eastern(now), groups = new Map(), reports = [], breakdowns = [], priorCloses = new Map();
  for (const r of records) {
    const version = r.version || 'Unversioned';
    if (!groups.has(version)) groups.set(version, []);
    // Earlier persisted entries lacked closeAt. Recover the session
    // boundary only, never synthesize an option price.
    if (!Number.isFinite(r.closeAt) && closeMinute(r.date)) {
      if (!priorCloses.has(r.date)) priorCloses.set(r.date, easternEpoch(r.date, closeMinute(r.date)));
      groups.get(version).push({...r, closeAt:priorCloses.get(r.date)});
    } else groups.get(version).push(r);
  }
  for (const [version, rows] of [...groups].reverse()) {
    for (const [key, title] of horizons) {
      reports.push({label:version + ' · ' + title, ...horizonStats(rows, key, now, e)});
    }
    const observed = rows.filter(r => Number.isFinite(r.best) && Number.isFinite(r.worst));
    if (observed.length) {
      const mean = field => dollars(observed.reduce((sum,r) => sum + r[field],0) / observed.length);
      reports.push({label:version + ' · Entry day', status:'n=' + observed.length + ' · avg observed low ' + mean('worst') + ' · avg observed high ' + mean('best')});
    }
    // Keep diagnostics in the JSON report. Show setup and stage splits
    // on the dashboard using a consistent 30-minute horizon.
    for (const field of ['setup','stage','dte','delta','volume','score']) {
      const buckets = new Map();
      for (const r of rows) {
        let name = r[field];
        if (field === 'delta' && Number.isFinite(name)) name = Math.floor(Math.abs(name)*10)/10;
        if (field === 'score' && Number.isFinite(name)) name = Math.floor(name/10)*10;
        if (name == null) continue;
        if (!buckets.has(name)) buckets.set(name,[]);
        buckets.get(name).push(r);
      }
      for (const [name, bucket] of buckets) {
        const metric = horizonStats(bucket, 'p30', now, e);
        breakdowns.push({version, field, name, p30:metric.stats});
        if (buckets.size > 1 && (field === 'setup' || field === 'stage')) {
          reports.push({label:version + ' · 30m · ' + name, ...metric});
        }
      }
    }
  }
  reports.push({label:'Method', status:'Each sample tracks one contract from the ask to the first observed bid, less fees. Only positive results count as wins. The range shows how missing and zero bids could affect the rate. Close readings use the last five minutes. Signals may be correlated.'});
  return {snapshotCount, paperCount:records.length, reports, breakdowns};
}
