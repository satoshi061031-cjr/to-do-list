const { setup } = require('./day-plan-fixture');
const { readStore, writeStore } = require('../server/snapshot-values');
const { fields } = require('../task-fields');
const sample = {
  request_id:'penang-01', name:'槟城慢游', destination:'槟城',
  days:[
    { date:'2027-01-15', stops:[
      { title:'乔治市壁画街', time:'09:00', note:'从亚美尼亚街开始散步', lat:5.4151, lng:100.3373 },
      { title:'姓周桥', time:'11:30', note:'沿木栈道走到海边' },
      { title:'姓周桥', time:'11:30' },
      { title:'旧关仔角', time:'17:30', note:'在海边看日落' },
    ] },
    { date:'2027-01-16', stops:[{ title:'升旗山', time:'08:00' },{ title:'极乐寺', time:'14:30' }] },
    { date:'2027-01-17', stops:[{ title:'槟城植物园', time:'10:00' }] },
  ],
};
async function demo() {
  const f = await setup();
  try {
    const snapshot = await f.api('/api/user/snapshot');
    const old = { id:'old', name:'新加坡周末', destination:'新加坡', linkedTodoId:'old-todo',
      startDate:'2027-01-09', endDate:'2027-01-10', lat:1.28, lng:103.85, zoom:12,
      stops:[{ id:'gardens',day:1,title:'滨海湾花园',note:'',lat:1.28,lng:103.86 }],reservations:[] };
    const tasks = readStore(snapshot.payload,'todo-app-v2');
    tasks.todos.push({ ...fields({ createdAt: Date.now() }), id:old.linkedTodoId,text:old.name,completed:false,
      dueDate:old.startDate,sourceTripId:old.id,sourceTripName:old.name,sourceTripDate:old.startDate });
    let payload = writeStore(snapshot.payload,'travel-book-v1',{ version:5, activeTripId:'old', trips:[old] });
    payload = writeStore(payload,'todo-app-v2',tasks);
    await f.api('/api/user/snapshot',{ baseRevision:snapshot.revision,payload },'PUT');
    return { ...f, old, payload, propose:(data = sample) => f.call('propose_travel_plan',data) };
  } catch (e) { await f.close(); throw e; }
}
module.exports = { demo,sample };
