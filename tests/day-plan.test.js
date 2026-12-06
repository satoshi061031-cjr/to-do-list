const test = require('node:test');
const assert = require('node:assert/strict');
const DayPlan = require('../server/day-plan');
const { readStore, writeStore } = require('../server/snapshot-values');
const now = Date.parse('2026-12-06T01:00:00Z'), date = '2026-12-06', zone = 'Asia/Kuala_Lumpur';
const key = 'todo-app-v2';
function fixture() {
  const todos = ['a', 'b'].map(id => ({ id, text: id, completed: false, dueDate: date, notes: 'keep' }));
  const cal = { reminders: [{ id: 'm', text: 'Meeting', date, startTime: '13:15', endTime: '14:00' }] };
  return DayPlan.propose(writeStore(writeStore({}, key, { todos }), 'calendar-app-v1', cal),
    { requestId: 'one', start: '13:00', duration: 45 }, zone, now);
}
function apply(outcome, action, input = {}) {
  return DayPlan.change(outcome.payload, { id: outcome.plan.id, version: outcome.plan.version, action, ...input }, now);
}
function edit(outcome, field, value) {
  const store = readStore(outcome.payload, key);
  store.todos[1][field] = value;
  return { ...outcome, payload: writeStore(outcome.payload, key, store) };
}
test('phone edit after preview rejects the entire multi-task plan; deadline and calendar are preserved', () => {
  const draft = fixture();
  assert.deepEqual(draft.plan.items.map(i => i.start), ['14:00', '14:45']);
  const changed = edit(draft, 'notes', 'phone edit');
  assert.throws(() => apply(changed, 'confirm'), /edited/);
  assert.equal(readStore(changed.payload, key).todos[0].plannedDate, undefined);
  assert.equal(readStore(changed.payload, key).todos[1].notes, 'phone edit');
});
test('revise, confirm and undo use original IDs; duplicate calls are write-free', () => {
  const draft = fixture();
  assert.throws(() => apply(draft, 'revise', { taskId: 'a', start: '13:20' }), /overlaps/);
  const revised = apply(draft, 'revise', { taskId: 'a', start: '16:00' });
  assert.throws(() => apply(revised, 'confirm', { version: draft.plan.version }), /changed/);
  const saved = apply(revised, 'confirm');
  assert.throws(() => apply(saved, 'confirm', { version: 1 }), /changed/);
  assert.equal(apply(saved, 'confirm', { version: revised.plan.version }).payload, undefined);
  assert.deepEqual(readStore(saved.payload, key).todos.map(t => [t.id, t.plannedTime, t.dueDate]), [['a', '16:00', date], ['b', '14:45', date]]);
  const undone = apply(edit(saved, 'notes', 'later annotation'), 'undo');
  assert.equal(readStore(undone.payload, key).todos[1].notes, 'later annotation');
  assert.ok(readStore(undone.payload, key).todos.every(t => t.plannedTime === null));
  assert.equal(apply(undone, 'undo', { version: saved.plan.version }).payload, undefined);
  assert.throws(() => apply(undone, 'confirm'), /changed/);
});
test('undo is all-or-nothing when a phone moved or completed any task', () => {
  const saved = apply(fixture(), 'confirm');
  for (const changed of [edit(saved, 'plannedTime', '17:30'), edit(saved, 'completed', true)]) {
    assert.throws(() => apply(changed, 'undo'), /overwrite/);
    assert.equal(readStore(changed.payload, key).todos[0].plannedTime, '14:00');
  }
});
test('new overlapping meeting and next-day confirmation are rejected', () => {
  const draft = fixture();
  const payload = writeStore(draft.payload, 'calendar-app-v1', { reminders: [{ id: 'new', text: 'Meeting', date, startTime: '14:15', endTime: '14:30' }] });
  assert.throws(() => apply({ ...draft, payload }, 'confirm'), /overlaps/);
  assert.throws(() => DayPlan.change(draft.payload, { action: 'confirm', ...draft.plan }, now + 86400000), /expired/);
});
test('undo across midnight and two proposals assigning the identical slot honor the later confirmation', () => {
  const first = apply(fixture(), 'confirm');
  assert.equal(DayPlan.visible(first.payload, now + 86400000)[0].id, first.plan.id);
  const second = DayPlan.propose(first.payload, { requestId: 'another', ids: ['a'], start: '14:00', duration: 45 }, zone, now);
  const saved = apply(second, 'confirm');
  assert.throws(() => DayPlan.change(saved.payload, { id: first.plan.id, version: first.plan.version, action: 'undo' }, now), /overwrite/);
});
test('several stale blocks can be repaired one at a time while confirmation still validates them all', () => {
  const draft = fixture();
  const payload = writeStore(draft.payload, 'calendar-app-v1', { reminders: [{ id:'new', text:'Call', date, startTime:'14:00', endTime:'16:00' }] });
  const first = apply({ ...draft, payload }, 'revise', { taskId:'a', start:'16:00' });
  assert.throws(() => apply(first, 'confirm'), /overlaps/);
  const second = apply(first, 'revise', { taskId:'b', start:'17:00' });
  assert.equal(apply(second, 'confirm').plan.status,'applied');
});
test('only a contiguous sequence of proposal-only writes permits old clients to sync with an older revision', () => {
  const draft = fixture();
  const row = DayPlan.markDraftOnly(draft.payload, {}, 3);
  const later = DayPlan.markDraftOnly(draft.payload, row, 4);
  assert.ok(DayPlan.canRebase(later, 3, 5));
  assert.ok(!DayPlan.canRebase(later, 2, 5));
  assert.ok(!DayPlan.canRebase(later, 3, 6));
});
test('retry after midnight returns the original receipt and linked reminders are never duplicated', () => {
  const draft = fixture();
  const same = DayPlan.propose(draft.payload, { requestId:'one', start:'13:00', duration:45 }, zone, now + 86400000);
  assert.equal(same.plan.id,draft.plan.id); assert.equal(same.payload,undefined);
  const payload = writeStore(draft.payload, 'calendar-app-v1', {reminders:[{id:'r',linkedTodoId:'a',date,text:'Linked'}]});
  assert.throws(()=>DayPlan.propose(payload,{requestId:'linked',ids:['a']},zone,now),/No matching/);
});
test('undo refuses a new meeting occupying the original time', () => {
  const payload = writeStore({}, key, {todos:[{id:'t',text:'Write',completed:false,plannedDate:date,plannedTime:'10:00',estimateMinutes:30}]});
  const draft = DayPlan.propose(payload,{requestId:'move',ids:['t'],start:'14:00'},zone,now);
  const saved = apply(draft,'confirm');
  const next = writeStore(saved.payload,'calendar-app-v1',{reminders:[{id:'busy',text:'Call',date,startTime:'10:10',endTime:'10:40'}]});
  assert.throws(()=>apply({...saved,payload:next},'undo'),/occupied/);
});
