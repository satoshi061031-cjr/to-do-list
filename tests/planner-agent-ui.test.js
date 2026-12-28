const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {join}=require('node:path');
const {chromium}=require('playwright-core');
const {connect}=require('../scripts/ghostly-bridge');
const {setup}=require('./day-plan-fixture');

test('Signed personal card previews only title and instruction, follows the same thread across reload and re-pair, blocks unknown retries',async t=>{
  const f=await setup(); t.after(f.close);
  const entries=[
    {id:'alpha',title:'Review the exhibition checklist',columnId:'planned',note:'private-card-note',tags:['private-tag']},
    {id:'beta',title:'Print the gallery guide',columnId:'planned'},
    {id:'gamma',title:'Confirm the colour proof',columnId:'progress',localOnly:true},
    {id:'delta',title:'Book the venue',columnId:'done',completed:true}
  ];
  const columns=['planned','progress','done','hold'].map(id=>({id,title:id,status:id,systemKey:id}));
  columns.find(col=>col.id==='done').visibility='local-only';
  const planner={version:2,selectedPlannerId:'demo',planners:[{id:'demo',name:'Exhibition'}],boards:{demo:{columns,entries}}};
  const current=await f.api('/api/user/snapshot');
  await f.api('/api/user/snapshot',{baseRevision:current.revision,payload:{...current.payload,'planner-app-v1':JSON.stringify(planner)}},'PUT');
  const post=async(op,data={})=>{
    const res=await fetch(f.base+'/api/bridge/phone/'+op,{method:'POST',body:JSON.stringify(data),
      headers:{cookie:f.cookie,origin:f.base,'content-type':'application/json','X-Dayfly-Workspace-Owner':f.owner}});
    assert.equal(res.status,200);
    return res.json();
  };
  const threadId=randomUUID(), jobs=[],turns=[],starts=[],forgotten=[],errors=[];
  async function pair(){
    const {code,link}=await post('pair');
    let digits;
    const worker=await connect({url:f.base,code,log:s=>{digits=s.match(/(\d{6})$/)?.[1]||digits;},
      project:{fingerprint:'b'.repeat(64),parents:[],root:'/synthetic'},
      planner:{name:'Studio',threadIds:[threadId]},approveProject:async owner=>owner===f.owner,
      codex:{identity:'a'.repeat(64),async account(){},async authorizeThread({threadId:id}){return id===threadId;},
        async runThread(job,signal,{onTurn}){
          jobs.push(job);
          if(job.instruction==='Read the last section') throw Error('DISCONNECTED');
          const turnId=randomUUID();
          turns.push(turnId);
          await onTurn({threadId,turnId});
          return {threadId,turnId,reply:'The checklist lists four rooms.',files:[],tests:[]};
        },close(){}}});
    await post('confirm',{link,digits});
    await worker.tick();
    return worker;
  }
  let worker=await pair();
  t.after(()=>worker.close());
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',
    args:process.env.CHROMIUM_NO_SANDBOX==='1'?['--no-sandbox']:[]});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1440,height:900},serviceWorkers:'block'});
  page.setDefaultTimeout(8500);
  await page.context().addCookies([{name:'daily_space_session',value:f.cookie.split('=')[1],url:f.base}]);
  await page.addInitScript(user=>{
    localStorage.setItem('daily-space-language-v1','en');
    localStorage.setItem('daily-space-auth-v1',JSON.stringify(user));
    localStorage.setItem('daily-space-workspace-owner-v1',JSON.stringify({owner:user.email}));
  },f.user);
  page.on('pageerror',err=>errors.push(err.message));
  await page.route('**/*',r=>{
    if(new URL(r.request().url()).origin!==f.base) return r.abort();
    if(r.request().url().endsWith('/phone/planstart')) starts.push(r.request().postDataJSON());
    if(r.request().url().endsWith('/phone/planner') && r.request().postDataJSON().forget) forgotten.push(r.request().postDataJSON());
    return r.continue();
  });
  const panel=page.locator('#planner-agent');
  const ask=page.locator('[data-entry-id=alpha] .planner-ask');
  const click=name=>panel.getByRole('button',{name,exact:true}).click();
  async function shot(name){
    if(process.env.PLANNER_SHOTS) await page.screenshot({path:join(process.env.PLANNER_SHOTS,name+'.png')});
  }
  t.after(()=>{if(errors.length)t.diagnostic(errors.join(', '));});
  async function preview(text){
    const count=starts.length;
    await panel.locator('textarea').fill(text);
    await click('Preview');
    await panel.getByText(text,{exact:true}).waitFor();
    assert.equal(starts.length,count);
    assert.doesNotMatch(await panel.innerText(),/private-card-note|private-tag|gallery guide/);
  }
  async function send(){
    const count=starts.length;
    await panel.getByRole('button',{name:'Confirm and send'}).evaluate(el=>{el.click();el.click();});
    await panel.getByText('Queued',{exact:true}).waitFor();
    assert.equal(starts.length,count+1);
    assert.doesNotMatch(JSON.stringify(starts.at(-1)),/private-card-note|private-tag|gallery guide/);
  }
  const records=()=>page.evaluate(()=>window.GhostlyRouter.evidence());
  await page.goto(f.base+'/planner.html');
  async function checkPrivateCards(){
    for(const id of ['gamma','delta']){
      const card=page.locator('[data-entry-id='+id+']');
      await card.waitFor({state:'attached'});
      assert.equal(await card.locator('.planner-ask').count(),0);
    }
    const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('planner-app-v1')).boards.demo);
    assert.equal(saved.entries.find(e=>e.id==='gamma').localOnly,true);
    assert.equal(saved.columns.find(c=>c.id==='done').visibility,'local-only');
  }
  await checkPrivateCards();
  await ask.click();
  await panel.locator('.plan-default input').check();
  await preview('Read the project checklist');
  await click('Edit');
  await preview('Read the exhibition checklist');
  await shot('planner-preview');
  await send();
  assert.equal(starts[0].title,entries[0].title);
  assert.equal(starts[0].expectedRunId,null);
  for(const stale of [{...entries[2],card:'gamma'},{card:'delta',title:entries[3].title},{title:'replaced'},{board:'another'}]){
    const response=await fetch(f.base+'/api/bridge/phone/planstart',{method:'POST',
      headers:{cookie:f.cookie,origin:f.base,'content-type':'application/json','X-Dayfly-Workspace-Owner':f.owner},
      body:JSON.stringify({...starts[0],...stale,requestId:randomUUID()})});
    assert.equal(response.status,409);
    assert.equal((await response.json()).code,'CHANGED');
  }
  const queued=(await records()).find(d=>d.requestId===starts[0].requestId);
  assert.equal(queued.result,'queued');
  assert.equal(queued.requiresConfirmation,true);
  assert.deepEqual(queued.allowedSources,['bridge','planner']);
  assert.deepEqual(queued.calls,[]);
  assert.equal(jobs.length,0);
  assert.equal(await worker.tick(),'review');
  await panel.getByText('For review',{exact:true}).waitFor();
  assert.match(await panel.innerText(),/Files · None[\s\S]*Tests · No recorded tests/);
  const done=(await records()).filter(d=>d.requestId===starts[0].requestId).at(-1);
  assert.equal(done.result,'done');
  assert.deepEqual(done.calls,['codex_thread']);
  assert.doesNotMatch(JSON.stringify(done),/checklist|private-tag|private-card-note/);
  assert.ok((await panel.locator('details').textContent()).includes(turns[0]));
  await shot('planner-receipt');
  await click('Close');
  await ask.locator('span').getByText('For review').waitFor();
  await shot('planner-board');
  await worker.close();
  await page.reload();
  await checkPrivateCards();
  await ask.click();
  await panel.getByText('For review',{exact:true}).waitFor();
  await panel.getByText('Open Bridge').waitFor();
  worker=await pair();
  await click('Check status');
  await panel.getByText('Default · Codex',{exact:true}).waitFor();
  assert.equal(await panel.locator('select').last().inputValue(),threadId);
  await panel.locator('textarea').fill('Read the next section');
  await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  assert.equal(await panel.locator('textarea').inputValue(),'Read the next section');
  await preview('Read the next section');
  await click('Edit');
  await panel.getByText('For review',{exact:true}).waitFor();
  assert.equal(await panel.locator('textarea').inputValue(),'Read the next section');
  assert.equal(await panel.locator('select').last().inputValue(),threadId);
  await preview('Read the next section');
  await send();
  assert.equal(await worker.tick(),'review');
  await panel.getByText('For review',{exact:true}).waitFor();
  assert.deepEqual(jobs.map(j=>j.threadId),[threadId,threadId]);
  assert.notEqual(jobs[0].runId,jobs[1].runId);
  assert.equal(starts[1].expectedRunId,jobs[0].runId);
  assert.notEqual(jobs[0].requestId,jobs[1].requestId);
  assert.notEqual(turns[0],turns[1]);
  assert.deepEqual(JSON.parse(jobs[0].prompt),{cardTitle:entries[0].title,instruction:'Read the exhibition checklist'});
  await page.setViewportSize({width:390,height:844});
  assert.equal(await panel.evaluate(d=>d.scrollWidth<=d.clientWidth && d.getBoundingClientRect().right<=innerWidth),true);
  await shot('planner-phone');
  await preview('Read the timeline');
  await send();
  await click('Cancel request');
  await panel.getByText('Cancelled',{exact:true}).waitFor();
  await worker.tick();
  assert.equal(jobs.length,2);
  assert.deepEqual((await records()).filter(d=>d.requestId===starts[2].requestId).at(-1).calls,[]);
  await preview('Read the last section');
  await send();
  assert.equal(await worker.tick(),'unknown');
  await panel.getByText('Check Mac',{exact:true}).waitFor();
  assert.match(await panel.innerText(),/Files may already have changed/);
  await click('Check status');
  await panel.getByText('Check Mac',{exact:true}).waitFor();
  assert.equal(await panel.locator('textarea').count(),0);
  await worker.tick();
  assert.equal(jobs.length,3);
  const unknown=(await records()).filter(d=>d.requestId===starts[3].requestId).at(-1);
  assert.equal(unknown.result,'unknown');
  assert.deepEqual(unknown.calls,[]);
  await panel.locator('summary').click();
  page.once('dialog',d=>d.dismiss());
  await click('Forget binding and receipts');
  assert.equal(forgotten.length,0);
  page.once('dialog',d=>d.accept());
  await click('Forget binding and receipts');
  await panel.locator('textarea').waitFor();
  assert.equal(forgotten.length,1);
  assert.equal(forgotten[0].runId,jobs[2].runId);
  assert.equal(await panel.locator('details').count(),0);
  assert.equal(starts.length,4);
  const stored=await page.evaluate(()=>localStorage.getItem('planner-app-v1'));
  assert.doesNotMatch(stored,new RegExp(threadId+'|four rooms'));
  assert.equal(JSON.parse(stored).boards.demo.entries.find(e=>e.id==='alpha').columnId,'planned');
  await page.evaluate(()=>{
    document.documentElement.dataset.workspaceLocked='true';
    document.documentElement.dataset.workspaceReady='false';
    window.dispatchEvent(new CustomEvent('daily-space-user-sync-updated'));
  });
  assert.equal(await panel.isVisible(),false);
  assert.equal(await panel.locator('.plan-body').textContent(),'');
  assert.equal(await ask.count(),0);
  assert.deepEqual(errors,[]);
});
