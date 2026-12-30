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
    const fs=require('node:fs');
    const registryDir=fs.realpathSync(fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(),'trust-ui-')));
    t.after(()=>fs.rmSync(registryDir,{recursive:true,force:true}));
    const trust=id==='a'?{owner:user.userId,registryDir}:undefined;
    const worker=await connect({url:f.base,code,trust,name:'Mac '+id,log:s=>{if(/: \d{6}$/.test(s)) digits=s.slice(-6);},
      codex:{identity:id.repeat(64),async account(){},async run(job){assert.equal(job.prompt,id+' task');return id+' result';},close(){}}});
    t.after(()=>worker.close());
    await card.locator('input').fill(digits);
    assert.equal(await card.locator('.bridge-verify button').innerText(),trust?'确认信任 30 天':'确认');
    await card.locator('.bridge-verify button').tap();
    await card.locator('textarea').waitFor();
    assert.equal(await card.locator('code').isVisible(),false);
    await worker.tick();
    if(trust){
      await card.getByText('撤销信任',{exact:true}).waitFor();
      await page.waitForFunction(()=>!document.querySelector('#ghostly-bridge .bridge-chat form button').disabled);
      const text='unsent draft';
      await card.locator('textarea').fill(text);
      // Keep the outage active until both assertions have observed it. A
      // sync update can legitimately start another status read immediately.
      let offline=true;
      await page.route('**/api/bridge/phone/state',r=>offline?r.fulfill({status:503,body:'temporary'}):r.continue());
      await page.evaluate(()=>window.dispatchEvent(new Event('online')));
      await card.getByText('正在重连…',{exact:true}).waitFor();
      assert.equal(await card.locator('.bridge-chat form button').isDisabled(),true);
      offline=false;
      await page.evaluate(()=>window.dispatchEvent(new Event('online')));
      await page.waitForFunction(()=>!document.querySelector('#ghostly-bridge .bridge-chat form button').disabled);
      assert.equal(await card.locator('textarea').inputValue(),text);
      const endpoint='**/api/bridge/phone/send';
      await page.route(endpoint,r=>r.fulfill({status:403,json:{ok:false,code:'CHAT_REQUIRED'}}),{times:1});
      await card.locator('.bridge-chat form button').tap();
      await card.getByText('请先选择原会话再继续。',{exact:true}).waitFor();
      assert.equal(await card.locator('textarea').inputValue(),text);
      await page.route(endpoint,r=>r.fulfill({status:429,json:{ok:false,code:'LIMIT'}}),{times:1});
      await card.locator('.bridge-chat form button').tap();
      await card.getByText('请先删除旧会话。',{exact:true}).waitFor();
      assert.equal(await card.locator('textarea').inputValue(),text);
    }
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
    await page.goto(f.base+(mobile?'/todo-m.html':'/todo.html')+(id==='c'?'':'?view=tasks'));
    const say=async text=>{
      await page.fill('.todo-agent-input',text);
      await page.click('.todo-agent-send');
      await page.waitForFunction(()=>!document.querySelector('.todo-agent-send').disabled);
    };
    let dropped=0,sends=0;
    if(id==='c'){
      await page.route('**/api/bridge/phone/*',r=>{
        if(r.request().url().endsWith('/send'))sends++;
        if(r.request().url().endsWith('/state')&&r.request().postDataJSON().id&&!dropped++){
          return r.abort('connectionreset');
        }
        return r.continue();
      });
    }
    const prompt='Codex 帮我整理 '+id;
    if(id==='c'){
      await page.fill('#chat-start input',prompt);
      await page.locator('#conversation-home .home-mac-destination').waitFor();
      await page.press('#chat-start input','Enter');
    }else if(mobile){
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
    if(id==='c'){
      assert.equal(sends,1);
      assert.ok(dropped>=2);
      assert.equal((await post('state')).jobs.length,1);
      assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(sessionStorage)),/private-reply|Codex 帮我整理/);
      return;
    }
    await page.route('**/api/bridge/phone/send',r=>r.fulfill({status:429,json:{ok:false,code:'LIMIT'}}),{times:1});
    await say(prompt);
    await page.getByText(/会话已满，请先在 Bridge/).waitFor();
    assert.equal((await post('state')).jobs.length,1);
    await say('明天 15:00 提醒我跑测试');
    await page.click('.home-commit');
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
  await exercise(true,'c');
  assert.deepEqual(errors,[]);
});

test('Home separates project and text chat, refuses ambiguous continuation and keeps project replies read-only in Toolbox',async t=>{
  const f=await setup();t.after(f.close);
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',
    args:process.env.CHROMIUM_NO_SANDBOX==='1'?['--no-sandbox']:[]});
  t.after(()=>browser.close());
  const post=async(op,data={})=>{
    const res=await fetch(f.base+'/api/bridge/phone/'+op,{method:'POST',body:JSON.stringify(data),
      headers:{cookie:f.cookie,origin:f.base,'content-type':'application/json','X-Dayfly-Workspace-Owner':f.owner}});
    assert.equal(res.status,200);
    return res.json();
  };
  const {code,link}=await post('pair');
  let digits;
  const seen=[];
  const worker=await connect({url:f.base,code,log:s=>{digits=s.match(/(\d{6})$/)?.[1]||digits;},
    project:{root:'/synthetic/Dayfly',fingerprint:'b'.repeat(64),parents:[],list:()=>['app.js']},
    approveProject:async owner=>owner===f.owner,
    codex:{identity:'a'.repeat(64),async account(){},async run(job,signal,step){
      seen.push(job);
      return step?JSON.stringify({action:'answer',answer:'project result '+seen.length}):'text result '+seen.length;
    },close(){}}});
  t.after(()=>worker.close());
  await post('confirm',{link,digits});
  await worker.tick();
  const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  await ctx.addCookies([{name:'daily_space_session',value:f.cookie.split('=')[1],url:f.base}]);
  await ctx.addInitScript(user=>{
    localStorage.setItem('daily-space-language-v1','zh');
    localStorage.setItem('daily-space-auth-v1',JSON.stringify(user));
    localStorage.setItem('daily-space-workspace-owner-v1',JSON.stringify({owner:user.email}));
  },f.user);
  const page=await ctx.newPage();
  page.setDefaultTimeout(9000);
  const sends=[];
  page.on('request',req=>{if(req.url().endsWith('/api/bridge/phone/send')) sends.push(req.postDataJSON());});
  await page.route('https://**/*',r=>r.abort());
  await page.route('**/api/agent/status',r=>r.fulfill({json:{configured:false}}));
  await page.goto(f.base+'/todo-m.html?view=tasks');
  await page.tap('.home-chat-open');
  async function submit(message){
    await page.fill('.todo-agent-input',message);
    await page.tap('.todo-agent-send');
  }
  async function complete(message,answer){
    await submit(message);
    await page.getByText('已排队',{exact:true}).waitFor();
    assert.equal(await worker.tick(),'done');
    await page.locator('#todo-agent-messages').getByText(answer).waitFor();
  }
  await complete('起草技术选型方案','text result 1');
  await complete('读取 app.js','project result 2');
  await submit('@codex 继续');
  await page.getByText('未发送。请先核对当前会话与项目。',{exact:true}).waitFor();
  assert.equal(sends.length,2);
  await complete('继续 Dayfly 的 Codex 任务','project result 3');
  await complete('Codex 整理会议记录','text result 4');
  assert.deepEqual(sends.map(row=>row.chat),[null,null,seen[1].chat,null]);
  assert.equal(new Set(seen.map(row=>row.chat)).size,3);
  assert.deepEqual(seen.map(row=>row.history.map(h=>h.prompt)),[[],[],['读取 app.js'],[]]);
  // A second tab on the same pairing has its own active text chat. A newer
  // job in that tab must never replace this tab's explicit continuation.
  const second=await ctx.newPage();
  second.setDefaultTimeout(9000);
  await second.route('**/*',r=>new URL(r.request().url()).origin===f.base?r.continue():r.abort());
  await second.route('**/api/agent/status',r=>r.fulfill({json:{configured:false}}));
  await second.goto(f.base+'/todo-m.html?view=tasks');
  await second.tap('.home-chat-open');
  await second.fill('.todo-agent-input','Codex 整理另一份方案');
  await second.tap('.todo-agent-send');
  await second.getByText('已排队',{exact:true}).waitFor();
  assert.equal(await worker.tick(),'done');
  await second.locator('#todo-agent-messages').getByText('text result 5').waitFor();
  assert.notEqual(seen[4].chat,seen[3].chat);
  assert.deepEqual(seen[4].history,[]);
  await complete('@codex 继续','text result 6');
  assert.equal(seen[5].chat,seen[3].chat);
  assert.deepEqual(seen[5].history.map(h=>h.prompt),['Codex 整理会议记录']);
  assert.doesNotMatch(await page.innerText('#todo-agent-messages'),/text result 5/);
  assert.doesNotMatch(await second.innerText('#todo-agent-messages'),/text result [46]/);
  await second.close();
  await page.goto(f.base+'/tools.html#ghostly-bridge');
  const card=page.locator('#ghostly-bridge');
  await card.locator('select').selectOption(seen[1].chat);
  assert.match(await card.locator('.bridge-log').innerText(),/project result 3/);
  assert.ok(await card.locator('textarea').isDisabled());
  assert.ok(await card.locator('.bridge-chat form button').isDisabled());
  await card.locator('select').selectOption(seen[0].chat);
  assert.ok(await card.locator('textarea').isEnabled());
  assert.ok(await card.locator('.bridge-chat form button').isEnabled());
});
