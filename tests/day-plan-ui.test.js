const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { setup } = require('./day-plan-fixture');
test('MCP draft reaches the signed-in phone; discuss, revise, confirm, see calendar, undo', { timeout: 90000 }, async t => {
  const f = await setup(); t.after(f.close);
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: process.env.CHROMIUM_NO_SANDBOX === '1' ? ['--no-sandbox'] : [] });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, timezoneId: f.zone, serviceWorkers: 'block' });
  await context.addCookies([{ name: 'daily_space_session', value: f.cookie.slice(f.cookie.indexOf('=') + 1), url: f.base }]);
  await context.addInitScript(user => {
    localStorage.setItem('daily-space-auth-v1', JSON.stringify({ ...user, email: user.email.toUpperCase() })); localStorage.setItem('daily-space-language-v1', 'zh');
  }, f.user);
  const page = await context.newPage(); page.setDefaultTimeout(10000);
  await page.route('https://**/*', route => route.abort());
  await page.goto(f.base + '/todo-m.html?view=tasks');
  await page.waitForFunction(() => document.documentElement.dataset.workspaceOwner === 'preview@example.test');
  const request = { request_id: 'phone-demo', task_ids: ['report'], earliest: '13:00', duration_minutes: 45 };
  const plan = await f.call('propose_day_plan', request);
  assert.equal(plan.items[0].start, '14:00');
  assert.equal((await f.call('propose_day_plan', request)).id, plan.id);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  const card = page.locator('.phone-day-plan'), status = card.getByRole('status'), action = card.locator(':scope > div > button');
  await card.locator('summary').click();
  await card.locator('input[type=text]').fill('为什么是这个时间？');
  await card.locator('[type=submit]').click();
  assert.match(await status.textContent(), /13:00–14:00 项目例会/);
  await card.locator('input[type=time]').fill('16:00');
  await card.locator('.day-plan-controls button').first().click();
  await page.waitForFunction(() => document.querySelector('.phone-day-plan li time')?.textContent === '16:00–16:45');
  if (process.env.DAY_PLAN_SCREENSHOTS) await card.screenshot({ path: process.env.DAY_PLAN_SCREENSHOTS + '/proposal.png' });
  await action.click();
  await page.waitForFunction(() => document.querySelector('.phone-day-plan summary strong')?.textContent.includes('已安排'));
  assert.equal((await f.call('list_events', { from: f.date, to: f.date })).events.filter(e => e.id === 'report' && e.start_time === '16:00').length, 1);
  await page.goto(f.base + '/calendar.html');
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('todo-app-v2')).todos.find(t => t.id === 'report').plannedTime === '16:00');
  await page.goto(f.base + '/todo-m.html?view=tasks');
  await card.locator('summary').click(); await action.click();
  await page.waitForFunction(() => document.querySelector('.phone-day-plan summary strong')?.textContent.includes('已撤销'));
  assert.ok(!(await f.call('list_events', { from: f.date, to: f.date })).events.some(e => e.id === 'report'));
  // A phone save uses the real editable task API before the periodic upload fires.
  async function newProposal(requestId) {
    const proposal = await f.call('propose_day_plan', { ...request, request_id: requestId });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    const picker = card.locator(':scope > div > select');
    await picker.selectOption(proposal.id);
  }
  await newProposal('phone-edit');
  await page.evaluate(() => window.DailySpaceTodo.saveTask({ notes: 'Changed on the phone' }, 'report'));
  await action.click();
  await page.waitForFunction(() => /edited/.test(document.querySelector('.phone-day-plan [role=status]').textContent));
  assert.ok(!(await f.call('list_events', { from: f.date, to: f.date })).events.some(e => e.id === 'report'));
  await newProposal('fresh-after-edit'); await action.click();
  await page.waitForFunction(() => document.querySelector('.phone-day-plan summary strong').textContent.includes('已安排'));
  await page.waitForFunction(() => window.DailySpaceTodo.getTasks().find(t => t.id === 'report').plannedTime === '14:00');
  await page.evaluate(() => window.DailySpaceTodo.saveTask({ plannedDate: window.DailySpaceTodo.getTasks().find(t => t.id === 'report').plannedDate, plannedTime: '17:00' }, 'report'));
  await action.click();
  await page.waitForFunction(() => /overwrite/.test(document.querySelector('.phone-day-plan [role=status]').textContent));
  assert.equal((await f.call('list_events', { from: f.date, to: f.date })).events.find(e => e.id === 'report').start_time, '17:00');
  await page.evaluate(() => {
    document.documentElement.dataset.workspaceLocked = 'true';
    window.dispatchEvent(new Event('daily-space-user-sync-updated'));
  });
  assert.equal(await card.isVisible(), false);
  assert.ok(!(await card.textContent()).includes('写报告'));
  const guest = await browser.newContext({ serviceWorkers:'block', viewport:{width:390,height:844} });
  const guestPage = await guest.newPage(); let requests = 0;
  guestPage.on('request', r => { if (r.url().endsWith('/api/user/day-plan')) requests++; });
  await guestPage.goto(f.base + '/todo-m.html?view=tasks'); await guestPage.locator('.phone-daily-brand').waitFor();
  assert.equal(await guestPage.locator('.phone-day-plan').isVisible(), false); assert.equal(requests, 0);
  await guest.close();
  const url = f.base + '/api/user/day-plan';
  assert.equal((await fetch(url)).status, 401);
  const other = 'other@example.test', otherCookie = f.cookieFor({ ...f.user, email:other, userId:other });
  assert.deepEqual((await (await fetch(url, {headers:{cookie:otherCookie}})).json()).plans, []);
  for (const [cookie, origin, owner, status] of [[f.cookie,'https://example.invalid',f.owner,403],
    [otherCookie,f.base,f.owner,409],[otherCookie,f.base,other,404]]) {
    const res = await fetch(url, { method:'POST', headers:{cookie,origin,'content-type':'application/json'},
      body:JSON.stringify({owner, id:plan.id, action:'confirm', version:1, revision:1}) });
    assert.equal(res.status,status);
  }
});
