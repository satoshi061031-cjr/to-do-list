const test=require('node:test');
const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {connect}=require('../scripts/ghostly-bridge');
const {setup}=require('./day-plan-fixture');

test('Two signed mobile workspaces bind separate Macs and do not mix messages or results',async t=>{
  const f=await setup();t.after(f.close);
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',
    args:process.env.CHROMIUM_NO_SANDBOX==='1'?['--no-sandbox']:[]});
  t.after(()=>browser.close());
  const errors=[];
  async function open(id){
    const user=id==='a'?f.user:{...f.user,email:'second@example.test',userId:'second@example.test'};
    const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
    await ctx.addCookies([{name:'daily_space_session',value:f.cookieFor(user).split('=')[1],url:f.base}]);
    await ctx.addInitScript(user=>{
      localStorage.setItem('daily-space-language-v1','zh');
      localStorage.setItem('daily-space-auth-v1',JSON.stringify(user));
      localStorage.setItem('daily-space-workspace-owner-v1',JSON.stringify({owner:user.email}));
    },user);
    const page=await ctx.newPage();
    page.setDefaultTimeout(8500);
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('https://**/*',r=>r.abort());
    await page.goto(f.base+'/tools.html#ghostly-bridge');
    const card=page.locator('#ghostly-bridge');
    await card.locator('[data-pair]').waitFor();
    assert.equal(await card.locator('textarea').isVisible(),false);
    await card.locator('[data-pair]').tap();
    await card.locator('output').waitFor();
    const code=await card.locator('output').innerText();
    let digits;
    const worker=await connect({url:f.base,code,name:'Mac '+id,log:s=>{if(/: \d{6}$/.test(s)) digits=s.slice(-6);},
      codex:{identity:id.repeat(64),async account(){},async run(job){assert.equal(job.prompt,id+' task');return id+' result';},close(){}}});
    t.after(()=>worker.close());
    await card.locator('input').fill(digits);
    await card.locator('.bridge-verify button').tap();
    await card.locator('textarea').waitFor();
    assert.equal(await card.locator('code').isVisible(),false);
    await worker.tick();
    await card.locator('textarea').fill(id+' task');
    await card.locator('.bridge-chat form button').tap();
    await card.getByText('已排队',{exact:true}).waitFor();
    assert.equal(await worker.tick(),'done');
    await card.getByText(id+' result',{exact:true}).waitFor();
    return {card,page};
  }
  const [a,b]=await Promise.all([open('a'),open('b')]);
  for(const [ctx,other] of [[a,'b'],[b,'a']]){
    assert.doesNotMatch(await ctx.card.innerText(),new RegExp(other+' (task|result)'));
    await ctx.page.evaluate(()=>{
      document.documentElement.dataset.workspaceLocked='true';
      document.documentElement.dataset.workspaceReady='false';
      window.dispatchEvent(new CustomEvent('daily-space-user-sync-updated'));
    });
    assert.equal(await ctx.card.locator('.bridge-log').textContent(),'');
    assert.equal(await ctx.card.locator('textarea').isVisible(),false);
  }
  assert.deepEqual(errors,[]);
});

test('Home routes personal commands and Mac tasks separately on desktop and phone, removes stale results on lock',async t=>{
  const f=await setup();t.after(f.close);
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',
    args:process.env.CHROMIUM_NO_SANDBOX==='1'?['--no-sandbox']:[]});
  t.after(()=>browser.close());
  const errors=[];
  async function exercise(mobile,id){
    const owner=id+'@example.test', user={...f.user,email:owner,userId:owner};
    const cookie=f.cookieFor(user);
    const post=async(op,data={})=>{
      const res=await fetch(f.base+'/api/bridge/phone/'+op,{method:'POST',body:JSON.stringify(data),
        headers:{cookie,origin:f.base,'content-type':'application/json','X-Dayfly-Workspace-Owner':owner}});
      assert.equal(res.status,200);
      return res.json();
    };
    const {code,link}=await post('pair');
    let digits;
    const worker=await connect({url:f.base,code,log:s=>{digits=s.match(/(\d{6})$/)?.[1]||digits;},
      codex:{identity:id.repeat(64),async account(){},async run(job){
        assert.equal(job.prompt,'Codex 帮我整理 '+id);
        assert.deepEqual(job.history,[]);
        return id+'-private-reply';
      },close(){}}});
    t.after(()=>worker.close());
    await post('confirm',{link,digits});
    await worker.tick();
    const ctx=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:900},
      isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'});
    await ctx.addCookies([{name:'daily_space_session',value:cookie.split('=')[1],url:f.base}]);
    await ctx.addInitScript(user=>{
      localStorage.setItem('daily-space-language-v1','zh');
      localStorage.setItem('daily-space-auth-v1',JSON.stringify(user));
      localStorage.setItem('daily-space-workspace-owner-v1',JSON.stringify({owner:user.email}));
    },user);
    const page=await ctx.newPage();
    page.setDefaultTimeout(9000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('https://**/*',r=>r.abort());
    await page.route('**/api/agent/status',r=>r.fulfill({json:{configured:false}}));
    await page.route('**/api/agent',r=>{errors.push('unexpected provider fallback');return r.abort();});
    await page.goto(f.base+(mobile?'/todo-m.html':'/todo.html'));
    const say=async text=>{
      await page.fill('.todo-agent-input',text);
      await page.click('.todo-agent-send');
      await page.waitForFunction(()=>!document.querySelector('.todo-agent-send').disabled);
    };
    const prompt='Codex 帮我整理 '+id;
    if(mobile){
      await page.tap('.home-chat-open');
      await page.fill('.todo-agent-input',prompt);
      await page.locator('.home-mac-destination').waitFor();
      assert.equal(await page.locator('#todo-agent-panel .agent-connection').isVisible(),false);
      await page.tap('.todo-agent-send');
    }else{
      await page.fill('#todo-input',prompt);
      await page.locator('#add-form .home-mac-destination').waitFor();
      await page.press('#todo-input','Enter');
    }
    await page.getByText('已排队',{exact:true}).waitFor();
    assert.equal(await worker.tick(),'done');
    await page.getByText(id+'-private-reply',{exact:true}).waitFor();
    const text=await page.locator('#todo-agent-messages').innerText();
    assert.doesNotMatch(text,new RegExp((id==='a'?'b':'a')+'-private-reply'));
    assert.equal(await page.locator('[data-mac-turn] strong').evaluate(el=>el.getBoundingClientRect().bottom<=el.nextElementSibling.getBoundingClientRect().top),true);
    await say('明天 15:00 提醒我跑测试');
    await page.locator('.home-undo').waitFor();
    await page.click('.home-undo');
    await say('午饭花了 38');
    await page.locator('.home-undo').waitFor();
    await page.click('.home-undo');
    await say('添加 今天买牛奶');
    await page.getByText(/已在本机添加/).waitFor();
    await say('直接 push 到 main');
    await page.getByText(/未推送、未部署/).waitFor();
    await say('修改 add.js');
    await page.getByText(/仅文字连接/).waitFor();
    assert.equal((await post('state')).jobs.length,1);
    assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(sessionStorage)),/private-reply|Codex 帮我整理/);
    await page.evaluate(()=>{
      document.documentElement.dataset.workspaceLocked='true';
      document.documentElement.dataset.workspaceReady='false';
      window.dispatchEvent(new CustomEvent('daily-space-user-sync-updated'));
    });
    assert.equal(await page.locator('[data-mac-turn]').count(),0);
    assert.equal(await page.inputValue('.todo-agent-input'),'');
  }
  await Promise.all([exercise(true,'a'),exercise(false,'b')]);
  assert.deepEqual(errors,[]);
});
