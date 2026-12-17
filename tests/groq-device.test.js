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
  await fx.request(alice,'POST',path,{...body,message:'remove'},anonymous,422);
  assert.equal(fx.callCount(),2);
});
