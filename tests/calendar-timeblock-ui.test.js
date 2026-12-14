const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright-core');

test('calendar week grid: drag tasks and reminders into time slots, with keyboard moves and Undo', { timeout: 60_000 }, async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dayfly-timeblock-'));
  const port = 52600 + Math.floor(Math.random() * 1200), base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, ['--experimental-sqlite', '--disable-warning=ExperimentalWarning', 'server/index.js'], { cwd: path.resolve(__dirname, '..'), env: { ...process.env, PORT: String(port), DAILY_SPACE_DB_PATH: path.join(directory, 'test.sqlite'), SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '', GROQ_API_KEY: '', OPENAI_API_KEY: '' }, stdio: 'ignore' });
  t.after(async () => { if (server.exitCode === null) await new Promise(resolve => { server.once('exit', resolve); server.kill(); }); fs.rmSync(directory, { recursive: true, force: true }); });
  let ready = false;
  for (let count = 0; count < 60; count++) { try { if ((await fetch(`${base}/api/health`)).ok) { ready = true; break; } } catch (_) {} await new Promise(resolve => setTimeout(resolve, 100)); }
  assert.ok(ready);

  for (const method of ['PATCH', 'DELETE']) {
    const response = await fetch(`${base}/api/calendar/events/abc`, { method, headers: { 'Content-Type': 'application/json', Origin: base }, body: method === 'PATCH' ? '{}' : undefined });
    assert.equal(response.status, 401, `${method} needs a signed-in session`);
  }

  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: process.env.CHROMIUM_NO_SANDBOX === '1' ? ['--no-sandbox'] : [] });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  const page = await context.newPage(), errors = [];
  page.setDefaultTimeout(6000); page.on('pageerror', error => errors.push(error.message));
  await page.route('https://**/*', route => route.abort());
  const today = await page.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
  await page.addInitScript(today => {
    if (sessionStorage.getItem('timeblock-fixture')) return;
    sessionStorage.setItem('timeblock-fixture', '1'); sessionStorage.setItem('daily-space-guest-save-dismissed-v1', '1');
    localStorage.setItem('daily-space-language-v1', 'en');
    localStorage.setItem('todo-app-v2', JSON.stringify({ categories: [], todos: [
      { id: 'u1', text: 'Write report', completed: false, dueDate: today, dueTime: null, createdAt: 1 },
      { id: 't1', text: 'Call dentist', completed: false, dueDate: today, dueTime: '10:00', priority: 'high', createdAt: 2 },
    ] }));
    localStorage.setItem('calendar-app-v1', JSON.stringify({ version: 1, selectedDate: today, reminders: [
      { id: 'r1', date: today, text: 'Standup', startTime: '09:00', endTime: '09:30', priority: 'medium' }] }));
  }, today);
  await page.goto(`${base}/calendar.html`, { waitUntil: 'load' });
  assert.deepEqual(await page.locator('#task-list > li').evaluateAll(rows => rows.map(row => row.dataset.id || row.dataset.reminderId)),
    ['r1', 't1', 'u1'], 'Tasks and reminders share the timeline in time order, then anytime tasks');
  const modes = page.locator('.cal-mode-switch');
  const activeMode = () => modes.locator('[aria-pressed=true]').getAttribute('data-calendar-view');
  assert.deepEqual(await modes.locator('button:visible').allTextContents(), ['Schedule', 'Week grid', 'Review']);
  assert.equal(await activeMode(), 'schedule');
  assert.ok(await page.locator('#task-list > li').evaluateAll(rows => rows.every(row => {
    const style = getComputedStyle(row);
    const content = getComputedStyle(row.querySelector('.calendar-item-main, .calendar-task-open'));
    return style.borderBottomWidth === '0px' && style.borderRadius === '0px' && style.boxShadow === 'none'
      && content.borderBottomWidth === '0px' && content.borderRadius === '0px';
  })), 'Agenda rows are spaced without a card or a divider');
  const alerts = page.locator('#cal-composer .reminder-settings');
  assert.equal(await page.locator('#calendar-alerts-btn').isVisible(), false);
  await alerts.locator('summary').press('Enter');
  assert.ok(await alerts.locator('button').isVisible(), 'The disclosure still offers notification controls');
  await alerts.locator('summary').press('Enter');
  await modes.locator('[data-calendar-view=review]').press('Enter');
  assert.equal(await activeMode(), 'review');
  assert.ok(await page.locator('#calendar-review').isVisible());
  await modes.locator('#calendar-grid-toggle').press('Enter');
  assert.equal(await activeMode(), 'grid');
  assert.ok(await page.locator('.cal-week-body').isVisible());
  await modes.locator('[data-calendar-view=schedule]').click();
  assert.equal(await activeMode(), 'schedule');
  assert.equal(await page.locator('.cal-week-body').isVisible(), false);
  const selected = page.locator('#week-head [aria-pressed=true]');
  assert.equal(await selected.getAttribute('data-date'), today);
  const initial = await page.locator('#week-head').evaluate(el => el.style.getPropertyValue('--cal-index'));
  await page.locator('#week-head [aria-pressed=false]').first().click();
  assert.notEqual(await selected.getAttribute('data-date'),today);
  assert.notEqual(await page.locator('#week-head').evaluate(el => el.style.getPropertyValue('--cal-index')), initial);
  assert.ok(await page.locator('#task-empty').isVisible());
  await page.locator('#calendar-today').click();
  assert.equal(await selected.getAttribute('data-date'), today);
  await page.locator('#calendar-grid-toggle').click();
  const stored = id => page.evaluate(id => JSON.parse(localStorage.getItem('todo-app-v2')).todos.find(task => task.id === id), id);
  const column = page.locator(`.cal-col[data-date="${today}"]`);
  const chip = page.locator('.cal-allday[data-task-id="u1"]');
  await chip.waitFor();
  const allDay = page.locator('#week-allday');
  assert.equal(await allDay.locator('[data-task-id="u1"]').count(), 1);
  assert.equal(await column.locator('.cal-allday').count(), 0);
  const timeGrid = await page.locator('.cal-week-body').boundingBox();
  const chipBounds = await chip.boundingBox();
  assert.ok(chipBounds.height >= 44 && chipBounds.y + chipBounds.height <= timeGrid.y + 1,
    'The untimed task is a full-sized target above the time grid');
  assert.equal(await page.locator('.cal-event-task[data-task-id="t1"]').count(), 1, 'a timed task is a block on the grid');

  const col = await column.boundingBox();
  const hours = Number(await page.locator('#week-cols').evaluate(el => getComputedStyle(el).getPropertyValue('--cal-hour-count')));
  const firstHour = 8; const hourPx = col.height / hours;
  const box = await chip.boundingBox();
  await page.mouse.move(box.x + 10, box.y + 5);
  await page.mouse.down();
  await page.mouse.move(box.x + 25, box.y + 5, { steps: 3 });
  assert.equal(await page.locator('.cal-drop-preview').count(), 0, 'The all-day lane is outside the time grid');
  await page.mouse.up();
  assert.equal((await stored('u1')).plannedTime ?? null, null);
  await page.mouse.move(box.x + 10, box.y + 5); await page.mouse.down();
  await page.mouse.move(box.x + 20, box.y + 40, { steps: 4 });
  await page.mouse.move(col.x + col.width / 2, col.y + (14 - firstHour) * hourPx + 2, { steps: 6 });
  assert.match(await page.locator('.cal-drop-preview').textContent(), /2 PM/);
  await page.mouse.up();
  assert.equal((await stored('u1')).plannedTime, '14:00');
  assert.equal(await page.locator('.cal-drop-preview').count(), 0);
  await page.locator('#undo-bar button').click();
  assert.equal((await stored('u1')).plannedTime, null, 'Undo puts the task back');

  const block = await page.locator('.cal-event-task[data-task-id="t1"]').boundingBox();
  await page.mouse.move(block.x + 10, block.y + 5); await page.mouse.down();
  await page.mouse.move(block.x + 10, block.y + 5 + hourPx, { steps: 8 }); await page.mouse.up();
  assert.equal((await stored('t1')).plannedTime, '11:00');

  assert.equal((await stored('t1')).dueTime, '10:00', 'Moving a plan preserves its deadline');
  const reminder = await page.locator('.cal-col [data-grid-reminder-id="r1"]').boundingBox();
  await page.mouse.move(reminder.x + 10, reminder.y + 3); await page.mouse.down();
  await page.mouse.move(reminder.x + 10, reminder.y + 3 + 2 * hourPx, { steps: 8 }); await page.mouse.up();
  const moved = await page.evaluate(() => JSON.parse(localStorage.getItem('calendar-app-v1')).reminders.find(item => item.id === 'r1'));
  assert.deepEqual([moved.startTime, moved.endTime], ['11:00', '11:30'], 'dragging a reminder moves it, keeping its length, instead of deleting it');

  const overlapping = await page.locator('.cal-col .cal-event').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect()).filter(rect => rect.height));
  for (let i = 0; i < overlapping.length; i++) for (let j = i + 1; j < overlapping.length; j++) {
    const a = overlapping[i], b = overlapping[j];
    assert.ok(a.right <= b.left + 1 || b.right <= a.left + 1 || a.bottom <= b.top + 1 || b.bottom <= a.top + 1, 'overlapping items sit side by side');
  }

  await page.locator('.cal-event-task[data-task-id="t1"]').focus(); await page.keyboard.press('Alt+ArrowUp');
  assert.equal((await stored('t1')).plannedTime, '10:45');
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.taskId), 't1', 'focus follows the moved task');
  await page.locator('.cal-allday[data-task-id="u1"]').focus(); await page.keyboard.press('Alt+ArrowDown');
  assert.equal((await stored('u1')).plannedTime, '09:00');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.cal-top-main #calendar-grid-toggle').click();
  await page.locator('.cal-col [data-grid-reminder-id="r1"]').click();
  assert.ok(await page.locator('#task-list [data-reminder-id=r1] summary').isVisible(),
    'Tapping a phone grid reminder keeps the reminder and offers its agenda menu');
  await modes.locator('[data-calendar-view=schedule]').click();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.locator('.cal-toolbar #calendar-views').waitFor();
  await page.locator('.cal-col [data-grid-reminder-id="r1"]').click();
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('calendar-app-v1')).reminders.length), 0, 'a plain click still deletes a reminder');
  await page.evaluate(()=>window.DailySpaceTaskDetails.open('t1'));
  const editor = page.locator('.task-desktop-editor');
  const deleteButton = editor.locator('.task-desktop-delete');
  await deleteButton.waitFor();
  const touchSize = await deleteButton.boundingBox();
  assert.ok(touchSize.width >= 44 && touchSize.height >= 44, 'Calendar task deletion keeps a 44px touch target');
  await editor.locator('[data-plan-field=estimateMinutes]').fill('30');
  await editor.locator('[data-plan-field=plannedTime]').fill('14:30');
  await editor.locator('.task-desktop-save').click();
  await page.reload();
  const saved = await stored('t1');
  assert.deepEqual([saved.dueTime,saved.plannedTime,saved.estimateMinutes],['10:00','14:30',30]);
  const slot = await page.locator('.cal-event-task[data-task-id=t1]').boundingBox();
  assert.ok(Math.abs(slot.height - hourPx / 2) < 4,'The planned block occupies half an hour');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.cal-top-main .cal-mode-switch').waitFor();
  assert.deepEqual(await modes.locator('button:visible').allTextContents(), ['Schedule', 'Week grid', 'Review']);
  assert.equal(await activeMode(), 'schedule');
  const phoneGap = () => page.evaluate(() => {
    const head = document.getElementById('week-head').getBoundingClientRect();
    const composer = document.getElementById('cal-composer');
    return [Math.round(composer.getBoundingClientRect().top - head.bottom), getComputedStyle(composer).paddingTop];
  });
  assert.deepEqual(await phoneGap(), [20, '0px']);
  assert.ok(await modes.evaluate(group => {
    const style = getComputedStyle(group);
    return style.borderWidth === '0px' && [...group.children].every(button => {
      const box = button.getBoundingClientRect();
      return box.height >= 44 && box.width >= 44 && box.right <= innerWidth;
    });
  }), 'The borderless switch has three accessible tap targets');
  assert.ok(await selected.evaluate(day => {
    const dot = getComputedStyle(day, '::after');
    const style = getComputedStyle(day);
    return dot.width === '4px' && dot.height === '4px'
      && style.backgroundColor === getComputedStyle(document.getElementById('calendar-views')).backgroundColor;
  }), 'Event dates have a small dot on the selected soft background');
  await modes.locator('#calendar-grid-toggle').click();
  assert.equal(await activeMode(), 'grid');
  assert.ok(await page.locator('.cal-week-body').isVisible());
  assert.ok(await page.locator('#week-grid').evaluate(grid =>
    grid.scrollWidth > grid.clientWidth && document.documentElement.scrollWidth <= innerWidth),
    'The time grid pans independently of the phone viewport');
  await modes.locator('[data-calendar-view=review]').click();
  assert.equal(await activeMode(), 'review');
  assert.ok(await page.locator('#week-grid').isHidden());
  await modes.locator('[data-calendar-view=schedule]').click();
  assert.equal(await activeMode(), 'schedule');
  assert.ok(await page.locator('.cal-week-body').isHidden());
  await page.locator('#week-head [aria-pressed=false]').first().click();
  assert.ok(await page.locator('#task-empty').isVisible());
  assert.deepEqual(await phoneGap(), [20, '0px'], 'Empty days do not stretch the phone week strip');
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.locator('.cal-toolbar #calendar-views').waitFor();
  assert.equal(await activeMode(), 'grid', 'A narrow viewport preserves the desktop grid preference');
  assert.deepEqual(errors, []);
});
