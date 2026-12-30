const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { fixture } = require('./groq-fixture');

test('router V1 isolates device capture and scopes cloud analysis at both network boundaries', {timeout:60000}, async t=>{
  const fx=await fixture(t,{groq:true});
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium',
    args:process.env.CHROMIUM_NO_SANDBOX==='1'?['--no-sandbox']:[]});
  t.after(()=>browser.close());
  async function workspace(device,account,path='/todo-m.html?view=tasks') {
    const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
    page.setDefaultTimeout(6000);
    await page.clock.setFixedTime(new Date(2026,11,16,11,12,56));
    const errors=[], requests=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',req=>requests.push(req));
    await page.route('**/*',route=>new URL(route.request().url()).origin===fx.base?route.continue():route.abort());
    if (account) {
      await page.context().addCookies([{name:'daily_space_session',value:fx.cookie(account).split('=')[1],url:fx.base}]);
      await page.addInitScript(email=>{
        localStorage.setItem('daily-space-auth-v1',JSON.stringify({email,userId:email,provider:'Google',label:'Router fixture'}));
        localStorage.setItem('daily-space-workspace-owner-v1',JSON.stringify({owner:email}));
        localStorage.setItem('daily-space-language-v1','zh');
        sessionStorage.setItem('router-seeded','yes');
      },account);
    }
    await page.addInitScript(local=>{
      const prefix=local?'dayfly-device-store-v1:':'';
      if (local) sessionStorage.setItem('dayfly-workspace-mode-v1','device');
      sessionStorage.setItem(prefix+'daily-space-guest-save-dismissed-v1','1');
      if (sessionStorage.getItem('router-seeded')) return;
      sessionStorage.setItem('router-seeded','yes');
      localStorage.setItem(prefix+'daily-space-language-v1','zh');
      localStorage.setItem(prefix+'calendar-app-v1',JSON.stringify({reminders:[
        {id:'old',date:'2026-12-15',text:'PREVIOUS_PRIVATE'},
        {id:'now',date:'2026-12-16',text:'TODAY_ONLY',startTime:'09:00'},
        {id:'later',date:'2026-12-18',text:'FUTURE_PRIVATE'},
      ]}));
      localStorage.setItem(prefix+'todo-app-v2',JSON.stringify({categories:[],todos:[{id:'other',text:'UNRELATED_TASK'}]}));
      localStorage.setItem(prefix+'planner-app-v1',JSON.stringify({selectedPlannerId:'alpha',
        planners:[{id:'alpha',name:'Current'},{id:'beta',name:'Other'}],
        boards:{alpha:{entries:[{id:'A_RECORD',title:'Same name'}]},beta:{entries:[{id:'B_PRIVATE',title:'Same name'}]}}}));
    },device);
    await page.goto(fx.base+path);
    if (account) {
      await page.waitForLoadState('networkidle');
      await page.waitForFunction(email=>window.DailySpaceView.owner()===email && window.DailySpaceWorkbenchPreferences.ready(),account);
    }
    await page.tap(path==='/todo-m.html'?'.home-chat-open':'[data-workspace-agent]');
    if (device) await page.getByRole('button',{name:'开启 Groq'}).waitFor();
    else if (account) await page.locator('.todo-agent-input').waitFor();
    else await page.getByText('Groq · 待验证').waitFor();
    await page.waitForLoadState('networkidle');
    requests.length=0;
    const events=()=>page.evaluate(()=>window.GhostlyRouter.evidence());
    const send=async text=>{
      const n=(await events()).length;
      await page.fill('.todo-agent-input',text);
      await page.tap('.todo-agent-send');
      await page.waitForFunction(size=>window.GhostlyRouter.evidence().length>size && !document.querySelector('.todo-agent-send').disabled,n);
      const row=(await events()).at(-1);
      assert.ok(row.requestId);
      return row;
    };
    return {page,send,events,requests,errors};
  }

  await t.test('device only, no network including unavailable local model, draft edit/cancel/confirm/undo',async t=>{
    const {page,send,events,requests,errors}=await workspace(true);
    const snapshot=()=>page.evaluate(()=>['calendar-app-v1','todo-app-v2'].map(key=>JSON.parse(localStorage.getItem(key))));
    const initial=await snapshot();
    const answer=()=>page.locator('.todo-agent-msg-assistant').last().innerText();
    const today=await send('今天有什么安排');
    assert.equal(today.route,'local_rule');
    assert.deepEqual(today.allowedSources,['calendar']);
    assert.equal(today.tokens,0);
    assert.match(await answer(),/09:00 TODAY_ONLY/);
    assert.doesNotMatch(await answer(),/PREVIOUS_PRIVATE|FUTURE_PRIVATE|UNRELATED_TASK/);
    for (const command of ['请帮我构思一段文字','不要帮我创建任务','删除这些任务']) {
      assert.equal((await send(command)).route,'clarify');
    }
    await page.evaluate(()=>{
      window.GhostlyLocalModel={onDevice:true,async classify(input){
        window.testInput=input;
        throw Error('test unavailable');
      }};
    });
    const unavailable=await send('请帮我构思一段文字');
    assert.equal(unavailable.route,'local_llm');
    assert.equal(unavailable.result,'unavailable');
    assert.deepEqual(unavailable.calls,['local_llm']);
    assert.match(await answer(),/本地模型不可用/);
    assert.deepEqual(await page.evaluate(()=>Object.keys(window.testInput).sort()),['candidates','message']);
    await page.evaluate(()=>{delete window.GhostlyLocalModel;});
    const draft=async()=>{
      const created=await send('明天下午三点提醒我复习');
      assert.equal(created.result,'draft');
      assert.equal(created.requiresConfirmation,true);
      assert.match(await page.innerText('.home-entry'),/15:00/);
      const changed=await send('改到五点');
      assert.equal(changed.result,'edited');
      assert.notEqual(created.requestId,changed.requestId);
      assert.match(await page.innerText('.home-entry'),/17:00/);
      assert.deepEqual(await snapshot(),initial);
      return created.requestId;
    };
    const cancelled=await draft();
    await page.locator('.home-plan').getByRole('button',{name:'取消',exact:true}).tap();
    assert.ok((await events()).some(row=>row.requestId===cancelled && row.result==='cancelled'));
    assert.deepEqual(await snapshot(),initial);
    const confirmed=await draft();
    assert.notEqual(cancelled,confirmed);
    await page.locator('.home-commit').evaluate(b=>{b.click();b.click();});
    await page.waitForSelector('.home-undo');
    const [calendar,tasks]=await snapshot();
    assert.deepEqual(calendar.reminders.filter(r=>r.text==='复习').map(r=>[r.date,r.startTime]),[['2026-12-17','17:00']]);
    assert.equal(tasks.todos.filter(r=>r.text==='复习').length,1);
    await page.tap('.home-undo');
    const trace=await events();
    assert.equal(trace.filter(row=>row.calls.includes('write')).length,1);
    assert.deepEqual(trace.filter(row=>row.requestId===confirmed).map(row=>row.result),['draft','applied','undone']);
    assert.doesNotMatch(JSON.stringify(trace),/PRIVATE|TODAY_ONLY|复习|UNRELATED_TASK/);
    assert.deepEqual(requests.map(r=>r.url()),[]);
    assert.equal(fx.callCount(),0);
    t.diagnostic(JSON.stringify({networkRequests:requests.length,modelRequests:fx.callCount(),trace}));
    await page.reload();
    await page.getByRole('button',{name:'开启 Groq'}).waitFor();
    const [restored,remaining]=await snapshot();
    assert.deepEqual(restored.reminders,initial[0].reminders);
    assert.equal(remaining.todos.some(r=>r.text==='复习'),false);
    assert.deepEqual(errors,[]);
    await page.close();
  });

  await t.test('cloud input-only classification and same-name board isolation on both POSTs',async t=>{
    const {page,send,requests,errors}=await workspace(false);
    const post=()=>requests.filter(r=>new URL(r.url()).pathname==='/api/agent' && r.method()==='POST').at(-1).postDataJSON();
    const read=await send('分析目前项目的优先级');
    assert.equal(read.route,'cloud_llm');
    assert.equal(read.requestId,post().requestId);
    assert.equal(read.intent.access,'read');
    assert.deepEqual(read.allowedSources,['planner']);
    assert.deepEqual(read.attempts[0].sources,['planner']);
    for(const body of [post(),fx.lastGroqPrompt()]){
      assert.match(JSON.stringify(body),/A_RECORD/);
      assert.doesNotMatch(JSON.stringify(body),/B_PRIVATE|beta|UNRELATED_TASK|TODAY_ONLY/);
    }
    const unknown=await send('讲个笑话');
    assert.equal(unknown.route,'cloud_llm');
    assert.equal(unknown.requestId,post().requestId);
    assert.equal(await page.locator('.home-commit').count(),0);
    assert.deepEqual(unknown.allowedSources,[]);
    assert.deepEqual(post().context,{});
    assert.deepEqual(post().conversation,[]);
    assert.deepEqual(fx.lastGroqPrompt().context,{});
    assert.deepEqual(fx.lastGroqPrompt().previousTurns,[]);
    assert.equal(fx.callCount(),2);
    assert.deepEqual(errors,[]);
    t.diagnostic(JSON.stringify({modelRequests:fx.callCount(),read,unknown}));
    await page.close();
  });

  await t.test('restrictions after the action prevent quick writes in both workspaces',async()=>{
    for (const device of [true,false]) {
      const {page,send,requests,errors}=await workspace(device);
      const snapshot=()=>page.evaluate(()=>['todo-app-v2','calendar-app-v1','dayfly-notes-v1','tally-book-v1']
        .map(key=>localStorage.getItem(key)));
      const initial=await snapshot();
      for (const text of ['添加待办 买牛奶（别保存）','添加待办 买牛奶（仅预览）','仅预览 添加待办 买牛奶']) {
        const row=await send(text);
        assert.equal(row.route,'clarify');
        assert.deepEqual(row.calls,[]);
        assert.deepEqual(await snapshot(),initial);
      }
      const draft=await send('记一下周末去看展（仅预览）');
      assert.equal(draft.result,'draft');
      assert.equal(draft.requiresConfirmation,true);
      assert.match(await page.innerText('.home-entry'),/周末去看展/);
      assert.doesNotMatch(await page.innerText('.home-entry'),/仅预览/);
      assert.deepEqual(await snapshot(),initial);
      await page.locator('.home-plan').getByRole('button',{name:'取消',exact:true}).tap();
      assert.deepEqual(await snapshot(),initial);
      const amounts=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('tally-book-v1')).records.map(r=>r.amount));
      // Use the workspace default currency so no foreign-rate draft is required.
      assert.equal((await send('记账 38')).result,'applied');
      assert.deepEqual(await amounts(),[38]);
      await send('撤销');
      assert.deepEqual(await amounts(),[]);
      assert.match(await page.locator('.todo-agent-msg-assistant').last().innerText(),/已撤销/);
      assert.deepEqual(requests.filter(r=>r.method()==='POST').map(r=>r.url()),[]);
      if (device) {
        page.once('dialog',d=>d.accept());
        await page.click('.agent-service-link');
        await page.getByRole('button',{name:'关闭 Groq'}).waitFor();
        requests.length=0;
        for (const text of ['Codex 更新 demo.js','/mcp lookup test']) {
          assert.equal((await send(text)).route,'clarify');
        }
        assert.deepEqual(requests.map(r=>r.url()),[]);
      }
      assert.deepEqual(errors,[]);
      await page.close();
    }
  });

  await t.test('a local answer closes the cloud history even if not cached',async()=>{
    const {page,send,requests,errors}=await workspace(false);
    await page.route('**/api/agent',r=>r.fulfill({json:{reply:'SYNTHETIC_OLD_REPLY',actions:[]}}));
    assert.equal((await send('分析我的任务优先级')).route,'cloud_llm');
    assert.match(await page.innerText('.todo-agent-msg-assistant'),/SYNTHETIC_OLD_REPLY/);
    assert.equal((await send('今天有什么安排')).route,'local_rule');
    await send('那明天呢');
    const posts=requests.filter(r=>new URL(r.url()).pathname==='/api/agent' && r.method()==='POST');
    assert.equal(posts.length,2);
    assert.deepEqual(posts[1].postDataJSON().conversation,[]);
    assert.doesNotMatch(posts[1].postData(),/SYNTHETIC_OLD_REPLY|UNRELATED_TASK|TODAY_ONLY/);
    assert.deepEqual(errors,[]);
    await page.close();
  });

  await t.test('MCP checks the signed-in owner and discards a pending reply on account change',async()=>{
    const a='a@example.test',b='b@example.test';
    for (const account of [undefined,b,a]) {
      const {page,send,errors}=await workspace(false,account,account===b?'/calendar.html':'/todo-m.html?view=tasks');
      if (account===b) {
        const total=await send('今天花了多少钱');
        assert.equal(total.result,'answered');
        assert.deepEqual(total.calls,['local_rule']);
        assert.match(await page.innerText('.todo-agent-msg-assistant'),/个人支出/);
      }
      await page.evaluate(owner=>{
        window.syntheticCalls=[];
        window.GhostlyReadTools=new Map([['lookup',{owner,authorized:true,readOnly:true,async call(args){
          window.syntheticCalls.push(args);
          if (args.query==='pending') await new Promise(resolve=>{window.releaseSynthetic=resolve;});
          return 'A_ONLY_SECRET';
        }}]]);
      },a);
      const row=await send('/mcp lookup ping');
      assert.equal(row.route,account===a?'mcp_tool':'clarify');
      assert.deepEqual(await page.evaluate(()=>window.syntheticCalls),account===a?[{query:'ping'}]:[]);
      if (account===a) {
        assert.match(await page.innerText('.todo-agent-msg-assistant'),/A_ONLY_SECRET/);
        await page.fill('.todo-agent-input','/mcp lookup pending');
        await page.tap('.todo-agent-send');
        await page.waitForFunction(()=>!!window.releaseSynthetic);
        await page.evaluate(email=>{
          localStorage.setItem('daily-space-auth-v1',JSON.stringify({email,userId:email,provider:'Google',label:'Switched fixture'}));
          window.dispatchEvent(new CustomEvent('daily-space-auth-updated'));
          window.releaseSynthetic();
        },b);
        await page.waitForFunction(()=>!document.body.textContent.includes('A_ONLY_SECRET'));
        assert.doesNotMatch(await page.textContent('body'),/A_ONLY_SECRET/);
      }
      assert.deepEqual(errors,[]);
      await page.close();
    }
  });
});
