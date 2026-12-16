// Read-only adapter for the V2 tradeHistory records. Never return raw JSON,
// machine grades, account identifiers, token fields, or live broker positions.
import {createHash} from 'node:crypto';
import {lstat, readFile} from 'node:fs/promises';
import {join} from 'node:path';

const hash = x => createHash('sha256').update(String(x)).digest('hex').slice(0,32);
const string = (x,n=150) => typeof x === 'string' ? x.trim().slice(0,n) : '';
const number = x => (typeof x==='number' || typeof x==='string' && x.trim()) && Number.isFinite(Number(x)) ? Number(x) : null;
const date = x => typeof x==='string' && Number.isFinite(Date.parse(x)) ? new Date(x).toISOString() : null;
const list = x => Array.isArray(x) ? x : [];
export const fillKey = (id,contract) => hash(String(id)+'|'+contract.replace(/\s+/g,'').toUpperCase());

export function legacyLedger(sources = []) {
  const trades = new Map(), fills = [], scaleOuts = [], timeline = new Map(), matched = new Set(), briefs = new Map();
  for (const source of sources) {
    for (const data of [source,source?.tradeHistory,source?.tradeState?.journal,source?.journal]) {
      if (!data) continue;
      const records = Array.isArray(data) ? data : [...list(data.completedTrades), ...(data.activeTrade ? [data.activeTrade] : [])];
      for (const r of records) {
        const contract = string(r?.contract,120), type = r?.type;
        const archived = data.activeTrade === r && r?.status !== 'CLOSED';
        if (!contract || !['CALL','PUT','PUT_SPREAD'].includes(type) ||
          (!archived && (r.status !== 'CLOSED' || !date(r.closedAt))) ||
          !date(r.openedAt) || !r.id || (!/^\.?SLV/i.test(contract) && r.symbol!=='SLV')) continue;
        const id = 'v2-'+hash(r.id);
        if (trades.has(id)) continue;
        const stats = r.stats || {};
        const trade = {
          id,source:'V2',status:archived ? 'V2 archive · verify at broker' : 'Closed',contract,type,
          qty:number(r.originalQty ?? stats.originalQty),remaining:archived ? number(r.remainingQty) : 0,
          entryTime:date(r.openedAt),exitTime:date(r.closedAt),avgEntry:number(r.averageEntry ?? stats.averageEntry),
          avgExit:number(stats.averageExit),strategy:string(r.strategy),reason:string(r.closeReason,500),
          grossPnl:null,netPnl:null,fees:null,reportedPnl:archived ? number(stats.realizedPnl) : number(stats.totalPnl) ?? number(stats.realizedPnl),
          grade:null,notes:[]
        };
        for (const n of list(r.notes)) {
          const reason=string(typeof n==='string'?n:n?.message ?? n?.reason ?? n?.text,2000);
          if (reason) trade.notes.push({timestamp:date(n.timestamp),reason,grade:null});
        }
        trades.set(id,trade);
        // V2 mirrors sells in scaleOuts. Match occurrences independently
        // per list so multiple identical real fills remain distinct.
        const seen = new Set(), counts = [new Map(),new Map()];
        function project(f, sale) {
          const timestamp=date(f?.timestamp), qty=number(f?.qty), price=number(f?.price);
          if (!timestamp || !(qty>0) || price==null || price<0 || !['BUY','SELL'].includes(f.side)) return;
          const signature=hash([id,f.side,timestamp,qty,price]);
          const occurrences=counts[Number(sale)];
          const seq=occurrences.get(signature) || 0;
          occurrences.set(signature,seq+1);
          const ref=f.rawId==null ? hash([signature,seq]) : fillKey(f.rawId,contract);
          const row={id:'v2-fill-'+ref,tradeId:id,source:'V2',timestamp,contract,type,qty,price,fees:null,
            action:f.side==='BUY'?'BUY_FILL':timestamp===trade.exitTime?'CLOSE':'SCALE_OUT',
            strategy:trade.strategy,reason:'',grade:null,status:'V2 recorded',realizedPnl:null};
          if (!archived && f.rawId!=null) matched.add(ref);
          if (!seen.has(ref)) { fills.push(row); seen.add(ref); }
          if (sale) scaleOuts.push(row);
        }
        list(r.fills).forEach(f=>project(f,false));
        list(r.scaleOuts).forEach(f=>project(f,true));
      }
      if (!Array.isArray(data.completedTrades)) continue;
      for (const item of list(data.timeline)) {
        const timestamp=date(item?.timestamp), action=string(item?.type,40), reason=string(item?.message,500);
        if (!timestamp || !action || !reason) continue;
        const id='v2-event-'+hash([timestamp,action,reason]);
        timeline.set(id,{id,source:'V2',timestamp,action,reason,status:'V2 recorded'});
        if (action==='BRIEF') {
          const type=string(item.data?.type,60);
          const summary=item.data?.summary ?? item.data?.summaryBullets;
          const bullets=Array.isArray(summary) ? summary.map(s=>string(s,2000)).filter(Boolean).join('\n') : string(summary,30000);
          const text=[string(item.data?.decision,200),bullets].filter(Boolean).join('\n').slice(0,30000);
          if (text) briefs.set(id,{id,generatedAt:timestamp,title:'V2 · '+reason,type,text});
        }
      }
    }
  }
  return {trades:[...trades.values()],fills,scaleOuts,timeline:[...timeline.values()],matched,briefs:[...briefs.values()]};
}

// V2 src/journal/tradeHistory.js writes one file. On a fresh installation
// it sits beside state.local.json. Upgrades preserve a separate V2 copy.
export async function localLegacy(state, dir) {
  const sources = [], warnings = [];
  for (const folder of [dir,join(dir,'legacy-v2')]) {
    const file = join(folder,'trade-history.json');
    try {
      if (!(await lstat(folder)).isDirectory()) {
        warnings.push('Skipped a linked or invalid V2 data folder.');
        if (folder===dir) break;
        continue;
      }
      const stat=await lstat(file);
      if (!stat.isFile() || stat.size>32*1024*1024) {
        warnings.push('V2 trade-history.json is a link, a special file, or larger than 32 MiB. The preserved copy was not loaded.');
        continue;
      }
      const history=JSON.parse(await readFile(file,'utf8'));
      if (!Array.isArray(history?.completedTrades) || !Array.isArray(history?.timeline)) {
        warnings.push('V2 trade-history.json has an unrecognized format. The preserved copy was not loaded.');
        continue;
      }
      if (history.completedTrades.some(t=>!t?.id || !t.contract || t.status!=='CLOSED' || !date(t.openedAt) || !date(t.closedAt)))
        warnings.push('Some V2 trade records are incomplete and may be missing from the display.');
      sources.push(history);
    } catch (error) {
      if (error.code!=='ENOENT') warnings.push('Unable to read or parse V2 trade-history.json. The preserved copy was not changed.');
    }
  }
  return {...legacyLedger([...sources,state]),warnings};
}
