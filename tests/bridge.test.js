const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {createBridge}=require('../server/ghostly-bridge');
const {setup}=require('./day-plan-fixture');
const {connect,originFor}=require('../scripts/ghostly-bridge');

test('Bridge scopes pair codes, queued jobs, history and completions to one verified link',async t=>{
  const f=await setup();t.after(f.close);
  const b={...f.user,email:'b@example.test',userId:'b@example.test'};
  const phone=user=>async(op,payload={},status=200)=>{
    const res=await fetch(f.base+'/api/bridge/phone/'+op,{method:'POST',headers:{cookie:f.cookieFor(user),
      'content-type':'application/json',origin:f.base,'X-Dayfly-Workspace-Owner':user.userId},body:JSON.stringify(payload)});
    assert.equal(res.status,status);return res.json();
  };
  const A=phone(f.user),B=phone(b);
  const a=await A('pair'),other=await B('pair');
  assert.notEqual(a.code,other.code);
  const workers=[];
  async function pair(client,pairing,id) {
    let digits;
    const seen=[];
    const worker=await connect({url:f.base,code:pairing.code,log:s=>{if(s.match(/: \d{6}$/))digits=s.slice(-6);},
      codex:{identity:id.repeat(64),account:async()=>{},close(){},async run(job){seen.push(job);return id+' reply';}}});
    workers.push(worker);
    assert.equal(await worker.tick(),'pending');
    await client('confirm',{link:pairing.link,digits});
    assert.equal(await worker.tick(),'ready');
    return seen;
  }
  const one=await pair(A,a,'a');
  await assert.rejects(pair(B,other,'a'));
  const two=await pair(B,other,'b');
  const body={link:a.link,nonce:randomUUID(),prompt:'A private'};
  const first=await A('send',body);
  assert.equal((await A('send',body)).jobs.length,1);
  assert.equal((await B('state')).jobs.length,0);
  await B('send',body,409);
  await B('send',{...body,link:other.link,chat:first.active},404);
  await B('forget',{link:other.link,chat:first.active},404);
  await B('cancel',{link:other.link,id:first.jobs[0].id},404);
  await B('send',{link:other.link,nonce:randomUUID(),prompt:'B private'});
  await Promise.all(workers.map(w=>w.tick()));
  for (const [client,seen,id] of [[A,one,'a'],[B,two,'b']]){
    assert.deepEqual(seen.map(j=>j.prompt),[id.toUpperCase()+' private']);
    assert.deepEqual((await client('state')).jobs.map(j=>j.reply),[id+' reply']);
  }
  await A('send',{...body,nonce:randomUUID(),chat:first.active,prompt:'follow up'});
  await workers[0].tick();
  assert.deepEqual(one[1].history,[{prompt:'A private',reply:'a reply'}]);
  await A('send',{...body,nonce:randomUUID()});
  await workers[0].tick();
  assert.deepEqual(one[2].history,[]);
  await A('unlink',{link:a.link});
  await assert.rejects(workers[0].tick(),/REVOKED/);
  assert.equal((await B('state')).jobs.length,1);
  await Promise.all(workers.map(w=>w.close()));
});

test('Bridge rejects wrong identity, cross-link replies, late replies, expired or reused credentials',()=>{
  const db=new DatabaseSync(':memory:');let now=0;
  const {run}=createBridge(db,{now:()=>now});
  const phone=(name,op,data={})=>run('phone',name,op,data);
  const pair=name=>{
    const {link,code}=phone(name,'pair');
    const identity=name.repeat(64);
    const payload={code,name:'Mac',identity};
    const {key,digits}=run('mac','','redeem',payload);
    assert.throws(()=>run('mac','','redeem',payload));
    const mac=(op,extra={})=>run('mac','Bearer '+key,op,{identity,...extra});
    phone(name,'confirm',{link,digits});
    mac('claim');return {link,mac};
  };
  const a=pair('a'),b=pair('b');
  phone('a','send',{link:a.link,nonce:randomUUID(),prompt:'private'});
  const {id}=a.mac('claim').job;
  assert.throws(()=>b.mac('finish',{id,reply:'wrong'}));
  assert.throws(()=>a.mac('claim',{identity:'b'.repeat(64)}));
  phone('a','cancel',{id,link:a.link});
  assert.throws(()=>a.mac('finish',{id,reply:'late'}));
  now+=9*3600000;
  assert.throws(()=>a.mac('claim'));
  assert.equal(phone('a','state').status,'unpaired');
  assert.equal(db.prepare('SELECT count(*) AS n FROM bridge_jobs').get().n,0);
  assert.throws(()=>originFor('http://example.test'));
  db.close();
});

test('Phone requests require a matching session and origin, logout retires a pending pairing',async t=>{
  const f=await setup();t.after(f.close);
  const post=(op,headers={})=>fetch(f.base+'/api/bridge/phone/'+op,{method:'POST',headers:{
    cookie:f.cookie,origin:f.base,'content-type':'application/json','X-Dayfly-Workspace-Owner':f.owner,...headers
  },body:'{}'});
  assert.equal((await post('pair',{cookie:''})).status,401);
  assert.equal((await post('pair',{origin:'https://example.test'})).status,403);
  assert.equal((await post('pair',{'X-Dayfly-Workspace-Owner':'other@example.test'})).status,409);
  assert.equal((await post('pair')).status,200);
  const state=await (await post('state')).json();
  assert.equal(state.status,'pairing');
  assert.equal(state.code,undefined);
  await f.api('/api/auth/logout',{});
  assert.equal((await (await post('state')).json()).status,'unpaired');
});

test('Home resumes an existing scoped Bridge chat only; polling and replay omit other prompts and replies',t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const {run}=createBridge(db);
  const phone=(op,fields={})=>run('phone','synthetic',op,{home:true,...fields});
  const {link,code}=phone('pair');
  const identity='a'.repeat(64);
  const {key,digits}=run('mac','','redeem',{code,identity,name:'Mac',project:'b'.repeat(64),parents:[]});
  const mac=(op,fields={})=>run('mac','Bearer '+key,op,{identity,...fields});
  phone('confirm',{link,digits});
  mac('claim');
  const create=(prompt,projectTask)=>{
    const sent=phone('send',{link,nonce:randomUUID(),prompt,projectTask});
    const {job}=mac('claim');
    mac('finish',{id:job.id,reply:'reply '+prompt});
    return sent.active;
  };
  const other=create('other text',false);
  const chat=create('读取 add.js',true);
  const body={link,projectTask:true,prompt:'继续 Dayfly 的 Codex 任务',nonce:randomUUID()};
  for(const target of [undefined,randomUUID(),other]){
    assert.throws(()=>phone('send',{...body,chat:target}),{code:'CHAT_REQUIRED'});
  }
  assert.throws(()=>phone('send',{...body,projectTask:false,chat:other}),{code:'CHAT_REQUIRED'});
  assert.throws(()=>phone('send',{...body,prompt:'不要继续 Dayfly 的 Codex 任务',chat}),{code:'CLARIFY'});
  assert.equal(mac('claim').job,null);
  for (const prompt of ['Codex 先不修改 demo.js，只看看','先别把 app.js 修改了',
    '先别新增 config.js','@codex 暂缓修改 app.js','@codex 不打算修改 app.js','@codex 暂缓运行 app.test.js 测试']){
    assert.throws(()=>phone('send',{...body,prompt,chat}),{code:'CLARIFY'});
  }
  const rejectMode=(chat,prompt,projectTask)=>assert.throws(
    ()=>phone('send',{link,chat,prompt,projectTask,nonce:randomUUID()}),{code:'CHAT_REQUIRED'});
  rejectMode(other,'读取 add.js',true);
  rejectMode(chat,'起草技术选型方案',false);
  rejectMode(chat,'@codex 继续',false);
  const legacy=create('legacy text',false);
  const legacyProject=create('读取 legacy.js',true);
  db.prepare('UPDATE bridge_jobs SET chat=? WHERE chat=?').run(legacy,legacyProject);
  rejectMode(legacy,'@codex 继续',false);
  rejectMode(legacy,body.prompt,true);
  assert.equal(mac('claim').job,null);
  const pending=phone('send',{...body,chat});
  assert.equal(pending.active,chat);
  const {job}=mac('claim');
  assert.equal(job.requestId,body.nonce);
  assert.equal(job.chat,chat);
  assert.deepEqual(job.history.map(item=>({...item})),[{prompt:'读取 add.js',reply:'reply 读取 add.js'}]);
  mac('finish',{id:job.id,reply:'continued'});
  assert.deepEqual(phone('state').jobs,[]);
  assert.deepEqual(phone('state',{link,chat:other,id:job.id}).jobs,[]);
  const result=phone('state',{link,chat,id:job.id});
  assert.deepEqual(JSON.parse(JSON.stringify(result.jobs)),[{id:job.id,chat,state:'done',reply:'continued'}]);
  assert.deepEqual(phone('send',{...body,chat}).jobs,result.jobs);
  assert.equal(mac('claim').job,null);
  phone('forget',{link,chat});
  assert.throws(()=>phone('send',{...body,chat}),{code:'CHAT_REQUIRED'});
});
