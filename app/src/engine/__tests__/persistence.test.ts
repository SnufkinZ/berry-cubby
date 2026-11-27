import { compileRoom } from '../../template/compile';
import { rooms } from '../../dev/rooms/generated';
import { rooms as official } from '../../rooms/generated';
import type { LogicConnection, LogicMessage, RenderMessage } from '../../protocol';
import { DataStore } from '../../data/store';
import { testDatabase } from '../../data/__tests__/nodeSqlite';
import { createEngine } from '../host/layer';
import type { RoomPackage, Turn } from '../types';
import { wasmCore } from './wasmCore';

const pages: RenderMessage = {type:'pages',open:[{instance:'a',page:'main',params:{}}]};
function observe(c: LogicConnection) {
  const log: LogicMessage[] = [];
  c.subscribe(m => log.push(m));
  c.send(pages);
  return { log, send: (msg: RenderMessage) => c.send(msg),
    click: (id: string) => c.send({type:'event',node:'a/'+id,event:'click'}), close: () => c.close() };
}
async function until(check: () => boolean) {
  const deadline = Date.now() + 6000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('Room did not reach the expected state');
    await new Promise(r => setTimeout(r,10));
  }
}
function fixture(script: string, id='fixture'): RoomPackage {
  const template = '<stack><text id="label">{{ label }}</text><button id="go" @click="go">Go</button><button id="bad" @click="bad">Bad</button></stack>';
  const c = compileRoom('<template>'+template+'</template><script setup>'+script+'</script>', id);
  return {format:1,id,pages:c.pages,hash:script, data:{read:[],write:['task','goal']},
    script:'const { db, useState, useRecord, useQuery, computed, watch }=__api;\n'+script+'\nreturn {'+c.bindings.join(',')+'}'};
}
const count = (messages: LogicMessage[], type: string) => messages.filter(m => m.type === type).length;
function shows(msg: LogicMessage, text: string) {
  const nodes = msg.type === 'snapshot' ? msg.nodes : msg.type === 'patch' ? msg.upsert : [];
  return nodes.some(n => n.text?.includes(text));
}
it('commits ordered writes, refreshes a different engine and restores without repeating effects', async () => {
  const wasm = wasmCore(), db = testDatabase();
  const store = new DataStore(() => db.connection);
  const pkg = fixture(`
    const id=useState('id','')
    const draft=useState('draft','ready')
    const found=useRecord('task',()=>id.value || null)
    const label=computed(()=>found.value?.title ?? draft.value)
    function go(){
      const goal=db.insert('goal',{title:'learn'})
      id.value=db.insert('task',{title:'practice',goal:goal.id}).id
      draft.value=''
    }
    function bad(){ draft.value='lost'; db.remove('task','missing') }
  `);
  const reader = fixture(`
    const pending=useQuery({type:'task',where:{done:false}})
    const label=computed(()=>String(pending.value?.total ?? -1))
    function go(){} function bad(){}
  `,'reader');
  const connect = (p: RoomPackage) => observe(createEngine(wasm.core,{[p.id]:p},undefined,store).open({id:p.id}));
  const a = connect(pkg), b = connect(reader);
  try {
    await until(() => a.log.some(m=>shows(m,'ready')) && b.log.some(m=>shows(m,'0')));
    a.click('go');
    await until(() => a.log.some(m=>shows(m,'practice')) && b.log.some(m=>shows(m,'1')));
    const before = store.load(pkg.id);
    a.click('bad');
    await until(() => count(a.log,'snapshot') === 2);
    expect(a.log).toContainEqual(expect.objectContaining({type:'problem',problem:expect.objectContaining({code:'data_rejected'})}));
    expect(store.load(pkg.id)).toEqual(before);
    expect(db.connection.getAllSync('SELECT seq FROM change_log')).toHaveLength(2);
    expect(db.connection.getAllSync('SELECT id FROM records')).toHaveLength(2);
    a.close();
    const after = connect(pkg);
    await until(() => after.log.some(m=>shows(m,'practice')));
    after.close();
    const upgraded = connect(fixture("const label=useState('extra','upgrade');function go(){}function bad(){}"));
    await until(() => upgraded.log.some(m=>shows(m,'upgrade')));
    upgraded.close();
    const saved = store.load(pkg.id);
    expect(saved?.checkpoint.state).toEqual({...before?.checkpoint.state,extra:'upgrade'});
    const broken = connect(fixture("throw Error('upgrade failed');const label=0;function go(){}function bad(){}"));
    await until(() => broken.log.some(m=>m.type==='problem' && m.problem.code==='room_suspended'));
    expect(store.load(pkg.id)).toEqual(saved);
    broken.close();
  } finally { a.close(); b.close(); await wasm.close(); db.close(); }
});

it('delivers twelve successive commits to a passive room without requiring input there', async () => {
  const wasm = wasmCore(), db = testDatabase(), store = new DataStore(() => db.connection);
  const writer = fixture("const label='ready'; function go(){db.insert('task',{title:'new'})} function bad(){}");
  const reader = fixture("const tasks=useQuery({type:'task'}); const label=computed(()=>'total='+tasks.value?.total); function go(){} function bad(){}", 'reader');
  const engine = createEngine(wasm.core, { fixture: writer, reader }, undefined, store);
  const a = observe(engine.open({id:writer.id})), b = observe(engine.open({id:reader.id}));
  try {
    await until(() => a.log.some(m => shows(m,'ready')) && b.log.some(m => shows(m,'total=0')));
    for (let n = 1; n <= 12; n++) {
      const from = b.log.length;
      a.click('go');
      await until(() => b.log.slice(from).some(m => shows(m,'total='+n)));
    }
    expect(count(b.log,'problem')).toBe(0);
  } finally { a.close(); b.close(); await wasm.close(); db.close(); }
});

it('clears an optional field through the guest and rolls back a caught invalid clear', async () => {
  const wasm = wasmCore(), db = testDatabase(), store = new DataStore(() => db.connection);
  const pkg = fixture(`
    const task=useRecord('task','seed-1')
    const label=computed(()=>task.value?.due ?? 'no due date')
    function go(){ db.update('task','seed-1',{due:null}) }
    function bad(){
      db.update('task','seed-1',{title:'lost'})
      try { db.update('task','seed-1',{done:null}) } catch {}
    }
  `);
  store.commit(pkg, {state:{}, random:0, dates:[]}, undefined, [
    {op:'insert', type:'task', id:'seed-1', fields:{title:'keep',due:'2026-12-01'}},
  ], '2026-11-23T00:00:00Z', 'seed', true);
  const c = observe(createEngine(wasm.core,{fixture:pkg},undefined,store).open({id:pkg.id}));
  try {
    await until(() => c.log.some(m => shows(m,'2026-12-01')));
    c.click('go');
    await until(() => c.log.some(m => shows(m,'no due date')));
    c.click('bad');
    await until(() => count(c.log,'snapshot') === 2);
    expect(count(c.log,'problem')).toBe(1);
    expect(store.query(pkg,{type:'task',id:'seed-1'})).toMatchObject({title:'keep',done:false});
    expect(db.connection.getAllSync('SELECT seq FROM change_log')).toHaveLength(2);
  } finally { c.close(); await wasm.close(); db.close(); }
});

it('switches query without writes, drops superseded results, and bounds refresh loops', async () => {
  const wasm=wasmCore(), db=testDatabase(), store=new DataStore(()=>db.connection);
  const pkg=fixture(`
    const pick=useState('pick',1)
    const selected=useRecord('task',()=>'seed-'+pick.value)
    const label=computed(()=>selected.value?.title ?? 'pending')
    function go(){ pick.value=pick.value===1 ? 2 : 1 }
    function bad(){}
  `);
  store.commit(pkg,{state:{pick:1},random:0,dates:[]},undefined,[
    {op:'insert',type:'task',id:'seed-1',fields:{title:'one'}},
    {op:'insert',type:'task',id:'seed-2',fields:{title:'two'}}],new Date().toISOString(),'seed',true);
  const connection=observe(createEngine(wasm.core,{fixture:pkg},undefined,store).open({id:pkg.id}));
  try {
    await until(()=>connection.log.some(m=>shows(m,'one')));
    connection.click('go'); connection.click('go');
    await until(()=>connection.log.slice(1).some(m=>shows(m,'one')));
    expect(connection.log.some(m=>shows(m,'two'))).toBe(false);
    connection.click('go');
    await until(()=>connection.log.some(m=>shows(m,'two')));
    expect(db.connection.getAllSync('SELECT seq FROM change_log')).toHaveLength(2);
    connection.close();
    const loop=fixture(`
      const pick=useState('pick',1)
      const chosen=useRecord('task',()=>'seed-'+pick.value)
      watch(chosen,v=>{if(v)pick.value=pick.value===1?2:1})
      const label='loop'; function go(){} function bad(){}
    `,'loop');
    const writer=fixture("const label=useState('label','writer'); function go(){db.insert('goal',{title:'g'});label.value='goal saved'} function bad(){db.update('task','seed-1',{title:'changed'})}", 'writer');
    const engine=createEngine(wasm.core,{loop,writer},undefined,store);
    const w=observe(engine.open({id:'writer'}));
    await until(()=>w.log.some(m=>shows(m,'writer')));
    const run=jest.spyOn(wasm.core,'run');
    const turns=()=>run.mock.calls.filter(([,message])=>JSON.parse(message).kind==='data').length;
    const c=observe(engine.open({id:'loop'}));
    await until(()=>c.log.some(m=>m.type==='problem' && m.problem.code==='data_limit'));
    expect(turns()).toBe(8);
    w.click('go');
    await until(()=>w.log.some(m=>shows(m,'goal saved')));
    expect(turns()).toBe(8);
    w.click('bad');
    await until(()=>count(c.log,'problem')===2);
    expect(turns()).toBe(17); // A write-driven delivery, then eight query changes.
    w.close();
    c.close();
  } finally {connection.close(); await wasm.close(); db.close();}
});

it('resumes flashcard state through a fresh host and rejects unauthorized writes during reconstruction and refresh', async () => {
  const db=testDatabase(), wasm=wasmCore();
  function flash() { return observe(createEngine(wasm.core,rooms,undefined,new DataStore(()=>db.connection)).open({id:'flashcards'})); }
  const card=flash();
  try {
    await until(()=>card.log.some(m=>shows(m,'serendipity')));
    card.click('card');
    await until(()=>card.log.some(m=>shows(m,'finding something good by chance')));
    card.close();
    const reopened=flash();
    await until(()=>reopened.log.some(m=>shows(m,'finding something good by chance')));
    reopened.close();
    const { guest } = jest.requireActual('../generated/guest');
    const pkg=fixture(`
      const result=useQuery({type:'task'})
      watch(result,()=>db.insert('task',{title:'bad'}))
      const label='test';function go(){}function bad(){}
    `);
    const now=new Date().toISOString();
    for (const kind of ['load','pages','resync','data'] as const) {
      const id=await wasm.core.create({memoryBytes:8*1024*1024,stackBytes:512*1024});
      const input: Turn={kind:'load',pkg:kind==='load'?{...pkg,script:"__api.db.insert('task',{title:'bad'});return {}"}:pkg,props:{},guest,now,idBase:'x',seed:0,budgetMs:250};
      let result=JSON.parse(await wasm.core.run(id,JSON.stringify(input)));
      if (kind!=='load') {
        const data={ [result.subscriptions[0].id]:{items:[],total:0} };
        const turn: Turn=kind==='data' ? {kind,data,now,budgetMs:50} : {kind:'message',msg:kind==='pages'?pages:{type:'resync'},reconstructing:true,data,now,budgetMs:50};
        result=JSON.parse(await wasm.core.run(id,JSON.stringify(turn)));
      }
      expect(result).toMatchObject({ok:false,reason:'error',detail:expect.stringContaining('user input')});
      wasm.core.destroy(id);
    }
  } finally {card.close(); await wasm.close(); db.close();}
});

it('opens Today with 501 tasks and reaches the oldest task by paging its live query', async () => {
  const db = testDatabase(), wasm = wasmCore(), store = new DataStore(() => db.connection);
  const pkg = official.today;
  const cp = { state: {}, random: 0, dates: [], acks: {} };
  for (let batch=0; batch<6; batch++) {
    const prefix = String(batch);
    const writes = Array.from({length: Math.min(100, 501-batch*100)}, (_, index) => ({
      op: 'insert' as const, type: 'task' as const, id: prefix+'-'+(index+1), fields:{title:'Task '+prefix+'-'+(index+1)},
    }));
    // Use a separate fixture room to keep Today's first open an ordinary initial load.
    store.commit({...pkg,id:'seed'},cp,undefined,writes,new Date().toISOString(),prefix,true);
  }
  // Today is a block room: its art comes from the package, as installed history would serve it.
  const source = { resolve: (p: RoomPackage) => p, subscribe: () => () => {}, readArt: (hash: string) => pkg.artObjects![hash] };
  const view=observe(createEngine(wasm.core,official,undefined,store,source).open({id:'today'}));
  const task = (n: { props?: Record<string, unknown> }, title?: string) =>
    typeof n.props?.label === 'string' && (title ? n.props.label === title : n.props.label.startsWith('Task '));
  const reader=observe(createEngine(wasm.core,rooms,undefined,store).open({id:'open-tasks'}));
  try {
    await until(()=>view.log.some(m=>m.type==='snapshot'));
    const first=view.log.find(m=>m.type==='snapshot')!;
    expect(first.nodes.flatMap(n=>n.text ?? [])).toContainEqual({
      kind:'t', key:'rooms.today.focus_body', vars:{count:{kind:'number',value:501}},
    });
    const next=first.nodes.find(n=>n.text?.some(v=>typeof v==='object' && v.kind==='t' && v.key==='rooms.today.more'))!;
    for(let page=1; page<=25; page++) {
      const before=view.log.length;
      view.click(next.id.slice(2));
      await until(()=>view.log.slice(before).some(m=>m.type==='patch' && m.upsert.some(n=>task(n))));
    }
    const oldest=view.log.flatMap(m=>m.type==='patch' ? m.upsert : []).find(n=>task(n,'Task 0-1'));
    expect(oldest?.type).toBe('checkbox');
    view.send({type:'event',node:oldest!.id,event:'change',value:true});
    await until(()=>reader.log.some(m=>m.type==='patch' && m.upsert.some(n=>
      n.text?.some(v=>typeof v==='object' && v.kind==='t' && JSON.stringify(v.vars?.count)==='{"kind":"number","value":500}'))));
    expect(view.log.filter(m=>m.type==='problem')).toEqual([]);
  } finally { view.close(); reader.close(); await wasm.close(); db.close(); }
});

it('suspends without publishing a successful guest result when the disk write fails', async () => {
  const db=testDatabase(), wasm=wasmCore(), store=new DataStore(()=>db.connection);
  const pkg=fixture("const label=useState('label','before');function go(){label.value='after';db.insert('task',{title:'fail'})}function bad(){}");
  const view=observe(createEngine(wasm.core,{fixture:pkg},undefined,store).open({id:pkg.id}));
  try {
    await until(()=>view.log.some(m=>shows(m,'before')));
    db.connection.execSync("CREATE TRIGGER fail_log BEFORE INSERT ON change_log BEGIN SELECT RAISE(ABORT,'disk write failed'); END");
    view.click('go');
    await until(()=>view.log.some(m=>m.type==='problem' && m.problem.code==='room_suspended'));
    expect(view.log.some(m=>m.type==='problem' && m.problem.code==='data_unavailable')).toBe(true);
    expect(view.log.some(m=>shows(m,'after'))).toBe(false);
    expect(store.load(pkg.id)?.checkpoint.state).toEqual({label:'before'});
    expect(store.query(pkg,{type:'task'})).toEqual({items:[],total:0});
  } finally {view.close(); await wasm.close(); db.close();}
});

it('replays the same ids and buffered effects, and enforces write and subscription limits', async () => {
  const wasm=wasmCore(), db=testDatabase(), store=new DataStore(()=>db.connection);
  const { guest }=jest.requireActual('../generated/guest');
  const pkg=fixture("const label='ready';function go(){const g=db.insert('goal',{title:'g'});db.insert('task',{title:'t',goal:g.id})}function bad(){for(let i=0;i<101;i++)db.insert('task',{title:'bad'})}");
  const now=new Date().toISOString(), prefix=store.idBase();
  async function run(room: RoomPackage, event: string) {
    const id=await wasm.core.create({memoryBytes:8*1024*1024,stackBytes:512*1024});
    try {
      const send=async (turn: Turn)=>JSON.parse(await wasm.core.run(id,JSON.stringify(turn)));
      const loaded=await send({kind:'load',pkg:room,guest,props:{},seed:8,now,budgetMs:250,idBase:'load'});
      if (!loaded.ok) return loaded;
      await send({kind:'message',msg:pages,now,budgetMs:50,idBase:'pages'});
      return send({kind:'message',msg:{type:'event',node:'a/'+event,event:'click'},now,budgetMs:50,idBase:prefix});
    } finally {wasm.core.destroy(id);}
  }
  try {
    const first=await run(pkg,'go');
    expect(first.writes.map((w: {id:string})=>w.id)).toEqual([prefix+'-1',prefix+'-2']);
    expect(store.idBase()).not.toBe(prefix);
    expect(await run(pkg,'go')).toEqual(first);
    expect(await run(pkg,'bad')).toMatchObject({ok:false,reason:'data_limit'});
    expect(await run({...pkg,script:"for(let i=0;i<33;i++)__api.useQuery({type:'task'});return {}"},'go'))
      .toMatchObject({ok:false,reason:'data_limit'});
  } finally {await wasm.close();db.close();}
});

