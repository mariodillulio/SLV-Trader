import {createHash, randomUUID} from 'node:crypto';
import {eastern} from './entry-context.mjs';
import {legacyLedger,fillKey} from './journal-legacy.mjs';

// Separate ledgers. Neither manual entries nor imported fills are an input to
// the signal engine. Existing V2 data belongs to its original namespace.
export class JournalError extends Error {}
const fail = message => { throw new JournalError(message); };
const hash = text => createHash('sha256').update(text).digest('hex').slice(0,32);
const cash = n => Math.round(n * 100) / 100;
const average = (total, qty) => qty ? Number((total / qty).toFixed(6)) : null;
const validQty = n => Number.isSafeInteger(n) && n > 0;
const missing = value => value == null || (typeof value === 'string' && !value.trim());
const decimal = value => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || !/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value.trim())) return null;
  return Number.isFinite(Number(value)) ? Number(value) : null;
};
const text = (value,max) => {
  if (value == null) return '';
  if (typeof value !== 'string' || value.trim().length > max) fail('Invalid text field or maximum length exceeded.');
  return value.trim();
};
function ledger(state) {
  const data = state.astraJournal ?? {version:1,manual:[],broker:[],briefs:[]};
  if (data.version !== 1 || ![data.manual,data.broker,data.briefs].every(Array.isArray))
    fail('This journal version is not supported. Its contents have been left unchanged.');
  return data;
}

function recordedAt(timestamp, now) {
  if (!timestamp) return new Date(now).toISOString();
  if (typeof timestamp !== 'string' || !/(Z|[+-]\d\d:\d\d)$/.test(timestamp) ||
    !Number.isFinite(Date.parse(timestamp)) || Date.parse(timestamp) > now + 5000)
    fail('Supply a valid event time with a time zone, no later than now.');
  return new Date(timestamp).toISOString();
}
const key = row => [row.scope || row.source, row.type, row.contract.toUpperCase().replace(/\s+/g,'')].join('|');
const eventFields = ['id','tradeId','source','timestamp','action','contract','type','qty','price','fees','strategy','reason','grade','realizedPnl','status'];
const project = row => Object.fromEntries(eventFields.map(name => {
  const value = row[name];
  return [name, typeof value === 'string' || Number.isFinite(value) ? value : null];
}));

// Recompute from the append-only events. Each close reduces the remaining
// cost basis at the then-current weighted average, even after a later add.
function summarize(data, legacy = []) {
  const active = new Map(), trades = new Map(legacy.map(t => [t.id,{...t,notes:[...t.notes]}]));
  const timeline = [], fills = [], scaleOuts = [];
  const rows = [...data.manual, ...data.broker].sort((a,b) => Date.parse(a.timestamp)-Date.parse(b.timestamp));
  const excluded = new Set(data.broker.filter(row => row.exclusion).map(key));
  const notes = [];
  for (const raw of rows) {
    const row = project(raw);
    timeline.push(row);
    if (row.action === 'NOTE') { notes.push(row); continue; }
    const k = key(raw);
    if (row.qty != null) fills.push(row);
    if (excluded.has(k)) {
      row.status = raw.exclusion || 'Review related legs or corrections';
      continue;
    }
    let t = active.get(k);
    const opening = row.action === 'START' || row.action === 'BUY_FILL';
    if (!t && opening) {
      t = {id:row.id, source:row.source, contract:row.contract, type:row.type, strategy:row.strategy, reason:row.reason,
        status:'Planned', qty:0, remaining:0, entryTime:null, exitTime:null, avgEntry:null, avgExit:null,
        fees:0, grossPnl:null, netPnl:null, grade:null, notes:[], bought:0, sold:0, basis:0};
      active.set(k,t);
      trades.set(t.id,t);
    }
    if (!t || (!opening && row.qty > t.remaining)) {
      row.status = 'Unmatched close';
      if (t) { t.status = 'Review unmatched close'; active.delete(k); }
      continue;
    }
    row.tradeId = t.id;
    t.strategy ||= row.strategy;
    t.reason ||= row.reason;
    if (!row.qty) { row.status = 'Planned'; continue; }
    t.fees = t.fees == null || row.fees == null ? null : t.fees + row.fees;
    if (opening) {
      t.entryTime ||= row.timestamp;
      t.bought += row.qty * row.price;
      t.basis += row.qty * row.price;
      t.qty += row.qty;
      t.remaining += row.qty;
      t.avgEntry = average(t.bought,t.qty);
      row.status = t.status = 'Open';
    } else {
      const cost = t.basis * row.qty / t.remaining;
      t.basis -= cost;
      t.remaining -= row.qty;
      t.sold += row.qty * row.price;
      t.avgExit = average(t.sold,t.qty-t.remaining);
      row.realizedPnl = cash((row.price * row.qty - cost) * 100);
      t.grossPnl = cash((t.sold - t.bought + t.basis) * 100);
      if (t.remaining) {
        row.action = 'SCALE_OUT';
        row.status = t.status = 'Partial';
        scaleOuts.push(row);
      } else {
        row.action = 'CLOSE';
        row.status = t.status = 'Closed';
        t.exitTime = row.timestamp;
        t.netPnl = t.fees == null ? null : cash(t.grossPnl - t.fees);
        active.delete(k);
      }
    }
  }
  for (const note of notes) {
    const t = trades.get(note.tradeId);
    if (!t) continue;
    t.notes.push({timestamp:note.timestamp, reason:note.reason, grade:note.grade});
    if (note.grade) t.grade = note.grade;
  }
  const projects = [...trades.values()].map(({bought,sold,basis,...t}) => ({
    ...t, remainingBasis:t.remaining ? basis : null, fees:t.fees == null ? null : cash(t.fees)
  }));
  return {
    timeline:timeline.reverse(), fills:fills.reverse(), scaleOuts:scaleOuts.reverse(),
    openTrades:projects.filter(t => t.status !== 'Closed').reverse(),
    completedTrades:projects.filter(t => t.status === 'Closed').sort((a,b) => Date.parse(b.exitTime)-Date.parse(a.exitTime)),
    syncedAt:data.syncedAt || null,
    savedBriefs:data.briefs.slice().reverse().map(({id,type,generatedAt,title,text})=>({id,type,generatedAt,title,text}))
  };
}

export function journalView(state, legacy=legacyLedger([state])) {
  const data=ledger(state);
  const broker=data.broker.filter(r=>!legacy.matched.has(r.fillKey) && !legacy.matched.has(r.v2FillKey));
  const report=summarize({...data,broker},legacy.trades);
  report.savedBriefs.push(...legacy.briefs);
  report.savedBriefs.sort((a,b)=>Date.parse(b.generatedAt)-Date.parse(a.generatedAt));
  const recent=(a,b)=>Date.parse(b.timestamp)-Date.parse(a.timestamp);
  for (const key of ['timeline','fills','scaleOuts']) report[key]=[...report[key],...legacy[key]].sort(recent);
  const notice = ['Manual entries and Tastytrade fills are separate. Realized P/L on each sale is gross. Completed net P/L requires recorded fees on all fills.'];
  if (report.syncedAt) notice.push('Sync reads 90 days of SLV option trades. Multi-leg, short, corrected and unmatched fills require review. Assignments and expiration events are excluded.');
  if (legacy.trades.length) notice.push(legacy.trades.length+' legacy V2 trades. Reported P/L is unverified for fees. Matching broker transaction IDs are shown once.');
  else if (state.tradeHistory?.completedTrades?.length || state.journal?.completedTrades?.length)
    notice.push('Earlier journal data is preserved separately. Its format has not been imported.');
  if (legacy.warnings?.length) notice.push(...legacy.warnings);
  report.notice = notice.join(' ');
  return report;
}

export function saveJournalEvent(state, body, now=Date.now(), legacy) {
  const data = ledger(state);
  // Check retries before matching open trades. A completed close must stay
  // retryable even when the original response was lost or the app restarted.
  const clientRequestId = body?.clientRequestId;
  let requestHash;
  if (clientRequestId !== undefined) {
    if (typeof clientRequestId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(clientRequestId))
      fail('Invalid journal request ID.');
    requestHash = hash(JSON.stringify(Object.keys(body).sort().map(name => [name,body[name]])));
    const saved = data.manual.find(row => row.clientRequestId === clientRequestId);
    if (saved) {
      if (saved.requestHash !== requestHash) fail('This request ID already belongs to a different journal event.');
      return false;
    }
  }
  const action = body?.action;
  if (!['START','BUY_FILL','SCALE_OUT','CLOSE','NOTE'].includes(action)) fail('Choose a valid journal action.');
  const timestamp = recordedAt(body.timestamp,now);
  const row = {
    id:randomUUID(), clientRequestId, requestHash, source:'Manual', timestamp, action, contract:text(body.contract,120).toUpperCase(),
    type:text(body.type,20), reason:text(body.reason,2000), strategy:text(body.strategy,150), grade:text(body.grade,40)
  };
  const history = journalView(state,legacy);
  const target = body.tradeId ? [...history.openTrades,...history.completedTrades].find(t=>t.id===body.tradeId) : null;
  if (body.tradeId && !target) fail('Trade no longer available. Refresh history and select it again.');
  if (action === 'NOTE') {
    if (!row.reason && !row.grade) fail('Add a note or your grade.');
    if (target) { row.tradeId=target.id; row.contract=target.contract; row.type=target.type; }
    else row.tradeId = history.openTrades.find(t=>key(t)===key(row))?.id || null;
    row.status = 'Note';
  } else {
    if (target && (target.source!=='Manual' || target.status==='Closed')) fail('Only open manual trades accept additional fills.');
    if (!row.contract || !['CALL','PUT','PUT_SPREAD'].includes(row.type)) fail('Select CALL, PUT or PUT_SPREAD and identify the contract.');
    const open = history.openTrades.find(t=>key(t)===key(row));
    if (target && target.id !== open?.id) fail('Selected trade and contract do not match.');
    if (action==='START' && open) fail('This contract is already open. Use Buy Fill to add.');
    if (data.manual.some(r=>r.action !== 'NOTE' && key(r)===key(row) && r.timestamp>timestamp))
      fail('Enter fills in chronological order for this contract.');
    if (action!=='START' || !missing(body.qty) || !missing(body.price)) {
      const selling = action==='CLOSE' || action==='SCALE_OUT';
      row.qty = action==='CLOSE' && missing(body.qty) ? open?.remaining : decimal(body.qty);
      row.price = decimal(body.price);
      row.fees = missing(body.fees) ? null : decimal(body.fees);
      if (!validQty(row.qty)) fail('Enter a positive whole number of contracts.');
      if (![row.qty*row.price*10000,(row.fees||0)*100].every(v=>Math.abs(v)<=Number.MAX_SAFE_INTEGER))
        fail('Quantity, premium or fees are outside the supported range.');
      if (row.price===null || row.price<0 || (!selling && !row.price)) fail('Enter a valid per-share premium. Use the net debit or credit for a put spread.');
      if (!missing(body.fees) && (row.fees==null || row.fees<0)) fail('Fees must be a nonnegative dollar amount.');
      if (selling && !open?.remaining) fail('Record the opening fill for this manual contract first.');
      if (action==='SCALE_OUT' && row.qty>=open.remaining) fail('A scale out must leave contracts open. Use Close for the last sale.');
      if (action==='CLOSE' && row.qty!==open.remaining) fail('Close must sell the entire remaining quantity.');
    }
  }
  state.astraJournal = {...data,manual:[...data.manual,row]};
  return true;
}
export function saveBrief(state, body, now=Date.now()) {
  const data = ledger(state);
  const brief = {id:randomUUID(), type:text(body?.type,60), title:text(body?.title,240),
    generatedAt:recordedAt(body?.generatedAt,now), text:text(body?.text,30000)};
  if (!brief.title || !brief.text) fail('Generate a brief before saving.');
  if (!data.briefs.some(b=>b.generatedAt===brief.generatedAt && b.text===brief.text))
    state.astraJournal = {...data,briefs:[...data.briefs,brief]};
}

// https://developer.tastytrade.com/openapi/transactions.json
// Fetch each complete page before changing saved journal state.
export async function downloadFills(get, account, now=Date.now()) {
  if (!account) fail('Connect the Tastytrade account before syncing.');
  const params = new URLSearchParams({'underlying-symbol':'SLV','instrument-type':'Equity Option',type:'Trade',
    'start-date':eastern(now-89*86400000).date,'end-date':eastern(now).date,sort:'Asc','per-page':'250'});
  const results = [];
  for (let page=0;page<200;page++) {
    params.set('page-offset',String(page));
    const response = await get('/accounts/'+encodeURIComponent(account)+'/transactions?'+params);
    const batch=response?.data?.items, paging=response?.pagination;
    if (!Array.isArray(batch) || (paging?.['page-offset']!=null && paging['page-offset']!==page))
      fail('Unexpected transaction response. Broker fills were not changed.');
    results.push(...batch);
    if (Number.isInteger(paging?.['total-pages']) ? page+1>=paging['total-pages'] : batch.length<250) return results;
    if (!batch.length) break;
  }
  fail('Transaction history was incomplete. Broker fills were not changed.');
}

const accountScope = account => hash('Tastytrade:'+account);
export function mergeFills(state, rows, account, now=Date.now()) {
  const data = ledger(state), scope=accountScope(account);
  const records = new Map(data.broker.map(row=>[row.id,row]));
  const before = records.size;
  let skipped=0;
  for (const item of rows) {
    const contract=String(item.symbol||'').trim().replace(/\s+/g,' ').toUpperCase();
    const match=/^SLV\s*\d{6}([CP])\d{8}$/.exec(contract);
    if (item['transaction-type']!=='Trade' || item['instrument-type']!=='Equity Option' ||
      (item['underlying-symbol'] && item['underlying-symbol']!=='SLV') || !match ||
      (item.currency && item.currency!=='USD')) { skipped++; continue; }
    const qty=decimal(item.quantity), price=decimal(item.price), time=Date.parse(item['executed-at']);
    if (item.id == null || !validQty(qty) || price==null || price<0 || !Number.isFinite(time) || time>now+5000) {
      fail('An SLV broker fill was incomplete. No changes made.');
    }
    const action=item.action==='Buy to Open'?'BUY_FILL':item.action==='Sell to Close'?'CLOSE':null;
    const id=hash(scope+':'+item.id), gross=decimal(item.value), net=decimal(item['net-value']);
    const signedNet = item['net-value-effect']==='Credit' ? net : item['net-value-effect']==='Debit' ? -net : 0;
    const effect = action==='BUY_FILL' ? 'Debit' : 'Credit';
    const unsupported = item['reverses-id']!=null ? 'Correction requires review' :
      item['leg-count']>1 ? 'Multi-leg fill' : !action ? 'Short or unsupported fill' :
      gross==null || Math.abs(gross-price*qty*100)>.011 || item['value-effect']!==effect ? 'Review cash value' : null;
    const fees = unsupported || net==null || item['is-estimated-fee'] ||
      !['Debit','Credit'].includes(item['net-value-effect']) ? null : cash((effect==='Credit'?gross:-gross)-signedNet);
    // V2 stored a 24-hex prefix of SHA-256(transaction ID) as rawId.
    const v2FillKey=fillKey(hash(String(item.id)).slice(0,24),contract);
    records.set(id,{id,scope,fillKey:fillKey(item.id,contract),v2FillKey,source:'Tastytrade',timestamp:new Date(time).toISOString(),
      action:action || String(item.action || 'TRADE'), contract,type:match[1]==='C'?'CALL':'PUT', qty,price,fees,exclusion:unsupported});
  }
  state.astraJournal = {...data,broker:[...records.values()],syncedAt:new Date(now).toISOString()};
  return {added:records.size-before, skipped};
}

export function runnerSummary(state,position,bid,now=Date.now()) {
  const unavailable = reason => ({status:'Unverified',reason,originalQty:null,remainingQty:null,soldQty:null,
    realized:null,unrealized:null,total:null});
  const broker = state.positionsState;
  if (position?.source !== 'tastytrade' || !position.isOption || position.multiplier!==100 || !validQty(position.quantity))
    return unavailable('Select a long SLV option held at your broker.');
  const age=now-Date.parse(broker?.fetchedAt);
  if (!broker?.accountNumber || broker.error || !(age>=0 && age<=120000) || !broker.status?.startsWith('Loaded '))
    return unavailable('Refresh broker positions before checking the runner.');
  const data=state.astraJournal;
  if (!Array.isArray(data?.broker)) return unavailable('Sync Tastytrade fills to verify the original quantity.');
  const scope=accountScope(broker.accountNumber);
  const compact = s=>String(s||'').replace(/\s+/g,'').toUpperCase();
  const rows=data.broker.filter(row=>row.scope===scope && compact(row.contract)===compact(position.occSymbol));
  if (!rows.length) return unavailable('No synced broker fills match this account and contract.');
  const summary=summarize({manual:[],broker:rows,briefs:[]});
  const t=summary.openTrades[0];
  if (!t || summary.openTrades.length!==1 || t.remaining!==position.quantity || !['Open','Partial'].includes(t.status)
    || summary.fills.some(row=>!row.tradeId))
    return unavailable('Fill history and the current holding do not reconcile. Refresh both and check the broker.');
  const remainingBasis=t.remainingBasis;
  if (!(position.entryPrice>0) || Math.abs(remainingBasis/t.remaining-position.entryPrice)>.005)
    return unavailable('The broker cost basis differs from the matched fills.');
  if (!(bid>0)) return unavailable('A fresh two-sided bid is required to value the runner.');
  const realized=t.grossPnl??0, unrealized=cash((bid*t.remaining-remainingBasis)*100);
  return {status:'Matched',reason:'Matched broker fills and remaining position. Gross P/L uses the current bid before fees.',
    originalQty:t.qty,remainingQty:t.remaining,soldQty:t.qty-t.remaining,realized,unrealized,total:cash(realized+unrealized)};
}
