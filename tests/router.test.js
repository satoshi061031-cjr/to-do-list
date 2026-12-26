const test=require('node:test');
const assert=require('node:assert/strict');
const router=require('../agent-router');
const sources=require('../agent-sources');
const bridge=require('../bridge-intent');
const today='2026-12-16';
const choose=(message,extra={})=>router.decide({
  requestId:crypto.randomUUID(),message,scope:sources.scope(message,[],'todo'),
  mac:bridge(message),cloud:true,...extra,
});

test('route contract enforces local reads, no-action and project boundaries before adapters',()=>{
  for (const text of ['今天有什么安排','今天日历有什么？','今天花了多少钱？','today’s schedule']) {
    const {decision}=choose(text,{capture(){throw Error('must not run capture');}});
    assert.equal(decision.route,'local_rule');
    assert.equal(decision.intent.access,'read');
    assert.equal(decision.requiresConfirmation,false);
    assert.ok(decision.requestId && decision.reason && Object.isFrozen(decision.allowedSources));
    assert.deepEqual(decision.allowedSources,[text.includes('花')?'tally':'calendar']);
  }
  for(const text of ['不要添加待办 买牛奶','先别删除任务','删除这些任务','处理一下','明天25:00提醒我开会',
    '不要继续 Dayfly 的 Codex 任务','maybe delete this','通过外部服务查询资料']) {
    const {decision}=choose(text,{capture(){throw Error('unnecessary parser');}});
    assert.equal(decision.route,'clarify',text);
    assert.deepEqual(decision.allowedSources,[]);
  }
  assert.equal(choose('继续 Dayfly 的 Codex 任务').decision.route,'codex_thread');
  assert.equal(choose('继续 Dayfly 的 Codex 任务',{localOnly:true}).decision.route,'clarify');
  assert.equal(choose('讲个笑话',{localOnly:true}).decision.route,'clarify');
  assert.equal(choose('讲个笑话',{cloud:false}).decision.route,'clarify');
  assert.equal(choose('讲个笑话',{cloud:true}).decision.intent.access,'read');
});

test('explicit outbound MCP capabilities only receive query, revocation and errors fail closed', async t=>{
  router.clear();
  const calls=[];
  const owner='one@example.test';
  const tool={owner,authorized:true,readOnly:true,call:async args=>{calls.push(args);return 'answer';}};
  const tools=new Map([['reference',tool]]);
  const request=()=>choose('/mcp reference SYNTHETIC',{tools,owner});
  const selected=request();
  assert.equal(selected.decision.route,'mcp_tool');
  assert.equal(await router.externalRead(selected.tool),'answer');
  assert.deepEqual(calls,[{query:'SYNTHETIC'}]);
  assert.equal(choose('/mcp unknown x',{tools,owner}).decision.route,'clarify');
  assert.equal(choose('/mcp reference x',{tools,owner,localOnly:true}).decision.route,'clarify');
  await assert.rejects(router.externalRead({...request().tool,args:{query:'x',user:'another'}}),/TOOL_DENIED/);
  const pending=request();
  tool.authorized=false;
  await assert.rejects(router.externalRead(pending.tool),/TOOL_DENIED/);
  tool.authorized=true;
  tool.readOnly=false;
  assert.equal(request().decision.route,'clarify');
  assert.equal(calls.length,1);
  tool.readOnly=true;
  tool.call=()=>{throw Error('SYNTHETIC secret');};
  await assert.rejects(router.externalRead(request().tool),{message:'MCP_FAILED'});
  const log=router.evidence();
  assert.deepEqual(log.map(x=>x.result),['ok','denied','denied','error']);
  assert.doesNotMatch(JSON.stringify(log),/SYNTHETIC|another|secret|example.test/);
  assert.equal(log[0].requestId,selected.decision.requestId);
  t.diagnostic(JSON.stringify(log));
});

test('outbound MCP revalidates grant, caller and current identity before invocation and after the reply',async()=>{
  const owner='one@example.test';
  let calls=0,resolve;
  const grant={owner,authorized:true,readOnly:true,call:()=>{calls++;return new Promise(r=>{resolve=r;});}};
  const tools=new Map([['lookup',grant]]);
  const request=extra=>choose('/mcp lookup synthetic',{owner,tools,...extra});
  for (const caller of [undefined,'',null,'guest','two@example.test']) {
    assert.equal(request({owner:caller}).decision.route,'clarify');
  }
  for (const stale of [{...grant,owner:undefined},{...grant,owner:'guest'},{...grant,owner:'two@example.test'}]) {
    assert.equal(request({tools:new Map([['lookup',stale]])}).decision.route,'clarify');
  }
  const {tool}=request();
  await assert.rejects(router.externalRead(tool,undefined,()=>false),/TOOL_DENIED/);
  tools.set('lookup',{...grant});
  await assert.rejects(router.externalRead(tool),/TOOL_DENIED/);
  assert.equal(calls,0);
  tools.set('lookup',grant);
  const pending=router.externalRead(request().tool);
  grant.authorized=false;
  resolve('PRIVATE_RESULT');
  await assert.rejects(pending,/TOOL_DENIED/);
  assert.equal(calls,1);
  assert.doesNotMatch(JSON.stringify(router.evidence()),/PRIVATE_RESULT|example.test/);
});

test('a late MCP response after the deadline cannot become a successful read',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  let finish;
  const owner='synthetic';
  const grant={owner,authorized:true,readOnly:true,call:()=>new Promise(resolve=>{finish=resolve;})};
  const {tool}=choose('/mcp lookup test',{owner,tools:new Map([['lookup',grant]])});
  const pending=assert.rejects(router.externalRead(tool),/MCP_FAILED/);
  t.mock.timers.tick(10001);
  await pending;
  finish('LATE_PRIVATE_REPLY');
  await Promise.resolve();
  const rows=router.evidence().filter(row=>row.requestId===tool.requestId);
  assert.deepEqual(rows.map(row=>row.result),['error']);
  assert.doesNotMatch(JSON.stringify(rows),/LATE_PRIVATE_REPLY/);
});

test('device consent cannot enable project access, MCP or model access to records',()=>{
  const owner='one@example.test';
  const env={deviceWorkspace:true,deviceConsent:true,owner,tools:new Map([['lookup',{
    owner,authorized:true,readOnly:true,call:()=>{throw Error('unexpected');},
  }]])};
  for (const message of ['Codex 更新 demo.js','/mcp lookup example']) {
    assert.equal(choose(message,env).decision.route,'clarify');
  }
  assert.equal(choose('分析我的待办',{...env,localOnly:true}).decision.route,'clarify');
  assert.equal(choose('分析我的待办',{...env,deviceConsent:false}).decision.route,'clarify');
  const {decision}=choose('分析我的待办',env);
  assert.equal(decision.route,'cloud_llm');
  assert.deepEqual(decision.allowedSources,[]);
});

test('a no-save, hypothetical or preview qualifier preempts tasks, receipts, drafts and explicit Codex',()=>{
  for(const text of ['添加待办 买牛奶（别保存）','添加待办 买牛奶（仅预览）','仅预览 添加待办 买牛奶',
    '记一下 展览纸张（别 保 存）','删除任务 买牛奶（仅预览）','金额改为 28（仅预览）',
    '添加待办 买牛奶（勿存）','添加待办 买牛奶（不存）','添加待办 买牛奶（不存在云端）',
    '添加待办 买牛奶（仅看效果）','添加待办 买牛奶（不能写入）',
    'add a task Milk (preview only)','todo Milk without saving','Note: Milk (do not save)']) {
    for(const state of [undefined,{receipt:true,sources:['tally']},{draft:true,sources:['notes']}]) {
      assert.equal(choose(text,{state}).decision.route,'clarify',text);
    }
  }
  const mac={explicit:true,edit:true,project:true};
  for(const text of ['Codex 先不修改 demo.js，只看看','Codex 更新 demo.js（仅预览）','Codex 不打算修改 demo.js'])
    assert.equal(choose(text,{mac}).decision.route,'clarify');
  assert.equal(choose('取消完成 买牛奶').decision.intent.kind,'task_action');
  assert.equal(choose('删除任务 不存在').decision.intent.kind,'task_action');
  assert.equal(choose('添加待办 买牛奶').decision.intent.access,'write');
});

test('optional local classifier is input-only, read-only and may not invent tools or parameters',async()=>{
  const text='我这一天要做些什么';
  const localModel={onDevice:true,classify:async payload=>{
    assert.deepEqual(payload,{message:text,candidates:['schedule_today','expense_today','clarify']});
    return {intent:'schedule_today'};
  }};
  const {decision}=choose(text,{localOnly:true,localModel});
  assert.equal(decision.route,'local_llm');
  const choice=await router.classifyLocal(decision,localModel,text);
  const read=router.classifiedRead(decision,choice);
  assert.equal(read.requestId,decision.requestId);
  assert.deepEqual(read.allowedSources,['calendar']);
  assert.equal(read.intent.access,'read');
  assert.equal(router.classifiedRead(decision,'todo_delete'),null);
  for(const result of [{intent:'cloud_llm'},{intent:'schedule_today',params:{all:true}},null]){
    localModel.classify=async()=>result;
    await assert.rejects(router.classifyLocal(decision,localModel,text),/INVALID_CLASSIFICATION/);
  }
  const stop=new AbortController();
  localModel.classify=()=>new Promise(()=>{});
  const pending=router.classifyLocal(decision,localModel,text,stop.signal);
  stop.abort();
  await assert.rejects(pending,/UNAVAILABLE/);
});

test('only requested stores are touched; priority and calendar fields are bounded',()=>{
  const history=[{localOnly:true,question:'话题',answer:'PRIVATE_HISTORY'}];
  const plan=sources.scope('分析我目前的任务优先级',history,'planner');
  const reads=[];
  const data=sources.select(plan,today,key=>{
    reads.push(key);
    return {todos:[
      {id:'a',text:'Visible',dueDate:today,priority:'high',notes:'PRIVATE_BODY',sourceMailId:'PRIVATE_ID'},
      {id:'b',text:'PRIVATE_DONE',completed:true},
      {id:'c',text:'PRIVATE_LOCAL',localOnly:true},
      {id:'d',text:'PRIVATE_BOARD',sourcePlannerId:'other'},
    ]};
  });
  assert.deepEqual(reads,['todo']);
  assert.deepEqual(data.todo.todos,[{id:'a',text:'Visible',dueDate:today,priority:'high'}]);
  assert.deepEqual(sources.scope('继续',history,'todo').turns,[]);
  assert.doesNotMatch(JSON.stringify(data),/PRIVATE/);
  const reminders=['2026-12-15','2026-12-16','2026-12-17','2026-12-18'].map(date=>({date,id:date,text:date}));
  const cal=sources.select(sources.scope('分析今天和明天的日程',[],'todo'),today,key=>{
    assert.equal(key,'calendar');return {reminders};
  });
  assert.deepEqual(cal.calendar.reminders.map(r=>r.date),['2026-12-16','2026-12-17']);
});

test('one bad step denies the entire plan, including an unselected project or a repeated action',()=>{
  const message='请删除任务 test';
  const d=choose(message).decision;
  const ctx={todo:{todos:[{id:'t',text:'test'}]}};
  const action={type:'todo_delete',todoId:'t'};
  assert.equal(router.permits(d,[action],ctx,message),true);
  for(const extra of [action,{type:'todo_hack',todoId:'t'},{...action,todoId:'missing'},
    {type:'planner_add_card',workspaceId:'other'},{type:'codex_thread'}]){
    assert.equal(router.permits(d,[action,extra],ctx,message),false);
  }
  assert.equal(router.permits(choose('分析任务优先级').decision,[action],ctx,message),false);
});
