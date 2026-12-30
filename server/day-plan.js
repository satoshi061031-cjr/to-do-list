// A proposal and its task edits share a snapshot revision, so confirmation and undo are atomic.
const { createHash, randomUUID } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { readStore, writeStore } = require('./snapshot-values');
const { dateInZone } = require('./quick-add');
const Fields = require('../task-fields');
const KEY = 'dayfly-day-plans-v1', TASKS = 'todo-app-v2', CALENDAR = 'calendar-app-v1';
const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
const minutes = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const clock = n => String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
const fail = (message, statusCode = 409) => { throw Object.assign(new Error(message), { statusCode, expose: true }); };
function collection(payload, key, field) {
  if (!Object.hasOwn(payload, key)) return { [field]: [] };
  const store = readStore(payload, key);
  if (!Array.isArray(store?.[field])) fail('Workspace data could not be read.');
  return store;
}
const history = payload => collection(payload, KEY, 'plans').plans;
function signature(task) {
  const fields = Fields.fields(task);
  delete fields.createdAt;
  return createHash('sha256').update(JSON.stringify([fields, task.text, task.completed, task.dueDate || null, task.dueTime || null,
    task.categoryId || null, task.repeat || null, task.externalEventId || null])).digest('hex');
}
const keys = ['plannedDate', 'plannedTime', 'estimateMinutes', 'planDeferred', 'inbox'];
function planFields(task) {
  const fields = Fields.fields(task);
  return Object.fromEntries(keys.map(key => [key, fields[key]]));
}
function markDraftOnly(next, previous, revision) {
  const old = readStore(previous, KEY)?.privateRevisions;
  // The private revision span covers both day and travel proposals.
  const data = collection(next, KEY, "plans");
  data.privateRevisions = { from: old?.through === revision ? old.from : revision, through: revision + 1 };
  return writeStore(next, KEY, data);
}
function canRebase(payload, base, revision) {
  const span = readStore(payload, KEY)?.privateRevisions;
  return Number.isSafeInteger(base) && span?.through === revision && base >= span.from && base < revision;
}
function occupied(payload, date, excluded) {
  const tasks = collection(payload, TASKS, 'todos').todos;
  const reminders = collection(payload, CALENDAR, 'reminders').reminders;
  const blocks = [];
  function add(label, time, end, duration, id) {
    if (!timePattern.test(time)) return;
    const start = minutes(time);
    blocks.push({ label, start, end: timePattern.test(end) && minutes(end) > start ? minutes(end) : Math.min(1440, start + duration), id });
  }
  for (const item of reminders) {
    if (item.date === date) add(item.text, item.startTime, item.endTime, 60, item.id);
  }
  for (const task of tasks) {
    if (excluded.has(task.id) || task.completed) continue;
    if (task.plannedDate === date && timePattern.test(task.plannedTime))
      add(task.text, task.plannedTime, null, Fields.fields(task).estimateMinutes || 60, task.id);
    else if (task.dueDate === date && (!task.plannedDate || !task.plannedTime))
      add(task.text, task.dueTime, null, Fields.fields(task).estimateMinutes || 60, task.id);
  }
  return blocks.sort((a, b) => a.start - b.start);
}
function localMinute(now, zone) {
  return minutes(new Intl.DateTimeFormat('en-GB', { timeZone: zone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).format(now));
}
function view(plan) {
  const { id, version, date, zone, status, start, end, busy, items } = plan;
  return { id, version, date, zone, status, start, end, busy,
    items: items.map(({ id, title, start, duration, originalStart }) => ({ id, title, start, duration, originalStart, end: clock(minutes(start) + duration) })) };
}
function propose(payload, { ids, start = '09:00', end = '23:59', duration, requestId }, zone, now) {
  const date = dateInZone(now, zone);
  if (typeof requestId !== 'string' || !/^[\w-]{1,80}$/.test(requestId) || !timePattern.test(start) || !timePattern.test(end) ||
      start >= end || (duration !== undefined && (!Number.isInteger(duration) || duration < 5 || duration > 480)) ||
      (ids !== undefined && (!Array.isArray(ids) || !ids.length || ids.length > 8 || new Set(ids).size !== ids.length || ids.some(id => typeof id !== 'string' || !id || id.length > 180)))) fail('Invalid task IDs, request ID, scheduling window or duration.', 400);
  const plans = history(payload);
  const intent = JSON.stringify([ids || null, start, end, duration || null]);
  const repeated = plans.find(p => p.requestId === requestId);
  if (repeated) {
    if (repeated.intent !== intent) fail('This request ID already belongs to a different instruction.');
    return { plan: view(repeated) };
  }
  const tasks = collection(payload, TASKS, 'todos').todos;
  const linked = new Set(collection(payload, CALENDAR, 'reminders').reminders.map(r => r.linkedTodoId).filter(Boolean));
  const available = tasks.filter(t => !t.completed && !t.sourceReminderId && !t.externalEventId && !linked.has(t.id));
  const selected = ids ? ids.map(id => available.find(t => t.id === id)) :
    available.filter(t => (t.dueDate === date || t.todayPinDate === date) && !t.plannedDate && !t.dueTime);
  if (!selected.length || selected.some(t => !t)) fail('No matching open tasks. Choose existing tasks using list_tasks.');
  if (selected.length > 8) fail('Choose up to eight task IDs for this plan.');
  const busy = occupied(payload, date, new Set(selected.map(t => t.id)));
  let cursor = Math.max(minutes(start), Math.ceil(localMinute(now, zone) / 5) * 5);
  const items = selected.map(task => {
    const length = duration || Fields.fields(task).estimateMinutes || 30;
    for (const block of busy) if (cursor < block.end && cursor + length > block.start) cursor = block.end;
    if (cursor + length > minutes(end)) fail('The remaining window cannot fit all selected tasks. Choose fewer tasks or a wider window.');
    const item = { id: task.id, title: task.text, before: planFields(task), signature: signature(task), start: clock(cursor), originalStart: clock(cursor), duration: length };
    cursor += length;
    return item;
  });
  // Retain every receipt for today, including undone plans; never evict a live undo on a retry.
  const weekAgo = dateInZone(now - 7 * 86400000, zone);
  const retained = plans.filter(p => p.date >= weekAgo);
  if (retained.filter(p => p.date === date).length >= 24) fail('Daily proposal limit reached.');
  const plan = { id: randomUUID(), requestId, intent, version: 1, status: 'draft', date, zone, start, end, items,
    busy: busy.slice(0, 64).map(b => ({ title: String(b.label).slice(0, 200), start: clock(b.start), end: clock(b.end) })) };
  return { payload: writeStore(payload, KEY, { plans: [plan, ...retained] }), plan: view(plan) };
}
function change(payload, input, now = Date.now()) {
  const plans = history(payload), plan = plans.find(p => p.id === input.id);
  if (!plan) fail('Proposal not found.', 404);
  const { action } = input;
  const replay = (action === 'confirm' && plan.status === 'applied') || (action === 'undo' && plan.status === 'undone');
  if (replay && input.version === plan.version - 1) return { plan: view(plan) };
  if (plan.version !== input.version || (action === 'undo' ? plan.status !== 'applied' : plan.status !== 'draft')) fail('The proposal changed. Review the latest version.');
  const store = collection(payload, TASKS, 'todos');
  const tasks = new Map(store.todos.map(t => [t.id, t]));
  if (action === 'undo') {
    const laterTasks = new Set(plans.filter(p => p.status === 'applied' && p.appliedSequence > plan.appliedSequence)
      .flatMap(p => p.items.map(item => item.id)));
    for (const item of plan.items) {
      const task = tasks.get(item.id);
      if (!task || laterTasks.has(item.id) || !isDeepStrictEqual(planFields(task), item.after) || task.completed) fail('A scheduled task changed. Undo would overwrite its current schedule.');
    }
    const excluded = new Set(plan.items.map(i => i.id));
    for (const item of plan.items) {
      const restored = { ...tasks.get(item.id), ...item.before };
      const date = restored.plannedDate || restored.dueDate;
      const time = restored.plannedDate ? restored.plannedTime : restored.dueTime;
      if (date && timePattern.test(time)) {
        const start = minutes(time), end = start + (restored.estimateMinutes || 60);
        if (occupied(payload, date, excluded).some(b => start < b.end && end > b.start))
          fail('The original time is now occupied. Undo would overlap another calendar entry.');
      }
      Object.assign(tasks.get(item.id), item.before);
    }
    plan.status = 'undone';
    plan.undoneOn = dateInZone(now, plan.zone);
  } else {
    if (!['confirm', 'revise'].includes(action)) fail('Unknown proposal action.', 400);
    if (dateInZone(now, plan.zone) !== plan.date) fail('This proposal has expired. Request a new plan.');
    if (action === 'revise') {
      const item = plan.items.find(i => i.id === input.taskId);
      if (!item || typeof input.start !== 'string' || !timePattern.test(input.start)) fail('Choose a task and a valid time.', 400);
      item.start = input.start;
    }
    const blocks = occupied(payload, plan.date, new Set(plan.items.map(item => item.id)));
    if (action === 'revise') {
      for (const other of plan.items.filter(i => i.id !== input.taskId)) {
        blocks.push({ start: minutes(other.start), end: minutes(other.start) + other.duration });
      }
    }
    for (const item of plan.items) {
      if (action === 'revise' && item.id !== input.taskId) continue;
      const task = tasks.get(item.id);
      if (!task || signature(task) !== item.signature) fail('A task was edited. Request a fresh proposal before applying it.');
      const start = minutes(item.start), end = start + item.duration;
      if (start < localMinute(now, plan.zone) || end >= 1440 || blocks.some(b => start < b.end && end > b.start)) fail('This time is past or overlaps an existing block. Choose another time.');
      blocks.push({ start, end });
      if (action === 'confirm') {
        Object.assign(task, { plannedDate: plan.date, plannedTime: item.start, estimateMinutes: item.duration, planDeferred: false, inbox: false });
        item.after = planFields(task);
      }
    }
    if (action === 'confirm') {
      plan.status = 'applied';
      plan.appliedSequence = 1 + Math.max(0, ...plans.map(p => p.appliedSequence || 0));
    }
  }
  plan.version++;
  const next = action === 'revise' ? payload : writeStore(payload, TASKS, store);
  return { payload: writeStore(next, KEY, { plans }), plan: view(plan) };
}
function visible(payload, now) {
  return history(payload).filter(p => p.date === dateInZone(now, p.zone) ||
    p.undoneOn === dateInZone(now, p.zone) || (p.status === 'applied' && p.date >= dateInZone(now - 7 * 86400000, p.zone))).map(view);
}
module.exports = { KEY, propose, change, visible, markDraftOnly, canRebase };
