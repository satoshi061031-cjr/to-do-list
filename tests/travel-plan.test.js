const test = require('node:test');
const assert = require('node:assert/strict');
const { demo, sample } = require('./travel-plan-fixture');
const Travel = require('../server/travel-plan');
const { readStore, writeStore } = require('../server/snapshot-values');
const path = '/api/user/travel-plan';
const book = p => readStore(p,'travel-book-v1');
const todos = p => readStore(p,'todo-app-v2').todos;
const preview = p => Travel.visible(p)[0];
const confirm = (p,plan = preview(p)) => Travel.change(p,{action:'confirm',id:plan.id,fingerprint:plan.fingerprint}).payload;
const undo = p => Travel.change(p,{action:'undo',id:preview(p).id}).payload;
const draft = () => Travel.propose({},sample,Date.now()).payload;
const withBook = (p,trips) => writeStore(p,'travel-book-v1',{version:5,activeTripId:trips[0].id,trips});

test('MCP stages only a private draft. Retry, isolation, owner review, race and undo use real HTTP + SQLite',async t => {
  const f = await demo(); t.after(f.close);
  const initial = await f.api('/api/user/snapshot');
  const [a,b] = await Promise.all([f.propose(),f.propose()]);
  assert.equal(a.status,'draft'); assert.equal(a.id,b.id);
  assert.deepEqual(Object.keys(a).sort(),['days','id','path','status']);
  const before = await f.api('/api/user/snapshot');
  assert.equal(before.revision,initial.revision+1);
  assert.deepEqual(before.payload,initial.payload);
  assert.equal((await f.propose({...sample,request_id:'same-body'})).id,a.id);
  await assert.rejects(f.propose({...sample,name:'changed'}),/different trip/);
  await assert.rejects(f.propose({...sample,action:'confirm'}),/Unknown argument "action"/);
  // Old devices cannot replace drafts, but can still sync after draft-only revisions.
  await f.api('/api/user/snapshot',{baseRevision:initial.revision,payload:{...initial.payload,[Travel.KEY]:'{"plans":[]}'}},'PUT');
  const {plans} = await f.api(path);
  assert.equal(plans.length,1); assert.equal(plans[0].added,6); assert.equal(plans[0].skipped,1);
  const {revision} = await f.api('/api/user/snapshot');
  const input = {action:'confirm',owner:f.owner,id:a.id,fingerprint:plans[0].fingerprint,revision};
  const other = { ...f.user,userId:'other@example.test',email:'other@example.test' };
  const cookie = f.cookieFor(other);
  const read = await fetch(f.base+path,{headers:{cookie}});
  assert.deepEqual((await read.json()).plans,[]);
  const post = (cookie,origin,body) => fetch(f.base+path,{method:'POST',headers:{cookie,origin,'content-type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await post(cookie,f.base,input)).ok,false);
  assert.equal((await post(f.cookie,'https://other.test',input)).ok,false);
  assert.equal((await post('',f.base,input)).ok,false);
  assert.equal((await post(f.cookie,f.base,{...input,fingerprint:''})).ok,false);
  const results = await Promise.all([post(f.cookie,f.base,input),post(f.cookie,f.base,input)]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  assert.equal((await results.find(r=>r.status===409).json()).code,'SNAPSHOT_CONFLICT');
  const saved = await f.api('/api/user/snapshot');
  assert.equal(book(saved.payload).trips.length,2);
  const [trip,old] = book(saved.payload).trips;
  assert.deepEqual(old,f.old); assert.equal(trip.stops.length,6);
  assert.equal(trip.stops[1].lat,null); assert.equal(trip.stops[1].note,'11:30 · 沿木栈道走到海边');
  assert.equal(todos(saved.payload).filter(s=>s.sourceTripId===trip.id).length,1);
  assert.equal(todos(saved.payload)[0].dueDate,trip.startDate);
  assert.equal((await f.propose()).status,'applied');
  await assert.rejects(f.api('/api/user/snapshot',{baseRevision:revision,payload:initial.payload},'PUT'),/changed/);
  const revert = {...input,action:'undo',revision:saved.revision};
  assert.equal((await f.api(path,revert)).plan.status,'undone');
  await assert.rejects(f.api(path,revert),/changed/);
  const restored = (await f.api('/api/user/snapshot')).payload;
  assert.deepEqual(book(restored),book(initial.payload)); assert.deepEqual(todos(restored),todos(initial.payload));
  assert.equal((await f.propose()).status,'undone');
  assert.equal((await f.api(path)).plans.length,1);
});

test('Existing trip: deduplicate by date, normalized stop and time, append only and undo by ids', () => {
  const original = {id:'prior',destination:'槟城',name:'老行程',startDate:sample.days[0].date,endDate:sample.days[2].date,
    stops:[{id:'a',title:' 姓周桥 ',day:1,note:''},{id:'b',title:'升旗山',day:2,note:'14:00 · 下午'}],
    reservations:[{id:'hotel',title:'Demo Hotel'}],extra:'unchanged'};
  const payload = withBook(draft(),[original]);
  const plan = preview(payload);
  assert.equal(plan.target,'老行程'); assert.equal(plan.added,5); assert.equal(plan.skipped,2);
  const changed = confirm(payload);
  assert.equal(book(changed).trips.length,1);
  assert.equal(book(changed).trips[0].stops.length,7);
  assert.equal(changed['todo-app-v2'],undefined);
  const trips = book(changed).trips;
  trips[0].stops[0].title = '手工改名';
  trips[0].stops.push({id:'manual',title:'另加',day:2});
  const kept = book(undo(withBook(changed,trips))).trips[0];
  assert.deepEqual(kept,{...original,stops:[{...original.stops[0],title:'手工改名'},original.stops[1],trips[0].stops.at(-1)]});
  trips[0].stops[2].title = '修改新增地点';
  assert.throws(() => undo(withBook(changed,trips)),/changed/);
});

test('All-duplicate import, changed targets, overlapping dates and shared trips fail closed', () => {
  const first = draft(), pending = preview(first);
  const done = confirm(first), original = book(done).trips[0];
  const again = Travel.propose(done,{...sample,request_id:'new-key'},Date.now()+100).payload;
  assert.equal(preview(again).added,0); assert.throws(() => confirm(again));
  const merged = withBook(first,[original]);
  assert.throws(() => confirm(merged,pending));
  const mapped = writeStore(merged,'travel-shared-v1',{mappings:{[original.id]:'team1'}});
  assert.equal(preview(mapped).blocked,'shared');
  for (const payload of [mapped,withBook(first,[{...original,endDate:'2027-01-16'}]),withBook(first,[original,{...original,id:'second'}])]) {
    assert.ok(preview(payload).blocked); assert.throws(() => confirm(payload));
  }
  const dismissed = Travel.change(first,{action:'dismiss',id:pending.id}).payload;
  assert.equal(Travel.visible(dismissed).length,0);
  assert.throws(() => confirm(dismissed,pending));
});

test('Undo refuses edited or shared trips, changed linked tasks, receipts, notes, budgets and in-use tasks', () => {
  const done = confirm(draft()), trip = book(done).trips[0];
  const id = trip.id, task = todos(done)[0];
  const cases = [
    ['travel-book-v1',{trips:[{...trip,reservations:[{id:'ticket'}]}]}],
    ['travel-shared-v1',{mappings:{[id]:'shared'}}],
    ['todo-app-v2',{todos:[{...task,completed:true}]}],
    ['tally-book-v1',{records:[{tripId:id}]}], ['tally-book-v1',{tripBudgets:{[id]:{amount:50}}}],
    ['dayfly-notes-v1',{notes:[{links:[{type:'trip',id}]}]}],
    ['dayfly-focus-v1',{active:{taskId:task.id}}],
    ['calendar-app-v1',{reminders:[{linkedTodoId:task.id}]}],
    ['planner-app-v1',{boards:{p:{entries:[{linkedTodoId:task.id}]}}}],
  ];
  for (const [key,value] of cases) assert.throws(() => undo(writeStore(done,key,value)),/changed/);
  assert.throws(() => undo({...done,'travel-book-v1':'corrupt'}));
  assert.throws(() => undo({...done,'tally-book-v1':'corrupt'}));
});

test('Dates, limits, coordinates and time validated without truncation. Free days and text-only stops survive.', () => {
  const s = {title:'Text only'};
  const one = (stops,date = '2027-02-01') => ({...sample,days:[{date,stops}]});
  for (const invalid of [one([s],'2027-02-29'),one([]),one([null]),one([{...s,time:'25:00'}]),one([{...s,lat:5}]),
    one([{...s,lat:5,lng:188}]),one([{...s,note:'a'.repeat(160),time:'10:00'}]),one(Array(121).fill(s)),
    {...sample,days:[sample.days[0],sample.days[2]]},{...sample,days:[null]},{...sample,request_id:'bad id'}]) {
    assert.throws(() => Travel.propose({},invalid,Date.now()),{code:'INVALID_TRAVEL_PLAN'});
  }
  const data = one([s]); data.days.push({date:'2027-02-02',stops:[]});
  const p = Travel.propose({},data,Date.now()).payload;
  assert.deepEqual(preview(p).days[1].stops,[]);
  const saved = book(confirm(p)).trips[0];
  assert.equal(saved.lat,null); assert.equal(saved.stops[0].lng,null);
  assert.equal(Travel.visible(p,Date.now()+31*86400000).length,0);
  const core = require('../workspace-tools-core');
  const target = {getItem:()=>null};
  const plan = core.prepare(JSON.stringify({'travel-book-v1':{trips:[saved]}}),'json',target);
  const restored = book(plan.payload).trips[0];
  assert.equal(restored.lat,null);
  assert.deepEqual(restored.stops,saved.stops);
  assert.throws(() => core.prepare(JSON.stringify({'travel-book-v1':{trips:[{...saved,stops:[{...saved.stops[0],lat:1}]}]}}),'json',target));
});

test('No destination or a partial date match never allows appending or mislabels stops from a different day', () => {
  const previous = book(confirm(draft())).trips[0];
  for (const change of [{destination:''},{destination:'  '},{destination:'Malacca'},{startDate:'2027-01-14'}]) {
    const state = withBook(draft(),[{...previous,...change}]);
    const plan = preview(state);
    assert.equal(plan.blocked,'overlap');
    assert.equal(plan.skipped,1); // Only the repeat within the proposal.
    assert.equal(plan.days[0].stops[0].duplicate,false);
    assert.throws(() => confirm(state),{statusCode:409});
  }
});

test('Manual time ranges and time prefixes keep distinct visits at the same place', () => {
  const previous = book(confirm(draft())).trips[0];
  for (const note of ['14:00-15:00 参观','14:00·下午','14:00出发','１４：００ 出发']) {
    const item = {...previous.stops[0],note};
    const state = withBook(draft(),[{...previous,stops:[item]}]);
    assert.equal(preview(state).days[0].stops[0].duplicate,false);
    item.note = '09:00出发';
    assert.equal(preview(withBook(state,[{...previous,stops:[item]}])).days[0].stops[0].duplicate,true);
  }
});

test('Undo stops safely with a typed conflict on malformed linked rows and linked settlements', () => {
  const state = confirm(draft()), tripId = book(state).trips[0].id;
  for (const [key,value] of [
    ['planner-app-v1',{boards:{bad:null}}],['planner-app-v1',{boards:{bad:{entries:[null]}}}],
    ['tally-book-v1',{records:[null]}],['tally-book-v1',{settlements:[{tripId}]}],
    ['dayfly-notes-v1',{notes:[{links:[null]}]}], ['calendar-app-v1',{reminders:'broken'}],
  ]) assert.throws(() => undo(writeStore(state,key,value)),{statusCode:409,code:'TRAVEL_CHANGED'});
});
