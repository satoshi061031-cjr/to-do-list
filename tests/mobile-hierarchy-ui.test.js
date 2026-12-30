const { openHomeTools } = require('./home-controls');
const test=require('node:test');
const assert=require('node:assert/strict');
const { startTestServer } = require('./test-server');
const {chromium}=require('playwright-core');

test('compact phone glance and desktop focus hierarchy retain existing actions', {timeout:90000}, async t=>{
  const { base, ready } = await startTestServer(t);
  assert.ok(ready);
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:process.env.CHROMIUM_NO_SANDBOX==='1'?['--no-sandbox']:[]});t.after(()=>browser.close());
  const errors=[];
  async function pageFor(options={}){
    const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block',timezoneId:'UTC',...options});t.after(()=>context.close());const page=await context.newPage();page.setDefaultTimeout(6000);page.on('pageerror',e=>errors.push(e.message));
    await page.route('https://**/*',route=>route.abort());await page.clock.install({time:new Date('2026-11-13T09:00:00Z')});
    await page.addInitScript(()=>{
      if(sessionStorage.getItem('hierarchy-fixture'))return;sessionStorage.setItem('hierarchy-fixture','1');sessionStorage.setItem('daily-space-guest-save-dismissed-v1','1');localStorage.setItem('daily-space-language-v1','en');
      localStorage.setItem('todo-app-v2',JSON.stringify({categories:[],todos:[{id:'timed',text:'Prepare the design review',dueDate:'2026-11-13',dueTime:'11:00',completed:false},{id:'plain',text:'Take an evening walk',dueDate:'2026-11-13',completed:false}]}));
      localStorage.setItem('calendar-app-v1',JSON.stringify({selectedDate:'2026-11-13',reminders:[{id:'meeting',text:'Meet the client',date:'2026-11-13',startTime:'14:00',endTime:'15:00',priority:'medium'}]}));
      localStorage.setItem('planner-app-v1',JSON.stringify({planners:[],boards:{}}));localStorage.setItem('tally-book-v1',JSON.stringify({baseCurrency:'CNY',records:[]}));
    });return page;
  }
  async function openPhone(page){await page.goto(`${base}/todo-m.html?view=tasks`,{waitUntil:'load'});await page.locator('.phone-workbench-overview').waitFor({state:'visible'});}
  async function settled(page){await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));}

  await t.test('phone content swipe previews, cancels and switches Tasks and Projects without moving the dock', async () => {
    const page = await pageFor();
    await openPhone(page);
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', {
      type, touchPoints: type === 'touchEnd' || type === 'touchCancel' ? [] : [{ x, y }],
    });
    const heading = page.locator('.phone-daily-brand strong');
    const start = await heading.boundingBox();
    const y = Math.round(start.y + start.height / 2);
    const dock = page.locator('.bento-rail');
    const before = await dock.boundingBox();
    const homeURL = page.url();
    await touch('touchStart', 260, y);
    await touch('touchMove', 165, y);
    await page.locator('.phone-swipe-preview').waitFor();
    assert.equal(page.url(), homeURL);
    assert.deepEqual(await dock.boundingBox(), before);
    assert.equal(await page.locator('.phone-swipe-preview h1').textContent(), 'Projects');
    await page.evaluate(() => window.dispatchEvent(new Event('resize')));
    await touch('touchMove', 155, y);
    await page.waitForFunction(() => parseFloat(document.querySelector('main').style.translate) === -105);
    assert.equal(await page.locator('.phone-swipe-preview').count(), 1, 'Toolbar resize with unchanged width keeps the drag active');
    await touch('touchMove', 210, y);
    await touch('touchEnd');
    await page.locator('.phone-swipe-preview').waitFor({ state: 'detached' });
    assert.equal(page.url(), homeURL);

    await touch('touchStart', 375, y);
    await touch('touchMove', 180, y);
    await touch('touchEnd');
    assert.equal(page.url(), homeURL);
    assert.equal(await page.locator('.phone-swipe-preview').count(), 0);

    // Keep the test independent of the fixture's short task list.
    await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => { document.querySelector('main').style.minHeight = '1900px'; }));
    await page.locator('main').evaluate(el => { el.style.minHeight = '1900px'; });
    await page.evaluate(() => window.scrollTo({top: 72, behavior: 'instant'}));
    const savedY = await page.evaluate(() => scrollY);
    assert.ok(savedY > 0);
    // Swipe from the open space beside the date after scrolling the header away.
    await settled(page);
    const hero = await page.locator('.phone-workbench-overview .editorial-hero').boundingBox();
    const surfaceY = Math.round(hero.y + hero.height / 2);
    assert.ok(await page.locator('.phone-workbench-overview .editorial-hero').evaluate((el, y) =>
      el.contains(document.elementFromPoint(255, y)), surfaceY));
    // The destination may only load after the last compositor transition, even on a fast local server.
    await page.evaluate(() => {
      document.documentElement.style.setProperty('--motion-base', '420ms');
      document.querySelector('main').addEventListener('transitionend', e => {
        if (e.target === document.querySelector('main') && e.propertyName === 'translate')
          sessionStorage.setItem('finished-content-slide', String(e.elapsedTime));
      });
    });
    await touch('touchStart', 255, surfaceY);
    await touch('touchMove', 75, surfaceY);
    await touch('touchEnd');
    await page.waitForURL('**/planner.html', {timeout: 6000});
    assert.ok(Number(await page.evaluate(() => sessionStorage.getItem('finished-content-slide'))) >= 0.4);
    await page.locator('[data-rail-page="planner"][data-dock-active]').waitFor();

    await page.locator('#planner-month-title').scrollIntoViewIfNeeded();
    const calendarY = await page.locator('#planner-month-title').evaluate(el => el.getBoundingClientRect().y + el.offsetHeight / 2);
    const add = page.locator('[data-rail-page=planner]');
    const buttonBefore = await add.boundingBox();
    await touch('touchStart', 90, calendarY);
    await touch('touchMove', 235, calendarY);
    await page.locator('.phone-swipe-preview').waitFor();
    assert.deepEqual(await add.boundingBox(), buttonBefore);
    assert.ok(await add.evaluate(el => {
      const box = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    }), 'Projects tab remains visible above the moving panels');
    await touch('touchCancel');

    await page.emulateMedia({ reducedMotion: 'reduce' });
    const title = await page.locator('#planner-month-title').boundingBox();
    const backY = Math.round(title.y + title.height / 2);
    await touch('touchStart', 90, backY);
    await touch('touchMove', 285, backY);
    assert.equal(await page.locator('.phone-swipe-preview').count(), 0);
    await touch('touchEnd');
    await page.waitForURL('**/todo-m.html?view=tasks*');
    await page.waitForLoadState('load');
    await page.waitForFunction(expected => Math.abs(scrollY - expected) <= 1, savedY);
    await page.locator('[data-rail-page="tasks"][data-dock-active]').waitFor();
  });

  await t.test('a same-frame flick hands the return preview to the ready workbench', async () => {
    const page = await pageFor();
    await page.addInitScript(() => {
      new MutationObserver(() => {
        const pane = document.querySelector('.phone-swipe-home');
        if (!location.pathname.endsWith('todo-m.html') || !pane) return;
        if (!window.returnPane) window.returnPane = {
          text: pane.textContent, beforeReady: document.readyState === 'loading',
          inert: pane.inert, ignoresTouches: getComputedStyle(pane).pointerEvents === 'none',
        };
        if (pane.parentElement.classList.contains('phone-swipe-reveal')) {
          const dashboard = document.querySelector('.phone-workbench-overview:not([hidden])');
          if (dashboard) {
            const position = el => Math.round(el.getBoundingClientRect().top);
            window.liveDashboard = ['.phone-daily-brand strong','.editorial-hero time'].map(selector =>
              position(document.querySelector('main '+selector)) - position(pane.querySelector(selector)));

          }
        }
      }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    });
    await page.goto(base + '/planner.html');
    const title = page.locator('#planner-month-title');
    async function flick(distance) {
      return title.evaluate((el, distance) => {
        const send = (type, x) => {
          const event = new Event(type, { bubbles: true, cancelable: true });
          const point = { clientX: x, clientY: 180 };
          Object.defineProperties(event, {
            touches: { value: type === 'touchend' ? [] : [point] }, changedTouches: { value: [point] },
          });
          el.dispatchEvent(event);
        };
        send('touchstart', 80);
        send('touchmove', 80 + distance);
        const pane = document.querySelector('.phone-swipe-home');
        const result = { x: parseFloat(pane.style.translate), text: pane.textContent };
        send('touchend', 80 + distance);
        return result;
      }, distance);
    }
    const short = await flick(20);
    assert.equal(short.x, -390, 'Before its first animation frame the preview starts outside the viewport');
    await page.locator('.phone-swipe-window').waitFor({state:'detached'});
    assert.match(page.url(), /planner\.html$/);
    const commit = await flick(175);
    await page.waitForURL('**/todo-m.html?view=tasks*');
    await page.waitForFunction(() => window.liveDashboard);
    assert.ok((await page.evaluate(() => window.liveDashboard)).every(offset => Math.abs(offset) <= 1), 'Preview wordmark and date offsets: '+JSON.stringify(await page.evaluate(() => window.liveDashboard)));
    assert.deepEqual(await page.evaluate(() => window.returnPane), {
      text: commit.text, beforeReady: true, inert: true, ignoresTouches: true,
    });
    await page.locator('.phone-swipe-window').waitFor({state:'detached'});
    assert.equal(await page.locator('main').evaluate(el => getComputedStyle(el).animationName), 'none');
    await page.reload();
    assert.equal(await page.evaluate(() => Boolean(window.returnPane)), false);
  });

  await t.test('the four dock pages swipe both ways, stop at the ends and preserve ledger controls', async () => {
    const page = await pageFor();
    await page.goto(base+'/todo-m.html');
    const client = await page.context().newCDPSession(page);
    const routes = ['todo-m.html','todo-m.html?view=tasks','planner.html','tools.html'];
    const dockIds = ['todo','tasks','planner','tools'];
    const headings = ['#chat-greeting','.phone-daily-brand strong','#planner-month-title','#toolbox-title'];
    async function swipe(index, delta) {
      const target = index + delta;
      const heading = page.locator(headings[index]);
      await heading.scrollIntoViewIfNeeded();
      const x = delta > 0 ? 215 : 95;
      const y = await heading.evaluate((el, x) => {
        const top = Math.max(8, Math.round(el.getBoundingClientRect().top));
        const interactive = 'a,button,summary,form,input,select,details,.page-action-cluster,.phone-calendar-month,.tally-topbar,.tally-view-switch,.tally-month-grid,.tally-record';
        // Chromium can retarget a fingertip grazing a nearby button. Start
        // with the entire touch footprint on a free page surface.
        for (let y = top + 12; y < innerHeight - 180; y += 6) {
          const clear = [-12,0,12].every(dy => [-12,0,12].every(dx => {
            const hit = document.elementFromPoint(x+dx,y+dy);
            return hit?.closest('main') && !hit.closest(interactive);
          }));
          if (clear) return y;
        }
        throw new Error('Expected an open swipe surface near the page heading');
      }, x);
      const dock = page.locator('.bento-rail'), initial = await dock.boundingBox();
      const add = page.locator('#m-add-task');
      const fab = index === 1 ? await add.boundingBox() : null;
      await client.send('Input.dispatchTouchEvent', {type:'touchStart', touchPoints:[{x,y}]});
      await client.send('Input.dispatchTouchEvent', {type:'touchMove', touchPoints:[{x:x - 160 * delta,y}]});
      if (!routes[target]) {
        await page.waitForFunction(delta => parseFloat(document.querySelector('main').style.translate) === -24 * delta, delta);
        assert.equal(await page.locator('.phone-swipe-preview').count(), 0);
      }
      if (routes[target]) {
        await page.locator('html[data-page-swiping=drag]').waitFor();
        assert.deepEqual(await dock.boundingBox(), initial);
        if (fab) {
          assert.deepEqual(await add.boundingBox(), fab);
          assert.ok(await add.evaluate(el => {
            const r = el.getBoundingClientRect();
            return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
          }));
        }
      }
      await client.send('Input.dispatchTouchEvent', {type:'touchEnd', touchPoints:[]});
      if (routes[target]) {
        await page.waitForURL(url => url.pathname+url.search === '/' + routes[target]);
        await page.locator('[data-rail-page="' + dockIds[target] + '"][data-dock-active]').waitFor();
        await page.locator('.phone-swipe-window').waitFor({state:'detached'});
        assert.equal(await page.locator('html[data-swipe-arrival]').count(), 1);
      } else {
        await page.waitForFunction(() => !document.documentElement.hasAttribute('data-page-swiping'));
        assert.equal(new URL(page.url()).pathname, '/' + routes[index]);
        assert.equal(await page.locator('.phone-swipe-window').count(), 0);
      }
    }
    await swipe(0, -1);
    await swipe(0, 1);
    await swipe(1, 1);
    await swipe(2, 1);
    await swipe(3, 1);
    await page.locator('[data-tool=tally]').tap();
    await page.locator('#tally-add-open').tap();
    await page.locator('#tally-add-sheet').waitFor();
    await client.send('Input.dispatchTouchEvent', {type:'touchStart', touchPoints:[{x:240,y:160}]});
    await client.send('Input.dispatchTouchEvent', {type:'touchMove', touchPoints:[{x:60,y:160}]});
    await client.send('Input.dispatchTouchEvent', {type:'touchEnd', touchPoints:[]});
    assert.equal(new URL(page.url()).pathname, '/tally.html');
    await page.locator('#tally-add-close').tap();
    await page.locator('#tally-add-sheet').waitFor({state:'hidden'});
    await page.waitForFunction(() => !document.body.classList.contains('tally-sheet-open'));
    await page.locator('#bento-menu-toggle').tap();
    await swipe(3, -1);
    await swipe(2, -1);
    await swipe(1, -1);
    assert.equal(await page.locator('.task-filter-content #task-select-mode').count(), 1);
    assert.equal(await page.locator('#focus-sheet').count(), 1);
    assert.equal(await page.locator('.phone-day-plan').count(), 1);
    assert.equal(await page.locator('#task-select-mode').count(), 1);
    assert.equal(await page.evaluate(() => typeof window.DailySpaceFocus.open), 'function');
  });

  await t.test('tool links accept horizontal drags, suppress compatibility clicks, track the lens and retain taps', async () => {
    const page = await pageFor(); await page.goto(base + '/tools.html');
    const card = page.locator('a.toolbox-card[data-tool=notes]');
    await card.scrollIntoViewIfNeeded();
    const box = await card.boundingBox(), x = Math.round(box.x + 70), y = Math.round(box.y + box.height / 2);
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, at) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at == null ? [] : [{ x: at, y }] });
    const lens = () => page.locator('.bento-rail-lens').evaluate(el => el.getBoundingClientRect().x);
    await page.locator('.dock-ready').waitFor();
    const source = await lens();
    // Last page: outward drag damps at 24px and returns without a destination pane.
    await touch('touchStart', 265); await touch('touchMove', 85);
    await page.waitForFunction(() => document.querySelector('main').style.translate === '-24px');
    assert.equal(await page.locator('.phone-swipe-preview').count(), 0);
    await touch('touchEnd'); await page.waitForFunction(() => !document.documentElement.hasAttribute('data-page-swiping'));
    assert.ok(page.url().endsWith('/tools.html'));
    await touch('touchStart', x); await touch('touchMove', x + 75);
    await page.waitForFunction(() => document.querySelector('main').style.translate === '75px');
    const step = await page.locator('[data-rail-page=tools]').evaluate(el => el.getBoundingClientRect().x - document.querySelector('[data-rail-page=planner]').getBoundingClientRect().x);
    assert.ok(Math.abs((source - await lens()) - 75 / 390 * step) < 2);
    await touch('touchMove', x + 27); await touch('touchEnd');
    assert.equal(await card.evaluate(el => el.dispatchEvent(new MouseEvent('click', { bubbles:true, cancelable:true, detail:1 }))), false);
    await page.waitForFunction(() => !document.documentElement.hasAttribute('data-page-swiping'));
    assert.ok(Math.abs(await lens() - source) < 1);
    await page.evaluate(() => {
      sessionStorage.setItem('daily-space-dock-transition-v1', JSON.stringify({ from:0, to:'/tally.html', at:Date.now() }));
      document.addEventListener('transitionend', event => {
        if (event.propertyName === 'translate') event.stopImmediatePropagation();
      }, true);
      window.addEventListener('pagehide', () => sessionStorage.setItem('dock-stale-on-exit', String(sessionStorage.getItem('daily-space-dock-transition-v1'))), { once:true });
    });
    await touch('touchStart', x); await touch('touchMove', x + 165);
    assert.equal(await page.locator('.phone-swipe-tool').count(), 3);
    await touch('touchEnd'); await page.waitForURL('**/planner.html');
    assert.equal(await page.evaluate(() => sessionStorage.getItem('dock-stale-on-exit')), 'null');
    await page.goto(base + '/tools.html'); await card.tap(); await page.waitForURL('**/notes.html');
  });

  await t.test('phone swipe drops private previews on account changes and rejects a foreign handoff', async () => {
    const page = await pageFor();
    const email = 'swipe@example.test';
    await page.addInitScript(email => {
      const user = { email, userId: email, provider: 'Google', label: 'Swipe test' };
      localStorage.setItem('daily-space-auth-v1', JSON.stringify(user));
      localStorage.setItem('daily-space-workspace-owner-v1', JSON.stringify({owner: email}));
    }, email);
    await page.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname;
      const json = path === '/api/auth/me' ? {user:{email, userId:email, provider:'Google', label:'Swipe test'}}
        : path === '/api/user/snapshot' ? {ok:true, revision:1, payload:{}, updatedAt:'2026-11-13T09:00:00Z'}
        : {notifications:[], tasks:[], workspaces:[], accounts:[]};
      return route.fulfill({json});
    });
    await openPhone(page);
    await page.waitForFunction(email => window.DailySpaceWorkbenchPreferences.ready() && window.DailySpaceView.owner() === email, email);
    const cdp = await page.context().newCDPSession(page);
    let y = await page.locator('.phone-daily-brand strong').evaluate(el=>el.getBoundingClientRect().y + el.offsetHeight/2);
    const touch = (type, x) => cdp.send('Input.dispatchTouchEvent', {type, touchPoints: type === 'touchEnd' ? [] : [{x,y}]});
    await touch('touchStart', 260);
    await touch('touchMove', 85);
    await page.locator('.phone-swipe-preview').waitFor();
    await touch('touchEnd');
    await page.waitForURL('**/planner.html');
    await page.locator('#planner-month-title').scrollIntoViewIfNeeded();
    y = await page.locator('#planner-month-title').evaluate(el=>el.getBoundingClientRect().y + el.offsetHeight/2);
    await touch('touchStart', 90);
    await touch('touchMove', 255);
    await page.locator('.phone-swipe-preview').waitFor();
    await page.evaluate(() => {
      localStorage.setItem('daily-space-auth-v1', JSON.stringify({email:'other@example.test'}));
      window.dispatchEvent(new StorageEvent('storage', {key:'daily-space-auth-v1'}));
    });
    await page.locator('.phone-swipe-preview').waitFor({state:'detached'});
    await touch('touchEnd');
    assert.match(page.url(), /planner\.html/);
    await page.evaluate(() => sessionStorage.setItem('dayfly-phone-page-swipe', JSON.stringify({
      at: Date.now(), owner:'other@example.test', source:'planner.html', target:'todo-m.html?view=tasks',
    })));
    await page.goto(base + '/todo-m.html?view=tasks');
    assert.equal(await page.locator('html[data-swipe-arrival]').count(), 0);
  });

  await t.test('editorial day follows local time and capture controls clear the dock in both themes', async () => {
    const page = await pageFor(); await openPhone(page);
    assert.equal(await page.locator('.editorial-hero time').textContent(),'November 13');
    assert.equal(await page.locator('.editorial-month-label').textContent(),'Fri');
    assert.equal(await page.locator('.phone-daily-progress, .hours-scrubber, .editorial-hero canvas').count(),0);
    for (const [route,button] of [['todo-m','#m-add-task'],['calendar','#calendar-capture'],['tally','#tally-add-open']]) {
      await page.goto(base+'/'+route+'.html'+(route==='todo-m'?'?view=tasks':''));
      if (route === 'calendar') {
        const month = page.locator('.editorial-calendar-hero .editorial-numeral');
        const singleLine = await month.evaluate(el => {
          const bounds = el.getBoundingClientRect();
          return bounds.height <= Math.ceil(parseFloat(getComputedStyle(el).lineHeight));
        });
        assert.ok(singleLine, 'month numeral fits one line');
        assert.ok((await page.locator('#calendar-range > div').boundingBox()).width >= 70, 'week and event summary has reading width');
      }
      if (route === 'calendar' || route === 'tally') {
        const menu = page.locator(route === 'calendar' ? '.editorial-reminder-actions' : '.editorial-period').first();
        await menu.locator('summary').click();
        const controls = route === 'calendar'
          ? ['#calendar-prev', '#calendar-next', '#calendar-today', '.editorial-reminder-actions[open] .calendar-item-delete']
          : ['#tally-prev', '#tally-next'];
        for (const selector of controls) {
          const target = await page.locator(selector).first().boundingBox();
          assert.ok(target && target.width >= 44 && target.height >= 44, selector + ' touch target');
        }
        await menu.locator('summary').click();
      }
      for (const theme of ['light','dark']) {
        await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
        const box = await page.locator(button).boundingBox(), dock = await page.locator('.bento-rail').boundingBox();
        assert.ok(box && box.width===box.height && box.width>=44 && box.y+box.height<dock.y,route+' '+theme);
        assert.equal(await page.locator(button).evaluate(el=>getComputedStyle(el).borderRadius),'50%');
        assert.equal(await page.evaluate(() => getComputedStyle(document.body).getPropertyValue('--dock-fade-height').trim()), '5.25rem');
        const fadeTop = await page.locator('.bento-rail').evaluate(rail =>
          rail.getBoundingClientRect().top + parseFloat(getComputedStyle(rail, '::before').top));
        assert.ok(fadeTop >= page.viewportSize().height - 84, 'dock backdrop stays inside the page fade');
        assert.equal(box.width, 48);
      }
    }
    const media = await page.context().newCDPSession(page);
    await media.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-transparency',value:'reduce'}]});
    assert.equal(await page.locator('#tally-add-open').evaluate(el=>getComputedStyle(el).backdropFilter),'none');
    for (const [theme, fill] of [['light','rgb(250, 249, 246)'],['dark','rgb(20, 23, 31)']]) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      const style = await page.locator('.bento-rail-nav').evaluate(el => {
        const css = getComputedStyle(el);
        return [css.backgroundColor, css.backdropFilter];
      });
      assert.deepEqual(style,[fill,'none'],'Reduced transparency keeps the '+theme+' Dock opaque');
    }
    assert.equal(await page.evaluate(()=>getComputedStyle(document.body,'::before').backgroundImage),'none');
  });

  await t.test('borderless dock keeps four named targets and a single inset lens in both themes', async () => {
    const page = await pageFor({viewport:{width:320,height:660}});
    await openPhone(page);
    const nav = page.locator('.bento-rail-nav.dock-ready');
    await nav.waitFor();
    assert.equal(await nav.getByRole('link').count(), 4);
    assert.equal(await nav.locator('#bento-menu-toggle svg rect').count(), 4);
    for (const [theme, locale, names] of [
      ['light', 'en', ['ghostly', 'Tasks', 'Projects', 'More']],
      ['dark', 'zh', ['ghostly', '任务', '项目', '更多']],
    ]) {
      await page.evaluate(([theme, locale]) => {
        window.DailySpaceI18n.setLocale(locale);
        document.documentElement.dataset.theme = theme;
      }, [theme, locale]);
      await settled(page);
      for (const name of names) {
        const tab = nav.getByRole('link', { name, exact: true });
        const box = await tab.boundingBox();
        assert.ok(box.width >= 44 && box.height === 48, name);
        assert.equal((await tab.locator('svg').boundingBox()).width, 26);
        assert.equal((await tab.locator('.bento-rail-sr').boundingBox()).width, 1);
      }
      const surfaces = await page.locator('.bento-rail, .bento-rail-nav').evaluateAll(nodes =>
        nodes.map(node => {
          const css = getComputedStyle(node);
          return [css.backgroundColor, css.backgroundImage, css.borderTopWidth, css.boxShadow, css.backdropFilter];
        }));
      assert.deepEqual(surfaces[0], ['rgba(0, 0, 0, 0)', 'none', '0px', 'none', 'none']);
      assert.match(surfaces[1][0], /0\.78\)$/);
      assert.deepEqual(surfaces[1].slice(1), ['none','0px','none','blur(18px)']);
      const current = nav.locator('[aria-current="page"][data-dock-active]');
      assert.equal(await current.getAttribute('data-rail-page'), 'tasks');
      const lens = await nav.locator('.bento-rail-lens').evaluate(node => {
        const rect = node.getBoundingClientRect(), pill = getComputedStyle(node, '::before');
        return {center: rect.x + rect.width / 2, width: parseFloat(pill.width),
          height: parseFloat(pill.height), fill: pill.backgroundColor, opacity: getComputedStyle(node).opacity};
      });
      const target = await current.boundingBox();
      assert.ok(Math.abs(lens.center - target.x - target.width / 2) < 1);
      assert.ok(lens.width > 0 && lens.width < target.width && lens.height === 44);
      assert.notEqual(lens.fill, 'rgba(0, 0, 0, 0)');
      assert.equal(lens.opacity, '1');
    }
    await nav.locator('[data-rail-page=tasks]').focus();
    await page.keyboard.press('Tab');
    const focused = nav.locator('[data-rail-page=planner]:focus-visible');
    assert.equal(await focused.evaluate(el => getComputedStyle(el).outlineStyle), 'solid');
    await page.keyboard.press('Enter');
    await page.waitForURL('**/planner.html');
    await nav.locator('[data-rail-page=planner][data-dock-active]').waitFor();
  });

  await t.test('Pure Paper shows three linked figures on one line and advances the next appointment without writing tasks', async () => {
    const page = await pageFor();
    await openPhone(page);
    const snapshot = () => page.evaluate(() => localStorage.getItem('todo-app-v2'));
    const before = await snapshot();
    await openHomeTools(page); const next = page.locator('[data-phone-summary=next]');
    assert.match(await next.innerText(), /Prepare the design review/);
    const links = page.locator('.phone-overview-summary a');
    const rects = await links.evaluateAll(list => list.map(el => el.getBoundingClientRect().toJSON()));
    assert.equal(rects.length,3);
    assert.ok(rects.every((r,i) => r.height >= 44 && r.right <= 390 && Math.abs(r.y-rects[0].y)<1 && (!i || r.left>=rects[i-1].right)), JSON.stringify(rects));
    await page.clock.fastForward('05:05:00');
    assert.match(await next.textContent(), /14:00.*Meet the client/);
    assert.equal(await snapshot(), before);
    await next.click();
    await page.waitForURL('**/calendar.html?focus=reminder&id=meeting');
  });

  await t.test('Pure Paper keeps the date and rail readable through a desktop resize', async () => {
    const page = await pageFor({isMobile:false,hasTouch:false,viewport:{width:1440,height:900}});
    await page.goto(base+'/todo.html?view=tasks');
    await openHomeTools(page); for (const width of [1440,820,1024,1440]) {
      await page.setViewportSize({width,height:820});
      await settled(page);
      assert.equal((await page.locator('.bento-rail').boundingBox()).width,60);
      assert.equal(await page.locator('.workbench-date').innerText(),'November 13');
      assert.equal(await page.locator('.hours-sky, .hours-scrubber').count(),0);
      assert.equal(await page.locator('.workbench-overview-grid section:visible').count(),3);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth),width);
    }
    await page.locator('[data-workbench-settings]').click();
    await page.locator('.workbench-settings-panel').waitFor();
  });

  await t.test('Pure Paper reveals actions on focus, preserves the task time and omits the repeated Today date', async () => {
    const page = await pageFor({isMobile:false,hasTouch:false,viewport:{width:1440,height:900}});
    await page.goto(base+'/todo.html#today');
    const input = page.locator('#todo-input');
    const opacity = selector => page.locator('#add-form '+selector).evaluate(el => getComputedStyle(el).opacity);
    assert.equal(await opacity('.add-form-submit'),'1');
    assert.equal(await page.locator('#deadline-trigger').isVisible(),false);
    await input.focus();
    assert.equal(await opacity('.add-form-submit'),'1');
    assert.equal(await page.locator('[data-id=plain] .todo-due').count(),0);
    assert.equal(await page.locator('#todo-list [data-id=timed] .todo-due').innerText(),'11:00');
    await input.fill('A new task');
    await page.locator('#add-form .add-form-submit').click();
    await page.getByText('A new task',{exact:true}).first().waitFor();
    await openHomeTools(page); await page.locator('[data-task-filters-open]').click();
    await page.locator('.task-filter-content').waitFor();
  });

  await t.test('a wide touchscreen opens quick entry instead of tapping invisible actions', async () => {
    const page = await pageFor({viewport:{width:1180,height:820}});
    await page.goto(base+'/todo.html?view=tasks');
    assert.ok(await page.evaluate(()=>matchMedia('(hover:none)').matches));
    const submit = page.locator('#add-form .add-form-submit');
    const rect = await submit.boundingBox();
    assert.equal(await submit.evaluate(el=>getComputedStyle(el).opacity),'1');
    await page.touchscreen.tap(rect.x+rect.width/2,rect.y+rect.height/2);
    assert.ok(await page.locator('#todo-input').evaluate(el=>document.activeElement===el));
    await page.locator('#todo-input').fill('Tablet entry');
    await submit.tap();
    await page.getByText('Tablet entry',{exact:true}).first().waitFor();
  });

  await t.test('the desktop summary has independent Calendar, Tally, Inbox and Focus actions', async () => {
    const page = await pageFor({viewport:{width:1440,height:900},hasTouch:false,isMobile:false});
    await page.goto(base+'/todo.html?view=tasks');
    await page.evaluate(() => {
      localStorage.setItem('dayfly-notes-v1', JSON.stringify({version:1,notes:[{id:'a',body:'Organize me',tags:[]}]}));
      window.dispatchEvent(new CustomEvent('daily-space-notes-updated'));
    });
    for (const [selector, path] of [
      ['.overview-agenda-card h2', 'calendar.html#today'],
      ['.overview-spend-link strong', 'tally.html'],
      ['.overview-notes-link','notes.html?filter=inbox'],
    ]) {
      await openHomeTools(page);
      if (selector.endsWith('h2')) {
        const box = await page.locator(selector).boundingBox();
        await page.mouse.click(box.x+5, box.y+5);
      } else await page.locator(selector).click();
      await page.waitForURL(base+'/'+path);
      await page.goto(base+'/todo.html?view=tasks');
    }
    await openHomeTools(page); const start = page.locator('[data-focus-card-start]');
    assert.equal(await start.innerText(),'Start 25:00');
    await start.click();
    await page.locator('#focus-sheet').waitFor();
    assert.equal(await page.evaluate(()=>window.DailySpaceFocus.read().active.targetMs), 25*60*1000);
  });

  await t.test('Pure Paper desktop shows the next plan and leaves agent confirmation to the user', async () => {
    const page = await pageFor({ viewport: { width: 1440, height: 900 }, hasTouch: false, isMobile: false });
    await page.goto(base + '/todo.html?view=tasks');
    assert.equal(await page.locator('.overview-agenda-link').textContent(), 'Prepare the design review');
    assert.equal(await page.locator('.hours-ask, [data-overview-agent]').count(), 0);
    await page.locator('[data-workspace-agent]').click();
    assert.equal(await page.locator('.todo-agent-input').inputValue(), '');
    assert.equal(await page.locator('.todo-agent-panel').isVisible(), true);
    await page.locator('.todo-agent-input').fill('An unsent draft');
    await page.keyboard.press('Escape');
    await page.locator('#todo-agent-overlay').waitFor({state: 'hidden'});
    await page.locator('[data-workspace-agent]').click();
    assert.equal(await page.locator('.todo-agent-input').inputValue(), 'An unsent draft');
    await page.keyboard.press('Escape');
    await page.locator('#todo-agent-overlay').waitFor({state: 'hidden'});
    await page.click("#home-manual");
    for (const width of [820, 1024, 1140, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await settled(page);
      const fields = await page.locator('#add-form :is(#todo-input, .deadline-field, .workspace-task-shortcuts button, .quick-task-voice, .add-form-submit)').evaluateAll(els =>
        els.map(el => el.getBoundingClientRect().toJSON()).filter(rect => rect.width));
      assert.ok(fields.length >= 4);
      assert.ok(fields[0].width > 60, 'task text has room at ' + width);
      assert.ok(fields.every((rect, i) => Math.abs(rect.y - fields[0].y) < 1 && (!i || rect.x >= fields[i-1].right)), 'one ordered row at ' + width);
      assert.ok(await page.locator('#add-form .add-form-submit').evaluate(el => el === el.parentElement.lastElementChild));
      for (const [i, a] of fields.entries()) for (const b of fields.slice(i + 1)) {
        assert.ok(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top, 'Overlapping quick entry at ' + width);
      }
    }
  });

  await t.test('daily dashboard shows live totals and the next plan above the dock',async()=>{
    const page=await pageFor();await openPhone(page);
    await openHomeTools(page); const glance=page.locator('.phone-overview-summary'),toggle=page.locator('[data-phone-overview-toggle]');
    assert.equal(await toggle.getAttribute('aria-expanded'),'false');assert.equal(await page.locator('.phone-overview-grid').isVisible(),false);
    assert.match(await page.locator('[data-phone-summary=tasks]').textContent(),/3.*tasks/);
    assert.match(await page.locator('[data-phone-summary=next]').textContent(),/11:00.*Prepare the design review/);
    assert.equal(await page.locator('[data-workbench-section=agenda]').isVisible(),false,'The compact summary is the only phone next-arrangement card, including when a future timed task exists');
    for (const selector of ['[data-phone-summary=tasks]', '[data-phone-overview=spend]', '.phone-notes-inbox']) {
      const metric = selector.includes('summary=tasks') ? page.locator('.task-planning-bar').locator(selector) : glance.locator(selector);
      assert.ok(await metric.isVisible());
      const box = await metric.boundingBox();
      assert.ok(box.y + box.height < 724);
    }
    assert.equal(await glance.locator('[data-phone-overview=spend]').getAttribute('href'),'tally.html');
    assert.equal(await page.locator('[data-workbench-section=spend]').isVisible(),false,'Only the interactive glance shows the phone spending total');
    assert.equal(await page.locator('#daily-loop-reminders').getAttribute('href'),'calendar.html');
    const firstTask = await page.locator('#todo-list .todo-check').first().boundingBox();
    assert.ok(firstTask && firstTask.y + firstTask.height < 730, 'First task is actionable above the dock on entry');
    assert.equal(await page.locator('.phone-daily-progress').count(), 0);
    await toggle.click();assert.equal(await page.locator('.phone-overview-grid').isVisible(),true);assert.equal(await page.locator('[data-phone-overview=projects] .phone-overview-value').textContent(),'0');
    assert.ok(await page.locator('[data-phone-overview=projects]').isVisible());
    await page.reload();assert.equal(await toggle.getAttribute('aria-expanded'),'true');
    await toggle.click();await page.reload();assert.equal(await toggle.getAttribute('aria-expanded'),'false');
    await openHomeTools(page); await page.locator('[data-phone-summary=tasks]').click();assert.equal(await page.evaluate(()=>window.DailySpaceTodo.getPlanningView().mode),'tasks');
  });

  await t.test('agenda and spending visibility carry through expanded glance and account transitions',async()=>{
    const page=await pageFor();await openPhone(page);
    await page.evaluate(()=>window.DailySpaceWorkbenchPreferences.save({...window.DailySpaceWorkbenchPreferences.read(),phoneOverviewExpanded:true,hidden:['agenda','spend']}));await settled(page);
    assert.equal(await page.locator('[data-phone-summary=next]').isVisible(),false);assert.equal(await page.locator('[data-phone-overview=schedule]').isVisible(),false);assert.equal(await page.locator('[data-phone-overview=spend]').isVisible(),false);
    const before=await page.evaluate(()=>localStorage.getItem('daily-space-workbench-v1'));
    await page.evaluate(()=>{document.documentElement.dataset.workspaceLocked='true';window.dispatchEvent(new CustomEvent('daily-space-user-sync-updated'));});await settled(page);
    assert.equal(await page.locator('.phone-workbench-overview').isVisible(),false);assert.equal(await page.locator('[data-phone-summary=next]').getAttribute('href'),'calendar.html#today');
    await page.locator('[data-phone-overview-toggle]').dispatchEvent('click');assert.equal(await page.evaluate(()=>localStorage.getItem('daily-space-workbench-v1')),before);
  });

  await t.test('failed expansion keeps the previous choice and works at 320px with keyboard access',async()=>{
    const page=await pageFor({viewport:{width:320,height:568}});await openPhone(page);
    await page.evaluate(()=>{const write=Storage.prototype.setItem;Storage.prototype.setItem=function(key,value){if(key==='daily-space-workbench-v1')throw new Error('QuotaExceededError');return write.call(this,key,value);};});
    const toggle=page.locator('[data-phone-overview-toggle]');await toggle.focus();await page.keyboard.press('Enter');
    assert.equal(await toggle.getAttribute('aria-expanded'),'false');assert.match(await page.locator('.phone-overview-error').textContent(),/Could not save/);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    for(const item of await page.locator('.phone-overview-summary button,.phone-overview-summary a').all()){const box=await item.boundingBox();if(box)assert.ok(box.width>=44&&box.height>=44,JSON.stringify(box));}
  });

  await t.test('Customize keeps the overview draft and desktop promotes focus while details remain usable',async()=>{
    const page=await pageFor();await openPhone(page);await page.locator('.editorial-home-menu summary').click();await page.locator('[data-workbench-settings]').click();const settings=page.locator('#workbench-settings');await settings.locator('[data-phone-overview-preference]').selectOption('expanded');await page.goBack();await settings.waitFor({state:'hidden'});await page.locator('[data-workbench-settings]').click();assert.equal(await settings.locator('[data-phone-overview-preference]').inputValue(),'expanded');await settings.locator('button[type=submit]').click();await settings.waitFor({state:'hidden'});assert.equal(await page.locator('[data-phone-overview-toggle]').getAttribute('aria-expanded'),'true');
    const desktop=await pageFor({isMobile:false,hasTouch:false,viewport:{width:1280,height:768}});await desktop.goto(`${base}/todo.html?view=tasks`,{waitUntil:'load'});
    await openHomeTools(desktop);
    const primary=await desktop.locator('[data-focus-card-start]').evaluate(el=>({background:getComputedStyle(el).backgroundColor,token:getComputedStyle(document.documentElement).getPropertyValue('--primary').trim(),color:getComputedStyle(el).color}));
    assert.notEqual(primary.background,'rgba(0, 0, 0, 0)');assert.notEqual(await desktop.locator('.overview-focus-open').evaluate(el=>getComputedStyle(el).backgroundColor),primary.background);
    await desktop.locator('.overview-focus-open').click();await desktop.locator('.task-desktop-editor').waitFor({state:'visible'});await desktop.goBack();await desktop.locator('.task-desktop-editor').waitFor({state:'hidden'});await desktop.locator('[data-focus-card-start]').click();await desktop.locator('#focus-sheet').waitFor({state:'visible'});
  });
  await t.test('a short phone exposes its first two title lines and checkbox above the New task action',async()=>{
    const page=await pageFor({viewport:{width:320,height:568}});await openPhone(page);await settled(page);
    await page.evaluate(()=>{const api=window.DailySpaceTodo,item=api.getTasks().find(task=>task.id==='timed');api.saveTask({...item,text:'Review the weekly research and choose the next important step for the project'},item.id);api.setPriority(item.id,'high');api.pinTask(item.id,true);});await settled(page);
    async function checkTitle(){
      await page.locator('#todo-list .todo-item').first().evaluate(row => row.scrollIntoView({block:'center',behavior:'instant'}));
      await settled(page);
      const geometry=await page.locator('#todo-list .todo-item').first().evaluate(row=>{
        const label=row.querySelector('.todo-label'),range=document.createRange();range.selectNodeContents(label);
        const lines=[...range.getClientRects()].filter(rect=>rect.width&&rect.height).slice(0,2).map(rect=>({left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom,hit:row.contains(document.elementFromPoint((rect.left+rect.right)/2,(rect.top+rect.bottom)/2))}));
        const action=document.getElementById('m-add-task').getBoundingClientRect(),check=row.querySelector('.todo-check-target').getBoundingClientRect();
        return{id:row.dataset.id,text:label.textContent,lines,action:{left:action.left,right:action.right,top:action.top,bottom:action.bottom},checkboxVisible:row.contains(document.elementFromPoint(check.x+check.width/2,check.y+check.height/2))};
      });
      assert.equal(geometry.lines.length,2,'The regression uses a genuinely wrapped long title: '+JSON.stringify(geometry));assert.ok(geometry.checkboxVisible,JSON.stringify(geometry));
      for(const line of geometry.lines){assert.ok(line.hit,JSON.stringify(geometry));const a=geometry.action;assert.equal(line.left<a.right&&line.right>a.left&&line.top<a.bottom&&line.bottom>a.top,false,JSON.stringify(geometry));}
    }
    await checkTitle();assert.equal(await page.locator('.workbench-intro').isVisible(),false);
    await page.evaluate(()=>{const row=document.querySelector('.workspace-save-status');row.hidden=false;row.querySelector('span').textContent='Device storage failed · sync paused';row.querySelector('button').hidden=false;});await settled(page);
    assert.equal(await page.locator('.workspace-save-status').isVisible(),true,'A real visible sync/storage failure is never hidden by the compact rule');await checkTitle();
    for(const item of await page.locator('.page-action-cluster button,.phone-overview-summary button,.phone-overview-summary a').all()){const box=await item.boundingBox();if(box)assert.ok(box.width>=44&&box.height>=44,JSON.stringify(box));}
  });
  assert.deepEqual(errors,[]);
});

test('home greeting follows local boundaries, profile, visibility and language', async t => {
  const { base } = await startTestServer(t);
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
    args: process.env.CHROMIUM_NO_SANDBOX === '1' ? ['--no-sandbox'] : [] });
  t.after(() => browser.close());
  for (const width of [1440, 390, 320]) {
    const phone = width < 820;
    const page = await browser.newPage({ viewport: {width, height: 844}, timezoneId: 'Asia/Kuala_Lumpur',
      isMobile: phone, hasTouch: phone, serviceWorkers: 'block' });
    await page.route('https://**/*', route => route.abort());
    await page.addInitScript(() => {
      localStorage.setItem('daily-space-language-v1', 'en');
      sessionStorage.setItem('daily-space-guest-save-dismissed-v1', '1');
    });
    await page.clock.install({ time: new Date('2026-12-15T04:59:00+08:00') });
    await page.clock.pauseAt(new Date('2026-12-15T04:59:59+08:00'));
    await page.goto(base + (phone ? '/todo-m.html?view=tasks' : '/todo.html?view=tasks'));
    const greeting = page.locator('.home-greeting');
    await greeting.waitFor();
    assert.equal(await greeting.evaluate(el => getComputedStyle(el).textTransform), 'none');
    assert.equal(await greeting.textContent(), 'Good evening');
    await page.clock.fastForward(1000);
    assert.equal(await greeting.textContent(), 'Good morning');
    await page.clock.fastForward(390 * 60000);
    assert.equal(await greeting.textContent(), 'Good afternoon');
    await page.clock.fastForward(390 * 60000);
    assert.equal(await greeting.textContent(), 'Good evening');
    const profile = data => page.evaluate(data => {
      if (data) localStorage.setItem('daily-space-auth-v1', JSON.stringify({provider:'Google', ...data}));
      else localStorage.removeItem('daily-space-auth-v1');
      window.dispatchEvent(new Event('daily-space-auth-updated'));
    }, data);
    await profile({displayName:'Junrong', name:'J', label:'Other'});
    assert.equal(await greeting.textContent(), 'Good evening, Junrong');
    await page.evaluate(() => window.DailySpaceI18n.setLocale('zh'));
    assert.equal(await greeting.textContent(), '晚上好，Junrong');
    await page.clock.setSystemTime(new Date('2026-12-16T05:00:00+08:00'));
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    assert.equal(await greeting.textContent(), '早安，Junrong');
    await profile({name:'@Junrong'});
    assert.equal(await greeting.textContent(), '早安，@Junrong');
    if (phone) {
      assert.equal(await page.locator('.editorial-hero .home-greeting bdi').evaluate(el=>getComputedStyle(el).fontWeight),'500');
      await page.locator('.editorial-home-menu summary').click();
      assert.ok(await page.locator('.editorial-home-menu').evaluate(el => el.open));
      await page.locator('.editorial-home-menu summary').click();
    } else {
      assert.equal(await greeting.evaluate(el =>
        el.getBoundingClientRect().top - el.parentElement.querySelector('.workbench-header-context').getBoundingClientRect().bottom), 8);
    }
    await profile({email:'testuser@example.test'});
    assert.equal(await greeting.textContent(), '早安，testuser');
    await profile({label:'LongName'.repeat(30)});
    for (const theme of ['light','dark']) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      assert.ok(await greeting.evaluate(el => {
        const right = document.querySelector('.page-action-cluster').getBoundingClientRect().left;
        return el.getBoundingClientRect().right <= right && el.clientWidth > 0 &&
          el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === 'ellipsis';
      }), width + ' ' + theme);
    }
    await profile(null);
    assert.equal(await greeting.textContent(), '早安');
    await page.close();
  }
});

test('phone cold start stages long lists, cancels stale batches and warms only adjacent static files', {timeout: 60000}, async t => {
  const {base} = await startTestServer(t);
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
    args: process.env.CHROMIUM_NO_SANDBOX === '1' ? ['--no-sandbox'] : [] });
  t.after(() => browser.close());
  for (const mode of ['normal','return','filter','lock','owner','scroll','deep','select','desktop']) {
    const phone = mode !== 'desktop';
    const page = await browser.newPage({viewport:{width:phone?390:1440,height:844}, isMobile:phone, hasTouch:phone, serviceWorkers:'block'});
    page.setDefaultTimeout(6000);
    await page.route('https://**/*', r => r.abort());
    await page.addInitScript(mode => {
      const today = new Date();
      today.setMinutes(today.getMinutes()-today.getTimezoneOffset());
      localStorage.setItem('todo-app-v2',JSON.stringify({categories:[],todos:Array.from({length:96}, (_,i)=>({
        id:'stage'+i, text:'Sample '+i, dueDate:today.toISOString().slice(0,10), completed:false
      }))}));
      sessionStorage.setItem('daily-space-guest-save-dismissed-v1','1');
      if (mode === 'return') sessionStorage.setItem('dayfly-phone-page-swipe', JSON.stringify({
        source:'planner.html',target:'todo-m.html?view=tasks',owner:'guest',at:Date.now()
      }));
      if (mode === 'scroll') sessionStorage.setItem('daily-space-view:guest:todo',JSON.stringify({scroll:480,filter:'today'}));
      if (mode === 'filter') Object.defineProperty(navigator, 'connection', {value:{saveData:true}});
      window.addEventListener('DOMContentLoaded', () => {
        window.initialRows = document.querySelectorAll('#todo-list > .todo-item').length;
        if (mode === 'filter') window.DailySpaceTodo.setPlanningView({filter:'completed'});
        if (mode === 'owner') {
          localStorage.setItem('daily-space-auth-v1', JSON.stringify({email:'next@example.test'}));
          localStorage.setItem('todo-app-v2', JSON.stringify({categories:[],todos:[]}));
          window.dispatchEvent(new Event('daily-space-auth-updated'));
          window.dispatchEvent(new StorageEvent('storage',{key:'todo-app-v2'}));
        }
        if (mode === 'lock') document.documentElement.dataset.workspaceLocked='true';
        if (mode === 'select') document.querySelector('#task-select-mode').click();
      });
    },mode);
    await page.goto(base+(phone?'/todo-m.html?view=tasks':'/todo.html?view=tasks')+(mode==='deep'?'&focus=stage4':''));
    const rows = page.locator('#todo-list > .todo-item');
    const first = await page.evaluate(()=>window.initialRows);
    if (mode === 'return') {
      assert.equal(first,15);
      await page.locator('.phone-swipe-window').waitFor({state:'detached'});
      await page.locator('.task-filter-content #task-select-mode').waitFor({state:'attached'});
      await page.waitForFunction(()=>document.querySelectorAll('#todo-list > .todo-item').length===96);
    }
    if (phone && !['scroll','deep'].includes(mode)) assert.ok(first>=12 && first<96, mode+' first render '+first);
    else assert.equal(first,96);
    await page.evaluate(()=>new Promise(resolve=>{
      let ticks=12;
      function frame(){ if (--ticks) requestAnimationFrame(frame); else resolve(); }
      requestAnimationFrame(frame);
    }));
    if (mode === 'lock') {
      assert.equal(await rows.count(), first);
      await page.evaluate(()=>{
        document.documentElement.dataset.workspaceLocked='false';
        window.dispatchEvent(new Event('daily-space-user-sync-updated'));
      });
    }
    assert.equal(await rows.count(), ['filter','owner'].includes(mode)?0:96,mode);
    if (mode === 'select') {
      await page.locator('#task-select-all').click();
      assert.equal(await page.locator('#todo-list .task-batch-check input:checked').count(),96);
    }
    const hints = page.locator('head link[rel=prefetch]');
    if (mode === 'normal') {
      await hints.first().waitFor({state:'attached'});
      assert.deepEqual(await hints.evaluateAll(links=>links.map(a=>new URL(a.href).pathname).sort()),['/planner.css','/planner.js']);
      assert.ok(await hints.evaluateAll(links=>links.every(a=>new URL(a.href).searchParams.has('v'))));
      assert.deepEqual(await rows.evaluateAll(nodes=>nodes.map(n=>n.dataset.id)),await page.evaluate(()=>DailySpaceTodo.getVisibleTasks().map(x=>x.id)));
      for (const [route,expected] of [
        ['planner',['/app.js','/todo-mobile.css','/toolbox-page.css','/toolbox-page.js']],
        ['tools',['/planner.css','/planner.js']]
      ]) {
        await page.goto(base+'/'+route+'.html');
        await hints.first().waitFor({state:'attached'});
        assert.deepEqual(await hints.evaluateAll(links=>links.map(a=>new URL(a.href).pathname).sort()),expected);
      }
    } else if (!phone || mode === 'filter') assert.equal(await hints.count(),0);
    await page.close();
  }
});
