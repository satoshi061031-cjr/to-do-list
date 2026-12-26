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

test('invalid model clocks reject the entire action set, explicit null still clears', () => {
  const task = {type:'todo_add',text:'do not partially save'};
  for (const action of [
    {type:'todo_add',text:'task',dueTime:'25:15'},
    {type:'todo_update',todoId:'x',dueTime:'13:60'},
    {calendar_add_reminder:{text:'oops',date:'2026-12-17',startTime:'12:99'}},
    {type:'calendar_update_reminder',reminderId:'x',endTime:'13pm'},
  ]) assert.deepEqual(normalizeGlobalResult({reply:'Done',actions:[task,action]}),{reply:'',actions:[]});
  const clear = normalizeGlobalResult({actions:[{type:'todo_update',todoId:'x',dueTime:null}]});
  assert.equal(clear.actions[0].dueTime,null);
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

const {runGlobalAgent}=require('../server/global-agent');
const today = "2026-12-12";
const reply = JSON.stringify({ reply: "OK", actions: [] });
const completion = (content = reply, extra = {}) => Response.json({
  choices: [{ message: { content }, finish_reason: "stop", ...extra }],
});

function fixture(t, respond = () => completion()) {
  const saved = process.env;
  process.env = { ...saved };
  t.after(() => { process.env = saved; });
  for (const name of Object.keys(process.env)) {
    if (/^(GROQ_|OPENAI_|DEEPSEEK_|DAYFLY_(OPENAI|DEEPSEEK)_)/.test(name)) delete process.env[name];
  }
  const calls = [];
  t.mock.method(global, "fetch", async (url, options) => {
    calls.push({ url, ...options, body: JSON.parse(options.body) });
    return respond(calls.length);
  });
  return calls;
}

const { countTokens } = require('gpt-tokenizer/encoding/o200k_harmony');
const tokens = call => call.body.messages.reduce((sum,row)=>sum+countTokens(row.content, {disallowedSpecial:new Set()}),0);
function stressContext() {
  return {
    todo:{todos:Array.from({length:140},(_,i)=>({
      id:'row-'+i, text:'项目 / task '+i+' 📅 复习'.repeat(48), dueDate:today, completed:false,
      notes:'not requested', attachments:['private'], sourceMailId:'private',
    }))},
    calendar:{reminders:[{id:'private',date:today,text:'private'}]},
    tally:{records:[{id:'private',date:today,amount:19}]},
    teamwork:{members:[{name:'private'}]},
    references:['expense:private'],
  };
}

test('Groq bounds the full serialized chat, retries size once and cites only the smaller input', async t=>{
  const calls=fixture(t, n=>n===1 ?
    Response.json({error:{code:'rate_limit_exceeded',message:'Request too large for tokens per minute'}},{status:413}) :
    completion(JSON.stringify({reply:'read',actions:[],sources:['todo:row-0','todo:row-7','expense:private']})));
  process.env.GROQ_API_KEY='fixture-only';
  const message='今天的待办是什么？<|end|>';
  const result=await runGlobalAgent({message,today,context:stressContext(),homeCapture:true,
    conversation:[{question:'private',answer:'private'}]});
  assert.equal(calls.length,2);
  assert.equal(calls[0].signal,calls[1].signal);
  assert.equal(calls[0].url,calls[1].url);
  assert.equal(calls[0].headers.Authorization,calls[1].headers.Authorization);
  for (const [i,call] of calls.entries()) {
    assert.ok(tokens(call) <= (i ? 3000 : 6000));
    assert.equal(call.body.max_completion_tokens,1536);
    const user=JSON.parse(call.body.messages[1].content);
    assert.equal(user.context.partial,true);
    assert.equal(user.message,message);
    assert.equal(user.today,today);
    assert.deepEqual(user.previousTurns,[]);
    assert.doesNotMatch(JSON.stringify(user),/private|not requested|sourceMailId|attachments/);
    assert.deepEqual(user.context.references,user.context.todo.todos.map(item=>'todo:'+item.id));
    assert.equal(user.context.todo.todos[0].id,'row-0');
  }
  assert.ok(tokens(calls[1])<tokens(calls[0]));
  assert.deepEqual(result.sources,['todo:row-0']);
});

test('size fallback shares the retry allowance with JSON mode and never retries ordinary rate limits',async t=>{
  const cases=[
    [400,{code:'context_length_exceeded'}],[413,{}],
    [429,{message:'Request too large for model'}],[400,{param:'response_format'}],
    [400,{param:'response_format'}],[413,{}],
    [429,{code:'rate_limit_exceeded',message:'Rate limit reached on tokens per minute'}],
    [401,{message:'Request too large'}],[503,{}],
    [413,{}],
  ];
  const calls=fixture(t,n=>Response.json({error:cases[n-1][1]},{status:cases[n-1][0]}));
  process.env.GROQ_API_KEY='fixture-only';
  const run=()=>runGlobalAgent({message:'今天的任务',today,context:stressContext()});
  for (const [code,total] of [['AGENT_TOO_LARGE',2],['AGENT_UPSTREAM',4],['AGENT_TOO_LARGE',6],
    ['AGENT_RATE_LIMITED',7],['AGENT_AUTH',8],['AGENT_UPSTREAM',9]]) {
    await assert.rejects(run(),{code});
    assert.equal(calls.length,total);
  }
  await assert.rejects(runGlobalAgent({message:'hello'}),{code:'AGENT_TOO_LARGE'});
  assert.equal(calls.length,10,'never resend the same prompt when it cannot shrink');
  for (const message of ['x'.repeat(2001),'⽮'.repeat(2000)]) {
    await assert.rejects(runGlobalAgent({message}),{code:'AGENT_TOO_LARGE'});
    assert.equal(calls.length,10,'never truncate a command to make it executable');
  }
});

test('unknown questions and calendar shorthand omit unrelated records even from legacy clients',async t=>{
  const calls=fixture(t);
  process.env.GROQ_API_KEY='fixture-only';
  const context=stressContext();
  for (const message of ['中午12点在square吃饭','讲个笑话','添加一条任务去超市']) {
    await runGlobalAgent({message,today,currentPage:'todo',context,conversation:[{question:'今天的任务',answer:'private'}]});
    const user=JSON.parse(calls.at(-1).body.messages[1].content);
    assert.deepEqual(user.context,{});
    assert.deepEqual(user.previousTurns,[]);
  }
  const {select,scope}=require('../agent-sources');
  const reads=[];
  const request=scope('昨天的支出？',[],'todo');
  const ledger={records:[{id:'good',amount:23,date:'2026-12-11',note:'private'},
    {id:'other',amount:21,date:today}],people:[{id:'secret'}]};
  const selected=select(request,today,key=>{reads.push(key);return ledger;});
  assert.deepEqual(reads,['tally']);
  assert.deepEqual(selected.references,['expense:good']);
  assert.doesNotMatch(JSON.stringify(selected),/other|secret|private/);
});

test('original requests gate unsafe writes even for older clients and over-eager models',async t=>{
  const calls=fixture(t,()=>completion(JSON.stringify({reply:'已完成',actions:[{type:'todo_add',text:'oops'}]})));
  process.env.GROQ_API_KEY='fixture-only';
  for (const message of ['中午12点不要在square吃饭','不要帮我记账','明天别提醒我复习','明天25点半提醒我开会',
    '下周交作业，具体时间还没定','明天二十五点半提醒我','明天23点六十分提醒我','后天24：01去机场',
    '提醒我 19:65 复习','remind me at 25 tomorrow','do not add lunch','remind me at 13:40pm',
    '明天-1点提醒我','明天 25 点提醒我','不 要 帮我记账','提醒我明天12 : 99去开会',
    '明天负一点提醒我开会','明天下午0点提醒我开会','明天十点负五分提醒我','明天13:-20提醒我',
    '明天请勿提醒我开会','先不改到明天下午','remind me tomorrow 25 p.m.',
    '取消昨天116元的记账','撤销昨天116元的记账','撤回昨天116元的记账','不是要删掉昨天116元的记账',
    '午饭不是38元，帮我记账','不是让我记账，午饭38元','中午12点不吃饭','我没有让你记账']) {
    assert.deepEqual((await runGlobalAgent({message,today})).actions,[],message);
  }
  assert.equal(calls.length,0);
  for (const message of ['昨天花了多少钱？','今天有哪些日程？','How many tasks?']) {
    assert.deepEqual(await runGlobalAgent({message,today}),{reply:'',actions:[]});
  }
  assert.equal(calls.length,3);
  const {route}=require('../agent-sources');
  for(const text of ['下午三点半提醒我开会','明天23:59提醒我','remind me at 3:45pm','明天凌晨零点提醒我','添加待办 明天买牛奶','下周三十点开会']) {
    assert.deepEqual(route(text),{},text);
  }
});

test('existing expenses cannot be reinterpreted as new, even with the same amount and date', async t=>{
  const add={type:'tally_add_expense',amount:116,date:'2026-12-11',currency:'CNY',category:'餐饮'};
  const remove={type:'tally_delete_expense',recordId:'one'};
  const calls=fixture(t,n=>completion(JSON.stringify({reply:'已记账',actions:n===5?[remove]:[add]})));
  process.env.GROQ_API_KEY='fixture-only';
  const {route,scope}=require('../agent-sources');
  const message='删掉昨天116元的记账';
  for (const text of [message,'去掉昨天116元的记账','把昨天的记账调整到116元','记账金额改为116元']) {
    assert.equal(scope(text,[],'todo').modules.has('tally'),true);
    assert.deepEqual(await runGlobalAgent({message:text,today}),{reply:'',actions:[]});
    assert.doesNotMatch(calls.at(-1).body.messages[0].content,/Extract one personal expense/);
  }
  const context={tally:{records:[{id:'one',amount:116,currency:'CNY',date:'2026-12-11'}]}};
  assert.equal((await runGlobalAgent({message,today,context})).actions[0].type,remove.type);
  for (const join of ['同时','顺便','然后','并且']) {
    assert.equal(route('帮我记账 午饭花了35元，'+join+'买牛奶').expense,undefined);
  }
});

test('older clients cannot propose changes without a target or skip final model policy',async t=>{
  const edit={type:'todo_update',todoId:'a',text:'A2'};
  const remove={type:'todo_delete',todoId:'a'};
  const answers=[[edit,edit],[remove],[{...edit,todoId:'other'}],[edit],[remove],[remove]];
  const calls=fixture(t,n=>completion(JSON.stringify({reply:'',actions:answers[n-1] || []})));
  process.env.GROQ_API_KEY='fixture-only';
  const context={todo:{todos:[{id:'a',text:'A'}]}};
  for(let i=0;i<answers.length;i++){
    const message=i>=4?'请删除待办 A':'修改待办 A';
    const result=await runGlobalAgent({message,today,context:i===4?undefined:context});
    assert.deepEqual(result.actions.map(a=>a.type),i===3?['todo_update']:i===5?['todo_delete']:[]);
  }
  const conversation=[{localOnly:false,question:'今天的账本支出',answer:'PRIVATE_ANSWER'}];
  for(const allowedSources of [undefined,[],['conversation']]){
    await runGlobalAgent({message:'那明天呢',today,conversation,allowedSources});
    assert.doesNotMatch(JSON.stringify(calls.at(-1).body),/PRIVATE_ANSWER/);
  }
  const before=calls.length;
  for (const message of ['添加待办 买牛奶（仅预览）','记一下这周旅行（别保存）']) {
    assert.deepEqual((await runGlobalAgent({message,today})).actions,[]);
  }
  assert.equal(calls.length,before);
});

test('device interpretation stays input-only despite module keywords or repeated additions',async t=>{
  const entry={type:'todo_add',text:'Milk'};
  const calls=fixture(t,()=>completion(JSON.stringify({reply:'',actions:[entry,entry]})));
  process.env.GROQ_API_KEY='fixture-only';
  const result=await runGlobalAgent({message:'帮我添加项目待办 Milk',device:true,homeCapture:true,today,
    allowedSources:['todo','planner','conversation'],conversation:[{question:'任务',answer:'PRIVATE',localOnly:false}],
    context:stressContext()});
  assert.deepEqual(result.actions,[]);
  assert.deepEqual(JSON.parse(calls[0].body.messages[1].content),{message:'帮我添加项目待办 Milk',today,context:{},previousTurns:[]});
  assert.doesNotMatch(JSON.stringify(calls[0].body),/PRIVATE|row-0|todo_delete|planner_add_card/);
});

test('Groq gets only the expense request and date, mismatches and extra actions cannot reach a draft',async t=>{
  const entry={type:'tally_add_expense',amount:35,date:today,category:'餐饮',currency:'CNY'};
  const bad={type:'todo_add',text:'unexpected'};
  const variants=[[entry],[{...entry,amount:38}],[{...entry,currency:'MYR'}],[{...entry,date:'2026-12-11'}],
    [{...entry,scope:'shared'}],[bad],[entry,bad],[entry,{}],[]];
  const calls=fixture(t,n=>completion(JSON.stringify({reply:'已保存',actions:variants[n-1]})));
  process.env.GROQ_API_KEY='fixture-only';
  const message='午饭不是38元，是35元，帮我记账';
  for (let i=0;i<variants.length;i++) {
    const result=await runGlobalAgent({message,today,homeCapture:true,currentPage:'todo',context:stressContext(),
      conversation:[{question:'private',answer:'private'}]});
    if (!i) assert.equal(result.actions[0].amount,35);
    else assert.deepEqual(result,{reply:'',actions:[]});
    const user=JSON.parse(calls[i].body.messages[1].content);
    assert.equal(user.message,message);
    assert.deepEqual(user.context,{});
    assert.deepEqual(user.previousTurns,[]);
    assert.ok(tokens(calls[i])<300);
    assert.doesNotMatch(JSON.stringify(calls[i].body),/private|todo_add/);
  }
});

function mockGroq(t) {
  const saved = process.env;
  process.env = { ...saved, OPENAI_BASE_URL: '', GROQ_API_KEY: 'test-only' };
  t.after(() => { process.env = saved; });
  const { runGlobalAgent } = require('../server/global-agent');
  let response;
  t.mock.method(global, 'fetch', async url => {
    assert.equal(url, 'https://api.groq.com/openai/v1/chat/completions');
    return Response.json({choices:[{message:{content:JSON.stringify(response)},finish_reason:'stop'}]});
  });
  return (message, actions, reply = '已为您添加了记录。') => {
    response = {actions, reply};
    return runGlobalAgent({message, today:'2026-12-31', currentPage:'todo', homeCapture:true});
  };
}

test('Groq timed activity keeps the original place, calendar date and clock across year end', async t => {
  const run = mockGroq(t);
  const task = {type:'todo_add',text:'吃饭',dueDate:'2026-12-31',dueTime:'12:00'};
  for (const [message,date,startTime] of [
    ['中午12点在square吃饭','2026-12-31','12:00'],
    ['明天晚上七点半在KL吃饭','2027-01-01','19:30'],
  ]) {
    assert.deepEqual(await run(message,[task]), {reply:'',actions:[{
      type:'calendar_add_reminder', text:message.endsWith('KL吃饭')?'在KL吃饭':'在square吃饭', date, startTime,
    }]});
  }
  const message = '中午12点在square吃饭';
  for (const actions of [[task,task],[task,{}],[{...task,dueTime:'29:00'}],[{type:'todo_delete',todoId:'x'}],[]]) {
    assert.deepEqual(await run(message,actions),{reply:'',actions:[]});
  }
  assert.equal((await run('添加待办 中午12点在square吃饭',[task])).actions[0].type,'todo_add');
  assert.deepEqual((await run(message+'吗？',[task])).actions,[]);
});

test('Groq cannot silently use the ledger currency or invent FX for explicit ringgit', async t => {
  const run = mockGroq(t);
  const entry = {type:'tally_add_expense',amount:7.4,category:'其他',date:'2026-12-31',currency:null,fxRate:2};
  const message = '刚在 FamilyMart 买水花了 RM 7.40';
  for (const text of [message,'记账 RM7.40','咖啡花了rm7.40','昨天买水花了 MYR 7.4']) {
    const date = text.startsWith('昨天') ? '2026-12-30':'2026-12-31';
    const result = await run(text,[{...entry,date}]);
    assert.equal(result.actions.length,1);
    assert.equal(result.actions[0].currency,'MYR');
    assert.equal(result.actions[0].fxRate,null);
    assert.equal(result.reply,'');
  }
  for (const actions of [[{...entry,amount:74}],[{...entry,currency:'USD'}],[{...entry,scope:'shared'}],
    [{...entry,date:'2026-12-29'}],[entry,entry],[entry,{}]]) {
    assert.deepEqual(await run(message,actions),{reply:'',actions:[]});
  }
  const {route}=require('../agent-sources');
  for (const mixed of ['分账买水花了 RM 7.40','午饭花了 RM 7.40，晚饭花了 RM 8','买水花了 RM 7.40 美元']) {
    assert.equal(route(mixed).expense,undefined);
  }
});

test('model prose is never a receipt for proposed, rejected or missing actions', () => {
  for (const actions of [[{type:'note_add',body:'Idea'}],[{type:'unknown'}],[]]) {
    for (const reply of ['好的，我已为您在明天下午4点设置提醒。','已记录笔记。','已为您添加待办。','好的，帮你搞定了。','好的，帮您记下来了。','我帮你记了这笔账。','记到日历里了。','给你安排上了。','已经帮您把这条记下来了。','All set!','已于今天中午 12 点安排用餐。','已完成任务。','Reminder set successfully.','Task added.','已帮你记好了。','Successfully saved.','I have scheduled it.', 'Done!']) {
      assert.equal(normalizeGlobalResult({reply,actions}).reply,'',reply);
    }
  }
  assert.equal(normalizeGlobalResult({reply:'All set!',actions:[]},'请帮我添加活动').reply,'');
  assert.equal(normalizeGlobalResult({reply:'A draft',actions:[{type:'note_add',body:'Idea'}]}).reply,'');
  for (const reply of ['今天已完成 0 项任务。','已完成的任务有两项。','You completed 2 tasks today.','Completed tasks today: 2','Which date?']) {
    assert.equal(normalizeGlobalResult({reply,actions:[]}).reply,reply);
  }
});

test('unmatched requests send only candidate descriptions, local date and input, and reject invented capabilities', async t=>{
  const expense = {type:'tally_add_expense', amount:35, category:'餐饮', date:today, currency:'CNY'};
  const variants = [
    {actions:[expense]},
    {actions:[expense,{type:'execute_tool',name:'shell'}]},
    {actions:[{...expense,workspaceId:'foreign'}]},
    {actions:[{...expense,amount:{value:35}}]},
    {actions:[{...expense,date:'2026-02-31'}]},
    {actions:[expense],permission:'all'},
    {actions:[expense],sources:['todo:private']},
    {actions:[{type:'todo_delete',todoId:'hidden'}]},
  ];
  const calls=fixture(t,n=>completion(JSON.stringify({reply:'Done!',...variants[n-1]})));
  process.env.GROQ_API_KEY='fixture-only';
  const message='午饭那一顿，三十五，帮我登记一下';
  for (const [i] of variants.entries()) {
    const result=await runGlobalAgent({message,today,currentPage:'todo',homeCapture:true,requestId:'route-'+i,
      context:stressContext(),conversation:[{question:'private',answer:'private'}]});
    const call=calls[i];
    const sent=JSON.parse(call.body.messages[1].content);
    assert.deepEqual(sent,{message,today,context:{},previousTurns:[]});
    assert.doesNotMatch(JSON.stringify(call.body),/private|todo_delete|planner_|row-0/);
    assert.ok(tokens(call)<300);
    assert.equal(result.actions.length, i===0?1:0);
    assert.equal(result.reply,'');
    assert.equal(result.evidence.requestId,'route-'+i);
    assert.equal(result.evidence.result,i===0?'proposed':'clarify');
    assert.equal(result.evidence.calls,1);
    assert.deepEqual(result.evidence.attempts[0].sources,[]);
    assert.equal(result.evidence.attempts[0].tokens,'unknown');
    assert.equal(result.evidence.attempts[0].inputTokens,tokens(call));
    assert.doesNotMatch(JSON.stringify(result.evidence),/private|fixture-only|午饭|餐饮/);
  }
});

test('deployment budget includes output, templates, complete system and user instructions, even when retrying', async t=>{
  const calls=fixture(t,n=>n===1?Response.json({},{status:413}):Response.json({
    choices:[{message:{content:reply}}],usage:{total_tokens:987},
  }));
  process.env.GROQ_API_KEY='fixture-only';
  process.env.AGENT_CONTEXT_TOKENS='5200';
  process.env.AGENT_OUTPUT_TOKENS='512';
  const message='今天有哪些待办？请保留所有关键约束。';
  const result=await runGlobalAgent({message,today,context:stressContext(),requestId:'retry-1',allowedSources:['todo']});
  assert.equal(calls.length,2);
  for(const [i,call] of calls.entries()) {
    const usage=result.evidence.attempts[i];
    assert.equal(usage.inputLimit,5200-512-464);
    assert.equal(usage.countMode,'o200k_harmony');
    assert.equal(usage.inputTokens,tokens(call));
    assert.equal(call.body.max_completion_tokens,512);
    assert.ok(usage.inputTokens<=usage.inputLimit);
    assert.deepEqual(usage.sources,['todo']);
    assert.equal(usage.status,i?200:413);
    assert.equal(usage.tokens,i?987:'unknown');
    assert.equal(JSON.parse(call.body.messages[1].content).message,message);
    assert.equal(call.body.messages[0].content,calls[0].body.messages[0].content);
  }
  assert.ok(tokens(calls[1])<tokens(calls[0]));
  process.env.AGENT_CONTEXT_TOKENS='990';
  await assert.rejects(runGlobalAgent({message,today,requestId:'too-small'}),error=>
    error.code==='AGENT_TOO_LARGE' && error.evidence.calls===0);
  assert.equal(calls.length,2);
});

test('unknown model tokenization is labelled as an estimate; local-only and timed out calls never escalate', async t=>{
  const calls=fixture(t,n=>{
    if (n===1) return completion();
    throw new DOMException('private upstream detail','TimeoutError');
  });
  process.env.GROQ_API_KEY='fixture-only';
  process.env.OPENAI_MODEL='unknown-fixture';
  const input={requestId:'budget-1',message:'讲个笑话',today};
  for (const extra of [{localOnly:true},{context:{localOnly:true}}]) {
    await assert.rejects(runGlobalAgent({...input,...extra}),{code:'AGENT_POLICY',statusCode:403});
  }
  assert.equal(calls.length,0);
  const {evidence}=await runGlobalAgent(input);
  assert.equal(evidence.attempts[0].countMode,'estimated_utf8_bytes');
  assert.equal(evidence.attempts[0].inputTokens,calls[0].body.messages.reduce((n,m)=>n+Buffer.byteLength(m.content),0));
  await assert.rejects(runGlobalAgent({...input,requestId:'timeout-1'}),error=>
    error.code==='AGENT_TIMEOUT' && error.statusCode===504 && error.evidence.calls===1 &&
    error.evidence.attempts[0].status==='timeout' && !JSON.stringify(error.evidence).includes('private'));
  assert.equal(calls.length,2);
});

test('legacy task route also scopes the transmitted body, preserves action shape and rejects oversized instructions', async t=>{
  const {runTodoAgent}=require('../server/agent');
  const calls=fixture(t,()=>completion(JSON.stringify({reply:'Done',actions:[{type:'todo_add',text:'Review'}]})));
  process.env.GROQ_API_KEY='fixture-only';
  const payload={message:'添加一条任务 Review',today,todos:stressContext().todo.todos,requestId:'legacy'};
  const result=await runTodoAgent(payload);
  assert.deepEqual(result.actions,[{type:'add',text:'Review',dueDate:null,categoryName:null}]);
  assert.doesNotMatch(JSON.stringify(calls[0].body),/row-0|private/);
  await runTodoAgent({...payload,message:'今天有哪些任务？',allowedSources:[]});
  assert.deepEqual(JSON.parse(calls[1].body.messages[1].content).context,{});
  await assert.rejects(runTodoAgent({...payload,localOnly:true}),{code:'AGENT_POLICY'});
  await assert.rejects(runTodoAgent({...payload,message:'x'.repeat(2001)}),{code:'AGENT_TOO_LARGE'});
  assert.equal(calls.length,2);
});

test('scoped model batches reject unknown tools, malformed values, extra fields and foreign projects atomically', async t=>{
  const card = {type:'planner_add_card', title:'Same name',workspaceId:'alpha'};
  const variants = [
    {actions:[card]},
    {actions:[card,{type:'codex_thread',id:'foreign'}]},
    {actions:[card,{...card,workspaceId:'beta'}]},
    {actions:[card,{...card,workspaceName:'Other'}]},
    {actions:[card,{...card,columnId:'missing'}]},
    {actions:[card,{...card,authorization:'write'}]},
    {actions:[card,{...card,title:{nested:'invalid'}}]},
    {actions:[card,{...card,tags:['valid',2]}]},
    {actions:[card,{type:'todo_update',todoId:'unknown',text:'random'}]},
    {actions:[card,{type:'calendar_add_reminder',text:'Review',date:'2026-02-31'}]},
    {actions:[card],tool_calls:[{name:'run_shell'}]},
    {actions:Array(17).fill(card)},
    {actions:[card]},
  ];
  const calls=fixture(t,n=>completion(JSON.stringify({reply:'Done',...variants[n-1]})));
  process.env.GROQ_API_KEY='fixture-only';
  const context={planner:{selectedPlannerId:'alpha',planners:[{id:'alpha',name:'Current'},{id:'beta',name:'Other'}],
    boards:{alpha:{entries:[{id:'A_RECORD',title:'Same name'}]},beta:{entries:[{id:'B_PRIVATE',title:'Same name'}]}}}};
  for (const [i] of variants.entries()) {
    const message=i===variants.length-1?'分析目前项目的优先级':'当前项目加一个卡片 Same name';
    const result=await runGlobalAgent({message,today,context,requestId:'board-'+i,allowedSources:['planner']});
    assert.equal(result.actions.length,i===0?1:0);
    const sent=JSON.stringify(calls[i].body);
    assert.match(sent,/A_RECORD/);
    assert.doesNotMatch(sent,/B_PRIVATE|beta/);
    assert.deepEqual(result.evidence.attempts[0].sources,['planner']);
  }
});

test('retry only accepts mutations targeting records actually included in its final prompt', async t=>{
  const calls=fixture(t,n=>n===1 ? Response.json({},{status:413}) :
    completion(JSON.stringify({reply:'',actions:[{type:'todo_complete',todoId:'row-7'}]})));
  process.env.GROQ_API_KEY='fixture-only';
  const response=await runGlobalAgent({message:'请把今天的待办 row-7 标为完成',today,context:stressContext(),allowedSources:['todo'],requestId:'retry-write'});
  assert.match(calls[0].body.messages[1].content,/row-7/);
  assert.doesNotMatch(calls[1].body.messages[1].content,/todo:row-7/);
  assert.deepEqual(response.actions,[]);
  assert.equal(response.evidence.result,'clarify');
  assert.equal(response.evidence.calls,2);
});
