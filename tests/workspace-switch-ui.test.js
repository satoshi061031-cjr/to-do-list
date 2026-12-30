const test = require('node:test');
const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');
const {setup} = require('./day-plan-fixture');

test('device and cloud workspaces isolate edits, require a reviewed copy and bind writes to the account', {timeout:100000}, async t => {
  const f = await setup(); t.after(f.close);
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium'});
  t.after(() => browser.close());
  const ctx = await browser.newContext({viewport:{width:390,height:844}, isMobile:true, hasTouch:true, timezoneId:f.zone});
  const cookie = value => ({name:'daily_space_session',value:value.split('=')[1],url:f.base});
  await ctx.addCookies([cookie(f.cookie)]);
  await ctx.addInitScript(({user,date}) => {
    if (localStorage.getItem('fixture-setup')) return;
    localStorage.setItem('fixture-setup','1');
    localStorage.setItem('daily-space-auth-v1',JSON.stringify(user));
    localStorage.setItem('daily-space-workspace-owner-v1',JSON.stringify({owner:user.email}));
    localStorage.setItem('daily-space-language-v1','zh');
    localStorage.setItem('daily-space-user-cache-v1:__guest__', JSON.stringify({
      'todo-app-v2': JSON.stringify({categories:[],todos:[{id:'device',text:'本机草稿',dueDate:date,completed:false}]})
    }));
  }, {user:f.user,date:f.date});
  const page = await ctx.newPage(); page.setDefaultTimeout(10000);
  const errors=[]; page.on('pageerror', error => errors.push(error.message));
  const snap = () => f.api('/api/user/snapshot');
  const names = async () => require('../server/snapshot-values').readStore((await snap()).payload,'todo-app-v2').todos.map(task => task.text);
  const badge = page.locator('.workspace-location');
  async function openWorkspace() {
    if (!await badge.isVisible()) await page.locator('.editorial-home-menu summary').click();
    await badge.click();
  }
  const switchTo = async where => {
    await openWorkspace(); await page.locator('[data-'+where+']').click();
    await page.waitForFunction(local => Boolean(window.DayflyWorkspace?.local) === local && document.querySelector('.workspace-location'), where === 'device');
  };
  async function capture(name) {
    if(process.env.UI_CAPTURE_DIR) await page.screenshot({path:process.env.UI_CAPTURE_DIR+'/'+name+'.png',animations:'disabled'});
  }
  await page.goto(f.base+'/todo-m.html?view=tasks');
  await page.waitForFunction(()=>document.documentElement.dataset.workspaceOwner==='preview@example.test' && document.querySelector('.workspace-location')?.textContent.includes('云端'));
  // Install the real app shell before disconnecting the network.
  await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller));
  await page.waitForFunction(()=>localStorage.getItem('daily-space-user-baseline-v1:preview@example.test')?.includes('写报告') && JSON.parse(localStorage.getItem('todo-app-v2') || '{}').todos?.some(item=>item.id==='report'));
  const initialBadge = await badge.boundingBox();
  assert.ok(initialBadge && initialBadge.y >= 0 && initialBadge.y + initialBadge.height <= 844);
  await capture('cloud-home');
  await switchTo('device');
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('todo-app-v2')).todos[0].text), '本机草稿');
  assert.equal(await page.evaluate(()=>localStorage.getItem('daily-space-auth-v1')),null);
  assert.equal(await page.evaluate(async()=> (await fetch('/api/user/snapshot')).status),403);
  const sibling = await ctx.newPage();
  await sibling.goto(f.base+'/todo-m.html?view=tasks');
  await sibling.waitForFunction(()=>document.documentElement.dataset.workspaceOwner==='preview@example.test' &&
    JSON.parse(localStorage.getItem('todo-app-v2') || '{}').todos?.some(task=>task.id==='report'));
  assert.equal(await sibling.evaluate(()=>Boolean(window.DayflyWorkspace.local)),false);
  assert.equal(await page.evaluate(()=>Boolean(window.DayflyWorkspace.local)),true);
  assert.equal(await sibling.evaluate(()=>JSON.parse(localStorage.getItem('todo-app-v2')).todos.some(task=>task.id==='device')),false);
  await sibling.close();
  await capture('device-home');
  await ctx.setOffline(true);
  async function addTask(text) {
    await page.locator('#m-add-task').click();
    await page.locator('#m-task-title').fill(text); await page.locator('#m-task-save').click();
    await page.waitForFunction(text=>JSON.parse(localStorage.getItem('todo-app-v2')).todos.some(item=>item.text===text),text);
    await page.locator('#m-task-close').click(); await page.locator('#m-task-editor').waitFor({state:'hidden'});
  }
  await addTask('离线本机待办');
  await switchTo('cloud');
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('todo-app-v2')).todos.some(task=>task.text==='离线本机待办')),false);
  await addTask('离线云端待办');
  assert.ok(!(await names()).includes('离线云端待办'));
  await switchTo('device'); await ctx.setOffline(false);
  await page.reload(); assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('todo-app-v2')).todos.some(task=>task.text==='离线本机待办')),true);
  await switchTo('cloud');
  await page.waitForFunction(()=>document.querySelector('.workspace-save-status')?.textContent.includes('已同步'));
  assert.ok((await names()).includes('离线云端待办'));
  assert.ok(!(await names()).includes('离线本机待办'));
  await openWorkspace(); await page.locator('[data-copy-open]').click();
  const choice = page.locator('[data-copy-picker] select');
  await choice.selectOption({label:'待办 · 本机草稿'});
  const prior = await snap();
  await page.locator('[data-preview]').click(); await page.locator('[data-confirm]').waitFor();
  assert.match(await page.locator('[data-copy-picker] output').textContent(),/preview@example.test/);
  assert.equal((await snap()).revision, prior.revision);
  await page.locator('.auth-close').click();
  assert.ok(!(await names()).includes('本机草稿'));
  await openWorkspace(); await page.locator('[data-copy-open]').click();
  await choice.selectOption({label:'待办 · 本机草稿'});
  await page.locator('[data-preview]').click(); await page.locator('[data-confirm]').waitFor();
  await capture('preview-copy');
  await page.locator('[data-confirm]').click();
  await page.waitForFunction(()=>document.querySelector('[data-copy-picker] output')?.textContent.startsWith('已复制到'));
  assert.equal((await names()).filter(name=>name==='本机草稿').length,1);
  await page.locator('[data-preview]').click();
  await page.waitForFunction(()=>document.querySelector('[data-copy-picker] output')?.textContent.includes('没有重复复制'));
  await choice.selectOption({label:'待办 · 离线本机待办'});
  await page.locator('[data-preview]').click(); await page.locator('[data-confirm]').waitFor();
  const bob={...f.user,email:'second@example.test',userId:'second@example.test',label:'Second'};
  await ctx.addCookies([cookie(f.cookieFor(bob))]);
  const rejected=await ctx.request.put(f.base+'/api/user/snapshot',{headers:{'X-Dayfly-Workspace-Owner':f.owner},data:{baseRevision:0,payload:{}}});
  assert.equal(rejected.status(),409);
  const stalePrivate = await ctx.request.post(f.base+'/api/mail/accounts/link-from-auth',{headers:{'X-Dayfly-Workspace-Owner':f.owner},data:{}});
  assert.equal(stalePrivate.status(),409);
  await page.locator('[data-confirm]').click();
  await page.waitForFunction(()=>document.querySelector('[data-confirm]').hidden);
  await page.evaluate(user=>{localStorage.setItem('daily-space-auth-v1',JSON.stringify(user));window.dispatchEvent(new Event('daily-space-auth-updated'));}, bob);
  await page.waitForFunction(()=>document.documentElement.dataset.workspaceOwner==='second@example.test');
  const bobSnap = await (await ctx.request.get(f.base+'/api/user/snapshot')).json();
  assert.doesNotMatch(JSON.stringify(bobSnap.payload),/本机草稿|离线本机待办|离线云端待办|写报告/);
  assert.doesNotMatch(await page.evaluate(()=>localStorage.getItem('todo-app-v2') || ''),/离线云端待办|写报告/);
  assert.deepEqual(errors,[]);
});
