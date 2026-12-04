import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rooms } from '../../rooms/generated';
import { dataLimits, type RoomTypes, type StorageRoom } from '../../protocol/persistence';
import { DataStore, putTypes } from '../store';
import type { Row, Write } from '../schema';
import { testDatabase } from './nodeSqlite';

const pkg: StorageRoom = { id:'today', hash:'store-fixture', data:{ read:[], write:['task','goal','note'] } };
const cp = { state: { draft: 'pending' }, random: 12, dates: [], acks: { field: 3 } };
const now = '2026-11-23T00:00:00.000Z';
const goal: Write = { op: 'insert', type: 'goal', id: 'x-1', fields: { title: 'Learn' } };
const task: Write = { op: 'insert', type: 'task', id: 'x-2', fields: { title: 'Practice', goal: 'x-1' } };
function fixture(path?: string) {
  const db = testDatabase(path);
  const store = new DataStore(() => db.connection);
  const write = (writes: Write[], prefix='x') => store.commit(pkg, cp, undefined, writes, now, prefix, true);
  return { ...db, store, write };
}

it('rolls back a whole batch and checkpoint, then restores a successful batch from disk', () => {
  const dir = mkdtempSync(join(tmpdir(), 'room-data-'));
  const path = join(dir, 'test.db');
  const f = fixture(path);
  try {
    expect(() => f.write([goal, { ...task, fields: { goal: 'absent', title: 'Practice' } } as Write])).toThrow('Referenced goal');
    expect(f.store.load('today')).toBeNull();
    expect(f.store.query(pkg, { type:'goal' })).toEqual({ items: [], total: 0 });
    expect(f.connection.getAllSync('SELECT * FROM change_log')).toEqual([]);
    f.write([goal,task]);
    expect(f.connection.getAllSync('SELECT seq FROM change_log')).toHaveLength(2);
    f.close();
    const reopened = fixture(path);
    try {
      expect(reopened.store.load(pkg.id)?.checkpoint).toEqual({ state:cp.state, dates:cp.dates, random:cp.random });
      expect(reopened.store.query(pkg, { type:'task', id: task.id })).toMatchObject({ title:'Practice', goal:'x-1', done:false });
      reopened.write([{ op:'remove', type:'task', id:task.id }]);
      expect(reopened.store.query(pkg, { type:'task', id:task.id })).toBeNull();
      expect(reopened.connection.getFirstSync('SELECT deletedAt FROM records WHERE id=?', task.id)).toEqual({ deletedAt:now });
    } finally { reopened.close(); }
  } finally { rmSync(dir,{recursive:true, force:true}); }
});

it('removes optional keys, preserves omitted fields and logs cleared values only once', () => {
  const f = fixture();
  try {
    f.write([goal,{...task, fields:{title:'Practice',due:'2026-12-01',goal:goal.id,note:'keep'}}]);
    const clear: Write = {op:'update',type:'task',id:task.id,fields:{due:null,goal:null}};
    f.write([clear,clear]);
    const record = new DataStore(()=>f.connection).query(pkg,{type:'task',id:task.id});
    expect(record).toMatchObject({title:'Practice',note:'keep',done:false});
    expect(record).not.toHaveProperty('due');
    expect(record).not.toHaveProperty('goal');
    expect(f.store.query(pkg,{type:'task',where:{due:'2026-12-01'}})).toEqual({items:[],total:0});
    const changes = () => f.connection.getAllSync<{entry:string}>('SELECT entry FROM change_log ORDER BY seq').map(row=>JSON.parse(row.entry).fields);
    expect(changes().slice(2)).toEqual([{due:null,goal:null},{}]);
    for (const key of ['title','important','owner','unknown']) {
      expect(()=>f.write([clear,{...clear,fields:{[key]:null}}])).toThrow();
    }
    expect(()=>f.write([{op:'insert',type:'task',id:'new-1',fields:{title:'invalid',due:null}} as unknown as Write],'new')).toThrow();
    expect(changes()).toHaveLength(4);
  } finally { f.close(); }
});

it('counts and paginates 501 matching rows with stable ties and bound filters', () => {
  const f = fixture();
  try {
    const rows: Row[] = [];
    for (let batch = 0; batch < 6; batch++) {
      const writes: Write[] = [];
      for(let i = 1; i <= Math.min(100,501-batch*100); i++) {
        const id = batch + '-' + i;
        const fields = { title: 'x' + (i%9), done: i%3===0, important: false };
        writes.push({ op:'insert', type:'task', id, fields });
        rows.push({ id, ...fields, type:'task', createdAt:now, updatedAt:now, owner:'user' });
      }
      f.write(writes,''+batch);
    }
    const first = f.store.query(pkg,{type:'task'}) as { items: Row[]; total: number };
    expect(first.total).toBe(501);
    expect(first.items).toHaveLength(500);
    const remaining = f.store.query(pkg,{type:'task',where:{id:{gt:first.items[499].id}}});
    expect(remaining).toMatchObject({total:1});
    const expected = rows.filter(r => !r.done && ['x1','x2'].includes(String(r.title))).sort((a,b) =>
      a.title !== b.title ? (a.title < b.title ? 1 : -1) : (a.id < b.id ? -1 : 1));
    expect(f.store.query(pkg,{type:'task',where:{done:false,title:{in:['x1','x2']}},orderBy:[['title','desc']],limit:11}))
      .toEqual({items:expected.slice(0,11),total:expected.length});
    expect(() => f.store.query(pkg,{type:'task',limit:501})).toThrow('limit');
    expect(() => f.store.query(rooms.today,{type:'note'})).toThrow('cannot read');
    expect(() => f.store.commit(rooms.today,cp,undefined,[goal],now,'x',true)).toThrow('cannot write');
    expect(() => f.store.commit(pkg,{...cp,state:{long:'文'.repeat(23000)}},undefined,[],now,'x',false)).toThrow('size limit');
  } finally { f.close(); }
});

it('trims only old audit entries and rejects a future database version', () => {
  const f = fixture();
  try {
    const body = 'a'.repeat(9900);
    f.write([{op:'insert',type:'note',id:'x-1',fields:{body}}]);
    for (let batch=0; batch<5; batch++) f.write(Array.from({length:100}, (_, i) => ({
      op:'update',type:'note',id:'x-1',fields:{body:body + batch + '-' + i},
    })));
    const log = f.connection.getFirstSync<{bytes:number; first:number}>('SELECT SUM(bytes) AS bytes, min(seq) AS first FROM change_log')!;
    expect(log.bytes).toBeLessThanOrEqual(dataLimits.changeLogBytes);
    expect(log.first).toBeGreaterThan(1);
    expect(f.store.query(pkg,{type:'note',id:'x-1'})).toMatchObject({body:body+'4-99'});
    f.connection.execSync('PRAGMA user_version=42');
    expect(() => new DataStore(() => f.connection).load('today')).toThrow('Unsupported database version');
    expect(f.connection.getFirstSync('PRAGMA user_version')).toEqual({user_version:42});
  } finally { f.close(); }
});

it('adds the checkpoint revision to a v1 database and rolls back a failed migration', () => {
  for (const duplicate of [false, true]) {
    const f = fixture();
    try {
      f.connection.execSync(`
        CREATE TABLE room_state(room TEXT PRIMARY KEY, hash TEXT NOT NULL, checkpoint TEXT NOT NULL${duplicate ? ', revision INTEGER' : ''});
        PRAGMA user_version=1;
      `);
      f.connection.runSync('INSERT INTO room_state(room,hash,checkpoint) VALUES(?,?,?)',pkg.id,pkg.hash,JSON.stringify(cp));
      if (duplicate) {
        expect(()=>f.store.load(pkg.id)).toThrow();
        expect(f.connection.getFirstSync('PRAGMA user_version')).toEqual({user_version:1});
      } else {
        expect(f.store.load(pkg.id)).toMatchObject({hash:pkg.hash,revision:1,checkpoint:{state:cp.state,dates:cp.dates,random:cp.random}});
        expect(f.connection.getFirstSync('PRAGMA user_version')).toEqual({user_version:7});
      }
    } finally { f.close(); }
  }
});

it('rejects a stale room checkpoint before applying its batch', () => {
  const f = fixture();
  try {
    const revision=f.store.commit(pkg,cp,undefined,[],now,'a',false,0);
    const updated={...cp,state:{draft:'new'}};
    f.store.commit(pkg,updated,cp,[],now,'b',true,revision);
    expect(()=>f.store.commit(pkg,{...cp,state:{draft:'stale'}},cp,[goal],now,'x',true,revision)).toThrow('another connection');
    expect(f.store.load(pkg.id)?.checkpoint.state).toEqual(updated.state);
    expect(f.store.query(pkg,{type:'goal',id:goal.id})).toBeNull();
  } finally { f.close(); }
});

describe('types she defines', () => {
  const expense = { title:{kind:'text',required:true}, amount:{kind:'money',required:true}, kind:{kind:'choice',choices:['food','travel']},
    tags:{kind:'choices',choices:['work','home']}, took:{kind:'duration'}, at:{kind:'datetime'}, goal:{kind:'ref',of:'goal'} } as RoomTypes[string];
  const room: StorageRoom = { id:'money', hash:'types-fixture', data:{ read:['expense'], write:['expense','goal'] }, types:{ expense } };
  const put = (f: ReturnType<typeof fixture>, types = room.types!) => { f.store.storedTypes(); putTypes(f.connection, types, 'money', now); f.store.typesChanged(); };
  const spend = (id: string, fields: Record<string, unknown>): Write => ({ op:'insert', type:'expense', id, fields: fields as Write extends {fields: infer F} ? F : never });

  it('checks every kind, sorts money by minor units, and refuses what cannot be queried', () => {
    const f = fixture();
    try {
      put(f);
      expect(f.store.storedTypes()).toEqual({ expense });
      f.store.commit(room, cp, undefined, [goal, spend('x-2', { title:'Train', amount:{minor:4200,currency:'EUR'}, kind:'travel', tags:['work'], took:5400, goal:'x-1' }),
        spend('x-3', { title:'Lunch', amount:{minor:1250,currency:'EUR'}, kind:'food', at:'2026-11-23T12:00:00.000Z' })], now, 'x', true);
      expect(f.store.query(room,{type:'expense',orderBy:[['amount','asc']]})).toMatchObject({items:[{title:'Lunch'},{title:'Train'}],total:2});
      expect(f.store.query(room,{type:'expense',where:{kind:'food'}})).toMatchObject({total:1});
      for (const q of [{where:{amount:{minor:1250,currency:'EUR'}}},{where:{tags:['work']}},{orderBy:[['tags','asc']]}] as const)
        expect(() => f.store.query(room,{type:'expense',...q} as never)).toThrow();
      for (const bad of [{title:'A'},{title:'A',amount:12},{title:'A',amount:{minor:1.5,currency:'EUR'}},{title:'A',amount:{minor:1,currency:'eur'}},
        {title:'A',amount:{minor:1,currency:'EUR'},kind:'rent'},{title:'A',amount:{minor:1,currency:'EUR'},tags:['work','work']},
        {title:'A',amount:{minor:1,currency:'EUR'},took:-1},{title:'A',amount:{minor:1,currency:'EUR'},goal:'none'},{title:'A',amount:{minor:1,currency:'EUR'},extra:1}])
        expect(() => f.store.commit(room, cp, undefined, [spend('y-1', bad)], now, 'y', true)).toThrow();
    } finally { f.close(); }
  });

  it('lets a type only grow, adds her fields to a built-in type, and keeps the store to its limit', () => {
    const f = fixture();
    try {
      put(f);
      expect(() => put(f, { expense: { ...expense, amount:{kind:'number'} } } as never)).toThrow(/amount/);
      expect(() => put(f, { expense: { ...expense, note:{kind:'text',required:true} } } as never)).toThrow();
      put(f, { expense: { note:{kind:'text'} } } as never);
      expect(Object.keys(f.store.storedTypes().expense)).toEqual([...Object.keys(expense),'note']);
      put(f, { task: { mood:{kind:'choice',choices:['calm']} } } as never);
      expect(f.store.storedTypes().task).toEqual({ mood:{kind:'choice',choices:['calm']} });
      expect(() => put(f, { task: { title:{kind:'number'} } } as never)).toThrow();
      expect(() => put(f, { Bad: { a:{kind:'text'} } } as never)).toThrow();
      for (let i = 0; i < 62; i++) put(f, { ['t' + i]: { a:{kind:'text'} } } as never);
      expect(() => put(f, { one_more: { a:{kind:'text'} } } as never)).toThrow(/64/);
    } finally { f.close(); }
  });
});
