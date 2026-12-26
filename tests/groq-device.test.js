const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./groq-fixture');
const alice = 'alice@example.test';
const ownerHeader = 'x-dayfly-workspace-owner';

test('device Groq accepts only an anonymous message and date, never a workspace or personal provider', async t => {
  const path = '/api/agent/device', body = {message:'Lunch', today:'2026-12-16'};
  const anonymous = {cookie:null,[ownerHeader]:null};
  const off = await fixture(t);
  await off.request(alice,'POST',path,body,anonymous,503);
  assert.equal(off.callCount(),0);
  const fx = await fixture(t,{groq:true});
  assert.equal((await fx.request(alice,'GET','/api/agent/status')).builtInGroq,true);
  await fx.request(alice,'POST',path,body,{},403);
  await fx.request(alice,'POST',path,body,{...anonymous,origin:'https://foreign.example'},403);
  for (const field of ['context','conversation','provider','currentPage']) {
    await fx.request(alice,'POST',path,{...body,[field]:'private'},anonymous,400);
  }
  assert.equal(fx.callCount(),0);
  const reply = await fx.request(alice,'POST',path,body,anonymous);
  assert.equal(reply.provider,'groq');
  assert.equal(reply.reply, '', 'an unconfirmed proposal carries no execution receipt');
  assert.equal(reply.actions[0].type, 'tally_add_expense');
  const payload = fx.lastGroqPrompt();
  assert.equal(payload.message,body.message);
  assert.deepEqual(payload.context,{});
  assert.deepEqual(payload.previousTurns,[]);
  const ambiguous = await fx.request(alice,'POST',path,{...body,message:'remove'},anonymous);
  assert.deepEqual(ambiguous.actions,[]);
  assert.equal(fx.callCount(),1,'no model call for ambiguous removal');
  await fx.request(alice,'POST',path,{...body,message:'remove task named Example'},anonymous,422);
  assert.equal(fx.callCount(),2);
});

test('HTTP policy blocks both local-only chat endpoints and returns safe request-level evidence', async t => {
  const fx = await fixture(t,{groq:true});
  const body={requestId:'fx-local-1',today:'2026-12-12',message:'午饭那一顿，三十五，帮我登记一下'};
  for(const path of ['/api/agent','/api/agent/todo']){
    const result = await fx.request(alice,'POST',path,{...body,localOnly:true},{},403);
    assert.equal(result.code,'AGENT_POLICY');
    assert.equal(result.evidence.requestId,body.requestId);
    assert.equal(result.evidence.calls,0);
  }
  assert.equal(fx.callCount(),0);
  const response=await fx.request(alice,'POST','/api/agent',{...body,requestId:'fx-cloud-1',currentPage:'todo',
    allowedSources:[],context:{todo:{todos:[{id:'hidden',text:'never send'}]}}});
  assert.equal(response.evidence.requestId,'fx-cloud-1');
  assert.equal(response.evidence.calls,1);
  assert.equal(response.evidence.result,'proposed');
  assert.equal(fx.callCount(),1);
  assert.doesNotMatch(JSON.stringify(response.evidence),/午饭|never send|hidden|fixture-groq/);
  assert.deepEqual(fx.lastGroqPrompt().context,{});
});

test('legacy todo HTTP requests omit private records, reject unscoped deletions and stop on unknown date ranges',async t=>{
  const fx=await fixture(t,{groq:true});
  const body={today:'2026-12-12',todos:[{id:'private',text:'secret',localOnly:true},{id:'public',text:'synthetic'}]};
  const send=message=>fx.request(alice,'POST','/api/agent/todo',{...body,message});
  const result=await send('remove task named secret');
  assert.deepEqual(result.actions,[]);
  assert.equal(fx.callCount(),1);
  assert.doesNotMatch(JSON.stringify(fx.lastGroqPrompt().context),/private|secret/);
  assert.deepEqual((await send('查看明年1月的任务')).actions,[]);
  assert.equal(fx.callCount(),1);
});
