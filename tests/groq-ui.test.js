const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { fixture } = require('./groq-fixture');

for (const device of [true,false]) test('Groq first · '+(device?'device consent and revocation':'cloud default'), async t => {
  const fx=await fixture(t,{groq:true});
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',
    args:process.env.CHROMIUM_NO_SANDBOX==='1'?['--no-sandbox']:[]});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:device?{width:390,height:844}:{width:1440,height:900},
    isMobile:device,hasTouch:true,serviceWorkers:'block'});
  page.setDefaultTimeout(6000);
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
  await page.goto(fx.base+(device?'/todo-m.html':'/todo.html'));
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
  assert.equal(fx.callCount(),1);
  const first=await records();
  assert.deepEqual(first.map(r=>[r.amount,r.category]),[[116,'餐饮']]);
  await send('金额改为126');
  assert.equal(fx.callCount(),1);
  assert.equal((await records())[0].id,first[0].id);
  await page.click('.home-undo');
  await page.click('.home-undo');
  await send('午饭那一顿，三十五，帮我登记一下');
  await page.waitForSelector('.home-commit');
  assert.deepEqual(await records(),[]);
  await page.click('.home-commit');
  assert.deepEqual((await records()).map(r=>r.amount),[35]);
  await page.click('.home-undo');
  await send('记账 88 元');
  assert.equal(fx.callCount(),3);
  assert.deepEqual((await records()).map(r=>r.amount),[88]);
  await send('记账 88 元');
  assert.equal(fx.callCount(),4);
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
    for(let i=0;i<100 && fx.callCount()<5;i++) await new Promise(resolve=>setTimeout(resolve,20));
    assert.equal(fx.callCount(),5);
    await button.click();
    fx.resume();
    await page.getByRole('button',{name:'开启 Groq'}).waitFor();
    assert.equal(await page.inputValue('.todo-agent-input'),'wait here');
    await send('记账 54rmb');
    assert.equal(fx.callCount(),5);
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
