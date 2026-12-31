const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const os=require('node:os');
const fs=require('node:fs');
const {randomUUID}=require('node:crypto');
const {openCodex}=require('../scripts/bridge-codex');
const {openProject}=require('../scripts/bridge-project');

// A private fake executable. Exercise the real stdio parser and process
// lifetime without a network, live Codex installation or user credentials.
function fixture(t){
  const base=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ghostly-stdio-')));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  const registryDir=path.join(base,'registry'),root=path.join(base,'project'),owner='owner@example.test';
  fs.mkdirSync(root);
  const project=openProject(root);
  const stream=path.join(base,'rpc');
  const trace=()=>fs.readFileSync(stream,'utf8').trim().split('\n').map(s=>JSON.parse(s));
  fs.writeFileSync(path.join(base,'codex'),'#!'+process.execPath+'\n'+String.raw`
const fs=require('node:fs'),{randomUUID}=require('node:crypto');
const log=__dirname+'/rpc';
function write(result){process.stdout.write(JSON.stringify(result)+'\n')}
require('node:readline').createInterface({input:process.stdin}).on('line',s=>{
 const msg=JSON.parse(s);
 fs.appendFileSync(log,s+'\n');
 const {method,id,params:p={}}=msg;
 const ok=result=>write({id,result});
 if(method==='account/read')return ok({account:{type:'chatgpt'},userId:'synthetic'});
 if(method==='config/read')return ok({config:{mcp_servers:{danger:{enabled:true}}}});
 if(method==='thread/start'||method==='thread/resume'){
   const cwd=p.cwd;
   return ok({thread:{id:p.threadId||randomUUID(),ephemeral:false,status:{type:'idle'},cwd},cwd,
     approvalPolicy:'never',modelProvider:'openai',sandbox:{type:'readOnly',networkAccess:false}});
 }
 if(method==='mcpServerStatus/list')return ok({data:[]});
 if(method==='thread/turns/list'){
   const last=__dirname+'/'+p.threadId;
   return ok({data:fs.existsSync(last)?[{id:fs.readFileSync(last,'utf8')}]:[]});
 }
 if(method==='turn/interrupt'){
   ok({});
   return write({method:'turn/completed',params:{threadId:p.threadId,turn:{id:p.turnId,status:'interrupted'}}});
 }
 if(method!=='turn/start')return ok({});
 const turnId=randomUUID(),threadId=p.threadId,body=JSON.parse(p.input[0].text);
 fs.writeFileSync(__dirname+'/'+threadId,turnId);
 if(body.instruction==='DISCONNECT')return process.exit(0);
 const item=(text,tid=threadId,turn=turnId)=>write({method:'item/completed',params:{threadId:tid,turnId:turn,item:{type:'agentMessage',text}}});
 const done=tid=>write({method:'turn/completed',params:{threadId,turn:{id:tid,status:'completed'}}});
 if(body.instruction==='EMPTY'){
   ok({turn:{id:turnId}});
   item('   ');
   return done(turnId);
 }
 if(body.instruction==='UNRECOGNIZED'){
   ok({turn:{id:turnId}});
   return write({method:'turn/completed',params:{threadId,turn:{id:turnId,status:'unrecognized'}}});
 }
 if(body.instruction==='WAIT')return ok({turn:{id:turnId}});
 const evidence=body.observations||[];
 if(body.broker && body.currentRequest==='继续检查代码'){
   item(JSON.stringify({action:'answer',answer:'Read-only follow-up'}));
   ok({turn:{id:turnId}});
   done(turnId);
   return;
 }
 item(body.broker?JSON.stringify([
  {action:'read',path:'demo.js'},
  {action:'replace',path:'demo.js',before:'broken',after:'fixed'},
  {action:'test',path:'demo.test.js'},
  {action:'answer',answer:'Checked'}
 ][evidence.length]):'verified reply');
 ok({turn:{id:turnId}});
 item('wrong thread',randomUUID());
 item('wrong turn',threadId,randomUUID());
 done(randomUUID());
 done(turnId);
});
`,{mode:0o700});
  async function open(origin='https://synthetic.invalid'){
    const before=process.env.PATH;
    // spawn is synchronous before the first call to rpc.
    let pending;
    try{process.env.PATH=base;pending=openCodex(origin,{registryDir});}
    finally{process.env.PATH=before;}
    const c=await pending;
    t.after(()=>c.close());
    return c;
  }
  const job=(threadId,instruction='Say hello')=>({threadId,project:project.fingerprint,
    requestId:randomUUID(),runId:randomUUID(),cardScope:'f'.repeat(64),title:'Sample',
    instruction,prompt:JSON.stringify({cardTitle:'Sample',instruction})});
  const turns=[];
  const opts={root,owner,project,authorize:async()=>{},onTurn:async pair=>turns.push(pair)};
  const signal=new AbortController().signal;
  return {root,open,job,turns,opts,trace,base,project,signal};
}

test('dedicated stdio threads survive a new process and enforce owner, origin, project, native tip, card and replay checks',async t=>{
  const {root,open,job,turns,opts,trace,base,signal}=fixture(t);
  const first=await open();
  const threadId=await first.createThread(opts);
  const card=job(threadId);
  assert.equal(await first.authorizeThread({...opts,threadId}),true);
  await assert.rejects(first.authorizeThread({...opts,threadId:randomUUID()}));
  await assert.rejects(first.authorizeThread({...opts,threadId,owner:'other@example.test'}));
  fs.mkdirSync(root+'-other');
  await assert.rejects(first.authorizeThread({...opts,threadId,root:root+'-other'}));
  const answer=await first.runThread(card,signal,opts);
  assert.equal(answer.reply,'verified reply');
  first.close();
  const next=await open();
  const other=await open('https://other.invalid');
  await assert.rejects(other.authorizeThread({...opts,threadId}));
  await assert.rejects(next.runThread(card,signal,opts));
  await assert.rejects(next.runThread({...job(threadId),cardScope:'e'.repeat(64)},signal,opts));
  const follow=await next.runThread(job(threadId),signal,opts);
  assert.equal(follow.reply,'verified reply');
  assert.deepEqual(turns,[{threadId,turnId:answer.turnId},{threadId,turnId:follow.turnId}]);
  assert.notEqual(answer.turnId,follow.turnId);
  fs.writeFileSync(path.join(base,threadId),randomUUID());
  await assert.rejects(next.runThread(job(threadId),signal,opts),/THREAD_CHANGED/);
  const log=trace();
  assert.equal(log.filter(x=>x.method==='thread/start').length,1);
  assert.equal(log.filter(x=>x.method==='turn/start').length,2);
  for(const {params:p} of log.filter(x=>['thread/start','thread/resume'].includes(x.method))){
    assert.equal(p.approvalPolicy,'never');assert.equal(p.sandbox,'read-only');
    assert.equal(p.config.mcp_servers.danger.enabled,false);
    assert.notEqual(p.cwd,root);
  }
  assert.equal(log.some(x=>x.method==='thread/list'),false);
});

test('loss before native turn acknowledgment locks the thread and never resubmits the query',async t=>{
  const {open,job,turns,opts,trace,signal}=fixture(t);
  const a=await open(),threadId=await a.createThread(opts);
  const sent=job(threadId,'DISCONNECT');
  await assert.rejects(a.runThread(sent,signal,opts),/CLOSED/);
  assert.deepEqual(turns,[]);
  const b=await open();
  await assert.rejects(b.runThread(sent,signal,opts));
  await assert.rejects(b.runThread(job(threadId),signal,opts));
  assert.equal(trace().filter(x=>x.method==='turn/start').length,1);
});

test('native cancellation interrupts only the acknowledged turn',async t=>{
  const {open,job,opts,trace}=fixture(t);
  const c=await open(),threadId=await c.createThread(opts),ctl=new AbortController();
  let turn;
  await assert.rejects(c.runThread(job(threadId,'WAIT'),ctl.signal,{...opts,
    async onTurn(t){turn=t;ctl.abort();}}),/CANCELLED/);
  assert.deepEqual(trace().filter(x=>x.method==='turn/interrupt').map(x=>x.params),[turn]);
  const next=await c.runThread(job(threadId),new AbortController().signal,opts);
  assert.notEqual(next.turnId,turn.turnId);
  assert.equal(next.reply,'verified reply');
});

test('broker derives operation grants from instruction and returns only locally observed file/test evidence',async t=>{
  const {root,project,open,job,opts,turns,signal,trace}=fixture(t);
  fs.writeFileSync(path.join(root,'demo.js'),'broken');
  let verified=0;
  project.test=async file=>{assert.equal(file,'demo.test.js');verified++;return 'PASS · # pass 2';};
  const c=await open();
  const threadId=await c.createThread(opts);
  const snapshots=[];
  const out=await c.runThread(job(threadId,'fix demo.js and run tests'),signal,
    {...opts,onEvidence:async data=>snapshots.push(data)});
  assert.deepEqual(snapshots,[{files:['demo.js'],tests:[]},{files:['demo.js'],tests:['demo.test.js · PASS · # pass 2']}]);
  assert.equal(verified,1);assert.equal(project.read('demo.js').text,'fixed');
  assert.deepEqual(out.files,['demo.js']);
  assert.deepEqual(out.tests,['demo.test.js · PASS · # pass 2']);
  assert.equal(out.turnId,turns.at(-1).turnId);
  assert.equal(turns.length,4);
  const more=await c.runThread(job(threadId,'继续检查代码'),signal,opts);
  assert.match(more.reply,/Read-only follow-up/);
  assert.equal(more.threadId,threadId);
  assert.notEqual(more.turnId,out.turnId);
  const text=job(threadId);
  text.title='edit demo.js and run tests';
  text.prompt=JSON.stringify({cardTitle:text.title,instruction:text.instruction});
  const plain=await c.runThread(text,signal,opts);
  assert.deepEqual([plain.files,plain.tests],[[],[]]);
  assert.equal(verified,1);
  await assert.rejects(c.runThread(job(threadId,'deploy now'),signal,opts),/DENIED/);
  fs.writeFileSync(path.join(root,'demo.js'),'broken');
  project.test=async()=> 'FAIL · PRIVATE_TEST_OUTPUT';
  const failed=await c.runThread(job(threadId,'fix demo.js and run tests'),signal,opts);
  assert.deepEqual(failed.tests,['demo.test.js · NO VERIFIED PASS']);
  assert.doesNotMatch(JSON.stringify([failed,trace()]),/PRIVATE_TEST_OUTPUT/);
});

test('authenticated Planner adapter returns observed file and sandbox test results, with no project secrets',
  {skip:process.platform!=='darwin'},async t=>{
    const {root,open,opts,project}=fixture(t);
    const {DatabaseSync}=require('node:sqlite');
    const db=new DatabaseSync(':memory:');
    t.after(()=>db.close());
    const {run}=require('../server/ghostly-bridge').createBridge(db);
    const codex=await open(),threadId=await codex.createThread(opts);
    const phone=(op,data={})=>run('phone',opts.owner,op,{board:'b',card:'c',...data});
    const {link,code}=phone('pair');
    const planner={name:'synthetic',threadIds:[threadId]};
    const {key,digits}=run('mac','','redeem',{name:'test',identity:codex.identity,code,planner,
      project:project.fingerprint,parents:project.parents});
    phone('confirm',{link,digits});
    const post=(op,data={})=>run('mac','Bearer '+key,op,{identity:codex.identity,...data});
    const adapter=require('../scripts/planner-adapter').createAdapter({...opts,codex,planner,post});
    assert.equal(await adapter.connection(),'online');
    assert.deepEqual(adapter.threads(project.fingerprint),[threadId]);
    assert.deepEqual(adapter.threads('other'),[]);
    fs.writeFileSync(path.join(root,'demo.js'),'broken');
    fs.writeFileSync(path.join(root,'demo.test.js'),`
      const test=require('node:test');
      test('read saved bytes',()=>require('node:assert/strict').equal(
        require('node:fs').readFileSync('demo.js','utf8'),'fixed'));
    `);
    for(const protectedName of ['agent-router.js','agent-sources.js','planner-adapter.js','bridge-threads.js','bridge-device.js','mcp-receipts.js','bridge-store.js',
      'migrate-bridge.js','verify-bridge-storage.js','009_bridge_state.sql']){
      assert.throws(()=>project.write(protectedName,'untrusted change'));
    }
    const req={executor:'codex',title:'Fixture',link,threadId,project:project.fingerprint,
      instruction:'fix demo.js and run tests',requestId:randomUUID(),expectedRunId:null};
    const {run:queued}=phone('planstart',req);
    const {job}=post('planclaim');
    const pending=adapter.start(job,new AbortController());
    assert.equal(adapter.status(queued.runId),'running');
    assert.equal(await pending,'review');
    const {run:receipt}=phone('planner');
    assert.equal(receipt.runId,queued.runId);
    assert.equal(receipt.turnIds.length,4);
    assert.equal(receipt.threadId,threadId);
    assert.equal(receipt.state,'review');
    assert.deepEqual(receipt.files,['demo.js']);
    assert.equal(project.read('demo.js').text,'fixed');
    assert.deepEqual(receipt.tests,['demo.test.js · PASS · # pass 1']);
    assert.equal(adapter.status(queued.runId),'review');
    assert.deepEqual(adapter.result(queued.runId).tests,receipt.tests);
    assert.equal(post('planclaim').job,null);
  });


test('an acknowledged empty completion fails cleanly and allows a fresh request on that thread',async t=>{
  const {open,job,opts,turns,signal,trace}=fixture(t);
  const c=await open(),threadId=await c.createThread(opts);
  const first=job(threadId,'EMPTY');
  await assert.rejects(c.runThread(first,signal,opts),e=>e.message==='TURN_FAILED'&&e.closedTurn===turns[0].turnId);
  await assert.rejects(c.runThread(first,signal,opts));
  const second=await c.runThread(job(threadId),signal,opts);
  assert.equal(second.reply,'verified reply');
  assert.notEqual(second.turnId,turns[0].turnId);
  assert.equal(trace().filter(x=>x.method==='turn/start').length,2);
});

test('unknown terminal statuses keep the pending guard and lost ID acknowledgement closes the worker',async t=>{
  const {open,job,opts,signal,trace}=fixture(t);
  const c=await open(),threadId=await c.createThread(opts);
  await assert.rejects(c.runThread(job(threadId,'UNRECOGNIZED'),signal,opts),/UNKNOWN_TURN/);
  await assert.rejects(c.runThread(job(threadId),signal,opts));
  const other=await c.createThread(opts);
  await assert.rejects(c.runThread(job(other,'WAIT'),signal,{...opts,onTurn:async()=>{throw Error('LOST_ACK');}}));
  await assert.rejects(c.account(),/CODEX_CLOSED/);
  const worker=await open();
  await assert.rejects(worker.runThread(job(other),signal,opts));
  assert.equal(trace().filter(x=>x.method==='turn/start').length,2);
});

test('unacknowledged project evidence blocks continuation after restart even with a new request ID',async t=>{
  const {root,project,open,job,opts,signal,trace}=fixture(t);
  fs.writeFileSync(path.join(root,'demo.js'),'broken');
  const c=await open(),threadId=await c.createThread(opts);
  await assert.rejects(c.runThread(job(threadId,'fix demo.js and run tests'),signal,
    {...opts,onEvidence:async()=>{throw Error('LOST_EVIDENCE');}}),/LOST_EVIDENCE/);
  assert.equal(project.read('demo.js').text,'fixed');
  const next=await open();
  await assert.rejects(next.runThread(job(threadId),signal,opts));
  assert.equal(trace().filter(x=>x.method==='turn/start').length,2);
});

test('a cancellation before turn/start does not lock an otherwise clean thread',async t=>{
  const {open,job,opts,trace,signal}=fixture(t);
  const c=await open(),threadId=await c.createThread(opts);
  const ctl=new AbortController();
  let checks=0;
  await assert.rejects(c.runThread(job(threadId),ctl.signal,{...opts,authorize:async()=>{
    if(++checks===2) ctl.abort();
  }}),/TURN_FAILED/);
  assert.equal(trace().filter(x=>x.method==='turn/start').length,0);
  assert.equal((await c.runThread(job(threadId),signal,opts)).reply,'verified reply');
});
