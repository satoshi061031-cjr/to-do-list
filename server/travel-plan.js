// MCP can only stage an itinerary. Inspection, confirmation and undo require
// an owner session. All affected stores share one optimistic snapshot write.
const { createHash, randomUUID } = require('node:crypto');
const { signature } = require('../record-history-core');
const { readStore, writeStore } = require('./snapshot-values');
const Fields = require('../task-fields');
const KEY = 'ghostly-travel-plans-v1', TRIPS = 'travel-book-v1', TASKS = 'todo-app-v2';
const time = /^([01]\d|2[0-3]):[0-5]\d$/;
const requestId = /^[A-Za-z0-9_-]{1,80}$/;
const textSchema = maxLength => ({ type: 'string', minLength: 1, maxLength });
const tool = {
  name: 'propose_travel_plan', title: 'Preview a trip in Travel',
  description: 'Send a draft only. The owner reviews duplicates by day, confirms and can undo in Travel. Supply consecutive local dates, empty stops on free days, up to 120 stops total. Omit both coordinates unless known. Time plus note must fit 160 characters. Reuse request_id on retry. Never claim that a draft was imported.',
  inputSchema: { type: 'object', additionalProperties: false, required: ['request_id', 'name', 'destination', 'days'],
    properties: { request_id: { type: 'string', pattern: requestId.source }, name: textSchema(60), destination: textSchema(80),
      days: { type: 'array', minItems: 1, maxItems: 31, items: { type: 'object', additionalProperties: false, required: ['date','stops'],
        properties: { date: { type: 'string', format: 'date' }, stops: { type: 'array', maxItems: 120,
          items: { type: 'object', additionalProperties: false, required: ['title'], properties: {
            title: textSchema(80), time: { type: 'string', pattern: time.source }, note: textSchema(160),
            lat: { type: 'number', minimum: -90, maximum: 90 }, lng: { type: 'number', minimum: -180, maximum: 180 },
          } } } } } } } },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
};
const hash = value => createHash('sha256').update(signature(value)).digest('hex');
function reject(message = 'Travel data changed. Review again.', statusCode = 409, code = 'TRAVEL_CHANGED') {
  throw Object.assign(new Error(message), { statusCode, code, expose: true });
}
function expect(condition, message) {
  if (!condition) reject(message, 400, 'INVALID_TRAVEL_PLAN');
}
function shape(value, fields) {
  expect(value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(k => fields.includes(k)),
    'Unexpected travel plan fields.');
}
function text(value, limit) {
  expect(typeof value === 'string' && value.trim() && value.length <= limit && !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value),
    'Use short, single-line text for the trip and each stop.');
  return value.trim();
}
function parse(input) {
  shape(input, ['name','destination','request_id','days']);
  expect(typeof input.request_id === 'string' && requestId.test(input.request_id), 'Provide a stable request_id.');
  expect(Array.isArray(input.days) && input.days.length && input.days.length <= 31, 'Supply 1–31 consecutive days.');
  let count = 0;
  const days = input.days.map((day, index) => {
    shape(day, ['date','stops']);
    expect(typeof day.date === 'string' && Fields.validDate(day.date) && (!index ||
      Date.parse(day.date) - Date.parse(input.days[index - 1].date) === 86400000), 'Use consecutive YYYY-MM-DD dates.');
    expect(Array.isArray(day.stops) && (count += day.stops.length) <= 120, 'Supply at most 120 stops, including empty days.');
    const stops = day.stops.map(s => {
      shape(s, ['title','time','note','lat','lng']);
      if (s.time !== undefined) expect(typeof s.time === 'string' && time.test(s.time), 'Use a 24-hour HH:MM time.');
      if (s.lat !== undefined || s.lng !== undefined) {
        expect(Number.isFinite(s.lat) && Number.isFinite(s.lng) && Math.abs(s.lat) <= 90 && Math.abs(s.lng) <= 180,
          'Provide valid lat and lng together, or omit both.');
      }
      const stop = { title: text(s.title,80), time: s.time || '', note: s.note === undefined ? '' : text(s.note,160),
        lat: s.lat ?? null, lng: s.lng ?? null };
      expect(stopNote(stop).length <= 160, 'The combined time and note exceed 160 characters.');
      return stop;
    });
    return { date: day.date, stops };
  });
  expect(count, 'Supply at least one stop.');
  return { name: text(input.name,60), destination: text(input.destination,80), days };
}
const stopNote = s => [s.time, s.note].filter(Boolean).join(' · ');
function store(payload,key,defaults = {}) {
  if (!Object.hasOwn(payload,key)) return defaults;
  const data = readStore(payload,key);
  if (!data || typeof data !== 'object' || Array.isArray(data)) reject();
  return data;
}
function rows(items) {
  if (!Array.isArray(items) || items.some(v => !v || typeof v !== 'object' || Array.isArray(v))) reject();
  return items;
}
function records(payload,key,field,defaults = {}) {
  const data = store(payload,key,{ [field]: [], ...defaults });
  rows(data[field]);
  return data;
}
const history = payload => records(payload,KEY,'plans').plans;
const keep = (p, now) => p.updatedAt > now - 30 * 86400000;
const save = (payload,plans) => writeStore(payload,KEY,{ plans });
function propose(payload,raw,now) {
  const data = parse(raw), digest = hash(data);
  const plans = history(payload).filter(p => keep(p,now));
  let plan = plans.find(p => p.requests.includes(raw.request_id));
  if (plan && plan.digest !== digest) reject('request_id already belongs to a different trip.');
  let changed = false;
  if (!plan) {
    plan = plans.find(p => p.digest === digest && p.status === 'draft');
    if (!plan) {
      if (plans.filter(p => p.status === 'draft').length >= 12 || plans.length >= 100) reject('Travel inbox full. Review pending trips first.');
      plan = { id: randomUUID(), status: 'draft', requests: [], digest, updatedAt: now, ...data };
      plans.unshift(plan);
    }
    if (plan.requests.length >= 50) reject('Retry with the original request_id.');
    plan.requests.push(raw.request_id);
    changed = true;
  }
  // Only return a receipt. The tool has no permission to read the travel book.
  return { payload: changed ? save(payload,plans) : undefined, result: {
    text: 'Travel proposal: ' + plan.status + '. Open Travel to review. This call did not import any stops.',
    data: { id: plan.id, status: plan.status, days: data.days.length, path: 'travel.html' },
  } };
}
const normalized = s => String(s || '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ');
const clock = note => /^([01]\d|2[0-3]):[0-5]\d(?!\d)/.exec(normalized(note))?.[0] || '';
function shared(payload,trip) {
  const state = store(payload,'travel-shared-v1');
  return Boolean(trip.role || trip.ownerUserId || trip.id.startsWith('shared:') || state.mappings?.[trip.id]);
}
function inspect(payload,plan,book) {
  const start = plan.days[0].date, end = plan.days.at(-1).date;
  const matches = book.trips.filter(trip => trip.startDate <= end && trip.endDate >= start &&
    (normalized(trip.destination) === normalized(plan.destination) || normalized(trip.name) === normalized(plan.name)));
  const target = matches.length === 1 ? matches[0] : null;
  if (target && (typeof target.id !== 'string' || !target.id || !Array.isArray(target.stops) ||
      book.trips.filter(t => t.id === target.id).length !== 1)) reject();
  let blocked = '';
  if (matches.length > 1 || (target && (target.startDate !== start || target.endDate !== end ||
      normalized(target.destination) !== normalized(plan.destination)))) blocked = 'overlap';
  else if (target && shared(payload,target)) blocked = 'shared';
  // Day numbers only line up for the exact same trip dates.
  const known = (blocked || !target ? [] : rows(target.stops)).map(s => ({ day: s.day, title: normalized(s.title), time: clock(s.note) }));
  let added = 0, skipped = 0;
  const days = plan.days.map(({date,stops},index) => ({
    date, stops: stops.map(s => {
      const title = normalized(s.title);
      const duplicate = known.some(k => k.day === index + 1 && k.title === title && (!k.time || !s.time || k.time === s.time));
      if (!duplicate) {
        known.push({ day: index + 1, title, time: s.time });
        added++;
      } else skipped++;
      return { ...s, duplicate };
    }),
  }));
  if (!blocked && (added + (target?.stops.length || 0) > 500 || (!target && book.trips.length >= 100))) blocked = 'capacity';
  const preview = { target: target?.name || '', days, added, skipped, blocked };
  // Bind the user's click to the exact preview, even if prepare() syncs a
  // different target under the same name just before confirmation.
  return { ...preview, fingerprint: hash([plan.id, target?.id, preview]), target };
}
function view(payload,plan,book) {
  const { id, name, status, destination } = plan;
  const summary = { id, name, status, destination, start: plan.days[0].date, end: plan.days.at(-1).date };
  if (status !== 'draft') return { ...summary, added: plan.added, skipped: plan.skipped, target: plan.target };
  const preview = inspect(payload,plan,book);
  return { ...summary, ...preview, target: preview.target?.name || '' };
}
const trips = payload => records(payload,TRIPS,'trips',{ version: 5, activeTripId: null });
const tasks = payload => records(payload,TASKS,'todos',{ categories: [], selectedCategoryKey: '__all__' });
function visible(payload,now = Date.now()) {
  const plans = history(payload).filter(p => keep(p,now) && p.status !== 'dismissed');
  const book = trips(payload);
  return plans.sort((a,b) => b.updatedAt - a.updatedAt).map(p => view(payload,p,book));
}
function apply(payload,plan,book,input,now) {
  const preview = inspect(payload,plan,book);
  const { added, skipped, target, days, blocked, fingerprint } = preview;
  if (blocked || !added || !input.fingerprint || input.fingerprint !== fingerprint) reject();
  const stops = days.flatMap(({stops},index) => stops.filter(s => !s.duplicate).map(s => ({
    id: randomUUID(), day: index + 1, title: s.title, note: stopNote(s), lat: s.lat, lng: s.lng,
  })));
  const receipt = { stopIds: stops.map(s => s.id), addedHash: hash(stops) };
  if (target) {
    target.stops.push(...stops);
    receipt.tripId = target.id;
    receipt.original = hash([target.name, target.destination, target.startDate, target.endDate]);
  } else {
    const todo = tasks(payload);
    if (todo.todos.length >= 1000) reject('Task limit reached.',409,'TRAVEL_CAPACITY');
    const id = randomUUID(), linkedTodoId = randomUUID(), point = stops.find(s => s.lat !== null);
    const trip = { id, linkedTodoId, name: plan.name, destination: plan.destination, startDate: days[0].date,
      endDate: days.at(-1).date, lat: point?.lat ?? null, lng: point?.lng ?? null, zoom: 12, stops, reservations: [] };
    const task = { ...Fields.fields({ createdAt: now }), id: linkedTodoId, text: plan.name, completed: false,
      dueDate: trip.startDate, dueTime: null, categoryId: null, repeat: null, sourceTripId: id, sourceTripName: plan.name,
      sourceTripDate: trip.startDate, remindAt: null };
    Object.assign(receipt, { tripId: id, previous: book.activeTripId ?? null, tripHash: hash(trip), taskHash: hash(task) });
    book.trips.unshift(trip);
    book.activeTripId = id;
    todo.todos.unshift(task);
    payload = writeStore(payload,TASKS,todo);
  }
  Object.assign(plan,{ receipt, status:'applied', added, skipped, target: target?.name || '' });
  return writeStore(payload,TRIPS,book);
}
function linked(payload,trip) {
  const tally = store(payload,'tally-book-v1');
  const notes = store(payload,'dayfly-notes-v1');
  const task = trip.linkedTodoId;
  const { boards = {} } = store(payload,'planner-app-v1');
  if (!boards || typeof boards !== 'object') reject();
  const linksTrip = row => row.tripId === trip.id;
  const linksTask = item => item.linkedTodoId === task;
  return rows(Object.values(boards)).some(({entries = []}) => rows(entries).some(linksTask)) ||
    rows(tally.records ?? []).some(linksTrip) || rows(tally.settlements ?? []).some(linksTrip) || tally.tripBudgets?.[trip.id] ||
    rows(notes.notes ?? []).some(({links = []}) => rows(links).some(l => l.id === trip.id || l.id === task)) ||
    store(payload,'dayfly-focus-v1').active?.taskId === task ||
    rows(store(payload,'calendar-app-v1').reminders ?? []).some(linksTask);
}
function undo(payload,plan,book) {
  const r = plan.receipt, found = book.trips.filter(t => t.id === r.tripId);
  if (found.length !== 1 || shared(payload,found[0])) reject();
  const trip = found[0];
  if (r.tripHash) {
    const todo = tasks(payload);
    const connected = todo.todos.filter(t => t.id === trip.linkedTodoId || t.sourceTripId === trip.id);
    if (hash(trip) !== r.tripHash || connected.length !== 1 || hash(connected[0]) !== r.taskHash ||
        book.trips.some(t => t !== trip && t.linkedTodoId === trip.linkedTodoId) || linked(payload,trip)) reject();
    todo.todos = todo.todos.filter(t => t.id !== trip.linkedTodoId);
    payload = writeStore(payload,TASKS,todo);
    book.trips = book.trips.filter(t => t.id !== r.tripId);
    if (book.activeTripId === r.tripId) book.activeTripId = book.trips.some(t => t.id === r.previous) ? r.previous : book.trips[0]?.id || null;
  } else {
    const imported = rows(trip.stops).filter(s => r.stopIds.includes(s.id));
    if (hash([trip.name,trip.destination,trip.startDate,trip.endDate]) !== r.original || hash(imported) !== r.addedHash) reject();
    trip.stops = trip.stops.filter(s => !r.stopIds.includes(s.id));
  }
  plan.status = 'undone';
  delete plan.receipt;
  return writeStore(payload,TRIPS,book);
}
function change(payload,input,now = Date.now()) {
  const plans = history(payload);
  const plan = plans.find(p => p.id === input.id);
  if (!plan || !keep(plan,now)) reject();
  const book = trips(payload);
  if (input.action === 'confirm' && plan.status === 'draft') payload = apply(payload,plan,book,input,now);
  else if (input.action === 'undo' && plan.status === 'applied') payload = undo(payload,plan,book);
  else if (input.action === 'dismiss' && ['draft','undone'].includes(plan.status)) plan.status = 'dismissed';
  else reject();
  plan.updatedAt = now;
  // Once confirmed, keep only the undo receipt and date range.
  plan.days = [plan.days[0],plan.days.at(-1)].map(({date}) => ({date}));
  return { payload: save(payload,plans), plan: view(payload,plan,book) };
}
module.exports = { KEY, tool, propose, visible, change };
