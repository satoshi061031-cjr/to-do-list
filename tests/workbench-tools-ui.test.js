const { openHomeTools } = require('./home-controls');
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { startTestServer } = require('./test-server');
const { chromium } = require('playwright-core');

test('toolbox routes expose real tools and preserve the original records', { timeout: 120000 }, async t => {
  const { base } = await startTestServer(t, { localMcp: true, env: { APP_SESSION_SECRET: 'tools-ui-fixture' } });
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: process.env.CHROMIUM_NO_SANDBOX === '1' ? ['--no-sandbox'] : [] }); t.after(() => browser.close());
  const errors = [];
  async function pageFor(width = 390, file = 'tools.html') {
    const context = await browser.newContext({ viewport: { width, height: width < 820 ? 844 : 900 }, isMobile: width < 820, hasTouch: width < 820, serviceWorkers: 'block' }); t.after(() => context.close());
    const page = await context.newPage(); page.setDefaultTimeout(6000); page.on('pageerror', error => errors.push(error.message)); await page.route('https://**/*', route => route.abort());
    await page.addInitScript(() => {
      if (sessionStorage.getItem('tools-fixture')) return;
      sessionStorage.setItem('tools-fixture', '1'); sessionStorage.setItem('daily-space-guest-save-dismissed-v1', '1'); localStorage.setItem('daily-space-language-v1', 'en');
      const day = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
      const yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1);
      localStorage.setItem('todo-app-v2', JSON.stringify({ categories: [{ id: 'work', name: 'Work' }], selectedCategoryKey: '__all__', custom: 'keep', todos: [
        { id: 'unfinished', text: 'Prepare project update', dueDate: day(yesterday), completed: false, categoryId: 'work', notes: 'Keep task details', sourceMailId: 'mail:keep' },
        { id: 'done', text: 'Finish research', dueDate: day(new Date()), completed: true, completedAt: Date.now() - 1000 },
      ] }));
    });
    await page.goto(`${base}/${file}`, { waitUntil: 'load' }); await page.waitForFunction(() => window.DailySpaceWorkbenchPreferences.ready()); return page;
  }
  for (const width of [320, 390, 1280, 1440]) await t.test(`${width}px navigation leads to the toolbox with named, reachable entries`, async () => {
    const page = await pageFor(width, width < 820 ? 'todo-m.html?view=tasks' : 'todo.html?view=tasks');
    assert.equal(await page.locator('[data-workbench-tools-trigger]').count(), 0);
    const first = page.locator('#todo-list .todo-item').first();
    if (width < 820) {
      await openHomeTools(page); const summary = page.locator('[data-phone-summary=tasks]');
      const dock = page.locator('#bento-menu-toggle');
      const summaryBox = await summary.boundingBox();
      const dockBox = await dock.boundingBox();
      assert.ok(summaryBox.y >= 0 && summaryBox.y + summaryBox.height <= dockBox.y);
      await first.scrollIntoViewIfNeeded();
      assert.ok(await first.evaluate(row => {
        const rect = row.getBoundingClientRect();
        return row.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
      }), 'A user can reach the first task beneath the dashboard');
      await dock.click();
    } else {
      assert.ok((await first.boundingBox()).y < 800);
      const link = page.locator('.bento-rail [data-rail-page=tools]');
      assert.equal(await link.locator('.bento-rail-sr').textContent(), 'Connections & MCP');
      await link.click();
    }
    await page.waitForURL(width<820?'**/tools.html':'**/tools.html#connections'); await page.locator('[data-tool=notes]').waitFor();
    const tools = await page.locator('.toolbox-card').evaluateAll(cards => cards.map(card => card.dataset.tool));
    if (width < 820) assert.ok(await page.getByRole('link',{name:'Projects · Personal & team'}).isVisible());
    const rest=['calendar','tally','notes','focus','templates','mail','travel','history','backup'];
    assert.deepEqual(tools, width<820?[...rest,'projectAccess']:['projectAccess',...rest]);
    assert.equal(await page.locator('#connections [data-tool=projectAccess]').getAttribute('href'),'planner.html?connect=1');
    assert.equal(await page.locator('#connections [data-tool=backup]').count(),0);
    assert.equal(await page.locator('.notes-launch').count(), 0);
    assert.equal(await page.locator('.bento-rail [data-rail-page=tools]').getAttribute('aria-current'), 'page');
    for (const el of await page.locator('.toolbox-card').all()) { const box = await el.boundingBox(); assert.ok(box.width >= 44 && box.height >= 44); }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  });
  await t.test('desktop destinations, filter categories, spending and Notes Inbox use their live records', async () => {
    const page = await pageFor(1600,'todo.html?view=tasks');
    assert.deepEqual(await page.locator('.bento-rail-nav a').evaluateAll(items => items.map(item=>item.dataset.railPage)), ['todo','tasks','calendar','planner','tally','tools']);
    assert.equal(await page.locator('#bento-menu-toggle').count(),0);
    await page.locator('.rail-account').click();
    await page.locator('.auth-modal').waitFor({state:'visible'}); await page.keyboard.press('Escape');
    assert.equal(await page.locator('.rail-account').evaluate(el=>el===document.activeElement),true);
    assert.equal(await page.locator('aside.sidebar').isVisible(),false);
    await openHomeTools(page); await page.locator('[data-task-filters-open]').click();
    await page.locator('.task-category-manager summary').click();
    await page.locator('#toggle-add-category').click();
    await page.locator('#new-category-name').fill('Travel notes');
    await page.locator('#save-category').click();
    assert.ok(await page.locator('#category-list').getByText('Travel notes',{exact:true}).isVisible());
    await page.keyboard.press('Escape');
    await page.evaluate(() => {
      localStorage.setItem('dayfly-notes-v1',JSON.stringify({notes:[{id:'capture',body:'Unfiled note'},{id:'filed',body:'Filed note',tags:['work']}]}));
      window.dispatchEvent(new Event('daily-space-agent-data-updated'));
    });
    const link=page.locator('.overview-notes-link');
    await link.getByText(/1/).waitFor(); await link.click();
    assert.equal(await page.locator('[data-note-filter=inbox]').getAttribute('aria-pressed'),'true');
    assert.deepEqual(await page.locator('[data-card-id]').evaluateAll(cards=>cards.map(card=>card.dataset.cardId)),['capture']);
  });
  await t.test('active Focus persists across workspace pages and controls the same stored session', async () => {
    const page = await pageFor(1280,'todo.html?view=tasks');
    const started = await page.evaluate(() => {
      const core = window.DailySpaceFocusCore;
      const session = core.start(null,{id:'unfinished',text:'Prepare project update'},1500000,Date.now()-64000);
      localStorage.setItem(core.KEY,JSON.stringify(session)); window.dispatchEvent(new Event('daily-space-focus-updated'));
      return session.active;
    });
    for (const route of ['calendar.html','planner.html','notes.html','mail.html','tally.html']) {
      await page.goto(base+'/'+route); const chip=page.locator('.page-action-cluster .header-focus');
      await chip.waitFor(); assert.match(await chip.textContent(),/^23:/);
      assert.equal(await page.evaluate(()=>window.DailySpaceFocus.read().active.startedAt), started.startedAt);
    }
    await page.locator('.header-focus').click();
    await page.getByRole('button',{name:'Pause',exact:true}).click();
    await page.goto(base+'/notes.html'); await page.locator('.header-focus').click();
    await page.getByRole('button',{name:'Resume',exact:true}).click();
    await page.getByRole('button',{name:'Finish & save',exact:true}).click();
    assert.equal(await page.locator('.header-focus').isVisible(),false);
    assert.equal(await page.evaluate(()=>window.DailySpaceFocus.read().sessions.at(-1).id),started.id);
  });
  await t.test('Agent restores bounded tab conversation, passes earlier turns and clears account data', async () => {
    const page = await pageFor(1280,'notes.html'), requests=[];
    await page.route('**/api/agent/status',r=>r.fulfill({json:{configured:true}}));
    await page.route('**/api/agent',r=>{requests.push(r.request().postDataJSON());return r.fulfill({json:{reply:'Sample reply',actions:[]}});});
    const send = async message => {await page.locator('.todo-agent-input').fill(message); await page.locator('.todo-agent-send').click();await page.waitForFunction(()=>!document.querySelector('.todo-agent-send').disabled);};
    await page.locator('[data-workspace-agent]').click(); await send('First sample');
    await page.goto(base+'/calendar.html'); await page.locator('[data-workspace-agent].has-conversation').waitFor();
    assert.equal(await page.locator('#todo-agent-overlay').isVisible(), false);
    await page.locator('[data-workspace-agent]').click(); await page.getByText('First sample',{exact:true}).waitFor();
    await send('Continue'); assert.equal(requests.at(-1).conversation[0].question,'First sample');
    await page.route('**/api/agent',r=>r.fulfill({status:503,json:{error:'Unavailable'}}));
    await send('Another question');
    assert.equal(await page.evaluate(()=>JSON.parse(sessionStorage.getItem('dayfly-agent-tab-chat-v1')).conversation.length),2);
    await page.unroute('**/api/agent'); await page.route('**/api/agent',r=>r.fulfill({json:{reply:'Available',actions:[]}}));
    await page.locator('#agent-clear-chat').click(); assert.equal(await page.locator('.has-conversation').count(),0);
    await send('Private sample');
    await page.evaluate(()=>{localStorage.setItem('daily-space-auth-v1',JSON.stringify({email:'another@example.test'}));window.dispatchEvent(new Event('daily-space-auth-updated'));});
    assert.equal(await page.locator('.has-conversation').count(),0);
    assert.equal(await page.evaluate(()=>sessionStorage.getItem('dayfly-agent-tab-chat-v1')),null);
  });
  await t.test('old Teamwork invitation retains its query and fragment and switches between Projects modes', async () => {
    const page = await pageFor(390,'teamwork.html?invite=fixture&source=email#join');
    await page.route('**/api/invites/fixture',r=>r.fulfill({json:{invite:{email:'invited@example.test',workspaceName:'Shared fixture'}}}));
    let returnTo;
    await page.route('**/api/auth/google/start',r=>{returnTo=r.request().postDataJSON().returnTo;return r.fulfill({json:{authUrl:base+'/planner.html?test-oauth'}});});
    await page.reload();await page.getByText(/Sign in as invited@example.test/).waitFor();
    const target = new URL(page.url());
    assert.equal(target.pathname,'/planner.html'); assert.equal(target.searchParams.get('invite'),'fixture');
    assert.equal(target.searchParams.get('mode'),'team'); assert.equal(target.searchParams.get('source'),'email'); assert.equal(target.hash,'#join');
    await page.locator('#team-sign-in').click(); await page.waitForURL('**/*test-oauth');
    assert.equal(returnTo,target.pathname+target.search+target.hash);
    await page.goto(target.href);
    await page.locator('[data-project-mode=personal]').click(); assert.ok(await page.locator('#personal-controls').isVisible());
    await page.locator('[data-project-mode=team]').click(); assert.ok(await page.locator('#team-controls').isVisible());
    assert.equal(await page.locator('.bento-rail-nav a').count(),4);
  });
  await t.test('MCP card verifies exactly the copyable link before indicating success', async () => {
    const page = await pageFor();
    const user = { provider: 'Google', label: 'Tester', email: 'connector@example.test' };
    await page.evaluate(user => {
      localStorage.setItem('daily-space-auth-v1', JSON.stringify(user));
      localStorage.setItem('daily-space-workspace-owner-v1', JSON.stringify({ owner: user.email }));
    }, user);
    await page.route('**/api/auth/me', route => route.fulfill({ json: { user } }));
    await page.route('**/api/user/snapshot', route => route.fulfill({ json: { revision: 1, payload: {} } }));
    const pathEndpoint = base + '/api/mcp/k/ui-test-key';
    let keyId = null, attempts = 0;
    await page.route('**/api/mcp/key', route => {
      if (route.request().method() === 'POST') {
        keyId = 'id';
        return route.fulfill({ json: { keyId, token: 'ui-test-key', endpoint: base + '/api/mcp', pathEndpoint } });
      }
      if (route.request().method() === 'DELETE') keyId = null;
      return route.fulfill({ json: { owner: user.email, keyId } });
    });
    await page.route(pathEndpoint, route => {
      attempts++;
      const { id, method } = route.request().postDataJSON();
      assert.equal(method, 'ping');
      return route.fulfill({ json: attempts === 1
        ? { jsonrpc: '2.0', id, error: { code: -32001, message: 'Inactive' } }
        : { jsonrpc: '2.0', id, result: {} } });
    });
    await page.reload();
    const card = page.locator('[data-connect]');
    await card.locator('summary').click();
    await card.getByRole('button', { name: 'Create key', exact: true }).click();
    await card.getByText('Key saved. The connector link could not be verified.').waitFor();
    assert.equal(await card.locator('input').last().inputValue(), pathEndpoint);
    assert.equal(await card.getByText('Verified', { exact: true }).count(), 0);
    await card.getByRole('button', { name: 'Verify link again' }).click();
    await card.getByText('Verified', { exact: true }).waitFor();
    assert.equal(attempts, 2);
    await page.evaluate(()=>{
      localStorage.setItem('dayfly-notes-v1',JSON.stringify({version:1,notes:[],categories:['Ideas']}));
      window.dispatchEvent(new Event('daily-space-notes-updated'));
    });
    assert.equal(await card.locator('dialog:modal').count(), 1);
    assert.equal(await card.locator('input').last().inputValue(),pathEndpoint);
    await page.keyboard.press('Escape');
    await card.locator('summary:focus').waitFor();
    await page.waitForFunction(() => !document.querySelector('[data-connect] input').value);
    assert.equal(await card.locator('input').last().inputValue(), '');
    await card.locator('summary').press('Enter');
    await card.getByRole('button', { name: 'Turn off', exact: true }).click();
    await card.getByText('No key is registered.').waitFor();
    assert.equal(await card.locator('input').last().inputValue(), '');
    await card.getByRole('button',{name:'Create key',exact:true}).click();
    await card.getByText('Verified',{exact:true}).waitFor();
    assert.equal(await card.locator('input').last().inputValue(),pathEndpoint);
    await page.evaluate(()=>{
      document.documentElement.dataset.workspaceOwner='other@example.test';
      window.dispatchEvent(new Event('daily-space-user-sync-updated'));
    });
    await card.locator('dialog').waitFor({state:'hidden'});
    assert.equal(await card.locator('input').last().inputValue(),'');
  });
  await t.test('a phone with an unresolved sync conflict can connect Codex to cloud tasks', async () => {
    const page = await pageFor();
    const user = { userId: 'conflict@example.test', email: 'conflict@example.test', provider: 'Google', label: 'Test' };
    const secret = crypto.createHash('sha256').update('tools-ui-fixture').digest('hex');
    const json = JSON.stringify(user);
    const cookie = Buffer.from(json).toString('base64url') + '.' + crypto.createHmac('sha256', secret).update(json).digest('base64url');
    await page.context().addCookies([{ name: 'daily_space_session', value: cookie, url: base }]);
    const date = await page.evaluate(() => new Intl.DateTimeFormat('sv-SE').format(new Date()));
    const cloud = { 'todo-app-v2': JSON.stringify({ todos: [{ id: 'cloud', text: 'Cloud task', dueDate: date, completed: false }] }) };
    const device = { todos: [{ id: 'phone', text: 'Phone draft', dueDate: date, completed: false }] };
    const snapshot = base + '/api/user/snapshot';
    const api = page.context().request;
    assert.equal((await api.put(snapshot, { data: { baseRevision: 0, payload: cloud } })).status(), 200);
    await page.evaluate(({ user, device }) => {
      localStorage.setItem('daily-space-auth-v1', JSON.stringify(user));
      localStorage.setItem('daily-space-workspace-owner-v1', JSON.stringify({ owner: user.email }));
      localStorage.setItem('daily-space-user-baseline-v1:' + user.email, 'previous shared revision');
      localStorage.setItem('todo-app-v2', JSON.stringify(device));
    }, { user, device });
    await page.reload();
    await page.waitForFunction(() => window.DailySpaceLedgerSync?.available());
    const card = page.locator('[data-connect]');
    await card.locator('summary').click();
    await card.getByRole('button', { name: 'Create key', exact: true }).click();
    await card.getByText('Verified', { exact: true }).waitFor();
    const link = await card.locator('input').last().inputValue();
    const response = await fetch(link, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_tasks', arguments: { view: 'today' } } }) });
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).result.structuredContent.tasks.map(task => task.text), ['Cloud task']);
    assert.ok(await page.evaluate(() => window.DailySpaceLedgerSync.available()));
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('todo-app-v2'))), device);
    const saved = await (await api.get(snapshot)).json();
    assert.deepEqual(saved.payload, cloud); assert.equal(saved.revision, 1);
  });
  await t.test('notebook is a normal page with save, drafts, Back and one linked task', async () => {
    const page = await pageFor(); await page.locator('[data-tool=notes]').click(); await page.waitForURL('**/notes.html');
    assert.equal(await page.locator('#notes-sheet [role=dialog]').count(), 0); assert.equal(await page.locator('#notes-sheet [aria-modal]').count(), 0);
    await page.locator('[data-note-new]').click(); await page.locator('[name=title]').fill('Travel research'); await page.locator('[name=body]').fill('Saved references');
    await page.getByRole('button', { name: 'Save note', exact: true }).click(); assert.match(page.url(), /notes.html\?id=/);
    await page.getByRole('button', { name: 'Create task', exact: true }).click(); await page.getByRole('button', { name: 'Create task', exact: true }).click();
    const saved = await page.evaluate(() => ({ tasks: JSON.parse(localStorage.getItem('todo-app-v2')), note: window.DailySpaceNotes.list()[0] }));
    const created = saved.tasks.todos.filter(item => item.text === 'Travel research'); assert.equal(created.length, 1); assert.equal(created[0].inbox, true);
    assert.ok(saved.note.links.some(item => item.type === 'todo' && item.id === created[0].id)); assert.equal(saved.tasks.custom, 'keep'); assert.equal(saved.tasks.todos.find(item => item.id === 'unfinished').notes, 'Keep task details');
    await page.locator('[name=body]').fill('Unfinished note draft'); await page.getByRole('button',{name:'All notes',exact:true}).click(); await page.locator('.bento-rail [data-rail-page=todo]').click(); await page.waitForURL(/todo-m.html/);
    await page.locator('#bento-menu-toggle').click(); await page.locator('[data-tool=notes]').click(); await page.locator('[data-note-id]').click(); assert.equal(await page.locator('[name=body]').inputValue(), 'Unfinished note draft');
    await page.goBack(); await page.locator('[data-note-new]').waitFor(); await page.goBack(); await page.waitForURL('**/tools.html');
  });
  await t.test('exact note links reload and Forward reopen the saved record without modal history', async () => {
    const page = await pageFor(390, 'notes.html'); await page.locator('[data-note-new]').click(); await page.locator('[name=title]').fill('A linked note'); await page.getByRole('button', { name: 'Save note', exact: true }).click();
    const exact = page.url(); await page.reload(); assert.equal(await page.locator('[name=title]').inputValue(), 'A linked note');
    await page.getByRole('button', { name: 'All notes', exact: true }).click(); await page.goBack(); assert.equal(page.url(), exact); assert.equal(await page.locator('[name=title]').inputValue(), 'A linked note');
    await page.goForward(); await page.locator('[data-note-new]').waitFor(); assert.equal(await page.locator('#notes-sheet [data-sheet-drag-handle]').count(), 0);
  });
  await t.test('background status updates preserve a focused toolbox control', async () => {
    const page = await pageFor(); await page.locator('[data-tool=focus]').focus();
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('daily-space-user-sync-updated')));
    assert.ok(await page.locator('[data-tool=focus]').evaluate(el => el === document.activeElement));
    await page.locator('[data-tool=notes]').click(); const search = page.locator('#notes-sheet input[type=search]'); await search.fill('Reference');
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('daily-space-user-sync-updated'))); assert.ok(await search.evaluate(el => el === document.activeElement));
    await page.evaluate(() => { localStorage.setItem('dayfly-notes-v1', JSON.stringify({ notes: [{ id: 'new-reference', title: 'Reference from another tab', body: 'Keep typing', updatedAt: Date.now(), createdAt: Date.now() }] })); window.dispatchEvent(new CustomEvent('daily-space-notes-updated')); });
    assert.ok(await search.evaluate(el => el === document.activeElement)); assert.equal(await search.inputValue(), 'Reference'); assert.ok(await page.locator('[data-note-id=new-reference]').isVisible());
  });
  await t.test('review reads actual completions and moves only the chosen overdue task', async () => {
    const page = await pageFor(); await page.goto(base+'/review.html'); await page.waitForURL('**/calendar.html?view=review');
    await page.locator('[data-calendar-view=schedule]').click();
    assert.ok(await page.locator('#week-grid').isVisible());
    await page.locator('[data-calendar-view=review]').click();
    assert.equal(await page.locator('#week-grid').isVisible(),false);
    const thisWeek = await page.locator('#calendar-range-label').textContent();
    assert.equal(await page.locator('[data-review-metric=completed]').textContent(), '1'); assert.equal(await page.locator('[data-review-metric=overdue]').textContent(), '1');
    await page.getByRole('button', { name: 'Previous week', exact: true }).click(); assert.equal(await page.locator('[data-review-metric=completed]').textContent(), '0');
    assert.notEqual(await page.locator('#calendar-range-label').textContent(),thisWeek);
    assert.equal(await page.locator('[data-review-metric=overdue]').textContent(), '1', 'Overdue work reflects the current workspace when browsing older weeks');
    await page.locator('[data-calendar-view=schedule]').click();
    await page.locator('[data-calendar-view=review]').click();
    assert.equal(await page.locator('[data-review-metric=completed]').textContent(),'0');
    await page.locator('#calendar-today').click();
    assert.equal(await page.locator('#calendar-range-label').textContent(),thisWeek);
    const before = await page.evaluate(() => JSON.parse(localStorage.getItem('todo-app-v2')));
    await page.locator('[data-review-today=unfinished]').click(); assert.equal(await page.locator('[data-review-metric=overdue]').textContent(), '1');
    const controls = page.locator('.review-plan-actions');
    assert.equal(await controls.locator('input').isVisible(), false);
    await controls.locator('summary[aria-label="Reschedule"]').press('Enter');
    await controls.locator('input').fill('2030-01-08'); await controls.getByRole('button',{name:'Schedule',exact:true}).click();
    const planned = await page.evaluate(()=>JSON.parse(localStorage.getItem('todo-app-v2')).todos[0]);
    assert.equal(planned.plannedDate,'2030-01-08'); assert.equal(planned.dueDate,before.todos[0].dueDate);
    await controls.locator('summary[aria-label="More actions"]').press('Enter');
    await controls.getByRole('button',{name:'Leave unscheduled'}).click();
    const after = await page.evaluate(() => JSON.parse(localStorage.getItem('todo-app-v2')));
    assert.equal(after.todos[0].notes, before.todos[0].notes); assert.equal(after.todos[0].sourceMailId, before.todos[0].sourceMailId); assert.deepEqual(after.todos[1], before.todos[1]); assert.deepEqual(after.categories, before.categories); assert.equal(after.custom, 'keep');
    assert.equal(await page.locator('#focus-sheet').isVisible(), false);
    assert.equal(await page.evaluate(()=>window.DailySpaceFocus.read().active), null, 'Reading Review does not start a focus timer');
  });
  await t.test('personal and assigned open work share a date-sorted view with distinct source links', async () => {
    const page = await pageFor(1280,'todo.html?view=tasks');
    const user = { provider:'Google',label:'Tester',email:'fixture@example.com' };
    const payload = await page.evaluate(user => {
      localStorage.setItem('daily-space-auth-v1',JSON.stringify(user));
      localStorage.setItem('daily-space-workspace-owner-v1',JSON.stringify({owner:user.email}));
      return {'todo-app-v2':localStorage.getItem('todo-app-v2')};
    },user);
    await page.route('**/api/auth/me',route=>route.fulfill({json:{user}}));
    await page.route('**/api/user/snapshot',route=>route.fulfill({json:{revision:1,updatedAt:'2026-01-01',payload}}));
    await page.route('**/api/me/tasks',route=>route.fulfill({json:{tasks:[{id:'unfinished',title:'Group presentation',dueDate:'2001-01-01',workspaceId:'study',boardId:'group',boardName:'Seminar'}]}}));
    await page.goto(base+'/todo.html?fixture=related#related');
    const rows=page.locator('.related-task-list li');
    await rows.nth(1).waitFor();
    assert.match(await rows.nth(0).innerText(),/Group presentation.*Seminar/s);
    assert.match(await rows.nth(0).locator('a').getAttribute('href'),/teamBoard=group/);
    assert.match(await rows.nth(1).innerText(),/Prepare project update.*Personal/s);
    await rows.nth(1).locator('a').click();
    await page.waitForURL(/focus=todo/);
  });
  await t.test('toolbox opens focus, templates, data tools and mobile appearance/account controls', async () => {
    const page = await pageFor();
    await page.locator('[data-tool=focus]').click(); await page.waitForURL(/todo-m.html/); await page.locator('#focus-sheet').waitFor({ state: 'visible' }); await page.goBack(); await page.locator('#focus-sheet').waitFor({ state: 'hidden' });
    await page.goto(`${base}/tools.html`); await page.locator('[data-tool=templates]').click(); await page.waitForURL(/todo-m.html/); await page.locator('#workspace-tools-sheet').waitFor({ state: 'visible' }); await page.goBack(); await page.locator('#workspace-tools-sheet').waitFor({ state: 'hidden' });
    await page.locator('#m-add-task').click(); assert.ok(await page.locator('#m-task-editor [data-task-templates]').isVisible());
    await page.locator('#m-task-editor [data-task-templates] button').click(); await page.locator('#workspace-tools-sheet').waitFor({ state: 'visible' }); await page.goBack(); await page.locator('#workspace-tools-sheet').waitFor({ state: 'hidden' }); assert.ok(await page.locator('#m-task-editor').isVisible());
    await page.goto(`${base}/tools.html`);
    for (const [id, sheet] of [['history', '#record-history-sheet'], ['backup', '#workspace-tools-sheet']]) { await page.locator(`[data-tool=${id}]`).click(); await page.locator(sheet).waitFor({ state: 'visible' }); await page.goBack(); await page.locator(sheet).waitFor({ state: 'hidden' }); }
    await page.locator('[data-toolbox-theme]').click(); assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark'); await page.reload(); assert.equal(await page.locator('[data-toolbox-theme]').getAttribute('aria-pressed'), 'true');
    const appearance = page.locator('[data-toolbox-theme]');
    assert.equal(await appearance.evaluate(el => getComputedStyle(el).borderTopWidth), '0px');
    assert.notEqual(await appearance.evaluate(el => getComputedStyle(el).backgroundColor),
      await page.locator('[data-toolbox-language]').evaluate(el => getComputedStyle(el).backgroundColor));
    await page.locator('[data-toolbox-language]').click(); assert.equal(await page.locator('#toolbox-title').textContent(), '工具箱');
    await page.locator('[data-toolbox-account]').click(); await page.locator('.auth-modal').waitFor({ state: 'visible' });
  });
  await t.test('failed task writes keep note text and previous task data; locked pages clear personal content', async () => {
    const page = await pageFor(390, 'notes.html'); await page.locator('[data-note-new]').click(); await page.locator('[name=title]').fill('Keep this idea'); await page.locator('[name=body]').fill('My draft'); await page.getByRole('button', { name: 'Save note', exact: true }).click();
    const before = await page.evaluate(() => localStorage.getItem('todo-app-v2'));
    await page.evaluate(() => { window.originalWrite = Storage.prototype.setItem; Storage.prototype.setItem = function(key, value) { if (key === 'todo-app-v2') throw new Error('QuotaExceededError'); return window.originalWrite.call(this,key,value); }; });
    await page.getByRole('button', { name: 'Create task', exact: true }).click(); assert.match(await page.locator('.notes-status').textContent(), /Could not save/); assert.equal(await page.locator('[name=body]').inputValue(), 'My draft'); assert.equal(await page.evaluate(() => localStorage.getItem('todo-app-v2')), before);
    await page.evaluate(() => { Storage.prototype.setItem = window.originalWrite; document.documentElement.dataset.workspaceReady = 'false'; document.documentElement.dataset.workspaceLocked = 'true'; window.dispatchEvent(new CustomEvent('daily-space-user-sync-updated')); });
    await page.locator('#notes-sheet').waitFor({ state: 'hidden' }); assert.equal(await page.locator('[name=body]:visible').count(), 0);
  });
  assert.deepEqual(errors, []);
});
