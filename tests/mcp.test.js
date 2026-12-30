const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { startTestServer } = require("./test-server");
const { createMcp, nextOccurrence, serverOrigins, PROTOCOL_VERSIONS, TOOL_DEFINITIONS } = require("../server/mcp");
const { createQuickAdd } = require("../server/quick-add");
const { encodeValue, readStore, PREFIX } = require("../server/snapshot-values");
const { version } = require("../package.json");

const USER = "a@example.test";
// 23:30 UTC on Jan 31 is already Feb 1 in Shanghai, the time zone captured with the key.
const NOW = Date.UTC(2026, 0, 31, 23, 30);

function memoryStore() {
  const rows = new Map(), keys = new Map();
  let conflictsLeft = 0, onConflict = null;
  return {
    rows, keys, getMcpKey: userId => keys.get(userId),
    failNext(count, change = null) { conflictsLeft = count; onConflict = change; },
    async getSnapshot(userId) { const row = rows.get(userId); return row ? { payload: { ...row.payload }, revision: row.revision } : null; },
    async upsertSnapshot(userId, payload, baseRevision) {
      const row = rows.get(userId);
      if (conflictsLeft > 0 || (row?.revision || 0) !== baseRevision) {
        if (conflictsLeft > 0) { conflictsLeft -= 1; if (row) { row.revision += 1; onConflict?.(row); } }
        throw Object.assign(new Error("conflict"), { statusCode: 409, code: "SNAPSHOT_CONFLICT" });
      }
      rows.set(userId, { payload, revision: baseRevision + 1 }); return { userId, revision: baseRevision + 1 };
    },
  };
}

const tasksFixture = () => ({ custom: "keep", selectedCategoryKey: "__all__", categories: [{ id: "work", name: "Work" }, { id: "home", name: "Home" }], todos: [
  { id: "today-1", text: "Send the invoice", completed: false, dueDate: "2026-02-01", dueTime: "09:30", categoryId: "work", priority: "high", notes: "Keep these notes", sourceMailId: "mail:keep" },
  { id: "today-2", text: "Water the plants", completed: false, dueDate: "2026-02-01", dueTime: null, categoryId: "home", repeat: "weekly" },
  { id: "done-1", text: "Book flights", completed: true, completedAt: NOW - 1000, dueDate: "2026-02-01", categoryId: null },
  { id: "late-1", text: "Renew passport", completed: false, dueDate: "2026-01-20", categoryId: null },
  { id: "soon-1", text: "Dentist follow-up", completed: false, dueDate: "2026-02-03", dueTime: "14:00", categoryId: null },
  { id: "inbox-1", text: "Research standing desks", completed: false, dueDate: null, inbox: true },
  { id: "month-end", text: "Pay rent", completed: false, dueDate: "2026-01-31", repeat: "monthly" },
] });

function fixture({ keyId, extra = {}, secret = "fixture-secret", fetchRate = async () => 7 } = {}) {
  const store = memoryStore(), logs = [];
  const mcp = createMcp({ getSecret: () => secret, getSnapshotStore: () => store, fetchRate, now: () => NOW, log: (...args) => logs.push(args) });
  const issued = mcp.issueKey("A@example.test", "Asia/Shanghai");
  store.keys.set(USER, keyId === undefined ? issued.keyId : keyId);
  store.rows.set(USER, { revision: 3, payload: {
    "dayfly-connections-v1": JSON.stringify({ version: 1, mcpKeyId: keyId === undefined ? issued.keyId : keyId }),
    "todo-app-v2": JSON.stringify(tasksFixture()),
    "tally-book-v1": JSON.stringify({ baseCurrency: "CNY", quickAddKeyId: "quick-add-key-identifier", records: [
      { id: "e1", date: "2026-01-30", amount: 30, category: "Lunch", note: "noodles" },
      { id: "e2", date: "2026-01-31", amount: 10, currency: "USD", fxRate: 7.2, category: "Coffee" },
      { id: "e3", date: "2026-01-15", amount: 300, category: "Dinner", scope: "shared" },
      { id: "e4", date: "2025-12-31", amount: 99, category: "Lunch" },
    ] }),
    "calendar-app-v1": JSON.stringify({ version: 1, selectedDate: "2026-02-01", reminders: [
      { id: "rem-1", date: "2026-02-02", text: "Team standup", startTime: "10:00", endTime: "10:30", priority: "high", linkedTodoId: "linked-1" },
      { id: "rem-2", date: "2026-02-05", text: "Mum's birthday", startTime: null, endTime: null, priority: "medium" },
    ] }),
    "todo-theme": "dark",
    ...extra,
  } });
  const send = async (message, { headers = {}, pathKey, method, ip = "203.0.113.5", raw } = {}) => {
    const result = await mcp.handle({ method, pathKey, ip, allowedOrigins: ["https://dayfly.example"],
      headers: { authorization: `Bearer ${issued.token}`, ...headers }, body: raw ?? JSON.stringify(message) });
    return { ...result, json: result.body ? JSON.parse(result.body) : null };
  };
  let nextId = 1;
  const rpc = async (method, params, options) => (await send({ jsonrpc: "2.0", id: nextId++, method, ...(params === undefined ? {} : { params }) }, options)).json;
  const call = async (name, args) => (await rpc("tools/call", { name, arguments: args })).result;
  const stored = key => readStore(store.rows.get(USER).payload, key);
  const revision = () => store.rows.get(USER).revision;
  return { store, mcp, issued, send, rpc, call, stored, revision, logs };
}

test("initialize negotiates the protocol version and describes the tools", async () => {
  const { rpc } = fixture();
  for (const requested of PROTOCOL_VERSIONS) assert.equal((await rpc("initialize", { protocolVersion: requested, capabilities: {}, clientInfo: { name: "test", version: "1" } })).result.protocolVersion, requested);
  const init = (await rpc("initialize", { protocolVersion: "2099-01-01", capabilities: {} })).result;
  assert.equal(init.protocolVersion, "2025-06-18");
  assert.deepEqual(init.capabilities, { tools: { listChanged: false } });
  assert.deepEqual(init.serverInfo, { name: "dayfly", version });
  assert.match(init.instructions, /Asia\/Shanghai; today is 2026-02-01/);
  assert.equal((await rpc("initialize", { capabilities: {} })).error.code, -32602);
  assert.deepEqual((await rpc("ping")).result, {});

  const { tools } = (await rpc("tools/list", {})).result;
  assert.deepEqual(tools.map(tool => tool.name), ["list_tasks", "add_task", "complete_task", "update_task", "list_expenses", "add_expense", "list_events", "add_reminder", "propose_day_plan", "propose_travel_plan"]);
  for (const tool of tools) {
    assert.equal(tool.inputSchema.type, "object"); assert.equal(tool.inputSchema.additionalProperties, false);
    assert.ok(tool.description.length > 40 && tool.title, tool.name);
    assert.equal(tool.annotations.readOnlyHint, tool.name.startsWith("list_"));
  }
  assert.deepEqual(tools, TOOL_DEFINITIONS);
});

test("JSON-RPC framing: notifications, errors, batches, versions and methods", async () => {
  const { send, rpc } = fixture();
  const notification = await send({ jsonrpc: "2.0", method: "notifications/initialized" });
  assert.equal(notification.status, 202); assert.equal(notification.body, "");
  assert.equal((await send({ jsonrpc: "2.0", id: 9, result: {} })).status, 202, "a client's response needs no answer");

  const unknown = await send({ jsonrpc: "2.0", id: 1, method: "resources/list" });
  assert.equal(unknown.status, 200); assert.deepEqual(unknown.json.error.code, -32601); assert.equal(unknown.json.id, 1);
  const badJson = await send(null, { raw: "{not json" });
  assert.equal(badJson.status, 400); assert.equal(badJson.json.error.code, -32700); assert.equal(badJson.json.id, null);
  for (const message of [{ id: 1, method: "ping" }, { jsonrpc: "2.0", id: 1 }, { jsonrpc: "2.0", id: { nested: true }, method: "ping" }, 42]) {
    const invalid = await send(message);
    assert.equal(invalid.status, 400, JSON.stringify(message)); assert.equal(invalid.json.error.code, -32600);
  }
  assert.equal((await rpc("tools/list", ["array"])).error.code, -32602);

  const batch = await send([{ jsonrpc: "2.0", id: "a", method: "ping" }, { jsonrpc: "2.0", method: "notifications/initialized" }, { jsonrpc: "2.0", id: "b", method: "nope" }]);
  assert.equal(batch.status, 200); assert.deepEqual(batch.json.map(reply => reply.id), ["a", "b"]); assert.equal(batch.json[1].error.code, -32601);
  assert.equal((await send([{ jsonrpc: "2.0", method: "notifications/initialized" }])).status, 202);
  assert.equal((await send([])).json.error.code, -32600);
  assert.equal((await send(Array.from({ length: 21 }, (_, i) => ({ jsonrpc: "2.0", id: i, method: "ping" })))).status, 400);

  assert.equal((await send({ jsonrpc: "2.0", id: 1, method: "ping" }, { headers: { "mcp-protocol-version": "2025-06-18" } })).status, 200);
  assert.equal((await send({ jsonrpc: "2.0", id: 1, method: "ping" }, { headers: { "mcp-protocol-version": "1999-01-01" } })).status, 400);
  // A newer client may name its own version before the server has answered initialize.
  assert.equal((await send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2099-01-01" } }, { headers: { "mcp-protocol-version": "2099-01-01" } })).status, 200);

  const get = await send(null, { method: "GET", raw: "" });
  assert.equal(get.status, 405); assert.equal(get.headers.Allow, "POST");
  assert.equal((await rpc("tools/call", { name: "drop_tables", arguments: {} })).error.code, -32602);
  assert.equal((await rpc("tools/call", { arguments: {} })).error.code, -32602);
  assert.equal((await rpc("tools/call", { name: "list_tasks", arguments: [] })).error.code, -32602);
});

test("keys: missing, forged, foreign, inactive and revoked keys are refused; the path key works", async () => {
  const { send, issued, store, mcp } = fixture();
  const ping = { jsonrpc: "2.0", id: 1, method: "ping" };
  const missing = await send(ping, { headers: { authorization: "" } });
  assert.equal(missing.status, 401); assert.equal(missing.json.error.code, -32001); assert.match(missing.headers["WWW-Authenticate"], /^Bearer/);
  assert.equal((await send(ping, { headers: { authorization: `Bearer ${issued.token.slice(0, -2)}xx` } })).status, 401);
  const other = createMcp({ getSecret: () => "another-secret", getSnapshotStore: () => store }).issueKey(USER, "UTC");
  assert.equal((await send(ping, { headers: { authorization: `Bearer ${other.token}` } })).status, 401);
  // Quick-add keys share the secret but not the signing domain.
  const quick = createQuickAdd({ getSecret: () => "fixture-secret", getSnapshotStore: () => store }).issueKey(USER).token;
  for (const token of [quick, quick.replace(/^dfq_/, "dfm_")]) assert.equal((await send(ping, { headers: { authorization: `Bearer ${token}` } })).status, 401);

  assert.equal((await send(ping, { headers: { authorization: "" }, pathKey: issued.token })).status, 200);
  assert.equal((await send(ping, { pathKey: "dfm_not-a-key" })).status, 401, "the path key decides, not the header");
  assert.equal((await send(ping, { pathKey: "" })).status, 401);

  for (const keyId of [null, "someone-elses-key-identifier"]) {
    const stale = fixture({ keyId });
    const refused = await stale.send(ping);
    assert.equal(refused.status, 401); assert.match(refused.json.error.message, /not active/);
  }
  const noStore = fixture();
  noStore.store.rows.delete(USER);
  const empty = await noStore.call("list_tasks", { view: "today" });
  assert.equal(empty.structuredContent.total, 0, "a newly connected account can have an empty workspace");
  const stranger = mcp.issueKey("b@example.test", "UTC");
  assert.equal((await send(ping, { headers: { authorization: `Bearer ${stranger.token}` } })).status, 401, "an account without a snapshot has no active key");

  // Workspace changes cannot revoke a server-managed key.
  const row = store.rows.get(USER);
  row.payload["dayfly-connections-v1"] = JSON.stringify({ version: 1, mcpKeyId: null });
  assert.equal((await send(ping)).status, 200);
  store.keys.delete(USER);
  assert.equal((await send(ping)).status, 401);

  const unconfigured = createMcp({ getSecret: () => null, getSnapshotStore: () => store });
  const answer = await unconfigured.handle({ headers: { authorization: `Bearer ${issued.token}` }, body: JSON.stringify(ping) });
  assert.equal(answer.status, 503);
});

test("Origin must be the server's own; failures and heavy use are rate limited", async () => {
  const { send } = fixture();
  const ping = { jsonrpc: "2.0", id: 1, method: "ping" };
  assert.equal((await send(ping, { headers: { origin: "https://evil.example" } })).status, 403);
  assert.equal((await send(ping, { headers: { origin: "null" } })).status, 403);
  assert.equal((await send(ping, { headers: { origin: "https://dayfly.example" } })).status, 200);

  const attacker = fixture();
  for (let i = 0; i < 30; i += 1) assert.equal((await attacker.send(ping, { headers: { authorization: "Bearer dfm_x.y" }, ip: "198.51.100.7" })).status, 401);
  const limited = await attacker.send(ping, { headers: { authorization: "Bearer dfm_x.y" }, ip: "198.51.100.7" });
  assert.equal(limited.status, 429); assert.ok(Number(limited.headers["Retry-After"]) > 0);
  assert.equal((await attacker.send(ping, { ip: "198.51.100.7" })).status, 200, "a valid key still works from that address");

  const busy = fixture();
  for (let i = 0; i < 120; i += 1) assert.equal((await busy.send(ping)).status, 200);
  assert.equal((await busy.send(ping)).status, 429);

  // Store failures are logged without the key and answered without internals.
  const broken = fixture();
  broken.store.getMcpKey = async () => { throw Object.assign(new Error("Supabase read failed: boom"), { statusCode: 502 }); };
  const failed = await broken.send(ping);
  assert.equal(failed.status, 502); assert.doesNotMatch(failed.body, /Supabase|boom/);
  const toolFailure = fixture();
  toolFailure.store.upsertSnapshot = async () => { throw new Error("disk full"); };
  const crashed = await toolFailure.call("add_task", { text: "Lost" });
  assert.equal(crashed.isError, true); assert.doesNotMatch(crashed.content[0].text, /disk full/);
  for (const { logs, issued } of [broken, toolFailure]) {
    assert.ok(logs.length > 0);
    for (const entry of logs) assert.ok(!entry.map(value => `${value?.stack || value}`).join(" ").includes(issued.token.slice(4)), "keys are never logged");
  }
});

test("list_tasks uses the key's time zone for today and supports every view", async () => {
  const { call } = fixture();
  const today = await call("list_tasks", {});
  assert.equal(today.isError, undefined);
  assert.deepEqual(today.structuredContent.tasks.map(task => task.id), ["today-1", "today-2"]);
  assert.equal(today.structuredContent.today, "2026-02-01"); assert.equal(today.structuredContent.time_zone, "Asia/Shanghai");
  const first = today.structuredContent.tasks[0];
  assert.deepEqual({ ...first }, { id: "today-1", text: "Send the invoice", completed: false, due_date: "2026-02-01", due_time: "09:30", priority: "high", category: "Work", repeat: null, inbox: false, notes: "Keep these notes" });
  assert.match(today.content[0].text, /Due today \(2026-02-01\): 2 open tasks\.\n- \[ \] Send the invoice \(2026-02-01 09:30 · high priority · Work\) · id today-1/);

  const withDone = await call("list_tasks", { view: "today", include_completed: true });
  assert.deepEqual(withDone.structuredContent.tasks.map(task => task.id), ["today-1", "today-2", "done-1"]);
  assert.ok(withDone.structuredContent.tasks[2].completed_at);
  assert.deepEqual((await call("list_tasks", { view: "overdue", include_completed: true })).structuredContent.tasks.map(task => task.id), ["late-1", "month-end"]);
  assert.deepEqual((await call("list_tasks", { view: "upcoming" })).structuredContent.tasks.map(task => task.id), ["soon-1"]);
  assert.deepEqual((await call("list_tasks", { view: "inbox" })).structuredContent.tasks.map(task => task.id), ["inbox-1"]);
  const all = await call("list_tasks", { view: "all", limit: 3 });
  assert.equal(all.structuredContent.total, 6); assert.equal(all.structuredContent.truncated, true); assert.equal(all.structuredContent.tasks.length, 3);
  assert.deepEqual(all.structuredContent.tasks.map(task => task.id), ["late-1", "month-end", "today-1"]);
  assert.match(all.content[0].text, /showing the first 3/);

  for (const args of [{ view: "week" }, { limit: 0 }, { limit: 101 }, { limit: "5" }, { include_completed: "yes" }, { colour: "red" }]) {
    const refused = await call("list_tasks", args);
    assert.equal(refused.isError, true, JSON.stringify(args)); assert.ok(refused.content[0].text.length > 10);
  }
});

test("add_task validates strictly, matches categories and keeps the rest of the store", async () => {
  const { call, stored, revision, store } = fixture();
  const added = await call("add_task", { text: "  Prepare the slides  ", due_date: "2026-02-04", due_time: "16:00", priority: "high", category: "WORK", notes: "Ten slides", repeat: "weekly" });
  assert.equal(added.isError, undefined); assert.match(added.content[0].text, /Added task “Prepare the slides”/);
  const saved = stored("todo-app-v2");
  const task = saved.todos[0];
  assert.equal(task.id, added.structuredContent.task.id); assert.match(task.id, /^[0-9a-f-]{36}$/);
  assert.deepEqual({ text: task.text, dueDate: task.dueDate, dueTime: task.dueTime, categoryId: task.categoryId, priority: task.priority, notes: task.notes, repeat: task.repeat, completed: task.completed, inbox: task.inbox },
    { text: "Prepare the slides", dueDate: "2026-02-04", dueTime: "16:00", categoryId: "work", priority: "high", notes: "Ten slides", repeat: "weekly", completed: false, inbox: false });
  assert.equal(task.createdAt, NOW);
  assert.equal(saved.custom, "keep"); assert.equal(saved.todos.length, 8); assert.equal(saved.todos.find(item => item.id === "today-1").sourceMailId, "mail:keep");
  assert.equal(store.rows.get(USER).payload["todo-theme"], "dark"); assert.equal(revision(), 4);

  const uncategorized = await call("add_task", { text: "Plan the trip", category: "Travel", due_time: "08:00" });
  assert.equal(uncategorized.structuredContent.task.category, null); assert.equal(uncategorized.structuredContent.category_matched, false);
  assert.equal(uncategorized.structuredContent.task.due_date, "2026-02-01", "a time without a date means today in the key's time zone");
  assert.match(uncategorized.content[0].text, /no category named “Travel”, so the task is uncategorized\. Existing categories: Work, Home\./);

  for (const args of [{}, { text: "   " }, { text: "x".repeat(501) }, { text: "Bad date", due_date: "2026-02-30" }, { text: "Bad date", due_date: "02/04/2026" },
    { text: "Bad time", due_time: "25:00" }, { text: "Bad", priority: "urgent" }, { text: "Bad", repeat: "hourly" }, { text: "Bad", due: "2026-02-04" }, { text: 42 }]) {
    const refused = await call("add_task", args);
    assert.equal(refused.isError, true, JSON.stringify(args));
  }
  assert.equal(revision(), 5, "refused calls write nothing");
});

test("complete_task by id or unique match; ambiguity changes nothing; repeats create the next occurrence", async () => {
  const { call, stored, revision } = fixture();
  const ambiguous = await call("complete_task", { match: "e" });
  assert.equal(ambiguous.isError, true); assert.match(ambiguous.content[0].text, /matches \d+ open tasks, so nothing was changed/); assert.match(ambiguous.content[0].text, /id today-1/);
  assert.equal(revision(), 3);
  assert.equal((await call("complete_task", { match: "no such words" })).isError, true);
  assert.equal((await call("complete_task", {})).isError, true);
  assert.equal((await call("complete_task", { id: "today-1", match: "invoice" })).isError, true);
  assert.equal((await call("complete_task", { id: "missing" })).isError, true);

  const done = await call("complete_task", { match: "INVOICE" });
  assert.equal(done.structuredContent.task.id, "today-1"); assert.equal(done.structuredContent.next, null);
  const invoice = stored("todo-app-v2").todos.find(task => task.id === "today-1");
  assert.equal(invoice.completed, true); assert.equal(invoice.completedAt, NOW);
  const again = await call("complete_task", { id: "today-1" });
  assert.equal(again.structuredContent.already_completed, true); assert.equal(revision(), 4, "completing twice writes once");

  const weekly = await call("complete_task", { id: "today-2" });
  assert.equal(weekly.structuredContent.next.due_date, "2026-02-08"); assert.match(weekly.content[0].text, /next one is due 2026-02-08/);
  const rent = await call("complete_task", { id: "month-end" });
  assert.equal(rent.structuredContent.next.due_date, "2026-02-28");
  const saved = stored("todo-app-v2").todos;
  const nextRent = saved.find(task => task.id === rent.structuredContent.next.id);
  assert.equal(nextRent.repeatDay, 31); assert.equal(nextRent.completed, false); assert.equal(saved[0].id, nextRent.id, "next occurrences go first, like in dayfly");

  // An exact title wins over longer titles that also contain the words.
  const exact = fixture({ extra: { "todo-app-v2": JSON.stringify({ todos: [{ id: "a", text: "Call Mum", completed: false }, { id: "b", text: "Call Mum about the trip", completed: false }] }) } });
  assert.equal((await exact.call("complete_task", { match: "call mum" })).structuredContent.task.id, "a");
});

test("nextOccurrence mirrors dayfly recurrence", () => {
  assert.equal(nextOccurrence({ text: "Once", dueDate: "2026-02-01" }, "2026-02-01"), null);
  const daily = nextOccurrence({ id: "x", text: "Stretch", repeat: "daily", dueDate: null, dueTime: "07:00", categoryId: "home", notes: "Ten minutes", subtasks: [{ id: "s", text: "Neck", completed: true }], priority: "low", sourceMailId: "mail:x" }, "2026-02-01");
  assert.equal(daily.dueDate, "2026-02-02", "an undated repeat continues from today");
  assert.deepEqual({ text: daily.text, dueTime: daily.dueTime, categoryId: daily.categoryId, notes: daily.notes, priority: daily.priority, repeat: daily.repeat, completed: daily.completed, sourceMailId: daily.sourceMailId },
    { text: "Stretch", dueTime: "07:00", categoryId: "home", notes: "Ten minutes", priority: "low", repeat: "daily", completed: false, sourceMailId: null });
  assert.equal(daily.subtasks[0].completed, false); assert.notEqual(daily.subtasks[0].id, "s"); assert.notEqual(daily.id, "x");
  assert.equal(nextOccurrence({ text: "Rent", repeat: "monthly", dueDate: "2026-02-28", repeatDay: 31 }, "2026-02-01").dueDate, "2026-03-31");
  assert.equal(nextOccurrence({ text: "Odd", repeat: "fortnightly", dueDate: "2026-02-01" }, "2026-02-01"), null);
});

test("update_task changes, clears, completes and reopens; linked reminders move with their task", async () => {
  const { call, stored, revision } = fixture();
  const updated = await call("update_task", { id: "today-1", text: "Send the final invoice", due_date: "2026-02-02", due_time: null, priority: "low", notes: "" });
  assert.equal(updated.isError, undefined);
  assert.deepEqual(updated.structuredContent.changed, ["text → “Send the final invoice”", "due date → 2026-02-02", "due time → none", "priority → low", "notes cleared"]);
  const task = stored("todo-app-v2").todos.find(item => item.id === "today-1");
  assert.deepEqual({ text: task.text, dueDate: task.dueDate, dueTime: task.dueTime, priority: task.priority, notes: task.notes, remindAt: task.remindAt, sourceMailId: task.sourceMailId },
    { text: "Send the final invoice", dueDate: "2026-02-02", dueTime: null, priority: "low", notes: "", remindAt: null, sourceMailId: "mail:keep" });
  assert.equal((await call("update_task", { id: "inbox-1", due_date: "2026-02-06" })).structuredContent.task.inbox, false, "a dated task leaves the inbox");
  assert.equal((await call("update_task", { id: "today-1", due_date: null })).structuredContent.task.due_date, null);

  const completed = await call("update_task", { id: "today-2", completed: true });
  assert.equal(completed.structuredContent.next.due_date, "2026-02-08");
  const reopened = await call("update_task", { id: "today-2", completed: false });
  assert.equal(reopened.structuredContent.task.completed, false);
  assert.equal(stored("todo-app-v2").todos.find(item => item.id === "today-2").completedAt, null);

  const before = revision();
  for (const args of [{ id: "today-2" }, { text: "No id" }, { id: "missing", text: "x" }, { id: "today-2", text: null }, { id: "today-2", due_date: "tomorrow" }, { id: "today-2", completed: "true" }, { id: "today-2", category: "Home" }]) {
    assert.equal((await call("update_task", args)).isError, true, JSON.stringify(args));
  }
  assert.equal((await call("update_task", { id: "soon-1", due_date: "2026-02-03" })).structuredContent.changed.length, 0);
  assert.equal(revision(), before, "refused and unchanged updates write nothing");

  // dayfly copies a linked reminder's or project card's date onto its task when it syncs, so a new date goes to the source too.
  const linked = fixture({ extra: {
    "todo-app-v2": JSON.stringify({ todos: [
      { id: "linked-1", text: "Team standup", completed: false, dueDate: "2026-02-02", dueTime: "10:00", sourceReminderId: "rem-1" },
      { id: "card-task", text: "Launch", completed: false, dueDate: "2026-02-10", sourcePlannerId: "card-1" },
    ] }),
    "planner-app-v1": JSON.stringify({ version: 2, planners: [], boards: { b: { columns: [], entries: [{ id: "card-1", title: "Launch", dueDate: "2026-02-10", linkedTodoId: "card-task" }] } } }),
  } });
  await linked.call("update_task", { id: "linked-1", due_date: "2026-02-04", due_time: "15:00" });
  const reminder = linked.stored("calendar-app-v1").reminders.find(item => item.id === "rem-1");
  assert.deepEqual({ date: reminder.date, startTime: reminder.startTime, endTime: reminder.endTime }, { date: "2026-02-04", startTime: "15:00", endTime: "15:30" });
  assert.equal(linked.stored("calendar-app-v1").selectedDate, "2026-02-01");
  await linked.call("update_task", { id: "card-task", due_date: "2026-02-12" });
  assert.equal(linked.stored("planner-app-v1").boards.b.entries[0].dueDate, "2026-02-12");
  const unlinked = await linked.call("update_task", { id: "card-task", due_date: null });
  assert.match(unlinked.content[0].text, /follows a calendar reminder or project card/);
});

test("list_expenses and add_expense use the ledger's base currency, saved rates and quick-add validation", async () => {
  const { call, stored, revision } = fixture();
  const listed = await call("list_expenses", { from: "2026-01-01", to: "2026-01-31" });
  const data = listed.structuredContent;
  assert.equal(data.base_currency, "CNY"); assert.equal(data.count, 2); assert.equal(data.total, 102); assert.equal(data.shared_count, 1); assert.equal(data.shared_total, 300);
  assert.deepEqual(data.records.map(record => record.id), ["e2", "e1", "e3"]);
  assert.deepEqual(data.records[0], { id: "e2", date: "2026-01-31", amount: 10, currency: "USD", base_amount: 72, category: "Coffee", note: "", scope: "personal", fx_rate: 7.2 });
  assert.deepEqual(data.by_category, [{ category: "Coffee", total: 72, count: 1 }, { category: "Lunch", total: 30, count: 1 }]);
  assert.match(listed.content[0].text, /total CNY 102\.00/); assert.match(listed.content[0].text, /- 2026-01-31 · Coffee · USD 10\.00 \(CNY 72\.00\)/);
  const limited = await call("list_expenses", { from: "2025-12-01", to: "2026-01-31", limit: 1 });
  assert.equal(limited.structuredContent.truncated, true); assert.equal(limited.structuredContent.total, 201, "totals cover the whole range");
  assert.equal((await call("list_expenses", {})).structuredContent.from, "2026-02-01", "the default range is this month so far");
  assert.equal((await call("list_expenses", { from: "2026-02-01", to: "2026-01-01" })).isError, true);

  const lunch = await call("add_expense", { amount: 32.5, category: "lunch", note: "dumplings" });
  assert.equal(lunch.isError, undefined);
  assert.deepEqual({ ...lunch.structuredContent.expense, id: undefined }, { id: undefined, date: "2026-02-01", amount: 32.5, currency: "CNY", base_amount: 32.5, category: "Lunch", note: "dumplings", scope: "personal" });
  assert.match(lunch.content[0].text, /Recorded CNY 32\.50 · Lunch · 2026-02-01 · dumplings\. Day total CNY 32\.50\./);
  const usd = await call("add_expense", { amount: "12", currency: "usd", category: "Taxi", date: "2026-01-31" });
  assert.equal(usd.structuredContent.expense.fx_rate, 7); assert.equal(usd.structuredContent.day_total, 156);
  assert.equal((await call("add_expense", { amount: 3, currency: "EUR", fx_rate: 7.9 })).structuredContent.expense.base_amount, 23.7);
  const book = stored("tally-book-v1");
  assert.equal(book.records.length, 7); assert.equal(book.quickAddKeyId, "quick-add-key-identifier"); assert.match(book.records[0].id, /^[0-9a-f-]{36}$/);
  assert.equal(revision(), 6);

  for (const args of [{}, { amount: 0 }, { amount: -5 }, { amount: "abc" }, { amount: 5, currency: "RMBX" }, { amount: 5, date: "2026-02-30" }, { amount: 5, fx_rate: -1 },
    { amount: 5, category: "x".repeat(41) }, { amount: 5, vendor: "Shop" }, { amount: true }]) {
    assert.equal((await call("add_expense", args)).isError, true, JSON.stringify(args));
  }
  assert.equal(revision(), 6);

  const offline = fixture({ fetchRate: async () => { throw Object.assign(new Error("Exchange rate is unavailable. Send fxRate, or use your ledger's base currency."), { statusCode: 502, code: "FX_UNAVAILABLE" }); } });
  const noRate = await offline.call("add_expense", { amount: 5, currency: "USD" });
  assert.equal(noRate.isError, true); assert.match(noRate.content[0].text, /fx_rate/);

  const fresh = fixture({ extra: { "tally-book-v1": undefined } });
  delete fresh.store.rows.get(USER).payload["tally-book-v1"];
  assert.match((await fresh.call("list_expenses", {})).content[0].text, /ledger is empty/);
  const first = await fresh.call("add_expense", { amount: 20, currency: "EUR", category: "Books" });
  assert.equal(first.structuredContent.base_currency, "EUR"); assert.match(first.content[0].text, /now uses EUR as its base currency/);
});

test("list_events merges reminders and timed tasks; add_reminder creates the linked pair", async () => {
  const { call, stored, revision } = fixture({ extra: { "todo-app-v2": JSON.stringify({ todos: [
    ...tasksFixture().todos,
    { id: "linked-1", text: "Team standup", completed: false, dueDate: "2026-02-02", dueTime: "10:00", sourceReminderId: "rem-1" },
  ] }) } });
  const events = await call("list_events", { from: "2026-02-01", to: "2026-02-07" });
  assert.deepEqual(events.structuredContent.events.map(event => `${event.type}:${event.id}`), ["task:today-1", "reminder:rem-1", "task:soon-1", "reminder:rem-2"]);
  assert.deepEqual(events.structuredContent.events[1], { type: "reminder", id: "rem-1", date: "2026-02-02", start_time: "10:00", end_time: "10:30", text: "Team standup", priority: "high", task_id: "linked-1", completed: false });
  assert.match(events.content[0].text, /- 2026-02-05 all day Mum's birthday \(reminder · id rem-2\)/);
  for (const args of [{ from: "2026-02-01" }, { from: "2026-02-07", to: "2026-02-01" }, { from: "2026-01-01", to: "2026-04-11" }, { from: "2026-02-01", to: "next week" }]) {
    assert.equal((await call("list_events", args)).isError, true, JSON.stringify(args));
  }
  assert.equal((await call("list_events", { from: "2026-01-01", to: "2026-04-10" })).isError, undefined, "100 days is allowed");

  const added = await call("add_reminder", { text: "Pick up the parcel", date: "2026-02-03", start_time: "18:00", end_time: "18:30" });
  assert.equal(added.isError, undefined); assert.match(added.content[0].text, /Added reminder “Pick up the parcel” on 2026-02-03 at 18:00–18:30\./);
  const calendar = stored("calendar-app-v1"), tasks = stored("todo-app-v2");
  const reminder = calendar.reminders[0], task = tasks.todos[0];
  assert.deepEqual({ text: reminder.text, date: reminder.date, startTime: reminder.startTime, endTime: reminder.endTime, priority: reminder.priority, linkedTodoId: reminder.linkedTodoId },
    { text: "Pick up the parcel", date: "2026-02-03", startTime: "18:00", endTime: "18:30", priority: "medium", linkedTodoId: task.id });
  assert.deepEqual({ text: task.text, dueDate: task.dueDate, dueTime: task.dueTime, sourceReminderId: task.sourceReminderId }, { text: "Pick up the parcel", dueDate: "2026-02-03", dueTime: "18:00", sourceReminderId: reminder.id });
  assert.equal(calendar.selectedDate, "2026-02-01"); assert.equal(calendar.reminders.length, 3);
  assert.equal((await call("list_events", { from: "2026-02-03", to: "2026-02-03" })).structuredContent.events.filter(event => event.text === "Pick up the parcel").length, 1);

  const before = revision();
  for (const args of [{ text: "No date" }, { date: "2026-02-03" }, { text: "Late", date: "2026-02-03", start_time: "18:00", end_time: "17:00" }, { text: "End only", date: "2026-02-03", end_time: "17:00" }, { text: "x".repeat(201), date: "2026-02-03" }]) {
    assert.equal((await call("add_reminder", args)).isError, true, JSON.stringify(args));
  }
  assert.equal(revision(), before);
});

test("compressed stores are read and written back through snapshot-values; damaged stores are never overwritten", async () => {
  const many = { ...tasksFixture(), todos: [...tasksFixture().todos, ...Array.from({ length: 60 }, (_, i) => ({ id: `bulk-${i}`, text: `Archived task number ${i}`, completed: true, dueDate: "2025-06-01" }))] };
  const packed = encodeValue(JSON.stringify(many));
  assert.ok(packed.startsWith(PREFIX));
  const { call, store, stored } = fixture({ extra: { "todo-app-v2": packed } });
  assert.deepEqual((await call("list_tasks", {})).structuredContent.tasks.map(task => task.id), ["today-1", "today-2"]);
  await call("add_task", { text: "Compressed write" });
  assert.ok(store.rows.get(USER).payload["todo-app-v2"].startsWith(PREFIX));
  assert.equal(stored("todo-app-v2").todos.length, 68);

  const damaged = fixture({ extra: { "todo-app-v2": "{not json" } });
  const refused = await damaged.call("add_task", { text: "Would overwrite" });
  assert.equal(refused.isError, true); assert.match(refused.content[0].text, /could not read your tasks/);
  assert.equal(damaged.store.rows.get(USER).payload["todo-app-v2"], "{not json");
});

test("a concurrent sync is retried on top of the newer data; a revoked key stops the retry", async () => {
  const { call, store, stored, revision } = fixture();
  store.failNext(2, row => { // Another device adds a task in between.
    const tasks = JSON.parse(row.payload["todo-app-v2"]); tasks.todos.push({ id: "from-phone", text: "Added on the phone", completed: false });
    row.payload = { ...row.payload, "todo-app-v2": JSON.stringify(tasks) };
  });
  const added = await call("add_task", { text: "Added by the assistant" });
  assert.equal(added.isError, undefined);
  const ids = stored("todo-app-v2").todos.map(task => task.id);
  assert.ok(ids.includes("from-phone") && ids.includes(added.structuredContent.task.id)); assert.equal(revision(), 6);

  store.failNext(10);
  const busy = await call("add_task", { text: "Never saved" });
  assert.equal(busy.isError, true); assert.match(busy.content[0].text, /syncing right now/);
  assert.ok(!stored("todo-app-v2").todos.some(task => task.text === "Never saved"));

  const revoked = fixture();
  revoked.store.failNext(1, () => revoked.store.keys.delete(USER));
  const stopped = await revoked.call("add_expense", { amount: 5 });
  assert.equal(stopped.isError, true); assert.match(stopped.content[0].text, /not active/);
  assert.equal(revoked.stored("tally-book-v1").records.length, 4);
});

test("serverOrigins accepts the configured origin and, without one or on loopback, the request's own", () => {
  const request = (host, extra = {}) => ({ headers: { host, ...extra }, socket: {} });
  assert.deepEqual(serverOrigins(request("localhost:3000")), { hostOrigin: "http://localhost:3000", publicOrigin: "http://localhost:3000", allowed: ["http://localhost:3000"] });
  assert.deepEqual(serverOrigins(request("dayfly.example", { "x-forwarded-proto": "https" }), "https://dayfly.example/").allowed, ["https://dayfly.example"]);
  // DNS rebinding: the attacker's name resolves to this server, but it is not the configured origin.
  assert.deepEqual(serverOrigins(request("rebind.attacker.example"), "https://dayfly.example").allowed, ["https://dayfly.example"]);
  assert.deepEqual(serverOrigins(request("127.0.0.1:3000"), "https://dayfly.example").allowed, ["https://dayfly.example", "http://127.0.0.1:3000"]);
  assert.equal(serverOrigins(request("dayfly.example"), "not a url").publicOrigin, "http://dayfly.example");
});

test("HTTP: key creation needs a same-origin session; the endpoint speaks MCP with the key", { timeout: 30000 }, async t => {
  const secret = crypto.createHash("sha256").update("mcp-fixture-secret").digest("hex");
  const legacy = createMcp({ getSecret: () => secret }).issueKey("legacy@example.test", "UTC");
  const { DatabaseSync } = require("node:sqlite");
  const { base, ready } = await startTestServer(t, {
    localMcp: true, env: { APP_SESSION_SECRET: "mcp-fixture-secret" },
    prepare(database) {
      const legacyDb = new DatabaseSync(database);
      legacyDb.exec("CREATE TABLE user_snapshots (user_id TEXT PRIMARY KEY, payload_json TEXT NOT NULL, updated_at TEXT NOT NULL)");
      const legacyConnection = encodeValue(JSON.stringify({ mcpKeyId: legacy.keyId, pad: "x".repeat(2200) }));
      assert.ok(legacyConnection.startsWith(PREFIX));
      legacyDb.prepare("INSERT INTO user_snapshots VALUES (?, ?, ?)").run("legacy@example.test", JSON.stringify({
        "dayfly-connections-v1": legacyConnection,
      }), new Date().toISOString());
      legacyDb.close();
    },
  });
  assert.equal(ready, true);
  const json = JSON.stringify({ userId: USER, email: USER, provider: "Google", label: "a" });
  const cookie = `daily_space_session=${Buffer.from(json).toString("base64url")}.${crypto.createHmac("sha256", secret).update(json).digest("base64url")}`;
  const post = (route, body, headers = {}) => fetch(`${base}${route}`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });

  assert.equal((await post("/api/mcp/key", {})).status, 401);
  assert.equal((await post("/api/mcp/key", {}, { cookie, origin: "https://evil.example" })).status, 403);
  const issued = await (await post("/api/mcp/key", { timeZone: "Asia/Shanghai" }, { cookie, origin: base })).json();
  assert.ok(issued.token.startsWith("dfm_")); assert.equal(issued.endpoint, `${base}/api/mcp`); assert.equal(issued.pathEndpoint, `${base}/api/mcp/k/${issued.token}`);
  const auth = { authorization: `Bearer ${issued.token}`, accept: "application/json, text/event-stream" };
  const rpc = (body, headers = auth, route = "/api/mcp") => post(route, body, headers);

  assert.equal((await rpc({ jsonrpc: "2.0", id: 1, method: "ping" }, {}, `/api/mcp/k/${legacy.token}`)).status, 200);
  const get = await fetch(`${base}/api/mcp`, { headers: auth });
  assert.equal(get.status, 405); assert.equal(get.headers.get("allow"), "POST");
  assert.equal((await rpc({ jsonrpc: "2.0", id: 1, method: "ping" }, {})).status, 401);
  // The saved connector works immediately, before the first workspace sync.
  assert.equal((await rpc({ jsonrpc: "2.0", id: 1, method: "ping" }, { cookie })).status, 401);
  assert.equal((await rpc({ jsonrpc: "2.0", id: 1, method: "ping" })).status, 200);

  const snapshot = payload => fetch(`${base}/api/user/snapshot`, { method: "PUT", headers: { "Content-Type": "application/json", cookie }, body: JSON.stringify(payload) });
  assert.equal((await snapshot({ baseRevision: 0, payload: { "dayfly-connections-v1": JSON.stringify({ version: 1, mcpKeyId: issued.keyId }), "todo-app-v2": JSON.stringify({ todos: [], categories: [{ id: "c", name: "Errands" }] }) } })).status, 200);

  const init = await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } } });
  assert.equal(init.status, 200); assert.match(init.headers.get("content-type"), /^application\/json/); assert.equal(init.headers.get("cache-control"), "no-store");
  assert.equal((await init.json()).result.serverInfo.name, "dayfly");
  const versioned = { ...auth, "mcp-protocol-version": "2025-06-18" };
  const initialized = await rpc({ jsonrpc: "2.0", method: "notifications/initialized" }, versioned);
  assert.equal(initialized.status, 202); assert.equal(await initialized.text(), "");
  assert.equal((await (await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" }, versioned)).json()).result.tools.length, 10);
  const added = await (await rpc({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "add_task", arguments: { text: "Buy stamps", category: "errands" } } }, versioned)).json();
  assert.match(added.result.content[0].text, /Added task “Buy stamps”/);
  const viaPath = await (await rpc({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "list_tasks", arguments: { view: "all" } } }, {}, `/api/mcp/k/${issued.token}`)).json();
  assert.equal(viaPath.result.structuredContent.tasks[0].text, "Buy stamps"); assert.equal(viaPath.result.structuredContent.tasks[0].category, "Errands");
  assert.equal((await rpc({ jsonrpc: "2.0", id: 5, method: "ping" }, {}, "/api/mcp/k/dfm_wrong.key")).status, 401);
  assert.equal((await rpc({ jsonrpc: "2.0", id: 6, method: "ping" }, { ...auth, origin: "https://evil.example" })).status, 403);
  assert.equal((await rpc("{broken", auth)).status, 400);
  const huge = await rpc(JSON.stringify({ jsonrpc: "2.0", id: 7, method: "ping", params: { pad: "x".repeat(300 * 1024) } }));
  assert.equal(huge.status, 413);

  const current = await (await fetch(`${base}/api/user/snapshot`, { headers: { cookie } })).json();
  assert.equal(current.revision, 2); assert.equal(readStore(current.payload, "todo-app-v2").todos[0].text, "Buy stamps");
  const keyRoute = base + "/api/mcp/key";
  const ping = { jsonrpc: "2.0", method: "ping", id: 9 };
  const viaLink = (link, message) => fetch(link, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(message) });
  const date = new Date().toISOString().slice(0, 10);
  const cloud = { ...current.payload, "todo-app-v2": JSON.stringify({ todos: [{ id: "cloud", text: "Cloud task", completed: false, dueDate: date }] }) };
  assert.equal((await snapshot({ baseRevision: 2, payload: cloud })).status, 200);
  const device = { ...cloud, "todo-app-v2": JSON.stringify({ todos: [{ id: "device", text: "Unsynced task", completed: false, dueDate: date }] }) };
  assert.equal((await snapshot({ baseRevision: 2, payload: device })).status, 409);

  // Create during the conflict, query via the literal copyable URL, then replace and revoke.
  const replacement = await (await post("/api/mcp/key", { timeZone: "UTC" }, { cookie })).json();
  assert.equal((await viaLink(issued.pathEndpoint, ping)).status, 401);
  const state = await (await fetch(keyRoute, { headers: { cookie } })).json();
  assert.equal(state.keyId, replacement.keyId);
  const verify = (pathEndpoint) => post("/api/mcp/key/verify", { token: replacement.token, pathEndpoint }, { cookie });
  assert.deepEqual(await (await verify(replacement.pathEndpoint)).json(), { verified: true });
  assert.deepEqual(await (await verify(base + "/unrelated")).json(), { verified: false });
  const listed = await (await viaLink(replacement.pathEndpoint, { jsonrpc: "2.0", id: 10, method: "tools/call",
    params: { name: "list_tasks", arguments: { view: "today" } } })).json();
  assert.deepEqual(listed.result.structuredContent.tasks.map(task => task.text), ["Cloud task"]);
  const preserved = await (await fetch(base + "/api/user/snapshot", { headers: { cookie } })).json();
  assert.equal(preserved.revision, 3);
  assert.deepEqual(preserved.payload, cloud);
  assert.equal((await snapshot({ baseRevision: 2, payload: device })).status, 409);

  assert.equal((await fetch(keyRoute, { method: "DELETE" })).status, 401);
  assert.equal((await fetch(keyRoute, { method: "DELETE", headers: { cookie, origin: "https://other.example" } })).status, 403);
  assert.equal((await fetch(keyRoute, { method: "DELETE", headers: { cookie } })).status, 200);
  assert.equal((await viaLink(replacement.pathEndpoint, ping)).status, 401);
  // Even an explicit later restore of a snapshot containing this identifier cannot reactivate it.
  assert.equal((await snapshot({ baseRevision: 3, payload: { ...cloud, "dayfly-connections-v1": JSON.stringify({ version: 1, mcpKeyId: replacement.keyId }) } })).status, 200);
  assert.equal((await viaLink(replacement.pathEndpoint, ping)).status, 401);
  const last = await (await post("/api/mcp/key", {}, { cookie })).json();
  assert.equal((await fetch(base + "/api/user/account", { method: "DELETE", headers: { cookie } })).status, 200);
  assert.equal((await viaLink(last.pathEndpoint, ping)).status, 401);
  assert.equal((await viaLink(base + "/api/mcp/k/" + legacy.token, ping)).status, 200);

});

test("Codex proposes time blocks without changing tasks and retries return the same receipt", async () => {
  const { call, revision, stored } = fixture();
  const input = { request_id: "plan-today", earliest: "09:30", duration_minutes: 45 };
  const first = await call("propose_day_plan", input);
  assert.equal(first.isError, undefined, first.content[0].text);
  assert.equal(first.structuredContent.items[0].id, "today-2");
  assert.equal(first.structuredContent.items[0].start, "10:30");
  assert.equal(stored("todo-app-v2").todos[1].plannedDate, undefined);
  const rev = revision();
  const retry = await call("propose_day_plan", input);
  assert.deepEqual(retry.structuredContent, first.structuredContent);
  assert.equal(revision(), rev);
  const events = require("../agent-router").evidence();
  const trace = result => events.find(event => event.requestId === result._meta["ghostly/requestId"]);
  assert.equal(trace(first).intent.access, "draft");
  assert.deepEqual(trace(first).calls, ["mcp_tool", "write"]);
  assert.deepEqual(trace(retry).calls, ["mcp_tool"]);
  assert.equal((await call("propose_day_plan", { ...input, duration_minutes: 30 })).isError, true);
});

test("Travel proposals are scoped to the private inbox and do not replace day plans", async () => {
  const { call, stored } = fixture();
  const first = await call("propose_day_plan", { request_id: "day", earliest: "09:30", duration_minutes: 45 });
  const input = require("./travel-plan-fixture").sample;
  const sent = await call("propose_travel_plan",input);
  assert.equal(sent.structuredContent.status,"draft");
  const trace = require("../agent-router").evidence().find(e => e.requestId === sent._meta["ghostly/requestId"]);
  assert.equal(trace.intent.access,"draft");
  assert.deepEqual(trace.allowedSources,["travel_plan"]);
  assert.deepEqual(trace.calls,["mcp_tool","write"]);
  assert.equal(stored("dayfly-day-plans-v1").plans[0].id,first.structuredContent.id);
  assert.equal(stored("travel-book-v1"),null);
  assert.equal(stored("ghostly-travel-plans-v1").plans.length,1);
});

test("MCP Router V1 rejects undeclared tools and arguments before reading data, emits only scoped metadata", async () => {
  const Router = require("../agent-router");
  const { store, issued, call, rpc, logs, revision } = fixture();
  let reads = 0;
  const load = store.getSnapshot;
  store.getSnapshot = async user => { reads++; return load(user); };
  const evidence = result => Router.evidence().find(event => event.requestId === result._meta["ghostly/requestId"]);
  for (const name of ["constructor", "write_private_raw_MARKER", "delete_task"]) {
    assert.equal((await rpc("tools/call", { name, arguments: {} })).error.code, -32602);
  }
  const forged = await call("list_tasks", { view: "today", allowedSources: ["tally"], owner: "b@example.test" });
  assert.equal(forged.isError, true);
  assert.equal(evidence(forged).result, "denied");
  assert.deepEqual(evidence(forged).calls, []);
  assert.equal(reads, 0);
  const listed = await call("list_tasks", { view: "today" });
  assert.equal(listed.structuredContent.total, 2);
  assert.equal(reads, 1);
  const event = evidence(listed);
  assert.equal(event.route, "mcp_tool");
  assert.deepEqual(event.allowedSources, ["todo"]);
  assert.deepEqual(event.calls, ["mcp_tool"]);
  assert.equal(event.result, "ok");
  store.upsertSnapshot = async () => { throw new Error("private_raw_MARKER " + issued.token); };
  const failed = await call("add_expense", { amount: 3, note: "private_raw_MARKER" });
  assert.equal(failed.isError, true);
  assert.deepEqual(evidence(failed).allowedSources, ["tally"]);
  assert.equal(evidence(failed).result, "error");
  assert.deepEqual(evidence(failed).calls, ["mcp_tool"]);
  assert.notEqual(event.requestId, evidence(failed).requestId);
  assert.equal(revision(), 3);
  assert.doesNotMatch(JSON.stringify([Router.evidence(), logs]), /private_raw_MARKER|dfm_|example\.test|Send the invoice/);
});

test("MCP Router V1 blocks duplicate batch ids before execution and rechecks the active key per operation", async () => {
  const { store, send, revision } = fixture();
  const op = (id, name, args) => ({ jsonrpc: "2.0", method: "tools/call", id, params: { name, arguments: args } });
  const add = op(1, "add_task", { text: "single" });
  assert.equal((await send([add, add])).json.error.code, -32600);
  assert.equal(revision(), 3);
  // Revoke between two reads that would share the same cached snapshot.
  let authorizations = 0;
  const validKey = store.keys.get(USER);
  store.getMcpKey = () => (++authorizations <= 2) ? validKey : null;
  const batch = await send([op(1, "list_tasks", {}), op(2, "list_expenses", {})]);
  assert.equal(batch.json[0].result.structuredContent.total, 2);
  assert.equal(batch.json[1].result.isError, true);
  assert.equal(batch.json[1].result.structuredContent, undefined);
  assert.match(batch.json[1].result.content[0].text, /not active/);
  const fx = fixture({ fetchRate: async () => { fx.store.keys.delete(USER); return 7; } });
  const result = await fx.call("add_expense", { amount: 1, currency: "USD" });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /not active/);
  assert.equal(fx.revision(), 3);
  assert.equal(fx.stored("tally-book-v1").records.length, 4);
});

test("MCP opt-in write IDs stop concurrent and later replays only within the authorized account and key", async () => {
  const { store, mcp, send, revision } = fixture();
  const uid = crypto.randomUUID();
  const request = (id, requestId = uid) => ({
    jsonrpc: "2.0", method: "tools/call", id,
    params: { name: "add_task", arguments: { text: "Private fixture" }, _meta: { "ghostly/requestId": requestId } },
  });
  assert.equal((await send(request(1, "bad-id"))).json.error.code, -32602);
  assert.equal(revision(), 3);
  const pair = await Promise.all([send(request(1)), send(request(2, uid.toUpperCase()))]);
  const results = pair.map(response => response.json.result);
  assert.equal(results.filter(result => result.structuredContent?.task).length, 1);
  assert.equal(results.filter(result => result.isError).length, 1);
  assert.ok(results.every(result => result._meta["ghostly/requestId"] === uid));
  const repeated = (await send(request(3))).json.result;
  assert.equal(repeated.isError, true);
  assert.match(repeated.content[0].text, /Duplicate write/);
  assert.equal(revision(), 4);

  const other = mcp.issueKey("b@example.test", "UTC");
  store.keys.set("b@example.test", other.keyId);
  assert.ok((await send(request(1), { pathKey: other.token })).json.result.structuredContent.task);
  assert.equal(store.rows.get("b@example.test").revision, 1);
  assert.equal(revision(), 4);
  const rotated = mcp.issueKey(USER, "UTC");
  store.keys.set(USER, rotated.keyId);
  assert.equal((await send(request(1))).status, 401);
  assert.ok((await send(request(1), { pathKey: rotated.token })).json.result.structuredContent.task);
  assert.equal(revision(), 5);
});

test('Project endpoint binds the credential, owner, claim and board through delivery, review, turnover and revocation', async t=>{
  const f=await require('./day-plan-fixture').setup(); t.after(f.close);
  const seed={planners:[{id:'demo',name:'Studio'},{id:'second',name:'Other'}],selectedPlannerId:'demo',boards:{}};
  for (const id of ['demo','second']) seed.boards[id]={columns:[{id:'planned',title:'Planned',status:'planned'}],entries:[
    {id:'one',title:'Card',columnId:'planned',note:'never expose notes'},
    {id:'two',title:'never expose private card',columnId:'planned'},
    {id:'local',title:'Device',columnId:'planned',localOnly:true}
  ]};
  const old=await f.api('/api/user/snapshot');
  await f.api('/api/user/snapshot',{baseRevision:old.revision,payload:{...old.payload,'planner-app-v1':JSON.stringify(seed)}},'PUT');
  async function manage(method,body,owner=f.owner,cookie=f.cookie) {
    const res=await fetch(f.base+'/api/mcp/p/demo/'+(body?.action?'card':'key'), {method,
      headers:{cookie,origin:f.base,'x-dayfly-workspace-owner':owner,'content-type':'application/json'},
      body:body?JSON.stringify(body):undefined});
    return {status:res.status,...await res.json()};
  }
  const other='other@example.test';
  assert.equal((await manage('POST',{},other)).status,409);
  assert.equal((await manage('GET',null,other,f.cookieFor({...f.user,userId:other,email:other}))).status,404);
  const issued=await manage('POST',{});
  assert.equal(issued.status,200);
  const key=issued.token;
  assert.ok(key?.startsWith('gpm_'));
  const rpc=async(name,args={},token=key,path='/mcp/p/demo')=>{
    const res=await fetch(f.base+path,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method:name?'tools/call':'tools/list',params:name?{name,arguments:args}:{}})});
    const msg=await res.json();
    return {status:res.status,denied:!!(msg.error||msg.result?.isError),...msg.result?.structuredContent,tools:msg.result?.tools};
  };
  assert.equal((await rpc(null,{},key,'/mcp/p/second')).status,401);
  assert.equal((await rpc(null,{},key,'/api/mcp')).status,401);
  assert.equal((await rpc(null,{},key,'/api/mcp/k/'+f.token)).status,401);
  assert.equal((await rpc(null,{},f.token)).status,401);
  assert.equal((await rpc(null)).tools.length,4);
  for (const name of ['add_task','list_events','list_expenses','list_tasks','accept_project_card','delete_project_card'])
    assert.ok((await rpc(name)).denied);
  const list=()=>rpc('list_project_cards');
  assert.deepEqual((await list()).cards,[]);
  const human=(action,version,extra={})=>manage('POST',{cardId:'one',title:'Card',action,version,...extra});
  assert.equal((await human('publish',null,{cardId:'local',title:'Device'})).status,409);
  const spec=await human('spec',null,{spec:'Check type'});
  assert.equal((await human('publish',spec.cards[0].version)).status,200);
  const published=await list();
  assert.equal(published.cards.length,1);
  assert.equal(published.cards[0].spec,'Check type');
  assert.doesNotMatch(JSON.stringify(published),/never expose/);
  const claim=()=>rpc('claim_project_card',{cardId:'one',agentName:'Codex'});
  assert.ok((await rpc('claim_project_card',{cardId:'two',agentName:'Codex'})).denied);
  const interrupted=await claim();
  const active=(await manage('GET')).cards[0];
  assert.equal((await human('release',active.version)).cards[0].status,'queued');
  assert.equal((await human('release',active.version)).status,409);
  assert.ok((await rpc('submit_project_card_delivery',{cardId:'one',claimId:interrupted.claimId,summary:'Delayed'})).denied);
  const race=await Promise.all([claim(),claim()]);
  assert.equal(race.filter(r=>!r.denied).length,1);
  const {claimId,card}=race.find(r=>!r.denied);
  assert.equal(card.status,'running');
  const params={cardId:'one',claimId,summary:'Read tests'};
  assert.ok((await rpc('report_project_card_progress',{...params,claimId:'wrong'})).denied);
  assert.equal((await rpc('report_project_card_progress',params)).card.progress,'Read tests');
  assert.ok((await rpc('report_project_card_progress',params)).denied);
  assert.equal((await manage('GET')).cards[0].timeline.filter(e=>e.type==='progress').length,1);
  assert.ok((await rpc('submit_project_card_delivery',{...params,status:'accepted'})).denied);
  const result=await rpc('submit_project_card_delivery',{...params,files:['ui.css'],tests:['2 passing']});
  assert.equal(result.card.status,'review');
  assert.ok((await rpc('submit_project_card_delivery',params)).denied);
  const state=await manage('GET');
  assert.equal(state.cards[0].timeline.at(-1).type,'delivery');
  const home=await fetch(f.base+'/api/mcp/p/demo/key?view=summary',{headers:{
    cookie:f.cookie,'x-dayfly-workspace-owner':f.owner}});
  assert.deepEqual((await home.json()).cards,[{id:'one',title:'Card'}]);
  assert.ok(!JSON.stringify(state).includes(claimId) && !state.token);
  assert.equal((await human('return',state.cards[0].version,{feedback:'Please revise'})).status,200);
  assert.equal((await list()).cards[0].feedback,'Please revise');
  const again=await claim();
  assert.ok((await rpc('submit_project_card_delivery',params)).denied);
  await rpc('submit_project_card_delivery',{...params,claimId:again.claimId});
  const version=(await manage('GET')).cards[0].version;
  const prior=await f.api('/api/user/snapshot');
  assert.ok(!require('../server/snapshot-values').readStore(prior.payload,'planner-app-v1').boards.demo.entries[0].completed);
  assert.equal((await human('accept',state.cards[0].version)).status,409);
  assert.equal((await human('accept',version)).cards[0].status,'accepted');
  assert.ok((await claim()).denied);
  assert.deepEqual((await rpc('list_project_cards',{lane:'active'})).cards,[]);
  const snapshot=await f.api('/api/user/snapshot');
  assert.ok(!Object.hasOwn(snapshot.payload,'ghostly-project-mcp-v1'));
  const boards=require('../server/snapshot-values').readStore(snapshot.payload,'planner-app-v1').boards;
  assert.equal(boards.demo.entries[0].completed,true);
  assert.ok(!boards.second.entries[0].completed);
  await assert.rejects(f.api('/api/user/snapshot',{baseRevision:prior.revision,payload:prior.payload},'PUT'),/conflict|changed/i);
  await f.api('/api/user/snapshot',{baseRevision:snapshot.revision,payload:{...snapshot.payload,
    'ghostly-project-mcp-v1':JSON.stringify({spaces:[]})}},'PUT');
  assert.equal((await list()).cards[0].status,'accepted');
  const rotated=await manage('POST',{generation:issued.generation});
  assert.equal((await list()).status,401);
  assert.equal((await rpc('list_project_cards',{},rotated.token)).cards[0].status,'accepted');
  assert.equal((await manage('DELETE',{generation:rotated.generation})).status,200);
  assert.equal((await rpc(null,{},rotated.token)).status,401);
});

test('A pending Bridge dispatch excludes publication on that one card, linked updates respect acceptance',async()=>{
  const {withCard,guardLinkedDates,KEY}=require('../server/project-mcp');
  const reserve=fn=>withCard(USER,'studio','one',fn);
  await reserve(async()=>{
    await assert.rejects(reserve(()=>true),e=>e.statusCode===409);
    assert.equal(await withCard(USER,'studio','two',()=>true),true);
  });
  assert.equal(await reserve(()=>true),true);
  const board=dueDate=>JSON.stringify({planners:[{id:'studio'}],boards:{studio:{
    columns:[{id:'planned'}],entries:[{id:'one',title:'Submitted card',columnId:'planned',dueDate}]
  }}});
  const payload={'planner-app-v1':board('2027-01-01'),[KEY]:JSON.stringify({
    spaces:[{board:'studio',cards:[{id:'one',status:'accepted',shared:true}]}]
  })};
  assert.throws(()=>guardLinkedDates(payload,board('2027-01-02')),/linked date/);
  guardLinkedDates(payload,board('2027-01-01'));
});

test('Classic completion withdraws active work and keeps old receipts private without accepting them',()=>{
  const {preserve,KEY,locked}=require('../server/project-mcp');
  const {readStore}=require('../server/snapshot-values');
  for(const status of ['running','review']) {
    const prev={[KEY]:JSON.stringify({spaces:[{board:'home',cards:[{
      id:'one',title:'One',version:'old',status,shared:true,proof:'proof',delivery:{summary:'Work'},timeline:[]
    }]}]})};
    const data={'planner-app-v1':JSON.stringify({planners:[{id:'home'}],boards:{home:{
      columns:[{id:'a'}],entries:[{id:'one',title:'One',columnId:'a',completed:true}]
    }}})};
    preserve(data,prev);
    assert.equal(locked(data,'home','one'),false);
    const c=readStore(data,KEY).spaces[0].cards[0];
    assert.equal(c.status,'queued');
    assert.equal(c.delivery.summary,'Work');
    assert.notEqual(c.version,'old');
    assert.equal(c.proof,undefined);
  }
});

test('MCP receipts commit with writes across server restart, lost HTTP response and whole workspace sync',async t=>{
  const { DatabaseSync }=require('node:sqlite');
  const path=require('node:path');
  const {KEY}=require('../server/mcp-receipts');
  const env={APP_SESSION_SECRET:crypto.randomBytes(32).toString('hex')};
  const secret=crypto.createHash('sha256').update(env.APP_SESSION_SECRET).digest('hex');
  const user=JSON.stringify({userId:USER,email:USER,provider:'Google'});
  const cookie='daily_space_session='+Buffer.from(user).toString('base64url')+'.'+
    crypto.createHmac('sha256',secret).update(user).digest('base64url');
  const first=await startTestServer(t,{localMcp:true,env});
  let base=first.base;
  const api=async(route,body,method=body?'POST':'GET')=>{
    const res=await fetch(base+route,{method,headers:{cookie,origin:base,'content-type':'application/json'},
      body:body?JSON.stringify(body):undefined});
    assert.equal(res.status,200);
    return res.json();
  };
  const {token}=await api('/api/mcp/key',{timeZone:'UTC'});
  const snapshot='/api/user/snapshot';
  const send=(name,args,id,uuid)=>fetch(base+'/api/mcp',{method:'POST',headers:{
    authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({
    jsonrpc:'2.0',id,method:'tools/call',params:{name,arguments:args,_meta:uuid?{'ghostly/requestId':uuid}:{}}
  })});
  const uuid=crypto.randomUUID();
  for(const [name,args,id] of [['add_task',{text:'retry test',priority:'high'},undefined],
    ['add_expense',{amount:37,note:'expense retry'},uuid],
    ['add_reminder',{date:'2026-12-30',text:'reminder retry'},undefined]]){
    const lost=await send(name,args,1,id);
    assert.equal(lost.status,200);
    await lost.body.cancel();
  }
  const prior=await api(snapshot);
  assert.equal(prior.revision,3);
  const db=new DatabaseSync(path.join(first.directory,'test.sqlite'),{readOnly:true});
  const raw=()=>JSON.parse(db.prepare('SELECT payload_json FROM user_snapshots WHERE user_id=?').get(USER).payload_json);
  t.after(()=>db.close());
  const receipts=readStore(raw(),KEY);
  assert.equal(receipts.length,3);
  assert.doesNotMatch(JSON.stringify(receipts),/retry|example\.test|dfm_/);
  assert.ok(!JSON.stringify(receipts).includes(uuid));
  assert.ok(!Object.hasOwn(prior.payload,KEY));
  assert.ok(!Object.hasOwn((await api('/api/user/export')).payload,KEY));
  await api(snapshot,{baseRevision:prior.revision,payload:{...prior.payload,[KEY]:'[]'}},'PUT');
  assert.deepEqual(readStore(raw(),KEY),receipts);
  // Capture a consistent SQLite backup including WAL, then stop the original
  // child process. No shared memory, mock receipt map or production store.
  const backup=path.join(first.directory,'copy.sqlite');
  db.prepare('VACUUM INTO ?').run(backup);
  const second=await startTestServer(t,{localMcp:true,env,prepare(dest){require('node:fs').copyFileSync(backup,dest);}});
  await first.close();
  base=second.base;
  for(const [name,args,id] of [['add_task',{priority:'high',text:'retry test'},undefined],
    ['add_expense',{amount:37,note:'expense retry'},uuid.toUpperCase()],
    ['add_reminder',{text:'reminder retry',date:'2026-12-30'},undefined]]){
    const retry=await (await send(name,args,8,id)).json();
    assert.equal(retry.result.isError,true);
    assert.match(retry.result.content[0].text,/Duplicate write/);
  }
  const final=await api(snapshot);
  assert.equal(final.revision,4);
  assert.equal(readStore(final.payload,'todo-app-v2').todos.length,2);
  assert.equal(readStore(final.payload,'tally-book-v1').records.length,1);
  assert.equal(readStore(final.payload,'calendar-app-v1').reminders.length,1);
  await api('/api/mcp/key',undefined,'DELETE');
  assert.equal((await send('add_task',{priority:'high',text:'retry test'},8)).status,401);
});

test('Distinct MCP instances race on one revision, fence uncertain outcomes, permit intentional repeats and expire safely',async()=>{
  const {store,issued,revision,stored}=fixture();
  const {KEY}=require('../server/mcp-receipts');
  let time=NOW;
  const client=()=>createMcp({getSecret:()=>'fixture-secret',getSnapshotStore:()=>store,now:()=>time,log(){}});
  const send=async(text,id)=>{
    const params={name:'add_task',arguments:{text},_meta:id?{'ghostly/requestId':id}:{}};
    const result=await client().handle({headers:{authorization:'Bearer '+issued.token},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params})});
    return JSON.parse(result.body).result;
  };
  const batch=await Promise.all(Array.from({length:6},()=>send('one')));
  assert.equal(batch.filter(x=>!x.isError).length,1);
  assert.equal(revision(),4);
  const assigned=batch.find(x=>!x.isError)._meta['ghostly/requestId'];
  const explicit=crypto.randomUUID();
  assert.ok((await send('one',explicit)).structuredContent.task);
  time+=61000;
  assert.ok((await send('one')).structuredContent.task);
  assert.equal((await send('changed',assigned)).isError,true);
  assert.equal((await send('one',explicit)).isError,true);
  const save=store.upsertSnapshot;
  store.upsertSnapshot=async(...args)=>{await save(...args); throw Error('lost acknowledgment');};
  const uncertain=crypto.randomUUID();
  assert.ok((await send('uncertain',uncertain)).isError);
  store.upsertSnapshot=save;
  assert.match((await send('uncertain',uncertain)).content[0].text,/Duplicate write/);
  assert.equal(stored('todo-app-v2').todos.filter(x=>x.text==='uncertain').length,1);
  time+=86400000;
  assert.ok((await send('one',explicit)).structuredContent.task);
  assert.equal(stored(KEY).length,1);
  const rev=revision();
  store.rows.get(USER).payload[KEY]='bad data';
  assert.equal((await send('bad ledger')).isError,true);
  assert.equal(revision(),rev);
});

test('Project receipts survive retries, separate key generations, and never consume an ID on a storage refusal',async()=>{
  const boardId='studio';
  const planner={planners:[{id:boardId,name:'Studio'}],selectedPlannerId:boardId,boards:{
    studio:{columns:[{id:'queue',title:'Queue',status:'planned'}],entries:[{id:'card',title:'Paper',columnId:'queue'}]}
  }};
  const {store,mcp,revision}=fixture({extra:{'planner-app-v1':JSON.stringify(planner)}});
  const manage=(op,fields)=>mcp.project.manage(USER,boardId,op,fields);
  const first=await manage('reset',{});
  const human=(action,version)=>manage('card',{cardId:'card',title:'Paper',action,version});
  await human('publish',null);
  const id=crypto.randomUUID();
  async function claim(token){
    const params={name:'claim_project_card',arguments:{cardId:'card',agentName:'Codex'},_meta:{'ghostly/requestId':id}};
    const response=await mcp.handle({boardId,headers:{authorization:'Bearer '+token},
      body:JSON.stringify({jsonrpc:'2.0',id:5,method:'tools/call',params})});
    return {status:response.status,...JSON.parse(response.body).result};
  }
  const before=revision(),save=store.upsertSnapshot;
  store.upsertSnapshot=async()=>{throw Object.assign(Error('disk full'),{statusCode:413});};
  const refused=await claim(first.token);
  assert.equal(refused.isError,true);
  assert.match(refused.content[0].text,/storage limit/);
  assert.equal(revision(),before);
  store.upsertSnapshot=save;
  const taken=await claim(first.token);
  assert.equal(taken.structuredContent.card.status,'running');
  const current=await manage('get',{});
  await human('release',current.cards[0].version);
  const released=revision();
  const duplicate=await claim(first.token);
  assert.match(duplicate.content[0].text,/Duplicate write/);
  assert.equal(revision(),released);
  const next=await manage('reset',{generation:first.generation});
  assert.equal((await claim(first.token)).status,401);
  assert.equal((await claim(next.token)).structuredContent.card.status,'running');
});
