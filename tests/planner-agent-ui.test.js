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
  const context=await browser.newContext({viewport:{width:1440,height:900},serviceWorkers:'block'});
  const page=await context.newPage();
  page.setDefaultTimeout(8500);
  await page.context().addCookies([{name:'daily_space_session',value:f.cookie.split('=')[1],url:f.base}]);
  await page.addInitScript(user=>{
    localStorage.setItem('daily-space-language-v1','en');
    localStorage.setItem('daily-space-auth-v1',JSON.stringify(user));
    localStorage.setItem('daily-space-workspace-owner-v1',JSON.stringify({owner:user.email}));
  },f.user);
  page.on('pageerror',err=>errors.push(err.message));
  let lostStatus=false;
  await page.route('**/*',r=>{
    if(new URL(r.request().url()).origin!==f.base) return r.abort();
    if(starts.length===1&&!lostStatus&&r.request().url().endsWith('/phone/planner')&&!r.request().postDataJSON().forget){
      lostStatus=true;
      return r.fulfill({status:503,body:'temporary'});
    }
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
  await page.locator('[data-card=alpha] .project-tile-actions button').click();
  await preview('Read the checklist');
  await click('Close');
  assert.equal(starts.length,0);
  await page.goto(f.base+'/planner.html?view=board');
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
  const headers={cookie:f.cookie,origin:f.base,'content-type':'application/json','X-Dayfly-Workspace-Owner':f.owner};
  const publish=(index,action='publish',version=null)=>fetch(f.base+'/api/mcp/p/demo/card',{method:'POST',headers,
    body:JSON.stringify({action,cardId:entries[index].id,title:entries[index].title,version})});
  assert.equal((await publish(0)).status,409,'Bridge already owns this queued card');
  const shared=await publish(1);
  assert.equal(shared.status,200);
  const locked=await fetch(f.base+'/api/bridge/phone/planstart',{method:'POST',headers,
    body:JSON.stringify({...starts[0],requestId:randomUUID(),card:'beta',title:entries[1].title})});
  assert.equal(locked.status,409);
  assert.equal((await locked.json()).code,'CHANGED');
  assert.equal((await publish(1,'private',(await shared.json()).cards.find(c=>c.id==='beta').version)).status,200);
  const queued=(await records()).find(d=>d.requestId===starts[0].requestId);
  assert.equal(queued.result,'queued');
  assert.equal(queued.requiresConfirmation,true);
  assert.deepEqual(queued.allowedSources,['bridge','planner']);
  assert.deepEqual(queued.calls,[]);
  assert.equal(jobs.length,0);
  assert.equal(await worker.tick(),'review');
  await panel.getByText('For review',{exact:true}).waitFor();
  assert.equal(lostStatus,true);
  assert.equal(starts.length,1);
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
  const collab=await context.newPage();
  collab.setDefaultTimeout(6500);
  await collab.route('**/*',r=>new URL(r.request().url()).origin===f.base?r.continue():r.abort());
  await collab.goto(f.base+'/planner.html');
  await collab.locator('[data-card=alpha][data-status=review] .project-title').click();
  await collab.getByRole('button',{name:'View in Bridge'}).click();
  await collab.locator('#planner-agent').getByText('For review',{exact:true}).waitFor();
  assert.equal(starts.length,1);
  await collab.close();

  // Home uses the existing owner-scoped receipt, not another run or a copy of the prompt.
  for (const phone of [true,false]) {
    const home=await page.context().newPage();
    home.setDefaultTimeout(6000);
    await home.setViewportSize(phone ? {width:390,height:844} : {width:1440,height:900});
    const reads=[];
    await home.route('**/*',async r=>{
      const req=r.request();
      if(new URL(req.url()).origin!==f.base) return r.abort();
      if(req.url().endsWith('/phone/planboard')) {
        reads.push(req.postDataJSON());
        // A changed status proves the refreshed response reached the DOM.
        if (reads.length===2) {
          const response=await r.fetch();
          const json=await response.json();
          json.cards.find(row=>row.card==='alpha').state='cancelled';
          return r.fulfill({response,json});
        }
      }
      if(req.url().endsWith('/phone/planstart')) starts.push(req.postDataJSON());
      return r.continue();
    });
    await home.goto(f.base+(phone?'/todo-m.html?view=tasks':'/todo.html?view=tasks'));
    await home.waitForFunction(()=>document.documentElement.dataset.workspaceReady==='true');
    if (phone) {
      await home.click('.home-more');
      await home.click('[data-task-filters-open]');
      const source=home.locator('select[data-task-source]');
      await source.selectOption('related');
      await home.waitForFunction(()=>window.DailySpaceTodo.getPlanningView().source==='related');
      assert.equal(await home.locator('.home-today').innerText(),'Related to me');
      assert.match(await home.locator('.task-filter-chips').textContent(),/Related to me/);
      await source.selectOption('personal');
      await source.press('Escape');
      assert.equal(await home.locator('.home-today').innerText(),'Today');
      // The masthead may still be waiting for its date when tasks become ready.
      await home.evaluate(()=>{
        document.querySelector('.editorial-hero time')?.removeAttribute('datetime');
        window.DailySpaceTodo.setPlanningView({source:'personal',filter:'active',day:window.DailySpaceLoop.todayIso()});
      });
      assert.equal(await home.locator('.home-today').innerText(),'Today');
    } else {
      for (const width of [390,320,1440]) {
        await home.setViewportSize({width,height:900});
        await home.waitForFunction(narrow=>document.body.classList.contains('has-mobile-dock')===narrow,width<820);
        await home.locator('.today-hero-actions .notif-bell').click({trial:true});
        if (process.env.HOME_EVIDENCE) await home.screenshot({path:join(process.env.HOME_EVIDENCE,'signed-'+width+'.png')});
      }
    }
    assert.equal(reads.length,0);
    await home.locator('.home-activity').click();
    const receipt=home.locator('.home-job');
    await receipt.waitFor();
    assert.deepEqual(reads,[{board:'demo'}]);
    assert.equal(await receipt.locator('span').first().innerText(),entries[0].title);
    assert.match(await receipt.innerText(),/For review/);
    assert.doesNotMatch(await home.locator('.home-jobs').innerText(),/private-card-note|private-tag|gallery guide|four rooms/);
    assert.equal(await home.locator('#todo-list').isVisible(),false);
    if (process.env.HOME_EVIDENCE) await home.screenshot({path:join(process.env.HOME_EVIDENCE,phone?'activity-phone.png':'activity-desktop.png')});
    // An ordinary sync must not unmount the keyboard target, even in flight.
    await receipt.focus();
    const link=await receipt.elementHandle();
    assert.ok(await link.evaluate(el=>{
      window.dispatchEvent(new Event('daily-space-user-sync-updated'));
      return el.isConnected && el===document.activeElement;
    }));
    await receipt.getByText('Cancelled',{exact:false}).waitFor();
    assert.ok(await link.evaluate(el=>el.isConnected && el===document.activeElement));
    assert.deepEqual(reads,[{board:'demo'},{board:'demo'}]);
    if (phone) {
      // Even without an auth event, a changed owner must clear the previous link synchronously.
      assert.ok(await link.evaluate(el=>{
        const state=document.documentElement.dataset;
        const prior=state.workspaceOwner;
        state.workspaceOwner='another@example.test';
        window.dispatchEvent(new Event('daily-space-user-sync-updated'));
        state.workspaceOwner=prior;
        return !el.isConnected;
      }));
      assert.equal(reads.length,2);
      await home.evaluate(()=>window.dispatchEvent(new Event('daily-space-user-sync-updated')));
      await receipt.waitFor();
      await home.locator('.home-today').click();
      assert.equal(await receipt.count(),0);
      // Delay the real response after the network has finished. Aborting the
      // transport alone cannot prevent this stale result from reaching the UI.
      await home.evaluate(()=>{
        const send = window.fetch;
        window.fetch = async (...args) => {
          const response = await send(...args);
          if (args[0] !== '/api/bridge/phone/planboard') return response;
          const data = await response.json();
          return {ok:response.ok,json:()=>new Promise(resolve=>{
            window.releaseReceipt = () => resolve(data);
          })};
        };
      });
      await home.locator('.home-activity').click();
      await home.waitForFunction(()=>Boolean(window.releaseReceipt));
      await home.evaluate(()=>{
        document.documentElement.dataset.workspaceLocked='true';
        window.dispatchEvent(new Event('daily-space-auth-updated'));
        window.releaseReceipt();
      });
      assert.equal(await receipt.count(),0);
      assert.equal(await home.locator('.home-jobs').isVisible(),false);
      await home.evaluate(()=>window.dispatchEvent(new Event('daily-space-user-sync-updated')));
      assert.equal(await receipt.count(),0);
      assert.deepEqual(reads,Array(4).fill({board:'demo'}));
    } else {
      await receipt.click();
      await home.waitForURL('**/planner.html?focus=card&id=alpha&board=demo');
      await home.locator('[data-entry-id=alpha].workspace-target').waitFor({state:'attached'});
    }
    assert.equal(starts.length,1);
    await home.close();
  }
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

test('Paper project spaces use one scoped configuration, human-only review, rework and consistent phone counts', {timeout:55000},async t=>{
  const f=await setup();t.after(f.close);
  const columns=['planned','progress','done','hold'].map(id=>({id,title:id,status:id,systemKey:id}));
  const entries=['alpha','beta'].map(id=>({id,title:'Design '+id,columnId:'planned',note:'Not shared',completed:false}));
  const planner={version:2,selectedPlannerId:'demo',planners:[{id:'demo',name:'Studio'}],boards:{demo:{columns,entries}}};
  const current=await f.api('/api/user/snapshot');
  await f.api('/api/user/snapshot',{baseRevision:current.revision,payload:{...current.payload,'planner-app-v1':JSON.stringify(planner)}},'PUT');
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',
    args:process.env.CHROMIUM_NO_SANDBOX==='1'?['--no-sandbox']:[]});
  t.after(()=>browser.close());
  const errors=[];
  const visit=async width=>{
    const phone=width===390;
    const page=await browser.newPage({viewport:{width,height:phone?844:860},isMobile:phone,hasTouch:phone,serviceWorkers:'block'});
    await page.context().addCookies([{name:'daily_space_session',value:f.cookie.split('=')[1],url:f.base}]);
    page.setDefaultTimeout(5500);
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',r=>new URL(r.request().url()).origin===f.base?r.continue():r.abort());
    await page.addInitScript(user=>{
      localStorage.setItem('daily-space-language-v1','en');
      localStorage.setItem('daily-space-auth-v1',JSON.stringify(user));
      localStorage.setItem('daily-space-workspace-owner-v1',JSON.stringify({owner:user.email}));
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copied=text;}}});
    },f.user);
    await page.goto(f.base+'/planner.html');
    await page.locator('#collaboration [data-card=beta] [aria-label="Allow MCP claims"]').waitFor({state:'attached'});
    return page;
  };
  const desktop=await visit(1440);
  const sheet=desktop.locator('#project-sheet');
  assert.equal(await desktop.locator('.project-lane:visible').count(),3);
  for (const state of ['cancelled','failed']) {
    await desktop.evaluate(({state,owner})=>window.dispatchEvent(new CustomEvent('ghostly-bridge-cards',
      {detail:{owner,board:'demo',cards:[{state,card:'alpha'}]}})),{state,owner:f.owner});
    assert.equal(await desktop.locator('[data-card=alpha] [aria-label="Allow MCP claims"]').count(),1);
  }
  await desktop.click('#project-access');
  assert.equal((await sheet.boundingBox()).width,420);
  await sheet.getByText('Create key',{exact:true}).click();
  await sheet.getByText('Copy JSON',{exact:true}).click();
  const cfg=await desktop.evaluate(()=>JSON.parse(window.copied).mcpServers.ghostly_project);
  assert.equal(cfg.url,f.base+'/mcp/p/demo');
  assert.ok(cfg.headers.Authorization.startsWith('Bearer gpm_'));
  assert.ok(await desktop.evaluate(()=>!document.body.textContent.includes('gpm_')&&!JSON.stringify(localStorage).includes('gpm_')));
  await sheet.locator('select').selectOption({label:'Antigravity'});
  assert.equal(JSON.parse(await sheet.locator('pre').textContent()).mcpServers.ghostly_project.serverUrl,cfg.url);
  await desktop.keyboard.press('Escape');
  await desktop.click('[data-card=alpha] .project-title');
  await sheet.locator('textarea').fill('Inspect typography');
  await sheet.getByText('Save specification').click();
  await sheet.getByText('Save specification').waitFor({state:'hidden'});
  await desktop.keyboard.press('Escape');
  await desktop.click('[data-card=alpha] [aria-label="Allow MCP claims"]');
  await desktop.waitForSelector('[data-card=alpha] [aria-label="Make human only"]');
  const rpc=async(name,args={})=>{
    const response=await fetch(cfg.url,{method:'POST',headers:{...cfg.headers,'Content-Type':'application/json'},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})});
    const result=(await response.json()).result;
    assert.ok(result?.structuredContent,name);return result.structuredContent;
  };
  const listed=await rpc('list_project_cards');
  assert.deepEqual(listed.cards.map(c=>c.spec),['Inspect typography']);
  assert.doesNotMatch(JSON.stringify(listed),/Not shared|beta/);
  async function deliver(){
    const {claimId}=await rpc('claim_project_card',{cardId:'alpha',agentName:'Codex'});
    await rpc('report_project_card_progress',{cardId:'alpha',claimId,summary:'Reviewing'});
    await rpc('submit_project_card_delivery',{cardId:'alpha',claimId,summary:'Final proof',files:['paper.css'],tests:['Layout passed']});
  }
  await rpc('claim_project_card',{cardId:'alpha',agentName:'Codex'});
  await desktop.reload();
  await desktop.click('[data-card=alpha][data-status=running] .project-title');
  desktop.once('dialog',d=>d.accept());
  await sheet.getByText('Release claim').click();
  await desktop.waitForSelector('[data-card=alpha][data-status=queued]');
  assert.equal((await rpc('list_project_cards')).cards[0].status,'queued');
  await deliver();
  const phone=await visit(390);
  const tabs=phone.locator('.project-tabs button');
  const count=async index=>{
    await tabs.nth(index).tap();
    const n=Number((await tabs.nth(index).innerText()).split(' ').at(-1));
    assert.equal(n,await phone.locator('.project-lane.selected article:visible').count());return n;
  };
  await phone.tap('#project-access');
  const access=phone.locator('#project-sheet');
  assert.equal(await access.evaluate(d=>getComputedStyle(d).borderRadius),'0px');
  assert.ok((await access.locator('.project-close').boundingBox()).x>300);
  const revoke=await access.getByText('Revoke key').boundingBox();
  assert.ok(revoke.y>0 && revoke.y+revoke.height<844);
  await access.locator('pre').evaluate(node=>{
    node.scrollLeft=500;
    const touch=x=>new Touch({identifier:5,target:node,clientX:x,clientY:300});
    for(const [type,x] of [['touchstart',290],['touchmove',100],['touchend',60]])
      node.dispatchEvent(new TouchEvent(type,{bubbles:true,cancelable:true,changedTouches:[touch(x)],touches:type==='touchend'?[]:[touch(x)]}));
  });
  assert.equal(await phone.locator('dialog:modal').count(),1);
  await access.locator('.project-close').tap();
  assert.equal(await count(1),1);
  assert.equal(await count(2),0);
  assert.equal(await count(0),1);
  // At the narrowest width, a running Focus and a sync retry must get
  // their own space instead of overlaying the MCP and classic board controls.
  await phone.setViewportSize({width:320,height:740});
  await phone.evaluate(()=>{
    const header=document.querySelector('.planner-header');
    const status=header.querySelector('.workspace-save-status');
    status.hidden=false;status.removeAttribute('data-settled');
    status.querySelector('span').textContent='Sync paused';
    const retry=status.querySelector('button');
    retry.hidden=false;retry.textContent='Retry';
    const focus=header.querySelector('.header-focus');
    focus.hidden=false;
  });
  const issues=await phone.evaluate(()=>{
    const selectors=['#planner-board-toggle','#toggle-new-planner','#project-access','.workspace-modes','.project-view-link','.header-focus','.workspace-save-status'];
    const boxes=selectors.map(sel=>document.querySelector('.planner-header '+sel).getBoundingClientRect());
    return selectors.filter((sel,i)=>{
      const a=boxes[i];
      return a.width<1 || a.left<0 || a.right>innerWidth+1 || boxes.slice(i+1).some(b=>
        Math.min(a.right,b.right)-Math.max(a.left,b.left)>1 && Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1);
    });
  });
  assert.deepEqual(issues,[]);
  await phone.setViewportSize({width:390,height:844});
  await phone.reload();
  const panel=phone.locator('#project-sheet');
  await phone.tap('[data-status=review] .project-title');
  assert.equal((await panel.boundingBox()).width,390);
  for (const text of ['Final proof','paper.css','Layout passed','Submitted for review']) assert.ok((await panel.innerText()).includes(text));
  await panel.getByText('Return',{exact:true}).tap();
  await panel.getByText('Add feedback first.').waitFor();
  await panel.locator('input').fill('Please revise the title');
  await panel.getByText('Return',{exact:true}).tap();
  await panel.waitFor({state:'hidden'});
  assert.equal((await rpc('list_project_cards')).cards[0].feedback,'Please revise the title');
  assert.equal(await count(1),2);
  await deliver();
  await desktop.goto(f.base+'/todo.html');
  await desktop.locator('#chat-glance a[href*="lane=review"]').waitFor();
  await desktop.locator('#chat-suggestions button').last().click();
  await desktop.waitForSelector('.chat-proposal');
  await desktop.click('.chat-proposal footer button:first-child');
  assert.equal((await rpc('list_project_cards')).cards[0].status,'review');
  // Keep a stale review card open in a second tab while the owner revises it.
  await desktop.fill('.todo-agent-input','Review deliveries');
  await desktop.press('.todo-agent-input','Enter');
  await desktop.waitForSelector('.chat-proposal footer button:last-child');
  await phone.reload();
  await phone.tap('[data-status=review] .project-title');
  await panel.locator('input').fill('Please check line breaks');
  await panel.getByText('Return',{exact:true}).tap();
  await panel.waitFor({state:'hidden'});
  await deliver();
  await desktop.click('.chat-proposal footer button:last-child');
  await desktop.getByText('Could not verify this change. Check the project.').waitFor();
  assert.equal(await desktop.getByText('Ready to review',{exact:true}).count(),0);
  assert.equal((await rpc('list_project_cards')).cards[0].status,'review');
  await phone.reload();
  await phone.tap('[data-status=review] .project-title');
  let accepts=0;
  phone.on('request',r=>{if (r.url().endsWith('/mcp/p/demo/card') && r.postDataJSON()?.action==='accept') accepts++;});
  await panel.getByText('Accept & complete',{exact:true}).evaluate(btn=>{btn.click();btn.click();});
  await panel.waitFor({state:'hidden'});
  assert.equal(accepts,1);
  assert.equal(await count(2),1);
  assert.equal(await count(0),0);
  await phone.reload();
  await phone.waitForSelector('[data-card=alpha][data-status=accepted]',{state:'attached'});
  assert.equal((await rpc('list_project_cards')).cards[0].status,'accepted');
  const snapshot=await f.api('/api/user/snapshot');
  const accepted=require('../server/snapshot-values').readStore(snapshot.payload,'planner-app-v1').boards.demo.entries.find(c=>c.id==='alpha');
  assert.equal(accepted.completed,true);
  assert.equal(accepted.columnId,'done');
  // Inject two simultaneous review choices without changing the real saved queue.
  const batch=await visit(1440);
  const mock=[{id:'beta',title:'Design beta'}];
  await batch.goto(f.base+'/todo.html');
  await batch.locator('#chat-start input:enabled').waitFor();
  await batch.evaluate(()=>{
    const state=JSON.parse(localStorage.getItem('planner-app-v1'));
    state.boards.demo.entries.push({id:'extra',title:'Second proof',completed:false,columnId:'planned'});
    localStorage.setItem('planner-app-v1',JSON.stringify(state));
  });
  mock.push({id:'extra',title:'Second proof'});
  let attempts=0;
  await batch.route('**/mcp/p/demo/key?view=review',r=>r.fulfill({json:{owner:f.owner,board:'demo',cards:
    mock.map(c=>({...c,version:'mock',agentName:'Mock',delivery:{summary:'Review',files:[],tests:[]}}))}}));
  await batch.route('**/mcp/p/demo/card',r=>{attempts++;return r.fulfill({status:409,json:{}});});
  await batch.locator('#chat-suggestions button').last().click();
  const approvals=batch.locator('.chat-proposal footer button:last-child');
  await approvals.nth(1).waitFor();
  await approvals.evaluateAll(buttons=>{buttons[0].click();buttons[1].click();});
  await batch.getByText('Could not verify this change. Check the project.').waitFor();
  assert.equal(attempts,1);
  assert.equal(await approvals.count(),1);
  assert.equal(await approvals.first().isEnabled(),true);
  const pending=batch.getByText('Ready to review',{exact:true});
  assert.equal(await pending.count(),1);
  await batch.click('.chat-proposal footer button:first-child');
  assert.equal(await pending.count(),0);
  assert.equal(attempts,1);
  await batch.close();
  // A person can still finish the task on the classic board. Its old MCP
  // receipt remains private and must not look like an accepted delivery.
  await desktop.goto(f.base+'/planner.html');
  await desktop.click('[data-card=beta] [aria-label="Allow MCP claims"]');
  await desktop.waitForSelector('[data-card=beta] [aria-label="Make human only"]');
  const beta={cardId:'beta',agentName:'Codex'};
  const {claimId}=await rpc('claim_project_card',beta);
  await rpc('submit_project_card_delivery',{cardId:'beta',claimId,summary:'Previous proof',files:['old.css'],tests:['Previous test']});
  const latest=await f.api('/api/user/snapshot');
  const board=require('../server/snapshot-values').readStore(latest.payload,'planner-app-v1');
  Object.assign(board.boards.demo.entries.find(e=>e.id==='beta'),{completed:true,columnId:'done'});
  await f.api('/api/user/snapshot',{baseRevision:latest.revision,payload:{...latest.payload,'planner-app-v1':JSON.stringify(board)}},'PUT');
  assert.deepEqual((await rpc('list_project_cards')).cards.map(c=>c.id),['alpha']);
  await phone.reload();
  await phone.locator('[data-card=beta][data-status=completed]').getByText('Completed manually').waitFor({state:'attached'});
  assert.equal(await count(2),2);
  const manual=phone.locator('[data-card=beta]');
  assert.doesNotMatch(await manual.innerText(),/Accepted|files|tests|Codex|Previous/);
  assert.match(await phone.locator('[data-card=alpha]').innerText(),/Files 1 · Tests 1/);
  await manual.locator('.project-title').tap();
  await panel.getByText('Previous delivery · not accepted').waitFor();
  await panel.getByText('Previous proof').waitFor();
  assert.equal(await panel.locator('footer button, textarea').count(),0);
  // Verify the phone Home receipt against the real project endpoint.
  await panel.locator('.project-close').tap();
  await phone.goto(f.base+'/planner.html?lane=queue');
  await phone.fill('.project-entry input','Home proof');
  await phone.press('.project-entry input','Enter');
  const newCard=phone.locator('.project-tile').filter({hasText:'Home proof'});
  const cardId=await newCard.getAttribute('data-card');
  await newCard.getByRole('button',{name:'Allow MCP claims'}).tap();
  await newCard.getByRole('button',{name:'Make human only'}).waitFor();
  const saved=await f.api('/api/user/snapshot');
  assert.ok(require('../server/snapshot-values').readStore(saved.payload,'planner-app-v1').boards.demo.entries.some(e=>e.id===cardId));
  const claim=await rpc('claim_project_card',{cardId,agentName:'Codex'});
  await rpc('submit_project_card_delivery',{cardId,claimId:claim.claimId,summary:'Home preview'});
  await phone.goto(f.base+'/todo-m.html');
  await phone.locator('#chat-glance a[href*="lane=review"]').waitFor();
  await phone.locator('#chat-suggestions button').last().tap();
  await phone.getByText('Ready to review',{exact:true}).waitFor();
  assert.equal(accepts,1);
  await phone.locator('.chat-proposal footer button:last-child').evaluate(b=>{b.click();b.click();});
  await phone.getByText('Accepted · Home proof',{exact:true}).waitFor();
  assert.equal(await phone.getByText('Ready to review',{exact:true}).count(),0);
  assert.equal(accepts,2);
  assert.equal((await rpc('list_project_cards')).cards.find(c=>c.id===cardId).status,'accepted');
  assert.deepEqual(errors,[]);
});
