const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {randomUUID}=require('node:crypto');
const {setup}=require('./day-plan-fixture');
const {connect}=require('../scripts/ghostly-bridge');
const {openProject,runProject}=require('../scripts/bridge-project');
const route=require('../bridge-intent');

function fixture(t){
  const temp=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ghostly-project-')));
  t.after(()=>fs.rmSync(temp,{force:true,recursive:true}));
  const root=path.join(temp,'project');
  fs.mkdirSync(root);
  fs.writeFileSync(root+'/add.js','exports.add=(a,b)=>a-b;');
  fs.writeFileSync(root+'/add.test.js',`const {test}=require('node:test');
    const assert=require('node:assert/strict');
    test('sum',()=>assert.equal(require('./add').add(1,2),3));`);
  return {temp,root,project:openProject(root)};
}
function steps(...actions) {
  return async()=>JSON.stringify(actions.shift() || {action:'answer',answer:'Reviewed'});
}
const read={action:'read',path:'add.js'};
const replace={action:'replace',path:'add.js',before:'a-b',after:'a+b'};

test('Home routes ordinary capture to ghostly, code and explicit Codex to Mac',()=>{
  for(const s of ['添加待办 修改代码','明天 15:00 提醒我跑测试','记一下 改 add.js','午饭花了 38 元','买咖啡','c3标记完成','Remind me to run tests','Add a task to fix add.js']) assert.equal(route(s),null,s);
  assert.equal(route('请修改 add.js').edit,true);
  assert.equal(route('请修改 add.js，先别 push').release,false);
  assert.equal(route('请修改 add.js，不要推送和部署').edit,true);
  assert.equal(route('解释 add.js').edit,false);
  assert.equal(route('请只读检查 add.js，不要修改').edit,false);
  assert.equal(route('帮我跑一下测试').tests,true);
  assert.equal(route('Codex 只读看看 add.js，别运行测试').tests,false);
  assert.equal(route('Codex how to run tests?').tests,false);
  assert.equal(route('Codex 帮我拟一份产品规划').project,false);
  assert.equal(route('请帮我起草一份需求文档').project,false);
  assert.equal(route('完成修改代码'),null);
  for(const s of ['git push','部署到正式站','Codex: publish to production']) assert.equal(route(s).release,true);
});

test('Workspace prevents traversal, links, private files, stale and ambiguous edits',async t=>{
  const {temp,root,project}=fixture(t);
  fs.writeFileSync(temp+'/outside.js','private');
  fs.symlinkSync(temp,root+'/alias');
  fs.symlinkSync(temp+'/outside.js',root+'/link.js');
  fs.linkSync(temp+'/outside.js',root+'/hard.js');
  fs.writeFileSync(root+'/.env','private');
  fs.writeFileSync(root+'/credentials.json','private');
  fs.writeFileSync(root+'/auth.json','private');
  assert.deepEqual(project.list(),['add.js','add.test.js']);
  for(const s of ['../outside.js',temp+'/outside.js','alias/outside.js','link.js','hard.js','.env','credentials.json','.git/config','a\\b.js']){
    assert.throws(()=>project.read(s),s);
    assert.throws(()=>project.write(s,'overwrite'),s);
  }
  assert.equal(fs.readFileSync(temp+'/outside.js','utf8'),'private');
  project.write('new.md','new file');
  assert.throws(()=>project.write('new.md','overwrite'));
  const old=project.read('add.js');
  fs.writeFileSync(root+'/add.js','new content');
  assert.throws(()=>project.write('add.js','stale',old.digest));
  assert.equal(project.read('add.js').text,'new content');
  const run=async(prompt,ask,authorize=async()=>{})=>runProject({project,job:{prompt},signal:new AbortController().signal,ask,authorize});
  assert.match(await run('读取 add.js',steps(read,replace)),/Incomplete/);
  assert.match(await run('修改 add.js',steps(read,{...replace,before:'n'})),/No files written/);
  assert.match(await run('修改 add.js',steps({action:'exec',path:'add.js'})),/No files written/);
  assert.match(await run('修改 add.js',steps({action:'test',path:'add.test.js'})),/No files written/);
  const unverified=await run('修改 add.js 并运行测试',steps({action:'answer',answer:'一切通过'}));
  assert.match(unverified,/No files written/);
  assert.match(unverified,/Tests not run/);
  assert.doesNotMatch(unverified,/一切通过/);
  let checks=0;
  await run('修改 add.js',steps(read,{...replace,before:'new content'}),async()=>{if(++checks>=5)throw Error('Revoked');});
  assert.equal(checks,5);
  assert.equal(project.read('add.js').text,'new content');
  fs.renameSync(root,root+'-old');
  fs.mkdirSync(root);
  assert.throws(()=>project.list());
});

test('Mac runs Node tests in a disposable copy with private files, network, writes and child commands unavailable',
  {skip:process.platform!=='darwin'},async t=>{
    const {root,project}=fixture(t);
    const signal=new AbortController().signal;
    const failed=await runProject({project,job:{prompt:'运行测试 add.test.js'},signal,authorize:async()=>{},
      ask:steps({action:'test',path:'add.test.js'},{action:'answer',answer:'一切通过'})});
    assert.match(failed,/FAIL/);
    assert.match(failed,/Tests not verified/);
    assert.doesNotMatch(failed,/一切通过/);
    const reply=await runProject({project,job:{prompt:'修改 add.js 并运行测试 add.test.js'},signal,authorize:async()=>{},
      ask:steps(read,replace,{action:'test',path:'add.test.js'})});
    assert.match(reply,/Written · add.js/);
    assert.match(reply,/Test · add.test.js · PASS/);
    fs.writeFileSync(root+'/.env','synthetic');
    fs.writeFileSync(root+'/guard.test.js',`const test=require('node:test'), fs=require('node:fs'), assert=require('node:assert');
      test('offline isolated copy',async()=>{
        assert.notEqual(process.cwd(),${JSON.stringify(root)});
        assert.throws(()=>fs.readFileSync('.env'));
        assert.throws(()=>fs.readFileSync(${JSON.stringify(root+'/add.js')}));
        assert.throws(()=>fs.writeFileSync('output.txt','forbidden'));
        assert.throws(()=>require('node:child_process').execFileSync('/usr/bin/true'));
        const server=require('node:net').createServer();
        await new Promise((resolve,reject)=>{server.on('error',e=>['EACCES','EPERM'].includes(e.code)?resolve():reject(e));
          server.listen(0,'127.0.0.1',()=>{server.close();reject(Error('unexpected listener'));});});
      });`);
    assert.match(await project.test('guard.test.js',signal),/^PASS/);
    await assert.rejects(project.test('add.js',signal));
    assert.equal(fs.existsSync(root+'/output.txt'),false);
  });

test('Two accounts only edit their paired roots, releases never reach the model, disconnect interrupts pending edits',async t=>{
  const f=await setup();t.after(f.close);
  const a=fixture(t),b=fixture(t);
  async function pair(name,project,run){
    const owner=name+'@example.test';
    const cookie=f.cookieFor({...f.user,email:owner,userId:owner});
    const post=async(op,data={})=>{
      const res=await fetch(f.base+'/api/bridge/phone/'+op,{method:'POST',body:JSON.stringify(data),headers:{
        cookie,origin:f.base,'content-type':'application/json','X-Dayfly-Workspace-Owner':owner}});
      assert.equal(res.status,200);
      return res.json();
    };
    const {link,code}=await post('pair');
    let digits;
    const worker=await connect({url:f.base,code,project,approveProject:async id=>id===owner,
      log:s=>{digits=s.match(/(\d{6})$/)?.[1]||digits;},codex:{identity:name.repeat(64),async account(){},run,close(){}}});
    t.after(()=>worker.close());
    assert.equal(await worker.tick(),'pending');
    assert.equal((await post('confirm',{link,digits})).project,true);
    await worker.tick();
    return {worker,post,link,send:prompt=>post('send',{prompt,projectTask:true,link,nonce:randomUUID()})};
  }
  const A=await pair('a',a.project,steps(read,replace));
  await assert.rejects(pair('c',a.project,steps()),/BRIDGE_UNAVAILABLE/);
  fs.mkdirSync(a.root+'/sub');
  await assert.rejects(pair('d',openProject(a.root+'/sub'),steps()),/BRIDGE_UNAVAILABLE/);
  await assert.rejects(pair('e',openProject(a.temp),steps()),/BRIDGE_UNAVAILABLE/);
  let calls=0;
  const B=await pair('b',b.project,async()=>{
    calls++;
    if(calls===2) await B.post('unlink',{link:B.link});
    return JSON.stringify(calls===1?read:replace);
  });
  await B.send('修改 add.js 然后 push 到 main 并部署');
  await B.worker.tick();
  assert.equal(calls,0);
  assert.match((await B.post('state')).jobs[0].reply,/未推送/);
  await Promise.all([A.send('修改 add.js'),B.send('修改 add.js')]);
  assert.deepEqual(await Promise.all([A.worker.tick(),B.worker.tick()]),['done','cancelled']);
  assert.equal(a.project.read('add.js').text,'exports.add=(a,b)=>a+b;');
  assert.equal(b.project.read('add.js').text,'exports.add=(a,b)=>a-b;');
  assert.equal((await B.post('state')).status,'unpaired');
  assert.equal((await A.post('state')).jobs.length,1);
});
