// Execute the dashboard's rendering code with an offline DOM stand-in.
// Never opens local state, credentials, browser sessions, or sockets.
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { calculate,normalizeState } from './server.mjs';
import { VERSION, paperReport } from './entry-context.mjs';

const html = readFileSync(new URL('./public/index.html',import.meta.url),'utf8');
const state = normalizeState(JSON.parse(readFileSync(new URL('./data/state.json',import.meta.url),'utf8')));
const calculated = calculate(state.inputs, state);
assert.equal(calculated.market.slv.price,null);
assert.equal(calculated.tradePlan.stopSLV,null);
assert.notEqual(calculated.contractRecommendation.finalDecision,'BUY');
const payload = {...state,calculated,marketStatus:calculated.market.marketStatus,live:{connected:false}};
const noop = () => {};
const element = () => ({
  dataset:{}, style:{}, value:'', children:[], events:{}, previousElementSibling:{}, attributes:{},
  get valueAsNumber() { return this.value === '' ? NaN : Number(this.value); },
  setAttribute(key,value) {this.attributes[key] = value;},
  focus() {document.activeElement = this;}, reset:noop,
  append(...nodes){this.children.push(...nodes);}, appendChild(node){this.children.push(node);},
  replaceChildren(...nodes){this.children = nodes;}, remove:noop,
  querySelector:element, querySelectorAll:()=>[],scrollIntoView:noop,
  addEventListener(name,fn){this.events[name] = fn;},
  getContext:()=>new Proxy({},{get:()=>noop})
});
const ids = [...html.split('<script>')[0].matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
assert.equal(new Set(ids).size, ids.length, 'Every page element must have a unique ID');
const nodes = new Map(ids.map(id=>[id,element()]));
const node = id => nodes.get(id);
const document = {
  createElement:element, getElementById:id=>nodes.get(id), querySelector:element, querySelectorAll:()=>[]
};
const script = html.split('<script>')[1].split('</script>')[0];
const storage = new Map();
const sandbox = {document, window:{location:{protocol:'http:'},scrollTo:noop,
  localStorage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)}}, payload,
  EventSource:class {addEventListener(){}}, fetch:()=>new Promise(noop), setInterval:noop,setTimeout:noop,clearTimeout:noop,console};
const render = () => runInNewContext("setTradeState(payload,{source:'stream'})",sandbox);
runInNewContext(script,sandbox);
render();
assert.equal(nodes.get('engineVersion').textContent,'V'+VERSION);
assert.match(nodes.get('action').textContent,/^(WAIT|AVOID)$/);
const tabs = ['positions','planning','brief','journal','settings'];
function selected(name) {
  for (const id of tabs) {
    assert.equal(node(id + 'Panel').hidden,id !== name,id);
    assert.equal(node(id + 'Btn').attributes['aria-selected'],String(id === name));
    assert.equal(node(id + 'Btn').tabIndex,id === name ? 0 : -1);
  }
}
selected('planning');
node('planningBtn').events.keydown({key:'ArrowLeft',preventDefault:noop});
selected('positions');
node('positionsBtn').events.keydown({key:'ArrowLeft',preventDefault:noop});
selected('settings');
node('settingsBtn').events.keydown({key:'Home',preventDefault:noop});
selected('positions');
node('positionsBtn').events.keydown({key:'End',preventDefault:noop});
selected('settings');
for (const [id, value] of [['feeInput','2.50'],['contractsInput','7'],['entryOverrideInput','0.43']]) {
  node(id).value = value;
  node(id).events.input();
}
node('briefBtn').events.click();
selected('brief');
render();
assert.equal(node('feeInput').value,'2.50');
assert.equal(node('entryOverrideInput').value,'0.43');
assert.equal(node('contractsInput').value,'7');
assert.equal(runInNewContext('planningEntryInfo(TradeState).entry', sandbox),0.43);
// A lost response must not turn an unchanged retry into another fill.
sandbox.crypto = {randomUUID};
const submissions = [];
const originalFetch = sandbox.fetch;
sandbox.fetch = async (url,options) => {
  assert.equal(url,'/api/journal/event');
  submissions.push(options.body);
  if (submissions.length !== 2) throw new Error('Response lost');
  return {ok:true,json:async()=>({ok:true,journal:{}})};
};
const recordFill = async qty => {
  for (const [key,value] of Object.entries({Action:'START',Symbol:'SLV',Type:'PUT',Qty:qty,Price:'1.20'})) {
    node('actual'+key).value = value;
  }
  await node('actualForm').events.submit({preventDefault:noop});
};
await recordFill('4');
await recordFill('4');
await recordFill('4');
await recordFill('5');
assert.equal(submissions[0],submissions[1]);
const idsSent = submissions.map(body=>JSON.parse(body).clientRequestId);
assert.match(idsSent[0],/^[0-9a-f-]{36}$/);
assert.notEqual(idsSent[1],idsSent[2], 'Repeated fills after confirmation require a new ID');
assert.notEqual(idsSent[2],idsSent[3], 'Editing an unconfirmed entry requires a new ID');
sandbox.fetch = originalFetch;
node('diagnosticsBtn').events.click();
selected('settings');
assert.equal(node('diagnosticsDetails').open,true);
nodes.get('journalBtn').events.click();
selected('journal');
assert.equal(nodes.get('timelineDetails').open,true);
assert.match(nodes.get('backtest').children[1].textContent,/No observed win rate/);
calculated.backtestReport=paperReport([{date:'2026-12-16',time:Date.parse('2026-12-16T15:35:00Z'),version:VERSION,p30:-5}]);
render();
assert.match(nodes.get('backtest').children[1].children[1].textContent,/win 0%/);

const original = calculated.positionManagement;
calculated.positionManagement = {active:true,signal:'VERIFY',position:{
  source:'tastytrade',isOption:true,quantity:3,type:'P',strike:50,expiration:'2026-12-18',pnl:1200
}};
render();
selected('journal');
assert.equal(node('positionStrip').hidden,false);
assert.equal(node('stripSource').textContent,'Broker');
assert.equal(node('stripPnl').textContent,'P/L unverified');
assert.equal(node('battleKv').innerHTML,'');
assert.doesNotMatch(node('tradeMap').innerHTML,/Last observed SLV/);
payload.live.symbols = {SLV:{last:50.25,tradeAt:'2026-12-16T15:35:00Z'}};
render();
assert.match(node('tradeMap').innerHTML,/Last observed SLV .50.25.*10:35.*ET/);
assert.equal(node('battleKv').innerHTML,'');
node('positionStrip').events.click();
selected('positions');
const reload = () => {
  const fresh = {...sandbox};
  runInNewContext(script,fresh);
  runInNewContext("setTradeState(payload,{source:'refresh'})",fresh);
};
storage.clear();
reload();
selected('positions');
node('briefBtn').events.click();
reload();
selected('brief');
storage.clear();
calculated.positionManagement.position.source = 'tracked';
reload();
selected('planning');
assert.equal(node('stripSource').textContent,'Paper');
calculated.positionManagement = original;
render();
assert.equal(node('positionStrip').hidden,true);

const copied = [];
sandbox.navigator = {clipboard:{writeText:async text=>copied.push(text)}};
sandbox.fetch = async url=>({ok:true,json:async()=>({
  title:'Test',generatedAt:'2026-12-16T15:35:00Z',type:'Morning',text:'Initial brief',
  quant:{score:42},prompt:'Package body'
})});
await runInNewContext("generateBrief('Morning')",sandbox);
assert.equal(node('briefBody').textContent,'Initial brief');
await runInNewContext("copyBrief('quant')",sandbox);
await runInNewContext("copyBrief('prompt')",sandbox);
assert.equal(JSON.parse(copied[0]).score,42);
assert.equal(copied[1],'Package body');
sandbox.fetch = async () => ({ok:false,json:async()=>({error:'Simulated failure'})});
await runInNewContext('saveCurrentBrief()',sandbox);
assert.equal(node('saveBrief').disabled,false, 'A failed save leaves the same brief available for retry');
let finishSave;
sandbox.fetch = () => new Promise(resolve => { finishSave = () => resolve({ok:true,json:async()=>({ok:true})}); });
const pendingSave = runInNewContext('saveCurrentBrief()',sandbox);
sandbox.fetch = async () => ({ok:true,json:async()=>({generatedAt:'2026-12-16T15:35:00Z',text:'New snapshot'})});
await runInNewContext("generateBrief('Position')",sandbox);
finishSave();
await pendingSave;
assert.equal(node('saveBrief').disabled,false,'Completing an old save must leave the new snapshot available');
sandbox.fetch = async () => ({ok:true,json:async()=>({ok:true})});
await runInNewContext('saveCurrentBrief()',sandbox);
assert.equal(node('saveBrief').disabled,true,'Successful save should disable repeat saving');
runInNewContext(`{
  const fill = {id:'v2-id',contract:'SavedV2',action:'SCALE_OUT',source:'V2',timestamp:'2026-12-16T15:35:00Z'};
  renderActualJournal({fills:[fill],scaleOuts:[fill]});
}`,sandbox);
assert.equal(node('actualFills').innerHTML.split('SavedV2').length,2);
sandbox.fetch = async () => ({ok:false,json:async()=>({error:'Simulated failure'})});
await runInNewContext('saveSettings()',sandbox);
render();
assert.equal(node('feeInput').value,'2.50','Failed saves must preserve edits');
console.log('Dashboard tabs, keyboard, saved view, drafts, position, Brief and Journal passed in simulated DOM');
