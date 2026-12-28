// Explicit opt-in only. Uses two real read-only model turns and an isolated authenticated fixture.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {randomUUID}=require('node:crypto');
const assert=require('node:assert/strict');
const {setup}=require('../tests/day-plan-fixture');
const {openCodex}=require('./bridge-codex');
const {openProject}=require('./bridge-project');
const {connect}=require('./ghostly-bridge');

async function verify(){
  if(process.argv[2]!=='--two-read-only-turns')throw Error('EXPLICIT_OPT_IN_REQUIRED');
  const f=await setup();
  const temp=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ghostly-live-test-')));
  const root=path.join(temp,'synthetic');
  fs.mkdirSync(root);
  const registryDir=path.join(temp,'registry');
  const project=openProject(root);
  const owner=f.owner,title='Sky-042',board='single-board',card='only-card';
  const phone=async(op,data={})=>{
    const response=await fetch(f.base+'/api/bridge/phone/'+op,{method:'POST',
      headers:{cookie:f.cookie,origin:f.base,'content-type':'application/json','x-dayfly-workspace-owner':owner},
      body:JSON.stringify({board,card,...data})});
    const json=await response.json();
    if(!response.ok)throw Error(json.code);
    return json;
  };
  let codex,threadId,worker;
  try {
    console.log('authenticated local session, empty synthetic project',temp);
    codex=await openCodex(f.base,{registryDir});
    threadId=await codex.createThread({root,owner});
    console.log(JSON.stringify({created:threadId}));
    const current=await f.api('/api/user/snapshot');
    const data={version:2,selectedPlannerId:board,planners:[{id:board,name:'Test'}],
      boards:{[board]:{columns:[{id:'planned',title:'Planned'}],entries:[{id:card,columnId:'planned',title}]}}};
    await f.api('/api/user/snapshot',{baseRevision:current.revision,payload:{...current.payload,
      'planner-app-v1':JSON.stringify(data)}},'PUT');
    const receipts=[];
    for(const instruction of ['只读回答，仅输出卡片标题。','只读回答，仅输出卡片标题中的三位数字。']){
      const {link,code}=await phone('pair');
      let digits;
      worker=await connect({url:f.base,code,project,codex,planner:{name:'Synthetic',threadIds:[threadId]},
        approveProject:async o=>o===owner,log:s=>{digits=s.match(/(\d{6})$/)?.[1]||digits;}});
      await phone('confirm',{link,digits});
      assert.equal(await worker.tick(),'ready');
      if(receipts.length) assert.deepEqual((await phone('planner')).run,receipts[0]);
      const body={link,expectedRunId:receipts.at(-1)?.runId||null,project:project.fingerprint,threadId,title,instruction,executor:'codex',requestId:randomUUID()};
      const queued=await phone('planstart',body);
      assert.equal(queued.run.runId,(await phone('planstart',body)).run.runId);
      const workerState=await worker.tick();
      const {run}=await phone('planner');
      const {reply,...safe}=run;
      console.log(JSON.stringify({workerState,...safe,matched:reply?.trim()===(receipts.length?'042':title)}));
      assert.equal(reply?.trim(),receipts.length?'042':title);
      assert.equal(run.threadId,threadId);
      assert.equal(run.state,'review');
      assert.equal(run.turnIds.length,1);
      assert.deepEqual([run.files,run.tests],[[],[]]);
      receipts.push(run);
      await worker.close();worker=null;codex=null;
      if(receipts.length===1)codex=await openCodex(f.base,{registryDir});
    }
    for(const key of ['runId','requestId','turnId'])assert.notEqual(receipts[0][key],receipts[1][key]);
    assert.deepEqual(fs.readdirSync(root),[]);
    console.log('PASS two turns, one thread, renewed pairing, fresh worker, no project writes');
  } finally {
    if(worker)await worker.close();
    else codex?.close();
    await f.close();
  }
}
verify().catch(e=>{console.error(/^[A-Z_]{2,50}$/.test(e.message)?e.message:e.code||'CHECK_FAILED',
  e.rpcMethod,e.rpcCode,String(e.stack).split('\n').filter(s=>s.includes('scripts/')).slice(0,3));process.exitCode=1;});
