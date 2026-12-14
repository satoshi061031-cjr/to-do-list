const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright-core');


// Contextual editor and standalone notebook. Navigation is also covered in workbench-tools-ui.
async function focusContextOpener(page) { await page.locator('[data-workspace-agent]').focus(); }


test('private notes capture, relations and explicit Agent context on phone', { timeout: 90000 }, async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dayfly-notes-'));
  const port = 54000 + Math.floor(Math.random() * 2000), base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, ['--experimental-sqlite', '--disable-warning=ExperimentalWarning', 'server/index.js'], {
    cwd: path.resolve(__dirname, '..'), env: { ...process.env, PORT: String(port), DAILY_SPACE_DB_PATH: path.join(directory, 'test.sqlite'), GROQ_API_KEY: '', OPENAI_API_KEY: '', SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '' }, stdio: 'ignore',
  });
  t.after(async () => { if (server.exitCode === null) await new Promise(resolve => { server.once('exit', resolve); server.kill('SIGTERM'); }); fs.rmSync(directory, { recursive: true, force: true }); });
  let online = false;
  for (let n = 0; n < 50; n++) { try { if ((await fetch(`${base}/api/health`)).ok) { online = true; break; } } catch (_) {} await new Promise(resolve => setTimeout(resolve, 100)); }
  assert.ok(online);
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: process.env.CHROMIUM_NO_SANDBOX === '1' ? ['--no-sandbox'] : [] });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' }); t.after(() => context.close());
  const page = await context.newPage(); page.setDefaultTimeout(6000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.route('https://**/*', route => route.abort());
  await page.addInitScript(() => {
    if (sessionStorage.getItem('notes-fixture')) return;
    sessionStorage.setItem('notes-fixture', '1'); sessionStorage.setItem('daily-space-guest-save-dismissed-v1', '1');
    localStorage.setItem('daily-space-language-v1', 'en');
    localStorage.setItem('todo-app-v2', JSON.stringify({ categories: [], todos: [{ id: 'task-existing', text: 'Plan a visit', completed: false, dueDate: null }] }));
    localStorage.setItem('travel-book-v1', JSON.stringify({ version: 5, trips: [{ id: 'trip-existing', name: 'Kyoto', startDate: '2026-12-01', endDate: '2026-12-02', stops: [], reservations: [] }] }));
  });
  async function load() {
    await page.goto(`${base}/todo-m.html`, { waitUntil: 'load' });
    if (!await page.evaluate(() => Boolean(window.DailySpaceNotesCore))) await page.addScriptTag({ url: `${base}/notes-core.js` });
    if (!await page.evaluate(() => Boolean(window.DailySpaceNotes))) { await page.addStyleTag({ url: `${base}/notes-workbench.css` }); await page.addScriptTag({ url: `${base}/notes-workbench.js` }); }
  }
  await load();
  const sheet = page.locator('#notes-sheet');
  async function openNotes() {
    await focusContextOpener(page);
    await page.evaluate(() => window.DailySpaceNotes.open(null, { list: true }));
  }
  await t.test('new-note drafts survive Back and saved text stays safe with related source', async () => {
    await openNotes(); await sheet.locator('[data-note-new]').click();
    await sheet.locator('[name=title]').fill('Kyoto ideas');
    await sheet.locator('[name=body]').fill('Visit the garden. <img src=x onerror=alert(1)>');
    await page.goBack(); await sheet.waitFor({ state: 'hidden' });
    await openNotes(); await sheet.locator('[data-note-new]').click();
    assert.equal(await sheet.locator('[name=title]').inputValue(), 'Kyoto ideas');
    await sheet.locator('[name=sourceUrl]').fill('https://example.com/guide');
    await sheet.locator('[name=tags]').fill('travel, ideas');
    await sheet.locator('[name=relation]').selectOption('trip:trip-existing'); await sheet.getByRole('button', { name: 'Link', exact: true }).click();
    await sheet.getByRole('button', { name: 'Save note', exact: true }).click();
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('dayfly-notes-v1')).notes[0]);
    assert.equal(stored.title, 'Kyoto ideas'); assert.equal(stored.sourceUrl, 'https://example.com/guide');
    assert.deepEqual(stored.links, [{ type: 'trip', id: 'trip-existing' }]);
    assert.equal(await sheet.locator('img').count(), 0);
    await page.setViewportSize({ width: 320, height: 520 });
    await page.waitForFunction(() => {
      const root = document.getElementById('notes-sheet'), viewport = window.visualViewport;
      return innerWidth === 320 && Math.abs((viewport?.height || innerHeight) - 520) < 1 &&
        Math.abs(parseFloat(root.style.getPropertyValue('--workspace-sheet-height')) - (viewport?.height || innerHeight)) < 1;
    });
    const saveBox = await sheet.getByRole('button', { name: 'Save note', exact: true }).boundingBox();
    const geometry = await sheet.evaluate(root => ({ rootHeight: root.getBoundingClientRect().height, fitHeight: root.style.getPropertyValue('--workspace-sheet-height'), viewportHeight: visualViewport?.height || innerHeight, panelHeight: root.querySelector('.notes-panel').getBoundingClientRect().height }));
    if (process.env.NOTES_GEOMETRY_DEBUG === '1') t.diagnostic(JSON.stringify({ saveBox, ...geometry }));
    assert.ok(saveBox && saveBox.x >= 0 && saveBox.x + saveBox.width <= 321 && saveBox.y + saveBox.height <= 521, `Save remains reachable in a short narrow viewport: ${JSON.stringify({ saveBox, ...geometry })}`);
    await page.setViewportSize({ width: 390, height: 844 });
  });
  await t.test('note converts to one source-linked task, and repeated conversion is idempotent', async () => {
    await sheet.getByRole('button', { name: 'Create task', exact: true }).click();
    const snapshot = await page.evaluate(() => ({ notes: JSON.parse(localStorage.getItem('dayfly-notes-v1')).notes, tasks: window.DailySpaceTodo.getTasks() }));
    const task = snapshot.tasks.find(item => item.text === 'Kyoto ideas'); assert.ok(task);
    assert.ok(task.notes.includes('notes.html?id=')); assert.ok(snapshot.notes[0].links.some(link => link.type === 'todo' && link.id === task.id));
    await sheet.getByRole('button', { name: 'Create task', exact: true }).click();
    assert.equal(await page.evaluate(() => window.DailySpaceTodo.getTasks().filter(item => item.text === 'Kyoto ideas').length), 1);
    const entries = await page.evaluate(() => window.DailySpaceSearch.search('garden'));
    assert.ok(entries.some(item => item.id.startsWith('note:') && item.href.includes('focus=note')));
  });
  await t.test('device failures keep the form and saved note; concurrent edits require an explicit choice', async () => {
    const before = await page.evaluate(() => localStorage.getItem('dayfly-notes-v1'));
    await sheet.locator('[name=body]').fill('An unsaved revision');
    await page.evaluate(() => {
      window.noteTestWrite = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) { if (key === 'dayfly-notes-v1') throw new Error('QuotaExceededError'); return window.noteTestWrite.call(this, key, value); };
    });
    await sheet.getByRole('button', { name: 'Save note', exact: true }).click();
    assert.equal(await page.evaluate(() => localStorage.getItem('dayfly-notes-v1')), before);
    assert.equal(await sheet.locator('[name=body]').inputValue(), 'An unsaved revision');
    assert.ok((await sheet.locator('.notes-status').textContent()).includes('Could not save'));
    assert.equal(await sheet.locator('.notes-status').getAttribute('role'),'alert');
    await page.evaluate(() => {
      Storage.prototype.setItem = window.noteTestWrite; delete window.noteTestWrite;
      const state = JSON.parse(localStorage.getItem('dayfly-notes-v1')); state.notes[0].body = 'Changed on another tab'; state.notes[0].updatedAt += 1;
      localStorage.setItem('dayfly-notes-v1', JSON.stringify(state)); window.dispatchEvent(new CustomEvent('daily-space-notes-updated'));
    });
    await sheet.getByRole('button', { name: 'Save note', exact: true }).click();
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('dayfly-notes-v1')).notes[0].body), 'Changed on another tab');
    assert.ok(await sheet.locator('.notes-conflict').isVisible());
    await sheet.getByRole('button', { name: 'Continue with my draft', exact: true }).click();
    await sheet.getByRole('button', { name: 'Save note', exact: true }).click();
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('dayfly-notes-v1')).notes[0].body), 'An unsaved revision');
  });
  await t.test('delete exposes an accessible Undo inside the modal and restores its relationships', async () => {
    const links = await page.evaluate(() => JSON.parse(localStorage.getItem('dayfly-notes-v1')).notes[0].links);
    await sheet.getByRole('button', { name: 'Delete note', exact: true }).click();
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('dayfly-notes-v1')).notes.length), 0);
    await sheet.getByRole('button', { name: 'Undo delete', exact: true }).click();
    assert.equal(await page.locator('#undo-bar:visible').count(), 0);
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('dayfly-notes-v1')).notes[0].links), links);
    await sheet.locator('.notes-list-open').click();
  });
  await t.test('Agent only gets selected saved notes; account mismatch cannot expose or overwrite them', async () => {
    assert.deepEqual(await page.evaluate(() => window.DailySpaceNotes.selectedContext()), []);
    await sheet.locator('[name=agentContext]').check();
    const chosen = await page.evaluate(() => window.DailySpaceNotes.selectedContext()); assert.equal(chosen.length, 1); assert.equal(chosen[0].title, 'Kyoto ideas');
    assert.ok(chosen[0].href.includes('focus=note')); assert.equal(chosen[0].sourceUrl, 'https://example.com/guide');
    await page.evaluate(() => {
      localStorage.setItem('daily-space-auth-v1', JSON.stringify({ email: 'other@example.com' }));
      localStorage.setItem('daily-space-workspace-owner-v1', JSON.stringify({ owner: 'guest' }));
      window.dispatchEvent(new CustomEvent('daily-space-auth-updated'));
    });
    await sheet.waitFor({ state: 'hidden' });
    assert.deepEqual(await page.evaluate(() => window.DailySpaceNotes.selectedContext()), []);
    assert.deepEqual(await page.evaluate(() => window.DailySpaceNotes.list()), []);
    assert.equal(await page.evaluate(() => window.DailySpaceNotes.open()), false);
  });
  await t.test('desktop task details expose the same related note and keep Back behavior', async () => {
    const desktop = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' }); t.after(() => desktop.close());
    const view = await desktop.newPage(); view.setDefaultTimeout(6000); view.on('pageerror', error => errors.push(error.message));
    await view.route('https://**/*', route => route.abort());
    await view.addInitScript(() => { localStorage.setItem('daily-space-language-v1', 'en'); sessionStorage.setItem('daily-space-guest-save-dismissed-v1', '1'); });
    await view.goto(`${base}/todo.html`, { waitUntil: 'load' });
    if (!await view.evaluate(() => Boolean(window.DailySpaceNotesCore))) await view.addScriptTag({ url: `${base}/notes-core.js` });
    if (!await view.evaluate(() => Boolean(window.DailySpaceNotes))) { await view.addStyleTag({ url: `${base}/notes-workbench.css` }); await view.addScriptTag({ url: `${base}/notes-workbench.js` }); }
    await view.evaluate(() => {
      const task = window.DailySpaceTodo.saveTask({ text: 'Read project research', dueDate: null });
      window.DailySpaceNotes.save({ id: 'project-research', title: 'Project research', body: 'Original source material', links: [{ type: 'todo', id: task.id }] });
      window.DailySpaceTaskDetails.open(task.id);
    });
    const related = view.locator('.task-desktop-editor .notes-related'); await related.waitFor({ state: 'visible' });
    await related.getByRole('button', { name: 'Project research', exact: true }).click();
    assert.equal(await view.locator('#notes-sheet [name=body]').inputValue(), 'Original source material');
    await view.goBack(); await view.locator('#notes-sheet').waitFor({ state: 'hidden' });
    assert.ok(await view.locator('.task-desktop-editor').isVisible());
  });
  async function notebook(phone) {
    const view = await browser.newPage({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      isMobile: phone, hasTouch: phone, serviceWorkers: 'block' });
    t.after(() => view.close());
    view.on('pageerror', error => errors.push(error.message));
    view.setDefaultTimeout(6000);
    await view.route('https://**/*', route => route.abort());
    await view.addInitScript(mobile => {
      sessionStorage.setItem('daily-space-guest-save-dismissed-v1', '1');
      localStorage.setItem('daily-space-language-v1', mobile ? 'zh' : 'en');
      localStorage.setItem('todo-theme', mobile ? 'dark' : 'light');
    }, phone);
    await view.goto(base + '/notes.html');
    await view.locator('.note-capture').waitFor();
    return view;
  }
  await t.test('a newly saved detailed note can be deleted immediately from the visible phone footer', async () => {
    const view = await notebook(true);
    await view.locator('[data-note-new]').tap();
    const remove = view.locator('.notes-footer').getByRole('button', { name: '删除笔记' });
    assert.equal(await remove.count(), 0);
    await view.locator('#notes-form [name=body]').fill('新建后直接删除');
    await view.locator('.notes-footer [type=submit]').tap();
    await remove.waitFor();
    const box = await remove.boundingBox();
    assert.ok(box.height >= 44 && box.width >= 44 && box.y >= 0 && box.y + box.height <= 844);
    await remove.tap();
    await view.locator('.note-capture').waitFor();
    assert.deepEqual(await view.evaluate(() => window.DailySpaceNotes.list()), []);
    await view.locator('#undo-bar').getByRole('button', { name: '撤销' }).tap();
    assert.equal(await view.locator('.note-card-text').innerText(), '新建后直接删除');
    await view.locator('[data-note-new]').tap();
    await view.locator('#notes-form [name=body]').fill('周末计划 #读书');
    await view.locator('#notes-form [name=sourceUrl]').fill('https://example.com');
    await view.locator('.notes-footer [type=submit]').tap();
    await view.getByRole('button', { name: '全部笔记', exact: true }).tap();
    const saved = view.locator('.note-card').filter({ hasText: '周末计划' });
    await saved.locator('summary').tap();
    await saved.getByRole('button', { name: '删除笔记' }).tap();
    assert.equal(await saved.count(), 0, 'autofilled title and hashtag are saved, not a pending draft');
    assert.equal(await view.locator('.note-card-text').innerText(), '新建后直接删除');
  });
  await t.test('phone card deletion keeps filters and quick drafts, offers Undo above the Dock and survives reload', async () => {
    const view = await notebook(true);
    const before = await view.evaluate(() => {
      const notes = Array.from({ length: 12 }, (_, i) => ({ id: 'n' + i, body: '手记 ' + i, pinned: true,
        tags: ['灵感'], links: [{ type: 'todo', id: 'task-' + i }] }));
      localStorage.setItem('dayfly-notes-v1', JSON.stringify({ version: 1, notes }));
      window.dispatchEvent(new CustomEvent('daily-space-notes-updated'));
      return window.DailySpaceNotes.list();
    });
    const capture = view.locator('.note-capture textarea'), filter = view.locator('[data-note-filter=pinned]');
    await capture.fill('还在写的速记');
    await filter.tap();
    await view.getByRole('searchbox').fill('手记');
    const card = view.locator('[data-card-id=n10]');
    async function remove() {
      await card.locator('.note-more summary').tap();
      await card.getByRole('button', { name: '删除笔记' }).tap();
      await card.waitFor({ state: 'detached' });
    }
    await remove();
    const undo = view.locator('#undo-bar button');
    await undo.waitFor();
    assert.ok(await undo.evaluate(button => button.getBoundingClientRect().bottom < document.querySelector('.bento-rail').getBoundingClientRect().top));
    assert.equal(await filter.getAttribute('aria-pressed'), 'true');
    assert.equal(await capture.inputValue(), '还在写的速记');
    assert.equal(await view.getByRole('searchbox').inputValue(), '手记');
    await undo.tap();
    assert.deepEqual(await view.evaluate(() => window.DailySpaceNotes.list()), before);
    await remove();
    await view.reload();
    await capture.waitFor();
    assert.deepEqual(await view.evaluate(() => window.DailySpaceNotes.list()), before.filter(note => note.id !== 'n10'));
    assert.equal(await capture.inputValue(), '还在写的速记');
  });
  await t.test('desktop deletion checks stale versions and unsaved drafts, and Undo cannot replace a newer note', async () => {
    const view = await notebook(false);
    await view.evaluate(() => window.DailySpaceNotes.save({ id: 'check', body: 'Original' }));
    const card = view.locator('[data-card-id=check]'), menu = card.locator('.note-more summary');
    const remove = card.getByRole('button', { name: 'Delete note' });
    await menu.press('Enter');
    await view.evaluate(() => {
      const state = JSON.parse(localStorage.getItem('dayfly-notes-v1'));
      state.notes[0].body = 'Updated elsewhere';
      localStorage.setItem('dayfly-notes-v1', JSON.stringify(state));
    });
    await remove.press('Enter');
    assert.equal(await card.locator('.note-card-text').innerText(), 'Updated elsewhere');
    await card.locator('.note-stamp').click();
    const editor = view.locator('#notes-form [name=body]');
    await editor.fill('Private draft');
    await view.getByRole('button', { name: 'All notes', exact: true }).click();
    await menu.click();
    await remove.click();
    assert.equal(await editor.inputValue(), 'Private draft');
    assert.equal(await view.evaluate(() => window.DailySpaceNotes.list()[0].body), 'Updated elsewhere');
    await view.locator('.notes-footer').getByRole('button', { name: 'Delete note' }).click();
    await view.locator('#undo-bar button').click();
    await card.locator('.note-stamp').click();
    assert.equal(await editor.inputValue(), 'Private draft');
    await view.locator('.notes-footer [type=submit]').click();
    await view.getByRole('button', { name: 'All notes', exact: true }).click();
    await menu.click();
    await remove.click();
    assert.equal(await card.count(), 0);
    await view.evaluate(() => window.DailySpaceNotes.save({ id: 'check', body: 'Newer record' }));
    await view.locator('#undo-bar button').click();
    assert.equal(await card.locator('.note-card-text').innerText(), 'Newer record');
    await view.evaluate(() => localStorage.setItem('dayfly-note-draft:guest:check', '{broken'));
    await menu.click();
    await remove.click();
    assert.equal(await editor.inputValue(), 'Newer record');
    assert.match(await view.locator('.notes-status').innerText(), /could not be read/);
    assert.equal(await view.evaluate(() => localStorage.getItem('dayfly-note-draft:guest:check')), '{broken');
  });
  async function checkPaperLayout(view) {
    const layout = await view.evaluate(() => {
      const rect = selector => document.querySelector(selector).getBoundingClientRect();
      const bar = rect('.note-capture-bar');
      const controls = ['.note-capture .note-classify', '.note-extra summary', '[data-note-new]', '.note-capture [type=submit]'].map(rect);
      const panels = ['.note-capture', '.note-card', '.note-card-foot', '.note-filter'];
      return {
        soft: ['.note-capture', '.note-card', '.note-filter[aria-pressed=false]'].every(s =>
          getComputedStyle(document.querySelector(s)).backgroundColor === getComputedStyle(document.querySelector('.note-card')).backgroundColor &&
          getComputedStyle(document.querySelector(s)).backgroundColor !== 'rgba(0, 0, 0, 0)'),
        borderless: panels.every(s => getComputedStyle(document.querySelector(s)).borderWidth === '0px'),
        oneRow: controls.every(r => r.height >= 44 && r.width >= 44 && r.top === bar.top && r.right <= bar.right + 1),
      };
    });
    assert.deepEqual(layout, { soft: true, borderless: true, oneRow: true });
  }

  await t.test('mobile notebook fits a pinned note and a checklist above the Dock with one scrollable filter row', async () => {
    const view = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    t.after(() => view.close());
    view.on('pageerror', error => errors.push(error.message));
    view.setDefaultTimeout(6000);
    await view.route('https://**/*', route => route.abort());
    await view.addInitScript(() => {
      sessionStorage.setItem('daily-space-guest-save-dismissed-v1', '1');
      localStorage.setItem('daily-space-language-v1', 'zh');
      localStorage.setItem('dayfly-notes-v1', JSON.stringify({
        version: 1, categories: ['设计','展览','摄影','项目','旅行','会议','生活','手记'],
        notes: [
          { id: 'exhibit', pinned: true, title: '冬日展览', body: '展签用暖灰色纸张。', tags: ['展览'], createdAt: Date.now() },
          { id: 'checklist', title: '准备清单', body: '- [ ] 校对展签\n- [x] 预约打样', createdAt: Date.now() },
        ],
      }));
    });
    await view.goto(base + '/notes.html');
    await view.locator('[data-card-id=checklist]').waitFor();
    await view.evaluate(() => document.fonts.ready);
    const layout = await view.evaluate(() => {
      const box = selector => document.querySelector(selector).getBoundingClientRect();
      const chips = document.querySelector('.note-filter-chips');
      return {
        singleRow: new Set([...chips.children].map(el => el.getBoundingClientRect().top)).size === 1,
        scrollable: chips.scrollWidth > chips.clientWidth && getComputedStyle(chips).overflowX === 'auto',
        header: box('.toolbox-back').bottom <= box('#toolbox-title').top && box('.page-action-cluster').bottom <= box('#toolbox-title').top,
        first: box('[data-card-id=exhibit]').bottom,
        second: box('[data-card-id=checklist]').bottom,
        dock: box('.bento-rail').top,
        pageWidth: document.documentElement.scrollWidth,
      };
    });
    assert.ok(layout.singleRow && layout.scrollable && layout.header, JSON.stringify(layout));
    assert.ok(layout.first < layout.second && layout.second + 24 <= layout.dock, JSON.stringify(layout));
    assert.equal(layout.pageWidth, 390);
    await checkPaperLayout(view);
    await view.locator('[data-note-filter="tag:手记"]').click();
    assert.equal(await view.locator('.note-card').count(), 0);
    await view.locator('[data-note-filter=all]').click();
    await view.getByRole('searchbox').fill('冬日');
    assert.equal(await view.locator('.note-card').count(), 1);
    const note = view.locator('[data-card-id=exhibit]');
    await note.locator('.note-more summary').click();
    await note.locator('.note-context').click();
    assert.equal(await note.locator('.note-context').getAttribute('aria-pressed'), 'true');
    await view.locator('.note-extra summary').click();
    await view.locator('.note-extra input').fill('https://example.com/art');
    await view.locator('.note-capture textarea').fill('纸张样本');
    await view.locator('.note-capture [type=submit]').click();
    assert.ok(await view.evaluate(() => window.DailySpaceNotes.list().some(n => n.body === '纸张样本' && n.sourceUrl === 'https://example.com/art')));
  });
  await t.test('quick capture, inline filing, empty categories, pins and the desktop Notes link',async () => {
    const ctx = await browser.newContext({viewport:{width:1440,height:900},serviceWorkers:'block'});
    t.after(()=>ctx.close());
    const view = await ctx.newPage(); view.setDefaultTimeout(6500);
    await view.route('https://**/*',route=>route.abort());
    await view.goto(base+'/notes.html');
    await view.locator('[data-rail-page=notes][aria-current=page]').waitFor();
    const body=view.locator('.note-capture textarea');
    const compactHeight = (await body.boundingBox()).height;
    await body.fill(Array.from({length: 20}, () => 'Quick capture').join('\n'));
    assert.ok((await body.boundingBox()).height > compactHeight);
    assert.equal(await body.evaluate(el => getComputedStyle(el).resize), 'none');
    await body.fill('');
    await body.focus(); await body.dispatchEvent('compositionstart');
    await view.evaluate(()=>window.DailySpaceNotes.save({id:'external-draft',body:'Another note',tags:['filed']}));
    assert.equal(await body.evaluate(el=>document.activeElement===el),true);
    await body.dispatchEvent('compositionend');
    await body.fill('Prepare demo\n- [ ] Check screenshots');
    await view.reload();
    assert.match(await body.inputValue(),/Prepare demo/);
    await body.press('Control+Enter');
    const inbox=view.locator('[data-note-filter=inbox]');await inbox.click();
    const card=view.locator('.note-card');
    assert.equal(await card.count(),1);
    await checkPaperLayout(view);
    await card.locator('input[type=checkbox]').check();
    await card.getByRole('button',{name:'+ Categorize…'}).click();
    assert.ok(await view.locator('.note-category-menu:popover-open').isVisible());
    await view.getByRole('textbox',{name:'Category name'}).fill('Research');
    await view.locator('.note-category-menu').getByRole('button',{name:'Create',exact:true}).click();
    assert.equal(await card.count(),0);
    await view.locator('[data-note-filter="tag:Research"]').click();
    await card.getByRole('button',{name:'Pin note'}).click();
    await view.locator('[data-note-filter=pinned]').click();
    assert.equal(await card.count(),1);
    assert.equal(await card.locator('input[type=checkbox]').isChecked(),true);
    await card.getByRole('button',{name:'Create task'}).click();
    await card.getByRole('button',{name:'Create task'}).click();
    const tasks=await view.evaluate(()=>JSON.parse(localStorage.getItem('todo-app-v2')).todos);
    assert.equal(tasks.length,1);assert.ok(tasks[0].plannedDate);
    await card.getByRole('button',{name:'Research',exact:true}).click();
    await view.locator('.note-category-menu').getByRole('button',{name:'Research',exact:true}).click();
    assert.match(await view.locator('[data-note-filter="tag:Research"]').textContent(),/0$/);
    await body.fill('灵感 #产品 #work'); await body.press('Meta+Enter');
    await view.locator('[data-note-filter="tag:产品"]').click();assert.equal(await card.count(),1);
    await view.getByRole('searchbox').fill('unmatched'); assert.equal(await card.count(),0);
    await view.setViewportSize({width:390,height:844}); await view.locator('.has-mobile-dock').waitFor();
    assert.equal(await view.locator('.bento-rail [data-rail-page]').count(),4);
    await view.locator('#bento-menu-toggle[aria-current=page]').waitFor();
  });
  assert.deepEqual(errors, []);
});
