const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");
const { callModel, normalizeGlobalResult } = require("../server/global-agent");

function createAgentData() {
  const values = new Map();
  const events = [];
  const localStorage = {
    getItem(key) {
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      values.set(key, String(value));
    },
  };
  class CustomEvent {
    constructor(type, options) {
      this.type = type;
      this.detail = options?.detail;
    }
  }
  const window = {
    dispatchEvent(event) {
      events.push(event);
    },
  };
  const context = vm.createContext({
    window,
    localStorage,
    CustomEvent,
    crypto,
    Date,
    Math,
    JSON,
    Set,
    Array,
    Number,
    String,
    Object,
  });
  const source = fs.readFileSync(path.resolve(__dirname, "../agent-data.js"), "utf8");
  vm.runInContext(source, context);
  return { api: window.DailySpaceAgentData, values, events };
}

test("normalizes allowed cross-domain actions and rejects invalid financial data", () => {
  const result = normalizeGlobalResult({
    reply: "Done",
    actions: [
      {
        type: "tally_add_expense",
        amount: 30,
        category: "Lunch",
        date: "2026-07-13",
      },
      {
        tally_add_expense: {
          amount: 12,
          category: "Coffee",
          date: "2026-07-13",
        },
      },
      {
        type: "tally_add_expense",
        amount: -10,
        category: "Invalid",
        date: "2026-07-13",
      },
      { type: "unknown_action", text: "ignored" },
    ],
  });
  assert.equal(result.actions.length, 2);
  assert.equal(result.actions[0].type, "tally_add_expense");
  assert.equal(result.actions[0].amount, 30);
  assert.equal(result.actions[1].category, "Coffee");
});

test("times out stalled model requests instead of leaving the Agent pending", async () => {
  const originalFetch = global.fetch;
  global.fetch = (_url, options) =>
    new Promise((_resolve, reject) => {
      const keepAlive = setTimeout(() => {}, 1_000);
      options.signal.addEventListener(
        "abort",
        () => {
          clearTimeout(keepAlive);
          reject(options.signal.reason);
        },
        { once: true }
      );
    });

  try {
    await assert.rejects(
      callModel({
        apiKey: "test-key",
        baseUrl: "https://example.invalid",
        model: "test-model",
        system: "system",
        user: "user",
        timeoutMs: 10,
      }),
      (error) => error instanceof Error && error.statusCode === 504
    );
  } finally {
    global.fetch = originalFetch;
  }
});

test("applies Todo, Tally, Calendar, Planner actions; rejects local Teamwork drafts", () => {
  const { api, events } = createAgentData();
  const applied = api.applyActions([
    { type: "todo_add", text: "Buy milk", dueDate: "2026-07-14" },
    {
      type: "tally_add_expense",
      amount: 28.5,
      category: "Lunch",
      date: "2026-07-13",
      note: "Noodles",
    },
    {
      type: "calendar_add_reminder",
      text: "Gym",
      date: "2026-07-14",
      startTime: "08:00",
      priority: "high",
    },
    { type: "planner_add_card", title: "Prepare review", columnTitle: "Next" },
    { type: "teamwork_add_member", name: "Alex", role: "Build" },
    { type: "teamwork_add_task", memberName: "Alex", text: "Ship preview" },
  ]);
  assert.equal(applied.filter((item) => item.ok).length, 4);
  assert.equal(applied.filter((item) => item.type.startsWith("teamwork_") && item.ok === false).length, 2);
  const snapshot = api.getSnapshot();
  assert.equal(snapshot.todo.todos[0].text, "Buy milk");
  assert.equal(snapshot.tally.records[0].amount, 28.5);
  assert.equal(snapshot.calendar.reminders[0].startTime, "08:00");
  assert.equal(
    Object.values(snapshot.planner.boards).flatMap((board) => board.entries)[0].title,
    "Prepare review"
  );
  assert.equal(events.at(-1).type, "daily-space-agent-data-updated");
});

test("planner completion and the Done column stay in sync both ways", () => {
  const { api } = createAgentData();
  api.applyActions([
    { type: "planner_add_column", title: "Planned" },
    { type: "planner_add_column", title: "Done" },
    { type: "planner_add_card", title: "Ship review", columnTitle: "Planned" },
  ]);
  const card = () => Object.values(api.getSnapshot().planner.boards)[0].entries[0];
  const board = Object.values(api.getSnapshot().planner.boards)[0];
  const planned = board.columns.find((column) => column.title === "Planned");
  const done = board.columns.find((column) => column.title === "Done");
  assert.ok(planned);
  assert.ok(done);
  assert.equal(card().columnId, planned.id);

  // Completing pulls the card into Done.
  assert.equal(api.applyActions([{ type: "planner_complete_card", matchText: "Ship review" }])[0].ok, true);
  assert.equal(card().completed, true);
  assert.equal(card().columnId, done.id);

  // Uncompleting sends it back out of Done.
  assert.equal(api.applyActions([{ type: "planner_uncomplete_card", matchText: "Ship review" }])[0].ok, true);
  assert.equal(card().completed, false);
  assert.equal(card().columnId, planned.id);

  // Moving into Done checks the card off.
  assert.equal(
    api.applyActions([{ type: "planner_move_card", matchText: "Ship review", columnTitle: "Done" }])[0].ok,
    true
  );
  assert.equal(card().completed, true);
  assert.equal(card().columnId, done.id);

  // Moving back out clears completion again.
  assert.equal(
    api.applyActions([{ type: "planner_move_card", matchText: "Ship review", columnTitle: "Planned" }])[0].ok,
    true
  );
  assert.equal(card().completed, false);
  assert.equal(card().columnId, planned.id);
});

test("planner Done sync follows column status, not the English title", () => {
  const { api } = createAgentData();
  api.applyActions([
    { type: "planner_add_column", title: "计划" },
    { type: "planner_add_column", title: "已完成" },
    { type: "planner_add_card", title: "本地化卡片", columnTitle: "计划" },
  ]);
  const board = Object.values(api.getSnapshot().planner.boards)[0];
  const planned = board.columns.find((column) => column.status === "planned");
  const done = board.columns.find((column) => column.status === "done");
  const card = () => Object.values(api.getSnapshot().planner.boards)[0].entries[0];
  assert.equal(planned.title, "计划");
  assert.equal(done.title, "已完成");
  assert.equal(card().columnId, planned.id);
  assert.equal(api.applyActions([{ type: "planner_complete_card", matchText: "本地化卡片" }])[0].ok, true);
  assert.equal(card().completed, true);
  assert.equal(card().columnId, done.id);
});

test("normalizes flexible clock times and keeps dueTime on todos", () => {
  const { normalizeGlobalResult } = require("../server/global-agent");
  const result = normalizeGlobalResult(
    {
      reply: "ok",
      actions: [
        {
          type: "calendar_add_reminder",
          text: "Call mom",
          date: "2026-07-24",
          startTime: "3:00 PM",
          priority: "medium",
        },
        {
          type: "todo_add",
          text: "Submit report",
          dueDate: "2026-07-24",
          dueTime: "15:00:00",
        },
      ],
    },
    "2026-07-24"
  );
  assert.equal(result.actions[0].startTime, "15:00");
  assert.equal(result.actions[1].dueTime, "15:00");

  const { api } = createAgentData();
  const applied = api.applyActions(result.actions);
  assert.equal(applied.filter((item) => item.ok).length, 2);
  const snapshot = api.getSnapshot();
  assert.equal(snapshot.calendar.reminders[0].startTime, "15:00");
  assert.equal(snapshot.todo.todos[0].dueTime, "15:00");
  assert.match(applied[0].label, /15:00/);
  assert.match(applied[1].label, /15:00/);
});

test("requires confirmation for deletes and budget changes", () => {
  const { api } = createAgentData();
  assert.equal(api.needsConfirmation([{ type: "tally_set_budget", budget: 500 }]), true);
  assert.equal(api.needsConfirmation([{ type: "todo_add", text: "Safe" }]), false);
});

test("CNY action labels match the ledger without changing its stored symbol", () => {
  const { api, values } = createAgentData();
  values.set("tally-book-v1", JSON.stringify({ version: 1, baseCurrency: "CNY", currency: "CN¥", records: [] }));
  const [result] = api.applyActions([{type:"tally_add_expense", amount:86.5, category:"Lunch", date:"2026-12-14"}]);
  assert.equal(result.label, "Lunch ¥86.50");
  assert.equal(api.getSnapshot().tally.currency, "CN¥");
});

test("preserves a custom Tally currency in snapshots and Agent results", () => {
  const { api, values } = createAgentData();
  values.set(
    "tally-book-v1",
    JSON.stringify({ version: 1, budget: 1200, currency: "USD", records: [] })
  );
  const applied = api.applyActions([
    {
      type: "tally_add_expense",
      amount: 12.5,
      category: "Coffee",
      date: "2026-07-14",
    },
  ]);
  assert.equal(api.getSnapshot().tally.currency, "USD");
  assert.match(applied[0].label, /USD 12\.50/);
});

test("creates people and split metadata for shared Tally expenses", () => {
  const { api } = createAgentData();
  const applied = api.applyActions([
    {
      type: "tally_add_expense",
      amount: 90,
      category: "Dinner",
      date: "2026-08-15",
      scope: "shared",
      currency: "USD",
      fxRate: 7.2,
      paidByName: "Me",
      splitAmongNames: ["Me", "Alex", "Sam"],
    },
  ]);
  const tally = api.getSnapshot().tally;
  assert.equal(applied[0].ok, true);
  assert.deepEqual(
    tally.people.map((person) => person.name),
    ["Me", "Alex", "Sam"]
  );
  assert.equal(tally.records[0].scope, "shared");
  assert.equal(tally.records[0].splitAmongIds.length, 3);
  assert.equal(tally.records[0].currency, "USD");
});

test("Home Agent accepts explicit note bodies without model-supplied ids or links", () => {
  assert.deepEqual(normalizeGlobalResult({actions:[
    {type:"note_add",body:"  New idea  ",id:"existing",links:["bad"]},
    {type:"note_add",body:" "},
  ]}).actions,[{type:"note_add",body:"New idea"}]);
});

test("missing reply and discarded action do not imply successful execution", () => {
  assert.deepEqual(normalizeGlobalResult({actions:[{type:"unknown"}]}), {reply:"",actions:[]});
});
