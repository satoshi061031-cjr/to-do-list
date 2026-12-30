const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { fixture } = require('./groq-fixture');

for (const device of [true,false]) test('Local first, Groq for ambiguous input · '+(device?'device consent and revocation':'cloud default'), async t => {
  const fx=await fixture(t,{groq:true});
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',
    args:process.env.CHROMIUM_NO_SANDBOX==='1'?['--no-sandbox']:[]});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:device?{width:390,height:844}:{width:1440,height:900},
    isMobile:device,hasTouch:true,serviceWorkers:'block'});
  page.setDefaultTimeout(6000);
  await page.clock.setFixedTime(new Date(2026,11,16,11,12,56));
  const requests=[], errors=[];
  if(device) await page.context().addCookies([{name:'daily_space_session',value:fx.cookie('alice@example.test').split('=')[1],url:fx.base}]);
  await page.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin!==fx.base) return route.abort();
    if(url.pathname.startsWith('/api/agent')) requests.push(req);
    return route.continue();
  });
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(local=>{
    const prefix=local?'dayfly-device-store-v1:':'';
    if(local)sessionStorage.setItem('dayfly-workspace-mode-v1','device');
    sessionStorage.setItem(prefix+'daily-space-guest-save-dismissed-v1','1');
    localStorage.setItem(prefix+'daily-space-language-v1','zh');
    localStorage.setItem(prefix+'tally-book-v1',JSON.stringify({baseCurrency:'CNY',records:[]}));
    localStorage.setItem(prefix+'todo-app-v2',JSON.stringify({categories:[],todos:[{id:'secret',text:'private item'}]}));
  },device);
  if (device) {
    await page.goto(fx.base+'/todo-m.html');
    await page.fill('#chat-start input','今天有什么安排');
    await page.tap('#chat-start button');
    const consent=page.getByRole('button',{name:'开启 Groq'});
    await consent.waitFor();
    assert.ok((await consent.boundingBox()).height>=44);
    page.once('dialog',d=>d.dismiss());
    await consent.click();
    assert.equal(requests.length,0);
    assert.equal(fx.callCount(),0);
  }
  await page.goto(fx.base+(device?'/todo-m.html?view=tasks':'/todo.html?view=tasks'));
  const open=()=>page.locator(device?'.home-chat-open':'[data-workspace-agent]').first().click();
  await open();
  const button=page.locator('.agent-service-link');
  const records=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('tally-book-v1')).records);
  const send=async text=>{
    await page.fill('.todo-agent-input',text);
    await page.click('.todo-agent-send');
    await page.waitForFunction(()=>!document.querySelector('.todo-agent-send').disabled);
  };
  if(device){
    await page.getByRole('button',{name:'开启 Groq'}).waitFor();
    page.once('dialog',d=>d.dismiss());
    await button.click();
    await send('记账 17 元');
    assert.equal((await records())[0].amount,17);
    await page.click('.home-undo');
    assert.equal(requests.length,0);
    page.once('dialog',d=>d.accept());
    await button.click();
    await page.getByRole('button',{name:'关闭 Groq'}).waitFor();
    assert.equal(await page.evaluate(async()=> (await fetch('/api/user/snapshot')).status),403);
  } else await page.getByText('Groq · 待验证').waitFor();
  await send('昨天记一笔116cny，分类餐饮');
  assert.equal(fx.callCount(),0);
  const first=await records();
  assert.deepEqual(first.map(r=>[r.amount,r.category]),[[116,'餐饮']]);
  await send('金额改为126');
  assert.equal(fx.callCount(),0);
  assert.equal((await records())[0].id,first[0].id);
  await page.click('.home-undo');
  await page.click('.home-undo');
  const meals=()=>page.evaluate(()=>[...(JSON.parse(localStorage.getItem('calendar-app-v1'))?.reminders || [])]
    .filter(row=>row.text.includes('square')).map(row=>[row.date,row.startTime,row.text]));
  await send('午饭花了 38 元');
  assert.equal((await records())[0].amount,38);
  await page.click('.home-undo');
  await send('刚在 FamilyMart 买水花了 RM 7.40');
  assert.match(await page.innerText('.home-entry'), /MYR 7\.40/);
  assert.equal(fx.callCount(),0);
  await page.click('.home-commit');
  assert.deepEqual(await records(),[]);
  assert.match(await page.innerText('.home-feedback'), /换算汇率/);
  // Validation opens the editor. Cancel editing, then discard the draft.
  await page.locator('.home-plan').getByRole('button',{name:'取消',exact:true}).click();
  await page.locator('.home-plan').getByRole('button',{name:'取消',exact:true}).click();
  await send('中午12点在square吃饭');
  assert.deepEqual(await meals(),[['2026-12-16','12:00','在square吃饭']]);
  for (const phrase of ['不要改到下午一点','改到25点半','改到12:67']) {
    await send(phrase);
    assert.deepEqual(await meals(),[['2026-12-16','12:00','在square吃饭']]);
    assert.equal(await page.locator('.home-commit').count(),0);
  }
  await send('改到下午一点');
  assert.deepEqual(await meals(),[['2026-12-16','13:00','在square吃饭']]);
  await page.click('.home-undo');
  assert.deepEqual(await meals(),[['2026-12-16','12:00','在square吃饭']]);
  await page.click('.home-undo');
  assert.deepEqual(await meals(),[]);
  await send('添加待办 明天买牛奶');
  assert.ok(await page.evaluate(()=>JSON.parse(localStorage.getItem('todo-app-v2')).todos
    .some(task=>task.text==='买牛奶' && task.dueDate==='2026-12-17')));
  await send('添加待办 后天下午3点买水果 #生活 !!');
  const fruit = await page.evaluate(()=>JSON.parse(localStorage.getItem('todo-app-v2')).todos.find(task=>task.text==='买水果'));
  assert.equal(fruit?.dueDate,'2026-12-18');
  assert.equal(fruit.dueTime,'15:00');
  assert.deepEqual(fruit.tags,['生活']);
  assert.equal(fruit.priority,'high');
  assert.match(await page.innerText('#todo-agent-messages'),/2026-12-18 · 15:00/);
  assert.equal(fx.callCount(),0);
  await send('午饭那一顿，三十五，帮我登记一下');
  await page.waitForSelector('.home-commit');
  assert.equal(fx.callCount(),1);
  if (!device) {
    const sent = requests.find(req => req.method() === 'POST').postDataJSON();
    assert.deepEqual(sent.context,{});
    assert.deepEqual(sent.conversation,[]);
  }
  assert.deepEqual(await records(),[]);
  await page.click('.home-commit');
  assert.deepEqual((await records()).map(r=>r.amount),[35]);
  await page.click('.home-undo');
  await send('记账 88 元');
  assert.equal(fx.callCount(),1);
  assert.deepEqual((await records()).map(r=>r.amount),[88]);
  await send('记账 88 元');
  assert.equal(fx.callCount(),1);
  assert.equal((await records()).length,1);
  await page.locator('.home-plan').getByRole('button',{name:'取消',exact:true}).click();
  await page.click('.home-undo');
  assert.deepEqual(await records(),[]);
  if(device){
    for(const req of requests){
      assert.equal(new URL(req.url()).pathname,'/api/agent/device');
      assert.deepEqual(Object.keys(req.postDataJSON()).sort(),['message','today']);
      assert.equal(await req.headerValue('cookie'),null);
      assert.equal(await req.headerValue('authorization'),null);
      assert.doesNotMatch(req.postData(),/private item/);
    }
    await page.fill('.todo-agent-input','wait here');
    await page.click('.todo-agent-send');
    for(let i=0;i<100 && fx.callCount()<2;i++) await new Promise(resolve=>setTimeout(resolve,20));
    assert.equal(fx.callCount(),2);
    await button.click();
    fx.resume();
    await page.getByRole('button',{name:'开启 Groq'}).waitFor();
    assert.equal(await page.inputValue('.todo-agent-input'),'wait here');
    await send('记账 54rmb');
    assert.equal(fx.callCount(),2);
    assert.deepEqual((await records()).map(r=>r.amount),[54]);
    assert.equal(await page.locator('.home-commit').count(),0);
  }
  const clear = page.getByRole('button',{name:'清空对话',exact:true});
  assert.equal(await clear.locator('svg[aria-hidden=true]').count(),1);
  const box = await clear.boundingBox();
  assert.ok(box.width>=44 && box.height>=44);
  await clear.click();
  assert.equal(await page.locator('#todo-agent-messages > *').count(),0);
  assert.equal(await clear.isVisible(),false);
  if (device) {
    page.once('dialog',d=>d.accept());
    await button.click();
    await page.evaluate(()=>window.dispatchEvent(new Event('dayfly-device-account-changed')));
    await page.waitForSelector('#todo-agent-overlay',{state:'hidden'});
    assert.equal(await page.evaluate(()=>window.DayflyWorkspace.deviceAgent.enabled),false);
  }
  assert.deepEqual(errors,[]);
});

test('Home scopes requests before POST, preserves retries and never executes a failed request', async t => {
  const fx = await fixture(t,{groq:true});
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium',
    args:process.env.CHROMIUM_NO_SANDBOX==='1'?['--no-sandbox']:[]});
  t.after(()=>browser.close());
  const page = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  page.setDefaultTimeout(6000);
  await page.clock.setFixedTime(new Date(2026,11,16,17,30,0));
  const posts = [];
  await page.route('**/*', route=>{
    const url = new URL(route.request().url());
    if (url.origin !== fx.base) return route.abort();
    if (url.pathname !== '/api/agent') return route.continue();
    posts.push(route.request().postDataJSON());
    const status = posts.length === 5 ? 429 : posts.length === 6 ? 502 : 413;
    return route.fulfill({status,json:{code:status===413 ? 'AGENT_TOO_LARGE' : status===429 ? 'AGENT_RATE_LIMITED' : 'AGENT_UPSTREAM'}});
  });
  await page.addInitScript(()=>{
    sessionStorage.setItem('daily-space-guest-save-dismissed-v1','1');
    localStorage.setItem('daily-space-language-v1','zh');
    localStorage.setItem('calendar-app-v1',JSON.stringify({reminders:[
      {id:'keep',text:'Existing',date:'2026-12-16',startTime:'08:00',attachments:['hidden']},
      {id:'other',text:'hidden',date:'2026-12-18',startTime:'08:00'},
    ]}));
    localStorage.setItem('tally-book-v1',JSON.stringify({baseCurrency:'CNY',records:[{id:'hidden',date:'2026-12-16',amount:2}]}));
  });
  await page.goto(fx.base+'/todo-m.html?view=tasks');
  await page.tap('.home-chat-open');
  await page.getByText('Groq · 待验证').waitFor();
  const send = async text => {
    await page.fill('.todo-agent-input',text);
    await page.tap('.todo-agent-send');
    await page.waitForFunction(()=>!document.querySelector('.todo-agent-send').disabled);
  };
  const read = ()=>page.evaluate(()=>['calendar-app-v1','todo-app-v2','tally-book-v1'].map(key=>localStorage.getItem(key)));
  const baseline = await read();
  await send('中午12点在square吃饭');
  assert.equal(posts.length,0);
  assert.deepEqual(await read(),baseline);
  await page.locator('.home-plan').getByRole('button',{name:'取消',exact:true}).tap();
  for (const [message,reply] of [
    ['中午12点不要在square吃饭', /未执行任何修改/],
    ['明天请勿提醒我开会', /未执行任何修改/],
    ['取消昨天116元的记账', /未执行修改/],
    ['撤销昨天116元的记账', /未执行修改/],
    ['明天负一点提醒我开会', /时间无效/],
    ['明天13:-20提醒我买菜', /时间无效/],
    ['明天下午0点提醒我开会', /时间无效/],
    ['不要记账，午饭花了38元', /未执行任何修改/],
    ['午饭不是38元，帮我记账', /未执行任何修改/],
    ['中午25点在square吃饭', /时间无效/],
    ['明天25点半提醒我开会', /时间无效/],
    ['添加待办 明天13:60买菜', /时间无效/],
    ['下周交作业，具体时间还没定', /补充具体日期和时间/],
    ['昨天花了多少钱？', /2026-12-15.*个人支出.*0\.00/],
    ['今天花了多少', /2026-12-16.*个人支出.*2\.00/],
  ]) {
    await send(message);
    assert.match(await page.locator('.todo-agent-msg-assistant').last().innerText(),reply);
    assert.equal(await page.locator('.home-entry,.home-commit').count(),0);
    assert.deepEqual(await read(),baseline);
    assert.equal(posts.length,0);
  }
  for (const message of ['中午12点在square吃饭吗？','下周有什么事？','今天的待办呢？','请分析今天日历的冲突']) {
    await send(message);
    assert.equal(posts.at(-1).message,message);
    assert.equal(await page.inputValue('.todo-agent-input'),message);
    assert.match(await page.innerText('#todo-agent-messages'),/缩小范围/);
    assert.deepEqual(await read(),baseline);
  }
  assert.equal(posts.length,4);
  assert.deepEqual(posts[0].context,{});
  assert.deepEqual(posts[3].context.references,['reminder:keep']);
  assert.doesNotMatch(JSON.stringify(posts[3]),/hidden|tally|teamwork|planner|attachments|linkedTodoId/);
  for (const message of ['添加待办 每天背单词','添加待办 每周五买菜']) {
    await send(message);
    assert.equal(posts.at(-1).message,message);
    assert.equal(await page.inputValue('.todo-agent-input'),message);
    assert.deepEqual(await read(),baseline,'a failed model call cannot silently create a one-time task');
  }
  assert.equal(posts.length,6);
  assert.equal(fx.callCount(),0);
});

test('desktop command bar blocks unsafe fallthrough and checks Groq candidates before confirmation',async t=>{
  const fx=await fixture(t,{groq:true});
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',
    args:process.env.CHROMIUM_NO_SANDBOX==='1'?['--no-sandbox']:[]});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1440,height:900},serviceWorkers:'block',timezoneId:'Asia/Kuala_Lumpur'});
  page.setDefaultTimeout(6000);
  await page.clock.setFixedTime(new Date('2026-12-16T11:12:56+08:00'));
  const posts=[];
  await page.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url());
    if (url.origin!==fx.base) return route.abort();
    if (url.pathname==='/api/agent') {
      const data=req.postDataJSON();
      posts.push(data);
      if (data.message.includes('日程')) return route.fulfill({json:{reply:'已创建',actions:[{type:'todo_add',text:'unexpected'}]}});
      if (data.message.includes('无效模型')) return route.fulfill({json:{reply:'已创建',actions:[{type:'todo_add',text:'unexpected',dueTime:'25:30'}]}});
      if (data.message.startsWith('删掉')) return route.fulfill({json:{reply:'已记账',actions:[{type:'tally_add_expense',amount:116,currency:'CNY',category:'餐饮',date:'2026-12-15'}]}});
    }
    return route.continue();
  });
  await page.addInitScript(()=>{
    sessionStorage.setItem('daily-space-guest-save-dismissed-v1','1');
    localStorage.setItem('daily-space-language-v1','zh');
    localStorage.setItem('tally-book-v1',JSON.stringify({baseCurrency:'CNY',records:[
      {id:'one',date:'2026-12-15',category:'餐饮',currency:'CNY',amount:12},
      {id:'two',date:'2026-12-15',category:'餐饮',currency:'MYR',fxRate:2,amount:10},
      {id:'shared',date:'2026-12-15',category:'餐饮',currency:'CNY',amount:200,scope:'shared'},
    ]}));
  });
  await page.goto(fx.base+'/todo.html?view=tasks');
  const read=()=>page.evaluate(()=>['calendar-app-v1','todo-app-v2','tally-book-v1','dayfly-notes-v1'].map(k=>localStorage.getItem(k)));
  const before=await read();
  await page.fill('#todo-input','明天25点半提醒我开会');
  await page.press('#todo-input','Enter');
  await page.getByText(/时间无效/).waitFor();
  assert.deepEqual(await read(),before);
  const send=async message=>{
    await page.fill('.todo-agent-input',message);
    await page.click('.todo-agent-send');
    await page.waitForFunction(()=>!document.querySelector('.todo-agent-send').disabled);
    return page.locator('.todo-agent-msg-assistant').last().innerText();
  };
  assert.match(await send('昨天花了多少钱？'),/个人支出.*32\.00/);
  assert.equal(posts.length,0);
  assert.match(await send('今天有哪些日程？'),/未执行修改/);
  assert.equal(posts.length,0);
  assert.match(await send('帮我分析今天的日程'),/未执行修改/);
  assert.match(await send('无效模型返回时间'),/未执行修改/);
  assert.match(await send('删掉昨天116元的记账'),/未执行修改/);
  assert.ok(posts.at(-1).context.tally);
  assert.match(await send('昨晚和朋友在 square 吃饭花了一百多，准确来说是116块，帮我记一下。'),/未执行修改/);
  assert.deepEqual(await read(),before);
  assert.equal(await page.locator('.home-commit').count(),0);
  assert.match(await send('午饭不是38元，是35元，帮我记账'),/草稿/);
  assert.equal(posts.length,5);
  assert.equal(fx.callCount(),2);
  for (const data of posts.slice(-2)) {
    assert.deepEqual(data.context,{});
    assert.deepEqual(data.conversation,[]);
  }
  assert.deepEqual(await read(),before);
  await page.click('.home-commit');
  assert.equal(JSON.parse((await read())[2]).records[0].amount,35);
  await page.click('.home-undo');
  assert.deepEqual(JSON.parse((await read())[2]).records,JSON.parse(before[2]).records);
});
