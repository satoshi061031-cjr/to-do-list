const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { demo, sample } = require('./travel-plan-fixture');
const { readStore } = require('../server/snapshot-values');

test('Travel: a signed-in owner previews by day, imports once, reloads and undoes on mobile and desktop', {timeout:90000}, async t => {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium',
    args:process.env.CHROMIUM_NO_SANDBOX === '1' ? ['--no-sandbox'] : []});
  t.after(() => browser.close());
  for (const mobile of [true,false]) {
    const f = await demo(); t.after(f.close);
    const context = await browser.newContext({ viewport:mobile ? {width:390,height:844} : {width:1440,height:900},
      hasTouch:mobile,isMobile:mobile,serviceWorkers:'block',colorScheme:mobile ? 'light' : 'dark' });
    await context.addCookies([{name:'daily_space_session',value:f.cookie.split('=')[1],url:f.base}]);
    await context.addInitScript(({user,mobile}) => {
      localStorage.setItem('todo-theme',mobile ? 'light' : 'dark');
      localStorage.setItem('daily-space-auth-v1',JSON.stringify(user));
      localStorage.setItem('daily-space-language-v1','zh');
    },{user:f.user,mobile});
    const page = await context.newPage(), errors = [];
    page.setDefaultTimeout(12000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('https://**/*',r=>r.abort());
    const capture = async name => {
      if (!process.env.TRAVEL_SCREENSHOTS) return;
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ animations:'disabled',path:process.env.TRAVEL_SCREENSHOTS + '/' + (mobile?'phone':'desktop') + '-' + name + '.png' });
    };
    const trips = async () => readStore((await f.api('/api/user/snapshot')).payload,'travel-book-v1').trips;
    const local = () => page.evaluate(() => JSON.parse(localStorage.getItem('travel-book-v1') || '{}').trips);
    await f.propose();
    await page.goto(f.base + '/travel.html');
    const card = page.locator('#travel-plan');
    await card.locator('.tp-primary').waitFor();
    assert.match(await card.innerText(), /尚未导入/);
    assert.equal(await page.getAttribute('html','data-theme'),mobile ? 'light' : 'dark');
    assert.equal(await card.locator('.tp-skipped').count(),1);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await capture('preview');
    await card.locator('.tp-day').nth(1).click();
    assert.match(await card.innerText(),/升旗山/);
    assert.doesNotMatch(await card.innerText(),/姓周桥/);
    await capture('day2');
    assert.deepEqual(await trips(),[f.old]);
    // Reproduce a tap during initial sync. Retry only preparation.
    await page.evaluate(() => {
      const sync = window.DailySpaceDayPlanSync, original = sync.prepare;
      let waiting = true;
      sync.prepare = async user => {
        if (waiting) { waiting = false; throw Error('syncing'); }
        return original(user);
      };
    });
    let posts = 0;
    page.on('request',r => { if (r.method() === 'POST' && r.url().endsWith('/api/user/travel-plan')) posts++; });
    await card.locator('.tp-primary').click();
    await card.locator('.tp-undo').waitFor();
    assert.equal(posts,1);
    assert.equal((await trips())[0].stops.length,6);
    assert.equal((await local())[0].stops.length,6);
    await page.reload();
    await card.locator('.tp-undo').waitFor();
    await page.waitForFunction(() => document.body.textContent.includes('姓周桥'));
    assert.equal((await local())[0].stops[1].lat,null);
    await capture('imported');
    // Visiting other pages must not make a pristine import impossible to undo.
    for (const pageName of [mobile ? 'todo-m' : 'todo', 'calendar']) {
      await page.goto(f.base + '/' + pageName + '.html');
      await page.waitForFunction(async user => {
        if (document.documentElement.dataset.workspaceReady !== 'true') return false;
        try { return Number.isSafeInteger(await window.DailySpaceDayPlanSync.prepare(user)); }
        catch { return false; }
      },f.owner,{polling:200,timeout:8000});
      const synced = (await f.api('/api/user/snapshot')).payload;
      const trip = readStore(synced,'travel-book-v1').trips[0];
      assert.ok(readStore(synced,'todo-app-v2').todos.some(item => item.id === trip.linkedTodoId));
    }
    await page.goto(f.base + '/travel.html');
    await card.locator('.tp-undo').waitFor();
    await card.locator('.tp-undo').click();
    await page.locator('#travel-plan[data-status=undone]').waitFor();
    assert.deepEqual(await trips(),[f.old]);
    assert.deepEqual((await local()).map(v => v.id),['old']);
    await capture('undone');
    await card.locator('.tp-dismiss').click();
    await card.waitFor({state:'hidden'});
    await f.propose({ ...sample, request_id:'lock-check' });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await card.locator('.tp-primary').waitFor();
    await page.evaluate(() => {
      window.DailySpaceDayPlanSync.prepare = async () => {
        document.documentElement.dataset.workspaceLocked = 'true';
        return 42;
      };
    });
    await card.locator('.tp-primary').click();
    await card.waitFor({state:'hidden'});
    assert.equal(await card.textContent(),'');
    assert.equal(posts,3);
    assert.deepEqual(errors,[]);
    await context.close();
  }
});

test('Travel: no time fits narrow English cards, sync conflicts retry safely, null coordinates remain unpinned', async t => {
  const f = await demo(); t.after(f.close);
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium',
    args:process.env.CHROMIUM_NO_SANDBOX === '1' ? ['--no-sandbox'] : []});
  t.after(() => browser.close());
  const context = await browser.newContext({viewport:{width:320,height:680},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  await context.addCookies([{name:'daily_space_session',value:f.cookie.split('=')[1],url:f.base}]);
  await context.addInitScript(user => {
    localStorage.setItem('daily-space-auth-v1',JSON.stringify(user));
    localStorage.setItem('daily-space-language-v1','en');
  },f.user);
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  await page.route('https://**/*',r=>r.abort());
  const stop = {title:'Gallery',day:1,lat:null,lng:null};
  const trip = {id:'test',title:'Shared',role:'editor',destination:'City',revision:1,
    startDate:'2027-02-01',endDate:'2027-02-01',stops:[{...stop,id:'flat'},{id:'nested',data:stop},
      {id:'origin',...stop,lat:0,lng:0}]};
  await page.route('**/api/travel/trips**',r=>r.fulfill({json:{trips:[trip],trip}}));
  await f.propose({...sample,days:[{date:'2027-02-02',stops:[{title:'Museum'},{title:'Museum'}]}]});
  await page.goto(f.base+'/travel.html');
  const card = page.locator('#travel-plan');
  await card.locator('.tp-primary').waitFor();
  await page.evaluate(()=>document.fonts.ready);
  assert.match(await card.locator('.tp-count').innerText(),/^1 new stop · 1 skipped/);
  assert.ok(await card.locator('time').last().evaluate(el=>el.offsetHeight <= Math.ceil(parseFloat(getComputedStyle(el).lineHeight))));
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  if (process.env.TRAVEL_SCREENSHOTS) await page.screenshot({animations:'disabled',path:process.env.TRAVEL_SCREENSHOTS+'/phone-anytime.png'});
  await card.locator('.tp-primary').click();
  await card.locator('.tp-undo').waitFor();
  await page.route('**/api/user/travel-plan',r=>r.request().method()==='POST' ?
    r.fulfill({status:409,json:{code:'SNAPSHOT_CONFLICT'}}) : r.continue());
  await card.locator('.tp-undo').click();
  await card.getByText(/Workspace updated/).waitFor();
  await page.unroute('**/api/user/travel-plan');
  await card.locator('.tp-undo').click();
  await page.locator('#travel-plan[data-status=undone]').waitFor();
  await page.locator('#travel-trip-select').selectOption('shared:test');
  await page.waitForFunction(()=>window.DailySpaceTravel.state().trip?.id==='test');
  const stops = await page.evaluate(()=>window.DailySpaceTravel.state().trip.stops.map(s=>[s.lat,s.lng]));
  assert.deepEqual(stops,[[null,null],[null,null],[0,0]]);
});
