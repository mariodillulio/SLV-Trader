// Execute the dashboard's rendering code with an offline DOM stand-in.
// Never opens local state, credentials, browser sessions, or sockets.
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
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
  dataset:{}, style:{}, value:'', children:[], events:{}, previousElementSibling:{},
  append(...nodes){this.children.push(...nodes);}, appendChild(node){this.children.push(node);},
  replaceChildren(...nodes){this.children = nodes;}, remove:noop,
  querySelector:element, querySelectorAll:()=>[],scrollIntoView:noop,
  addEventListener(name,fn){this.events[name] = fn;},
  getContext:()=>new Proxy({},{get:()=>noop})
});
const nodes = new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(m=>[m[1],element()]));
const document = {
  createElement:element, getElementById:id=>nodes.get(id), querySelector:element, querySelectorAll:()=>[]
};
const script = html.split('<script>')[1].split('</script>')[0];
const sandbox = {document, window:{location:{protocol:'http:'}}, payload,
  EventSource:class {addEventListener(){}}, fetch:()=>new Promise(noop), setInterval:noop,setTimeout:noop,clearTimeout:noop,console};
const render = () => runInNewContext("setTradeState(payload,{source:'stream'})",sandbox);
runInNewContext(script,sandbox);
render();
assert.equal(nodes.get('engineVersion').textContent,'V'+VERSION);
assert.match(nodes.get('action').textContent,/^(WAIT|AVOID)$/);
nodes.get('journalBtn').events.click();
assert.equal(nodes.get('timelineDetails').open,true);
assert.match(nodes.get('backtest').children[1].textContent,/No observed win rate/);
calculated.backtestReport=paperReport([{date:'2026-12-16',time:Date.parse('2026-12-16T15:35:00Z'),version:VERSION,p30:-5}]);
render();
assert.match(nodes.get('backtest').children[1].children[1].textContent,/win 0%/);
console.log('Dashboard startup, Journal and paper display passed in simulated DOM');
