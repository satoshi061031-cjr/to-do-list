const test = require('node:test');
const assert = require('node:assert/strict');
const { scope, select, route } = require('../agent-sources');
const { decide } = require('../agent-router');
const { runGlobalAgent } = require('../server/global-agent');

const today = '2026-12-16';
const turn = (question,answer) => ({question,answer,localOnly:false});
function capture(t) {
  const saved = process.env;
  process.env = { GROQ_API_KEY:'fixture-only' };
  t.after(() => { process.env = saved; });
  const prompts = [];
  t.mock.method(global,'fetch',async (_,options) => {
    prompts.push(JSON.parse(JSON.parse(options.body).messages[1].content));
    return Response.json({choices:[{message:{content:'{"reply":"ok","actions":[]}'}}]});
  });
  return async (message, data, history=[]) => {
    const plan = scope(message, history, 'todo');
    const { decision } = decide({message,requestId:crypto.randomUUID(),scope:plan,cloud:true});
    assert.equal(decision.route,'cloud_llm',message);
    const context = select(plan,today,key=>data[key],{client:true});
    const request = {message,today,currentPage:'todo',allowedSources:decision.allowedSources,context,conversation:plan.turns};
    await runGlobalAgent(request);
    const prompt = prompts.shift();
    assert.ok(prompt,message);
    return [request,prompt];
  };
}

test('only contiguous, explicitly shareable same-topic follow-ups reach both requests',async t=>{
  const send = capture(t);
  const tally = turn('分析本月支出','TALLY_PRIVATE');
  const agenda = turn('查看日程','AGENDA_OK');
  const legacy = {question:'完成任务 PRIVATE_ITEM',answer:'PRIVATE_OLD'};
  const blocked = {...agenda,localOnly:true,answer:'PRIVATE_LOCAL'};
  const data = {tally:{records:[{id:'PRIVATE_ENTRY',amount:23,date:today}]}};
  for (const history of [[legacy],[tally,blocked],[tally,legacy],[{...tally,visibility:'local-only'}],
    [turn('分析项目','PRIVATE_BOARD')],[turn('总结笔记','PRIVATE_NOTE')]]) {
    for(const payload of await send('那明天呢',data,history)) {
      assert.deepEqual(payload.context,{});
      assert.deepEqual(payload.conversation || payload.previousTurns,[]);
      assert.doesNotMatch(JSON.stringify(payload),/PRIVATE/);
    }
  }
  for (const message of ['那明天日历有什么会议？','那明天的分账支出呢？','那明天的任务呢？']) {
    for (const payload of await send(message,data,[tally])) {
      assert.deepEqual(payload.conversation || payload.previousTurns,[]);
      assert.doesNotMatch(JSON.stringify(payload),/PRIVATE/);
    }
  }
  for (const payload of await send('那明天呢',data,[tally,agenda])) {
    assert.match(JSON.stringify(payload),/AGENDA_OK/);
    assert.doesNotMatch(JSON.stringify(payload),/PRIVATE/);
  }
  assert.deepEqual(scope('添加待办 明天呢',[tally],'todo').turns,[]);
  assert.deepEqual(scope('继续',[tally,turn('讲笑话','OK')],'todo').turns.map(t=>t.answer),['OK']);
});

test('neither local-only planner nor unneeded note metadata can reach the provider', async t=>{
  const send=capture(t);
  for (const flag of [{localOnly:true},{visibility:'local-only'}]) {
    for (const target of ['board','meta']) {
      const board={entries:[{id:'PRIVATE_CARD',title:'PRIVATE_TITLE'}]};
      const meta={id:'PRIVATE_ID',name:'PRIVATE_NAME'};
      Object.assign(target==='board'?board:meta,flag);
      const planner={selectedPlannerId:meta.id,planners:[meta],boards:{[meta.id]:board}};
      for (const payload of await send('分析目前项目的优先级',{planner})) {
        assert.deepEqual(payload.context,{});
        assert.doesNotMatch(JSON.stringify(payload),/PRIVATE/);
      }
      assert.deepEqual(select(scope('分析项目',[],'planner'),today,()=>planner),{});
    }
  }
  const notes=[{id:'n',title:'Study',body:'VISIBLE',sourceUrl:'https://example.invalid/PRIVATE'+'x'.repeat(2100),
    links:[{type:'todo',id:'PRIVATE_TASK'},{type:'planner',id:'PRIVATE_BOARD'}]}];
  const todo={todos:[{id:'PRIVATE_TASK',localOnly:true,text:'PRIVATE_BODY'}]};
  for (const payload of await send('总结笔记资料',{notes,todo})) {
    assert.match(JSON.stringify(payload),/VISIBLE/);
    assert.doesNotMatch(JSON.stringify(payload),/PRIVATE|sourceUrl/);
    assert.equal(payload.context.partial,undefined);
  }
});

test('browser and model receive just the requested ledger including follow-up and date filters',async t=>{
  const send=capture(t);
  const data={tally:{people:[{id:'u',name:'Payer'},{id:'x',name:'UNRELATED'}],records:[
    {id:'p',date:today,amount:1,scope:'personal'},
    {id:'s',date:today,amount:10,scope:'shared',paidById:'u',splitAmongIds:['u']},
    {id:'s2',date:'2026-12-17',amount:2,scope:'shared'},
    {id:'PRIVATE',date:today,amount:3,scope:'personal',localOnly:true},
  ]}};
  for (const [message,ids,history] of [
    ['分析我的个人支出',['p']],['分析多人分账支出',['s','s2']],['分析支出',['p']],
    ['分析两个人分账的支出',['s','s2']],['比较今天的个人和分账支出',['p','s']],['Shared expenses today',['s']],
    ['那明天呢',['s2'],[turn('分析今天的分账支出','Summary')]],
    ['继续',['s'],[turn('分析今天的分账支出','Summary')]],
  ]) for(const payload of await send(message,data,history)){
    assert.deepEqual(payload.context.tally.records.map(r=>r.id),ids,message);
    assert.doesNotMatch(JSON.stringify(payload),/PRIVATE|UNRELATED/);
    if(!ids.includes('s')) assert.doesNotMatch(JSON.stringify(payload),/Payer/);
  }
});

test('calendar dates, ranges and disjoint days constrain both payloads',async t=>{
  const send=capture(t);
  const reminders=['2026-12-14','2026-12-15',today,'2026-12-17','2026-12-18','2026-12-19','2026-12-22','2027-01-23','2026-12-07']
    .map((date,i)=>({date,id:String(i),text:'Synthetic'}));
  const data={calendar:{selectedDate:'2026-01-11',reminders:[...reminders,{id:'PRIVATE',date:'2026-12-18',localOnly:true}]}};
  for (const [message,ids] of [
    ['查看后天的日程',['4']],['查看2026-12-18的日程',['4']],['Calendar for the day after tomorrow',['4']],
    ['查看前天的日程',['0']],['查看后天和昨天的日程',['1','4']],['查看昨天到后天的日程',['1','2','3','4']],
    ['查看周末的日程',['5']],['Calendar in 2 days',['4']],['查看两天前的日程',['0']],
    ['查看下周二的日程',['6']],['查看下个月的日程',['7']],['查看本周日程',['0','1','2','3','4','5']],
    ['查看上周一的日程',['8']],['Calendar last Monday',['8']],['Calendar this Monday',['0']],
    ['查看12月18日的日程',['4']],['查看十二月十八号的日程',['4']],['查看明年1月23号的日程',['7']],
  ]) for(const payload of await send(message,data)) {
    assert.deepEqual(payload.context.calendar.reminders.map(r=>r.id),ids,message);
    assert.doesNotMatch(JSON.stringify(payload),/PRIVATE|2026-01-11/);
  }
  for (const message of ['查看过几天的日程','查看明年1月的日程','分析过去20天的支出']) {
    assert.equal(route(message).stop,'missing');
    assert.deepEqual(select(scope(message,[],'todo'),today,()=>{throw Error('must not read');}),{});
  }
});
