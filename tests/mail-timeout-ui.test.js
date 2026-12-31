const test = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./test-server');
const { chromium } = require('playwright-core');

test('mail timeout and cancellation recovery', { timeout: 60000 }, async t => {
  const { base, ready } = await startTestServer(t);
  assert.ok(ready, 'Isolated mail test server starts');
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
    args: process.env.CHROMIUM_NO_SANDBOX === '1' ? ['--no-sandbox'] : [] });
  t.after(() => browser.close());
  const errors = [];
  const user = { userId: 'mail-reader', email: 'mail-reader@example.com', provider: 'Google', label: 'Reader' };
  const message = { id: 'hotel', subject: 'Hotel booking confirmation', from: 'Kyoto Hotel',
    receivedAt: new Date().toISOString(), snippet: 'Your hotel reservation is confirmed.' };
  const json = (route, body) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });

  async function pageFor() {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    t.after(() => context.close());
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on('pageerror', error => errors.push(error.message));
    await page.clock.install();
    await page.route('https://**/*', route => route.abort());
    await page.addInitScript(account => {
      localStorage.setItem('daily-space-auth-v1', JSON.stringify(account));
      sessionStorage.setItem('daily-space-guest-save-dismissed-v1', '1');
      const originalFetch = window.fetch;
      window.pendingMailReplies = [];
      window.fetch = (url, options) => {
        const value = String(url);
        const hang = (window.hangAccountCheck && value === '/api/auth/me') ||
          (window.hangBookingParse && value.endsWith('/booking-import'));
        if (!hang) return originalFetch(url, options);
        if (value === '/api/auth/me') window.hangAccountCheck = false;
        else window.hangBookingParse = false;
        // Deliberately ignore AbortSignal: the controller must reject and ignore
        // this response without depending on the browser canceling transport.
        return new Promise(resolve => window.pendingMailReplies.push(payload => resolve(new Response(JSON.stringify(payload), {
          status: 200, headers: { 'Content-Type': 'application/json' },
        }))));
      };
    }, user);
    let cloud = { payload: {}, revision: 0, updatedAt: null };
    await page.route('**/api/user/snapshot', route => {
      if (route.request().method() === 'PUT') cloud = { payload: route.request().postDataJSON().payload, revision: cloud.revision + 1, updatedAt: new Date().toISOString() };
      return json(route, { ok: true, userId: user.email, ...cloud });
    });
    await page.route('**/api/auth/me', route => json(route, { user }));
    await page.route('**/api/mail/accounts', route => json(route, { accounts: [{ id: 'personal', provider: 'Gmail', email: user.email, hasCredentials: true }] }));
    await page.route('**/api/mail/accounts/personal/digest?*', route => json(route, { messages: [message], digest: 'Hotel booking details', summarized: true }));
    await page.route('**/api/travel/trips', route => json(route, { trips: [] }));
    await page.route('**/api/me/notifications?*', route => json(route, { notifications: [] }));
    return page;
  }

  await t.test('account checks time out with Retry and a late old identity cannot replace the recovered inbox', async () => {
    const page = await pageFor();
    await page.addInitScript(() => { window.hangAccountCheck = true; });
    await page.goto(`${base}/mail.html`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.pendingMailReplies.length === 1);
    await page.clock.runFor(20050);
    await page.locator('#mail-page-status .mail-retry-btn').waitFor({ state: 'visible' });
    assert.match(await page.locator('#mail-page-status').textContent(), /timed out/i);
    assert.equal(await page.locator('#mail-page-status .mail-retry-btn').isDisabled(), false);
    await page.locator('#mail-page-status .mail-retry-btn').click();
    await page.locator('[data-open-mail="hotel"]').waitFor({ state: 'visible' });
    await page.locator('#mail-page-status').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#mail-account-switcher').inputValue(), 'personal');
    await page.evaluate(() => window.pendingMailReplies[0]({ user: { userId: 'stale-user', email: 'stale@example.com', label: 'Stale user', provider: 'Google' } }));
    await page.clock.runFor(10);
    assert.equal(await page.locator('#mail-account-switcher').inputValue(), 'personal');
    assert.ok(await page.locator('[data-open-mail="hotel"]').isVisible());
    assert.equal(await page.locator('#mail-page-status').isVisible(), false);
  });

  await t.test('booking parsing times out, retries and ignores late results after retry and reader closure', async () => {
    const page = await pageFor();
    await page.route('**/api/mail/accounts/personal/messages/hotel/booking-import', route => json(route, {
      bookings: [], source: { subject: 'Fresh booking confirmation' }, parsedBy: 'fallback',
    }));
    await page.goto(`${base}/mail.html`, { waitUntil: 'load' });
    await page.locator('[data-open-mail="hotel"]').click();
    await page.evaluate(() => { window.hangBookingParse = true; });
    await page.locator('#mail-detail-booking').click();
    await page.waitForFunction(() => window.pendingMailReplies.length === 1);
    await page.clock.runFor(20050);
    await page.locator('#mail-detail-status .mail-retry-btn').waitFor({ state: 'visible' });
    assert.match(await page.locator('#mail-detail-status').textContent(), /timed out/i);
    assert.equal(await page.locator('#mail-detail-booking').isDisabled(), false);
    await page.locator('#mail-detail-status .mail-retry-btn').click();
    await page.locator('#mail-booking-sheet').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#mail-booking-source').textContent(), 'Fresh booking confirmation');
    await page.evaluate(() => window.pendingMailReplies[0]({ bookings: [], source: { subject: 'Late timed out booking' } }));
    await page.clock.runFor(10);
    assert.equal(await page.locator('#mail-booking-source').textContent(), 'Fresh booking confirmation');
    await page.keyboard.press('Escape');
    assert.ok(await page.locator('#mail-detail-sheet').isVisible());
    await page.evaluate(() => { window.hangBookingParse = true; });
    await page.locator('#mail-detail-booking').click();
    await page.waitForFunction(() => window.pendingMailReplies.length === 2);
    await page.keyboard.press('Escape');
    await page.locator('#mail-detail-sheet').waitFor({ state: 'hidden' });
    await page.evaluate(() => window.pendingMailReplies[1]({ bookings: [], source: { subject: 'Late closed reader booking' } }));
    await page.clock.runFor(10);
    assert.equal(await page.locator('#mail-booking-sheet').isVisible(), false);
    assert.equal(await page.locator('#mail-booking-source').textContent(), '');
    assert.equal(await page.locator('#mail-detail-booking').isDisabled(), false);
    await page.locator('[data-open-mail="hotel"]').click();
    await page.locator('#mail-detail-booking').click();
    await page.locator('#mail-booking-sheet').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#mail-booking-source').textContent(), 'Fresh booking confirmation');
  });

  async function followPage({status='online',wrongOwner=false}={}) {
    const page=await pageFor();
    const example = {id:'interview',receivedAt:new Date().toISOString(),subject:'Design review',snippet:'Please confirm a time by Friday. Unrelated private details.',from:'Alice <private@example.test>'};
    const followUp = {action:'reply',evidence:'Please confirm a time by Friday.',deadline:'Friday'};
    const calls=[];
    await page.route('**/api/mail/accounts/personal/digest?*',route=>json(route,{
      messages:[example,message], summarized:true, digest:'Other text',
      important:[{id:example.id,reason:'A reply is due',source:'ai',followUp},{id:message.id,reason:'Recent',source:'rules'}],
    }));
    await page.route('**/api/bridge/phone/*',async route=>{
      const request=route.request(), body=request.postDataJSON();
      calls.push({body,owner:request.headers()['x-dayfly-workspace-owner'],op:request.url().split('/').pop()});
      const scope={ok:true,status,owner:wrongOwner?'foreign':user.userId,name:'Test Mac',link:'test-link'};
      if (body.prompt) return json(route,{...scope,active:'new-chat',jobs:[{chat:'new-chat',id:'job1',state:'queued'}]});
      return json(route,{...scope,jobs:body.id?[{chat:'new-chat',id:'job1',state:'done',reply:'Friday at 2 pm works for me. Does that suit you?'}]:[]});
    });
    await page.goto(base+'/mail.html',{waitUntil:'load'});
    await page.locator('[data-follow-mail]').waitFor({state:'visible'});
    return {page,calls};
  }

  await t.test('one suggested mail, preview and cancel make no write, double approval sends only reviewed text in a new text-only chat', async()=>{
    const {page,calls}=await followPage();
    const suggestion=page.locator('[data-follow-mail]');
    assert.equal(await suggestion.count(),1);
    assert.equal(calls.length,0);
    await suggestion.click();
    const confirm=page.locator('#mail-follow-confirm:enabled');
    await confirm.waitFor({state:'visible'});
    const prompt=await page.locator('#mail-follow-prompt').textContent();
    assert.match(prompt,/Please confirm a time by Friday/);
    assert.doesNotMatch(prompt,/private|Hotel|Other text|Alice/);
    assert.deepEqual(calls.map(r=>r.body),[{home:true}]);
    if(process.env.UI_CAPTURE_DIR) await page.screenshot({path:process.env.UI_CAPTURE_DIR+'/mail-preview.png',animations:'disabled'});
    await page.locator('#mail-follow-dismiss').click();
    await page.locator('#mail-detail-close').click();
    assert.equal(calls.filter(r=>r.op==='send').length,0);
    await suggestion.click();
    await confirm.waitFor({state:'visible'});
    await confirm.evaluate(button=>{button.click();button.click();});
    await page.locator('#mail-follow-status').filter({hasText:'preparing'}).waitFor({state:'visible'});
    await page.clock.runFor(1900);
    await page.locator('#mail-follow-status').filter({hasText:'Not sent'}).waitFor({state:'visible'});
    assert.match(await page.locator('#mail-follow-status').textContent(),/Friday at 2 pm/);
    const sends=calls.filter(r=>r.op==='send');
    assert.equal(sends.length,1);
    const {nonce,...fields}=sends[0].body;
    assert.match(nonce,/^[0-9a-f-]{36}$/);
    assert.deepEqual(fields,{prompt,home:true,link:'test-link',projectTask:false});
    assert.deepEqual(calls.at(-1).body,{home:true,link:'test-link',id:'job1',chat:'new-chat'});
    assert.ok(calls.every(r=>r.owner===user.userId));
    if(process.env.UI_CAPTURE_DIR) await page.screenshot({path:process.env.UI_CAPTURE_DIR+'/mail-draft.png',animations:'disabled'});
    await page.locator('#mail-detail-close').click();
    assert.equal(await page.locator('#mail-follow-status').textContent(),'');
    await suggestion.click();
    await confirm.click();
    await page.locator('#mail-follow-status').filter({hasText:'preparing'}).waitFor({state:'visible'});
    assert.equal(calls.at(-1).body.nonce,nonce);
    await page.evaluate(()=>{localStorage.removeItem('daily-space-auth-v1');window.dispatchEvent(new CustomEvent('daily-space-auth-updated'));});
    await page.clock.runFor(2000);
    assert.equal(await page.locator('#mail-follow-status').textContent(),'');
    assert.equal(await page.locator('#mail-follow-prompt').textContent(),'');
    assert.equal(calls.filter(r=>r.body.id).length,1);
  });

  await t.test('changed or spent mail cannot redispatch automatically or imply that another job is running',async()=>{
    const {page}=await followPage();
    let attempts=0;
    await page.route('**/api/bridge/phone/send',route=>{
      attempts++;
      return route.fulfill({status:409,json:{ok:false,code:'CHANGED'}});
    });
    await page.locator('[data-follow-mail]').click();
    await page.locator('#mail-follow-confirm').click();
    await page.locator('#mail-follow-status').filter({hasText:'No new draft requested'}).waitFor();
    await page.clock.runFor(7000);
    assert.equal(attempts,1);
    assert.equal(await page.locator('#mail-follow-confirm').isVisible(),false);
    assert.ok(await page.locator('#mail-follow-pair').isVisible());
  });

  for (const stage of ['preview','poll']) {
    await t.test('stale mail account during '+stage+' stops without implying a duplicate or retrying',async()=>{
      const {page,calls}=await followPage();
      let conflicts=0;
      await page.route('**/api/bridge/phone/state',route=>{
        if(stage==='poll' && !route.request().postDataJSON().id) return route.fallback();
        conflicts++;
        return route.fulfill({status:409,json:{ok:false,code:'CHANGED'}});
      });
      await page.locator('[data-follow-mail]').click();
      const status=page.locator('#mail-follow-status');
      if(stage==='poll'){
        await page.locator('#mail-follow-confirm').click();
        await status.filter({hasText:'preparing'}).waitFor();
        await page.clock.runFor(1900);
      }
      await page.locator('#mail-follow-pair').waitFor();
      const label=await status.textContent();
      assert.match(label,/account changed/i);
      assert.match(label,stage==='preview'?/nothing shared/i:/result unconfirmed/i);
      assert.doesNotMatch(label,/already requested|no new draft|Friday/i);
      await page.clock.runFor(7000);
      assert.equal(conflicts,1);
      assert.equal(calls.filter(r=>r.op==='send').length,stage==='preview'?0:1);
      assert.equal(await page.locator('#mail-follow-confirm').isVisible(),false);
    });
  }

  await t.test('offline or mismatched owner prevents any Bridge mail dispatch',async()=>{
    for(const options of [{status:'offline'},{wrongOwner:true}]){
      const {page,calls}=await followPage(options);
      await page.locator('[data-follow-mail]').click();
      await page.locator('#mail-follow-pair').waitFor({state:'visible'});
      assert.equal(await page.locator('#mail-follow-confirm').isEnabled(),false);
      assert.deepEqual(calls.map(row=>row.op),['state']);
    }
  });

  assert.deepEqual(errors, [], 'No browser JavaScript errors');
});
