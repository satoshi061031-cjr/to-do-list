const { openHomeTools } = require('./home-controls');
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { startTestServer } = require("./test-server");
const { chromium } = require("playwright-core");
const { readStore } = require("../server/snapshot-values");

test("browser interactions on desktop and touch screens", async t => {
  const { base, ready, output } = await startTestServer(t);
  assert.ok(ready, output);
  const launchOptions = { executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
    args: process.env.CHROMIUM_NO_SANDBOX === "1" ? ["--no-sandbox"] : [] };
  const browser = await chromium.launch(launchOptions);
  t.after(() => browser.close());
  t.afterEach(async () => {
    await Promise.all(browser.contexts().map(context => context.close()));
  });
  // Each scenario gets its own deadline, regardless of time spent in earlier scenarios.
  let currentScenario;
  function browserCase(name, run) {
    currentScenario = name;
    return t.test(name, { timeout: 60_000 }, run);
  }
  const errors = [];

  async function pageFor(options = {}, owner = browser) {
    const context = await owner.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block", timezoneId: "Asia/Kuala_Lumpur", ...options });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.setDefaultNavigationTimeout(10000);
    const scenario = currentScenario;
    page.on("pageerror", error => errors.push({ scenario, url: page.url(), message: error.message }));
    await page.addInitScript(() => {
      if (!localStorage.getItem("todo-app-v2")) {
        const now = new Date(), today = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}-${String(now.getDate()).padStart(2,"0")}`;
        localStorage.setItem("todo-app-v2", JSON.stringify({ categories: [], todos: ["a", "b", "c"].map(id => ({
          id, text: `Task ${id}`, completed: false, dueDate: today,
        })) }));
      }
    });
    return page;
  }

  async function trapped(page, dialog) {
    for (let step = 0; step < 20; step++) {
      await page.keyboard.press(step % 3 ? "Tab" : "Shift+Tab");
      assert.ok(await page.locator(dialog).evaluate(node => node.contains(document.activeElement)));
    }
  }

  async function openTaskFilters(page) {
    const trigger=page.locator('[data-task-filters-open]');
    if(await trigger.count()) {
      await openHomeTools(page);
      if(!await page.locator('[data-surface-key="task-filters"]').isVisible()) await trigger.click();
      await page.locator('[data-surface-key="task-filters"]').waitFor({state:'visible'});
    }
  }
  async function closeTaskFilters(page) {
    await page.evaluate(()=>window.DailySpaceTaskPlanning?.closeFilters());
    const surface=page.locator('[data-surface-key="task-filters"]');
    if(await surface.count()) await surface.waitFor({state:'hidden'});
  }
  async function clickTaskFilter(page, selector) {
    await openTaskFilters(page); await page.locator(selector).click(); await closeTaskFilters(page);
  }
  // Template workflow regressions use the existing API; Toolbox and creation entry clicks have dedicated route tests.
  async function openTemplates(page) { await page.evaluate(() => window.DailySpaceWorkspaceTools.openTemplates()); }
  async function selectTaskRange(page, value) {
    await openTaskFilters(page);
    const button=page.locator(`[data-task-range="${value}"]`);
    const disclosure=button.locator('xpath=ancestor::details[1]');
    if(await disclosure.count() && !await button.isVisible()) await disclosure.locator('summary').click();
    await button.click(); await closeTaskFilters(page);
  }

  await browserCase("save feedback keeps task positions stable and the day range returns to the chosen date", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await page.route("https://**/*", route => route.abort());
    await page.addInitScript(() => sessionStorage.setItem("daily-space-guest-save-dismissed-v1", "1"));
    await page.goto(`${base}/todo-m.html?view=tasks`, { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready);
    const before = await page.locator('#todo-list [data-id="b"]').boundingBox();
    await page.evaluate(() => { const task = window.DailySpaceTodo.getTasks().find(item => item.id === "a"); window.DailySpaceTodo.saveTask(task, task.id); });
    assert.ok((await page.locator('.workspace-save-status').textContent()).includes('Saved on this device'));
    assert.ok(Math.abs((await page.locator('#todo-list [data-id="b"]').boundingBox()).y - before.y) < 1, 'First save does not push down the task list');
    const saved = await page.locator('.workspace-save-status > span').boundingBox();
    const actions = await page.locator('#m-top .page-action-cluster').boundingBox();
    assert.ok(saved.width > 0 && saved.x + saved.width <= actions.x, 'device save feedback clears the phone header actions');
    const future = await page.evaluate(() => { const date = new Date(); date.setDate(date.getDate() + 3); return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`; });
    await openTaskFilters(page); await page.locator('#m-task-view-date').fill(future); await page.locator('#m-task-view-date').dispatchEvent('change');
    await selectTaskRange(page, 'week'); await selectTaskRange(page, 'day');
    assert.equal(await page.evaluate(() => window.DailySpaceTodo.getView().day), future);
    await page.locator('#m-add-task').tap(); assert.equal(await page.locator('#m-task-date').inputValue(), future);
  });

  await browserCase("selected calendar weekday has readable contrast in both themes", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await page.route('https://**/*', route => route.abort());
    await page.goto(`${base}/calendar.html`, { waitUntil: 'load' });
    for (const theme of ['light', 'dark']) {
      await page.evaluate(theme => document.documentElement.dataset.theme = theme, theme);
      const contrast = await page.locator('.cal-week-day.is-selected .cal-week-day-wd').evaluate(el => {
        const luminance = color => {
          const channels = color.match(/[\d.]+/g).slice(0, 3).map(Number).map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
          return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
        };
        const fg = luminance(getComputedStyle(el).color), bg = luminance(getComputedStyle(el.closest('.cal-week-day')).backgroundColor);
        return (Math.max(fg, bg) + .05) / (Math.min(fg, bg) + .05);
      });
      assert.ok(contrast >= 4.5, `${theme} selected weekday contrast: ${contrast}`);
    }
  });

  await browserCase("Calendar task titles open editable details and completion and drawer targets remain at least 44px", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await page.route("https://**/*", route => route.abort());
    await page.addInitScript(() => {
      if (sessionStorage.getItem('calendar-detail-fixture')) return;
      sessionStorage.setItem('calendar-detail-fixture','1');
      const state = JSON.parse(localStorage.getItem('todo-app-v2')); Object.assign(state.todos[0], {notes:'Original note',subtasks:[{id:'sub',text:'Keep this checklist',completed:false}],sourceMailId:'mail:fixture',sourceMailUrl:'https://mail.google.com/mail/#all/fixture'});
      localStorage.setItem('todo-app-v2', JSON.stringify(state));
    });
    await page.goto(`${base}/calendar.html`, { waitUntil: "load" });
    const row = page.locator('#task-list [data-id="a"]');
    await row.locator('.todo-label').tap();
    await page.locator('.task-desktop-editor').waitFor({state:'visible'});
    assert.ok(page.url().endsWith('/calendar.html'));
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('todo-app-v2')).todos.find(task => task.id === 'a').completed), false);
    await trapped(page, '.task-desktop-panel');
    await page.locator('[data-task-notes]').fill('Unfinished calendar notes');
    await page.goBack(); await page.locator('.task-desktop-editor').waitFor({state:'hidden'});
    await row.locator('.calendar-task-open').press('Enter');
    assert.equal(await page.locator('[data-task-notes]').inputValue(), 'Unfinished calendar notes');
    await page.locator('.task-desktop-form [name=text]').fill('Updated from Calendar');
    await page.locator('.task-desktop-save').tap(); await page.locator('.task-desktop-editor').waitFor({state:'hidden'});
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('todo-app-v2')).todos.find(task => task.id === 'a'));
    assert.equal(saved.text,'Updated from Calendar'); assert.equal(saved.notes,'Unfinished calendar notes'); assert.equal(saved.subtasks[0].text,'Keep this checklist'); assert.equal(saved.sourceMailId,'mail:fixture'); assert.equal(saved.completed,false);
    const target = row.locator('.todo-check-target'); const bounds = await target.boundingBox(); assert.ok(bounds.width >= 44 && bounds.height >= 44);
    await target.tap({position:{x:3,y:3}});
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('todo-app-v2')).todos.find(task => task.id === 'a').completed), true);
    for (const width of [390,320]) {
      await page.setViewportSize({width,height:844}); await page.locator('#bento-menu-toggle').tap();
      await page.waitForURL('**/tools.html');
      const links = page.locator('.toolbox-card');
      assert.ok(await links.count());
      for (const link of await links.all()) { const box = await link.boundingBox(); assert.ok(box.height >= 44 && box.width >= 44, `${await link.textContent()}: ${JSON.stringify(box)}`); }
      await page.goBack();await page.waitForURL('**/calendar.html');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
  });

  await browserCase("phone More theme control responds to touch and keyboard and persists across pages and reloads", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await page.route("https://**/*", route => route.abort());
    await page.goto(`${base}/todo-m.html?view=tasks`, { waitUntil: "load" });
    const verifyInk = async (ink, surface) => {
      assert.equal(await page.locator('meta[name="theme-color"]').getAttribute("content"), surface);
      const icons = await page.locator(".bento-rail-brand svg, [data-workspace-agent] svg:not(.home-up), .todo-agent-portrait").evaluateAll(nodes =>
        nodes.map(icon => getComputedStyle(icon).stroke));
      assert.ok(icons.length >= 2 && icons.every(color => color === ink), JSON.stringify(icons));
    };
    const lightInk = () => verifyInk("rgb(27, 30, 38)", "#faf9f6");
    const darkInk = () => verifyInk("rgb(236, 239, 246)", "#111318");
    await lightInk();
    const initialBackground = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    await page.locator("#bento-menu-toggle").tap();
    const toggle = page.locator("[data-toolbox-theme]");
    await toggle.tap();
    await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
    assert.equal(await page.evaluate(() => localStorage.getItem("todo-theme")), "dark");
    assert.equal(await toggle.getAttribute("aria-pressed"), "true");
    assert.equal(await toggle.textContent(), "Appearance · Dark");
    assert.notEqual(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), initialBackground);
    await toggle.tap();
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "light");
    await toggle.press("Enter");
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "dark");

    for (const file of ["calendar.html", "tally.html", "planner.html", "mail.html", "teamwork.html", "travel.html", "todo-m.html"]) {
      await page.goto(`${base}/${file}`, { waitUntil: "load" });
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "dark", file);
      assert.equal(await page.locator("#theme-toggle").count(), 1, file);
      await darkInk();
      await page.locator("#bento-menu-toggle").tap();
      assert.equal(await toggle.getAttribute("aria-pressed"), "true", file);
      assert.equal(await toggle.textContent(), "Appearance · Dark", file);
      await toggle.tap();
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "light", file);
      await toggle.tap();
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "dark", file);
    }
    await page.reload();
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "dark");
    await page.locator("#bento-menu-toggle").tap();
    assert.equal(await toggle.getAttribute("aria-pressed"), "true");
    assert.equal(await toggle.textContent(), "Appearance · Dark");
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${base}/todo.html?view=tasks&device=desktop`, { waitUntil: "load" });
    const desktopToggle = page.locator(".bento-rail #theme-toggle");
    assert.equal(await desktopToggle.getAttribute("aria-pressed"), "true");
    await darkInk();
    await desktopToggle.click();
    await lightInk();
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "light");
    await page.setViewportSize({ width: 390, height: 844 });
        await page.locator("#bento-menu-toggle").tap();
    await toggle.tap();
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "dark");
  });

  await browserCase("quick capture previews dates explicitly, persists time, and exposes future tasks in the next seven days", async () => {
    const page=await pageFor({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    await page.goto(`${base}/todo-m.html?view=tasks`,{waitUntil:'load'});
    await page.locator('#m-add-task').click();await page.locator('#m-task-title').fill('明天下午三点取快递');
    assert.equal(await page.locator('#m-task-title').inputValue(),'明天下午三点取快递');
    await page.locator('.quick-task-suggestion:visible').click();
    assert.equal(await page.locator('#m-task-title').inputValue(),'取快递');assert.equal(await page.locator('#m-task-time').inputValue(),'15:00');
    const day=await page.locator('#m-task-date').inputValue();
    await page.locator('#m-task-save').click();await page.locator('#m-task-close').click();await page.locator('#m-task-editor').waitFor({state:'hidden'});
    const task=await page.evaluate(()=>window.DailySpaceTodo.getTasks().find(task=>task.text==='取快递'));assert.equal(task.dueDate,day);assert.equal(task.dueTime,'15:00');
    assert.equal(await page.locator(`#todo-list [data-id="${task.id}"]`).count(),0);
    await page.evaluate(()=>{const day=new Date();day.setDate(day.getDate()+7);window.DailySpaceTodo.createTasks([{text:'Outside next seven days',dueDate:`${day.getFullYear()}-${String(day.getMonth()+1).padStart(2,'0')}-${String(day.getDate()).padStart(2,'0')}`},{text:'Undated fixture'}]);});
    await selectTaskRange(page, 'week');assert.ok(await page.locator(`#todo-list [data-id="${task.id}"]`).isVisible());
    assert.equal(await page.locator('#todo-list .todo-label').filter({hasText:'Outside next seven days'}).count(),0);assert.equal(await page.locator('#todo-list .todo-label').filter({hasText:'Undated fixture'}).count(),0);
    assert.ok((await page.locator('.workspace-save-status').textContent()).includes('Saved on this device'));
    await page.evaluate(()=>window.DailySpaceUndo.hide());if(await page.locator('[data-guest-save-later]').isVisible())await page.locator('[data-guest-save-later]').click();
    await page.setViewportSize({width:390,height:844});await captureMail(page,'upcoming-390-light.png');
    await page.evaluate(()=>document.documentElement.dataset.theme='dark');await captureMail(page,'upcoming-390-dark.png');await page.evaluate(()=>document.documentElement.dataset.theme='light');
    await page.setViewportSize({width:320,height:568});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await captureMail(page,'upcoming-320-light.png');
    await page.setViewportSize({width:1280,height:900});await page.goto(`${base}/todo.html?view=tasks&device=desktop`,{waitUntil:'load'});
    await page.locator('#todo-input').fill('tomorrow 9:10 Review');await page.locator('.quick-task-suggestion:visible').click();
    assert.equal(await page.locator('#quick-task-time').inputValue(),'09:10');await page.locator('#add-form button[type=submit]').click();
    assert.equal(await page.evaluate(()=>window.DailySpaceTodo.getTasks().find(task=>task.text==='Review').dueTime),'09:10');
    await selectTaskRange(page, 'week');await captureMail(page,'upcoming-desktop-light.png');
  });

  await browserCase("phone task swipes reveal explicit actions, complete with Undo, and cancel vertical and interrupted gestures",async()=>{
    const page=await pageFor({viewport:{width:390,height:844},isMobile:true,hasTouch:true});await page.goto(`${base}/todo-m.html?view=tasks`,{waitUntil:'load'});
    await page.locator('#todo-list [data-id=a] .todo-main').scrollIntoViewIfNeeded();
    async function swipe(dx,dy=0,cancel=false){await page.locator('#todo-list [data-id=a] .todo-main').evaluate((target,{dx,dy,cancel})=>{const r=target.getBoundingClientRect(),x=r.left+80,y=r.top+15;const touch=(cx,cy)=>new Touch({identifier:91,target,clientX:cx,clientY:cy});const fire=(type,cx,cy,end=false)=>target.dispatchEvent(new TouchEvent(type,{bubbles:true,cancelable:true,touches:end?[]:[touch(cx,cy)],changedTouches:[touch(cx,cy)]}));fire('touchstart',x,y);fire('touchmove',x+dx,y+dy);fire(cancel?'touchcancel':'touchend',x+dx,y+dy,true);},{dx,dy,cancel});}
    await swipe(5,80);assert.equal(await page.locator('.task-swipe-actions').count(),0);
    await swipe(-80,0,true);assert.equal(await page.locator('.task-swipe-actions').count(),0);
    const beforeSwipe = await page.locator('#todo-list [data-id=b]').boundingBox();
    const rowBeforeSwipe = await page.locator('#todo-list [data-id=a]').boundingBox();
    await swipe(-80);
    await page.locator('.task-swipe-actions button').first().waitFor({state:'visible'});
    assert.ok(Math.abs((await page.locator('#todo-list [data-id=b]').boundingBox()).y-beforeSwipe.y)<1,'Revealing actions keeps the following task in place');
    assert.ok(Math.abs((await page.locator('#todo-list [data-id=a]').boundingBox()).height-rowBeforeSwipe.height)<1,'Swipe actions do not increase row height');
    await page.locator('.task-swipe-actions button').first().click();
    assert.notEqual(await page.evaluate(()=>window.DailySpaceTodo.getTasks().find(task=>task.id==='a').dueDate),await page.evaluate(()=>window.DailySpaceLoop.todayIso()));
    await page.locator('#undo-bar button').click();await swipe(90);
    assert.equal(await page.evaluate(()=>window.DailySpaceTodo.getTasks().find(task=>task.id==='a').completed),true);
    assert.equal(await page.locator('#todo-list [data-id=a]').evaluate(row=>row.classList.contains('is-leaving')),true,'Swipe completion uses the existing checkbox departure animation');
    await page.locator('#undo-bar button').click();assert.equal(await page.locator('#todo-list [data-id=a] .todo-check').isChecked(),false);
    await page.waitForTimeout(350);assert.ok(await page.locator('#todo-list [data-id=a]').isVisible(),'Immediate Undo cancels the completion departure');
    await swipe(-80);await page.locator('.task-swipe-actions button').nth(1).click();assert.equal(await page.locator('#todo-list [data-id=a]').count(),0);
    await page.locator('#undo-bar button').click();assert.ok(await page.locator('#todo-list [data-id=a]').isVisible());
  });

  await browserCase("phone capture follows the viewed day, ignores blank drafts, and preserves a real draft's date", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await page.route("https://**/*", route => route.abort());
    await page.goto(`${base}/todo-m.html?view=tasks`, { waitUntil: "load" });
    const days = await page.evaluate(() => [0, 2, 4, 6].map(offset => {
      const day = new Date(); day.setDate(day.getDate() + offset);
      return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
    }));
    await openTaskFilters(page);
    await page.locator("#m-task-view-date").fill(days[1]);
    await page.locator("#m-task-view-date").dispatchEvent("change");
    await page.keyboard.press("Escape");
    await page.locator('[data-surface-key="task-filters"]').waitFor({state:"hidden"});
    assert.equal(await page.locator('[data-task-filters-open]').getAttribute("aria-expanded"), "false");
    assert.equal(await page.evaluate(() => window.DailySpaceTodo.getView().day), days[1], "Escape closes the date choices without resetting the selected day");
    await page.locator("#m-add-task").click();
    assert.equal(await page.locator("#m-task-date").inputValue(), days[1]);
    await page.locator("#m-task-title").fill("A plan for the viewed date");
    await page.locator("#m-task-save").click();
    assert.equal(await page.evaluate(() => window.DailySpaceTodo.getTasks().find(task => task.text === "A plan for the viewed date").dueDate), days[1]);
    await page.locator("#m-task-close").click(); await page.locator("#m-task-editor").waitFor({ state: "hidden" });
    await page.evaluate(day => window.DailySpaceTodo.selectDueDay(day), days[2]);
    await page.locator("#m-add-task").click();
    assert.equal(await page.locator("#m-task-date").inputValue(), days[2], "A blank continuous-entry draft must not retain the previous date");
    await page.locator("#m-task-title").fill("Keep this unfinished plan");
    await page.locator("#m-task-close").click(); await page.locator("#m-task-editor").waitFor({ state: "hidden" });
    await page.evaluate(day => window.DailySpaceTodo.selectDueDay(day), days[3]);
    await page.locator("#m-add-task").click();
    assert.equal(await page.locator("#m-task-title").inputValue(), "Keep this unfinished plan");
    assert.equal(await page.locator("#m-task-date").inputValue(), days[2], "A real draft keeps its explicit date");
    await page.locator("#m-task-save").click();
    await page.locator("#m-task-close").click(); await page.locator("#m-task-editor").waitFor({ state: "hidden" });
    await selectTaskRange(page, "week"); await page.locator("#m-add-task").click();
    assert.equal(await page.locator("#m-task-date").inputValue(), days[0], "Upcoming capture defaults to today when no single day is selected");
    await page.locator("#m-task-close").click(); await page.locator("#m-task-editor").waitFor({ state: "hidden" });
    await page.evaluate(() => {
      const [task] = window.DailySpaceTodo.createTasks([{ text: "An undated task" }]);
      window.DailySpaceTodo.focusTask(task.id);
    });
    await page.locator("#m-task-editor").waitFor({ state: "visible" });
    assert.equal(await page.locator("#m-task-date").inputValue(), "", "Editing an existing undated task does not silently add a deadline");
    await page.locator("#m-task-title").fill("An edited undated task"); await page.locator("#m-task-save").click();
    await page.locator("#m-task-editor").waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => window.DailySpaceTodo.getTasks().find(task => task.text === "An edited undated task").dueDate), null);
  });

  await browserCase("Today preserves range, selected date, filters and scroll while explicit search navigation takes precedence", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await page.route("https://**/*", route => route.abort());
    await page.addInitScript(() => sessionStorage.setItem("daily-space-guest-save-dismissed-v1", "1"));
    await page.goto(`${base}/todo-m.html?view=tasks`, { waitUntil: "load" });
    const future = await page.evaluate(() => {
      const day = new Date(); day.setDate(day.getDate() + 3);
      return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
    });
    await page.evaluate(() => {
      const today = window.DailySpaceTodo.getView().day;
      window.DailySpaceTodo.createTasks(Array.from({ length: 24 }, (_, index) => ({ text: `Reading position ${index}`, dueDate: today })));
    });
    await selectTaskRange(page, "week"); await page.evaluate(() => scrollTo(0, 650));
    await page.locator('[data-rail-page="planner"]').click(); await page.waitForURL("**/planner.html");
    await page.locator('[data-rail-page="tasks"]').click(); await page.waitForURL("**/todo-m.html*");
    await page.waitForFunction(() => window.DailySpaceTodo?.getView().range === "week");
    await page.waitForFunction(() => Math.abs(scrollY - 650) <= 1);
    await page.evaluate(day => { window.DailySpaceTodo.selectDueDay(day); window.DailySpaceTodo.setFilter("completed"); }, future);
    await page.locator('[data-rail-page="planner"]').click(); await page.waitForURL("**/planner.html");
    await page.locator('[data-rail-page="tasks"]').click(); await page.waitForURL("**/todo-m.html*");
    assert.deepEqual(await page.evaluate(() => { const { range, day, filter } = window.DailySpaceTodo.getView(); return { range, day, filter }; }), { range: "day", day: future, filter: "completed" });
    await page.goto(`${base}/todo-m.html?focus=todo&id=a`, { waitUntil: "load" });
    await page.locator("#m-task-editor").waitFor({ state: "visible" });
    const target = await page.evaluate(() => ({ view: window.DailySpaceTodo.getView(), task: window.DailySpaceTodo.getTasks().find(task => task.id === "a") }));
    assert.equal(target.view.day, target.task.dueDate); assert.equal(target.view.range, "day"); assert.equal(target.view.filter, "active");
    await page.locator("#m-task-close").click(); await page.locator("#m-task-editor").waitFor({ state: "hidden" });
    await page.setViewportSize({ width: 1280, height: 900 }); await page.goto(`${base}/todo.html?view=tasks&device=desktop`, { waitUntil: "load" });
    await selectTaskRange(page, "week"); await page.evaluate(() => window.DailySpaceTodo.setFilter("completed"));
    await page.reload();
    assert.equal(await page.evaluate(() => window.DailySpaceTodo.getView().range), "week");
    assert.equal(await page.evaluate(() => window.DailySpaceTodo.getView().filter), "completed");
    await page.evaluate(() => window.DailySpaceTodo.setFilter("today"));
    await page.setViewportSize({ width: 390, height: 844 }); await page.goto(`${base}/todo-m.html?view=tasks`, { waitUntil: "load" });
    assert.equal(await page.evaluate(() => window.DailySpaceTodo.getView().filter), "active", "Desktop Today/All maps to the phone's To do scope");
    assert.equal(await page.evaluate(() => window.DailySpaceTodo.getVisibleTasks().some(task => task.completed)), false);
  });

  await browserCase("changing accounts while the task editor is open preserves each reader's view and private draft", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await page.route("https://**/*", route => route.abort());
    const readerA = { userId: "reader-a", email: "reader-a@example.test", label: "Reader A", provider: "Google" };
    let sessionUser = null;
    await page.route("**/api/auth/me", route => route.fulfill({ contentType: "application/json", body: JSON.stringify({ user: sessionUser }) }));
    await page.route("**/api/user/snapshot", route => route.fulfill({ contentType: "application/json", body: JSON.stringify({ payload: {}, revision: 0 }) }));
    await page.goto(`${base}/todo-m.html?view=tasks`, { waitUntil: "load" });
    await selectTaskRange(page, "week"); await clickTaskFilter(page,"#m-filter-completed");
    assert.equal(await page.evaluate(() => window.DailySpaceTodo.getView().range), "week", "Changing status and closing Filter preserves the date range");
    assert.equal(await page.evaluate(() => window.DailySpaceTodo.getView().filter), "completed");
    await page.locator("#m-add-task").click(); await page.locator("#m-task-title").fill("Guest private draft");
    sessionUser = readerA;
    await page.evaluate(() => {
      localStorage.setItem("daily-space-auth-v1", JSON.stringify({ provider: "Google", label: "Reader A", email: "reader-a@example.test" }));
      window.dispatchEvent(new CustomEvent("daily-space-auth-updated"));
    });
    await page.locator("#m-task-editor").waitFor({ state: "hidden" });
    await page.waitForFunction(() => !window.DailySpaceMobileTodo.isChangingHistory());
    assert.equal(await page.evaluate(() => window.DailySpaceTodo.getView().range), "day");
    assert.equal(await page.evaluate(() => window.DailySpaceTodo.getView().filter), "active");
    await page.locator("#m-add-task").click(); assert.equal(await page.locator("#m-task-title").inputValue(), "");
    await page.locator("#m-task-title").fill("Reader A private draft");
    sessionUser = null;
    const readerDay = await page.evaluate(() => {
      const day = new Date(); day.setDate(day.getDate() + 4);
      const iso = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
      window.DailySpaceTodo.selectDueDay(iso);
      localStorage.removeItem("daily-space-auth-v1"); window.dispatchEvent(new CustomEvent("daily-space-auth-updated"));
      return iso;
    });
    await page.locator("#m-task-editor").waitFor({ state: "hidden" });
    await page.waitForFunction(() => !window.DailySpaceMobileTodo.isChangingHistory());
    assert.equal(await page.evaluate(() => window.DailySpaceTodo.getView().range), "week");
    assert.equal(await page.evaluate(() => window.DailySpaceTodo.getView().filter), "completed");
    await page.locator("#m-add-task").click(); assert.equal(await page.locator("#m-task-title").inputValue(), "Guest private draft");
    sessionUser = readerA;
    await page.evaluate(() => {
      localStorage.setItem("daily-space-auth-v1", JSON.stringify({ provider: "Google", label: "Reader A", email: "reader-a@example.test" }));
      window.dispatchEvent(new CustomEvent("daily-space-auth-updated"));
    });
    await page.locator("#m-task-editor").waitFor({ state: "hidden" });
    await page.waitForFunction(() => !window.DailySpaceMobileTodo.isChangingHistory());
    assert.equal(await page.evaluate(() => window.DailySpaceTodo.getView().day), readerDay);
    await page.locator("#m-add-task").click(); assert.equal(await page.locator("#m-task-title").inputValue(), "Reader A private draft");
  });

  await browserCase("save feedback distinguishes failed cloud sync, retries without losing local edits, and shows offline state",async()=>{
    const page=await pageFor({viewport:{width:390,height:844},isMobile:true,hasTouch:true});await seedWorkspace(page,true);
    let revision=0,fail=false,payload={},updatedAt=null;
    await page.route('**/api/user/snapshot',async route=>{
      if(route.request().method()==='GET')return route.fulfill({contentType:'application/json',body:JSON.stringify({payload,revision,updatedAt})});
      if(fail){fail=false;return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Temporary failure'})});}
      payload=route.request().postDataJSON().payload; updatedAt=new Date().toISOString();
      return route.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,revision:++revision,updatedAt})});
    });
    await page.goto(`${base}/todo-m.html?view=tasks`,{waitUntil:'load'});await page.waitForFunction(()=>document.querySelector('.workspace-save-status')?.textContent.includes('Synced to cloud'));
    fail=true;await page.evaluate(()=>window.DailySpaceTodo.createTasks([{text:'Keep this local edit'}]));
    await page.waitForFunction(()=>document.querySelector('.workspace-save-status')?.textContent.includes('cloud sync failed'));
    assert.ok(await page.evaluate(()=>window.DailySpaceTodo.getTasks().some(task=>task.text==='Keep this local edit')));
    await page.locator('.workspace-save-status button').click();await page.waitForFunction(()=>document.querySelector('.workspace-save-status')?.textContent.includes('Synced to cloud'));
    await page.context().setOffline(true);await page.waitForFunction(()=>document.querySelector('.workspace-save-status')?.textContent.includes('waiting for connection'));
    await page.context().setOffline(false);
  });

  async function liveSnapshotFixture(page) {
    await seedWorkspace(page, true);
    let cloud = { payload: {}, revision: 0, updatedAt: null }, status = 200;
    const requests = [];
    await page.route('**/api/user/snapshot', route => {
      const method = route.request().method(); requests.push(method);
      if (status !== 200) return route.fulfill({status,contentType:'application/json',body:JSON.stringify({error:'Simulated unavailable session or service'})});
      if (method === 'PUT') {
        const body = route.request().postDataJSON();
        if (body.baseRevision !== cloud.revision) return route.fulfill({status:409,contentType:'application/json',body:JSON.stringify({code:'SNAPSHOT_CONFLICT'})});
        cloud = {payload:body.payload,revision:cloud.revision+1,updatedAt:new Date().toISOString()};
      }
      return route.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,...cloud})});
    });
    return { requests, fail: value => {status=value;}, update: text => {
      // Large stores arrive gzip-compressed ("gz1:"), exactly as the real server keeps them.
      const tasks=readStore(cloud.payload,'todo-app-v2'); tasks.todos.find(task=>task.id==='design').text=text;
      cloud={payload:{...cloud.payload,'todo-app-v2':JSON.stringify(tasks)},revision:cloud.revision+1,updatedAt:new Date().toISOString()};
    } };
  }

  await browserCase('desktop sync pulls cloud edits in place, protects open drafts and exposes conflict choices in Account', async () => {
    const page=await pageFor(); const fixture=await liveSnapshotFixture(page);
    await page.goto(`${base}/todo.html?view=tasks&device=desktop`,{waitUntil:'load'});
    await page.waitForFunction(()=>document.querySelector('.workspace-save-status')?.textContent.includes('Synced to cloud'));
    fixture.update('Phone edit visible on desktop');
    await page.evaluate(()=>{document.activeElement?.blur();window.dispatchEvent(new Event('focus'));});
    await page.waitForFunction(()=>document.querySelector('#todo-list [data-id="design"] .todo-label')?.textContent==='Phone edit visible on desktop');
    await page.locator('#todo-list [data-id="design"] .task-details-open').click();
    await page.locator('.task-desktop-panel .task-detail-fields summary').click();
    await page.locator('[data-task-notes]').fill('Unfinished private notes');
    fixture.update('Another phone edit');
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await page.waitForFunction(()=>document.querySelector('.workspace-save-status')?.textContent.includes('finish editing'));
    assert.equal(await page.locator('[data-task-notes]').inputValue(),'Unfinished private notes');
    await page.keyboard.press('Escape'); await page.locator('.task-desktop-editor').waitFor({state:'hidden'});
    await page.evaluate(()=>{document.activeElement?.blur();window.dispatchEvent(new Event('focus'));});
    await page.waitForFunction(()=>document.querySelector('#todo-list [data-id="design"] .todo-label')?.textContent==='Another phone edit');
    fixture.update('Concurrent phone edit');
    await page.evaluate(()=>window.DailySpaceTodo.createTasks([{text:'Local content to retain'}]));
    await page.waitForFunction(()=>document.querySelector('.workspace-save-status')?.textContent.includes('Review sync differences'));
    assert.ok(await page.evaluate(()=>window.DailySpaceTodo.getTasks().some(task=>task.text==='Local content to retain')));
    await page.locator('.workspace-save-status button').click();
    await page.locator('.auth-modal:not([hidden])').waitFor();
    assert.ok(await page.locator('.auth-conflict-actions [data-sync-choice="local"]').isVisible());
    for (const width of [390,320]) {
      await page.setViewportSize({width,height:568});
      const card=await page.locator('.auth-card').boundingBox();
      assert.ok(card.y>=0 && card.y+card.height<=568,JSON.stringify(card));
      for (const button of await page.locator('[data-sync-choice]').all()) {
        await button.scrollIntoViewIfNeeded(); const box=await button.boundingBox();
        assert.ok(box.height>=44 && box.y>=0 && box.y+box.height<=568);
      }
      await captureMail(page,`sync-conflict-${width}.png`);
    }
    await page.locator('[data-sync-choice="local"]').click();
    await page.waitForFunction(()=>document.querySelector('.workspace-save-status')?.textContent.includes('Synced to cloud'));
    assert.ok(await page.evaluate(()=>window.DailySpaceTodo.getTasks().some(task=>task.text==='Local content to retain')));
  });

  await browserCase('expired sync sessions retain local data and offer usable reconnect controls on phone and desktop', async () => {
    const page=await pageFor({viewport:{width:390,height:844},isMobile:true,hasTouch:true}); const fixture=await liveSnapshotFixture(page);
    await page.goto(`${base}/todo-m.html?view=tasks`,{waitUntil:'load'});
    await page.waitForFunction(()=>document.querySelector('.workspace-save-status')?.textContent.includes('Synced to cloud'));
    fixture.fail(401);
    await page.evaluate(()=>window.DailySpaceTodo.createTasks([{text:'Offline desktop note survives expiry'}]));
    await page.waitForFunction(()=>document.querySelector('.workspace-save-status')?.textContent.includes('sign in again'));
    assert.equal(await page.locator('.workspace-save-status button').textContent(),'Reconnect');
    await page.evaluate(()=>{window.reconnectClicks=0;window.DailySpaceAuth.startGoogleSignIn=async()=>{window.reconnectClicks++;};});
    await page.locator('.workspace-save-status button').click();
    assert.equal(await page.evaluate(()=>window.reconnectClicks),1);
    await page.setViewportSize({width:320,height:568}); await page.evaluate(()=>window.DailySpaceI18n.setLocale('zh'));
    assert.ok((await page.locator('.workspace-save-status').textContent()).includes('登录已失效'));
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.evaluate(()=>document.querySelector('.sidebar-auth-entry').click());
    assert.ok(await page.locator('.auth-provider[data-provider=google]').isVisible());
    assert.equal(await page.locator('#auth-title').textContent(),'重新连接 Google');
    const card=await page.locator('.auth-card').boundingBox(); assert.ok(card.y>=0 && card.y+card.height<=568);
    await page.locator('.auth-provider[data-provider=google]').scrollIntoViewIfNeeded();
    await captureMail(page,'sync-reconnect-320.png');
    await page.keyboard.press('Escape');
    fixture.fail(200);
    await page.evaluate(()=>window.dispatchEvent(new CustomEvent('daily-space-auth-updated')));
    await page.waitForFunction(()=>document.querySelector('.workspace-save-status')?.textContent.includes('已同步到云端'));
    assert.ok(await page.evaluate(()=>window.DailySpaceTodo.getTasks().some(task=>task.text==='Offline desktop note survives expiry')));
  });

  await browserCase("Travel phone defaults to today's route, keeps management reachable and remembers explicit views", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await seedWorkspace(page);
    await page.addInitScript(() => {
      if (sessionStorage.getItem('travel-current-day-fixture')) return;
      sessionStorage.setItem('travel-current-day-fixture', '1');
      const state = JSON.parse(localStorage.getItem('travel-book-v1'));
      const iso = delta => { const date = new Date(); date.setDate(date.getDate() + delta); return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`; };
      Object.assign(state.trips[0], { startDate: iso(-1), endDate: iso(1), stops: [{ id: 'today-stop', day: 2, title: 'Riverside walk', lat: 35.68, lng: 139.69 }] });
      localStorage.setItem('travel-book-v1', JSON.stringify(state));
    });
    await page.goto(`${base}/travel.html`, { waitUntil: 'load' });
    assert.ok(await page.locator('#travel-companion').isVisible());
    assert.equal(await page.locator('#travel-day-select').inputValue(), '2');
    assert.ok((await page.locator('.travel-next-stop').textContent()).includes('Riverside walk'));
    assert.equal(await page.locator('#travel-map.leaflet-container').count(), 0);
    assert.equal(await page.locator('.travel-day-options').getAttribute('open'), null);
    assert.ok((await page.locator('.travel-day-stops').boundingBox()).y < 650, 'The route precedes management on the first screen');
    await page.locator('#travel-day-select').selectOption('3');
    await page.locator('#travel-day-mode').click();
    assert.equal(await page.locator('#travel-day-select').inputValue(), '3', 'Activating the current tab preserves the chosen date');
    await page.reload();
    assert.equal(await page.locator('#travel-day-select').inputValue(), '3');
    await page.locator('.travel-day-options > summary').click();
    assert.ok(await page.locator('#travel-new-open').isVisible());
    assert.ok(await page.locator('#travel-delete-trip').isVisible());
    assert.ok(await page.locator('#travel-share-toggle').isVisible());
    await page.evaluate(() => { window.travelTripControl = document.getElementById('travel-trip-select'); window.DailySpaceI18n.setLocale('zh'); });
    assert.equal(await page.locator('.travel-day-options > summary').textContent(), '行程选项');
    await page.locator('[data-travel-view=itinerary]').click();
    assert.equal(await page.locator('#travel-trip-select').evaluate(el => el === window.travelTripControl), true);
    assert.ok(await page.locator('#travel-new-open').isVisible());
    await page.reload();
    assert.equal(await page.locator('#travel-companion').isVisible(), false);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.locator('#travel-map.leaflet-container').waitFor();
    await page.setViewportSize({ width: 320, height: 568 });
    assert.equal(await page.locator('#travel-companion').isVisible(), false, 'An explicit itinerary preference survives layout changes');
    await page.locator('#travel-day-mode').click();
    await page.locator('#travel-day-select').selectOption('2');
    await page.reload();
    assert.equal(await page.locator('#travel-day-select').inputValue(), '2');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.goto(`${base}/travel.html?focus=trip&id=trip-a`, { waitUntil: 'load' });
    assert.ok(await page.locator('#travel-side-title').isVisible(), 'Explicit search navigation keeps its exact target visible');
  });

  await browserCase("Travel edits trips and places from itinerary, reorders, and shows bookings and personal spend in travel day mode",async()=>{
    const page=await pageFor({viewport:{width:390,height:844},isMobile:true,hasTouch:true});await seedWorkspace(page);
    await page.addInitScript(()=>{if(sessionStorage.getItem('companion-fixture'))return;sessionStorage.setItem('companion-fixture','1');const state=JSON.parse(localStorage.getItem('travel-book-v1'));state.trips[0].reservations=[{id:'hotel',kind:'hotel',title:'Tokyo hotel',day:2,startDate:'2026-11-03',confirmationCode:'ABC123'}];localStorage.setItem('travel-book-v1',JSON.stringify(state));const tally=JSON.parse(localStorage.getItem('tally-book-v1'));tally.records.push({id:'trip-lunch',tripId:'trip-a',date:'2026-11-03',amount:15,category:'Lunch'});localStorage.setItem('tally-book-v1',JSON.stringify(tally));});
    await page.route('**/api/travel/places?*',route=>route.fulfill({contentType:'application/json',body:JSON.stringify({places:[{title:new URL(route.request().url()).searchParams.get('q'),label:'Tokyo, Japan',lat:35.68,lng:139.69}]})}));
    await page.goto(`${base}/travel.html`,{waitUntil:'load'});
    await page.locator('[data-travel-view=itinerary]').click();
    const sheet=page.locator('.travel-tools-sheet');
    await page.locator('.travel-tools button').first().click();await sheet.locator('[name=name]').fill('Tokyo autumn');await sheet.locator('[name=startDate]').fill('2026-11-02');await sheet.locator('[name=endDate]').fill('2026-11-04');await sheet.locator('button[type=submit]').click();await sheet.waitFor({state:'hidden'});
    assert.equal(await page.locator('#travel-side-title').textContent(),'Tokyo autumn');assert.ok((await page.locator('.travel-task-status').textContent()).includes('2026-11-02'));
    for(const place of ['Park','Cafe']){await page.locator('.travel-tools button').nth(1).click();await sheet.waitFor({state:'visible'});assert.ok(await sheet.locator('#travel-search-input').isVisible());await sheet.locator('#travel-search-input').fill(place);await sheet.locator('#travel-search-btn').click();await sheet.locator('.travel-place-result').first().click();await sheet.waitFor({state:'hidden'});}
    await page.locator('#travel-stop-list .travel-stop').first().locator('.travel-stop-controls button').nth(2).click();
    assert.equal(await page.locator('#travel-stop-list .travel-stop-title').first().textContent(),'Cafe');
    await page.locator('#travel-stop-list .travel-stop').first().locator('.travel-stop-controls button').first().click();await sheet.locator('[name=title]').fill('Lunch cafe');await sheet.locator('[name=day]').selectOption('2');await sheet.locator('button[type=submit]').click();await sheet.waitFor({state:'hidden'});
    await page.locator('#travel-days button').nth(1).click();await page.locator('#travel-day-mode').click();
    assert.ok(await page.locator('#travel-companion').isVisible());assert.ok((await page.locator('#travel-companion').textContent()).includes('ABC123'));assert.ok((await page.locator('#travel-companion').textContent()).includes('15.00'));assert.ok((await page.locator('.travel-next-stop').textContent()).includes('Lunch cafe'));
    await page.locator('.travel-day-stops button').click();assert.equal(await page.locator('.travel-next-stop').count(),0);await page.locator('.travel-day-stops button').click();assert.equal(await page.locator('.travel-next-stop').count(),1);
    await page.reload();assert.equal(await page.locator('#travel-day-select').inputValue(),'2');assert.equal(await page.locator('#travel-map.leaflet-container').count(),0);
    await page.locator('#travel-day-select').evaluate(select => { window.stableTravelSelect = select; window.stableTravelStop = document.querySelector('.travel-day-stops button'); select.focus(); });
    await page.evaluate(() => {
      const ledger = JSON.parse(localStorage.getItem('tally-book-v1'));
      ledger.records.find(item => item.id === 'trip-lunch').amount = 23;
      localStorage.setItem('tally-book-v1', JSON.stringify(ledger));
      window.dispatchEvent(new CustomEvent('daily-space-agent-data-updated', { detail: { domains: ['tally'] } }));
    });
    assert.equal(await page.locator('#travel-day-select').evaluate(select => select === window.stableTravelSelect && select === document.activeElement), true, 'A ledger update retains the focused travel date control');
    assert.equal(await page.locator('.travel-day-stops button').evaluate(button => button === window.stableTravelStop), true, 'Unchanged stop controls survive background amount updates');
    assert.ok((await page.locator('.travel-day-amount').textContent()).includes('23.00'));
    await page.evaluate(async () => {
      const stop = window.DailySpaceTravel.state().trip.stops.find(item => item.day === 2);
      await window.DailySpaceTravel.updateStop(stop.id, { title: stop.title, note: 'A background address update', day: stop.day });
    });
    assert.equal(await page.locator('#travel-day-select').evaluate(select => select === window.stableTravelSelect && select === document.activeElement), true, 'Trip updates also preserve the date selector');
    await captureMail(page,'travel-day-390-light.png');
    await page.evaluate(()=>document.documentElement.dataset.theme='dark');await captureMail(page,'travel-day-390-dark.png');await page.evaluate(()=>document.documentElement.dataset.theme='light');
    await page.setViewportSize({width:320,height:568});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await captureMail(page,'travel-day-320-light.png');
    await page.locator('.travel-day-options > summary').click();
    await page.locator('#travel-companion .travel-tools button').first().click();await trapped(page,'.travel-tools-sheet [role=dialog]');
    await sheet.locator('[name=name]').fill('An unfinished trip title');
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('daily-space-agent-data-updated', { detail: { domains: ['tally'] } })));
    assert.equal(await sheet.locator('[name=name]').inputValue(), 'An unfinished trip title');
    assert.equal(await sheet.locator('[name=name]').evaluate(input => input === document.activeElement), true, 'Expense refresh cannot take focus from the trip editor');
    await sheet.locator('[name=endDate]').fill('2026-11-02');await sheet.locator('button[type=submit]').click();assert.ok((await sheet.locator('[role=status]').textContent()).includes('shortening'));
    await page.goBack();await sheet.waitFor({state:'hidden'});
    await page.locator('#travel-companion .travel-tools button').first().click();await sheet.locator('button[type=submit]').click();await sheet.waitFor({state:'hidden'});
    await page.locator('[data-travel-view=map]').click();await page.locator('#travel-map.leaflet-container').waitFor();
    await page.locator('[data-travel-view=itinerary]').click();await page.locator('.travel-task-status a').click();await page.waitForURL('**/todo-m.html?*');
    assert.equal(await page.locator('#todo-list .todo-label').filter({hasText:'Tokyo autumn'}).count(),1);
  });

  await browserCase("iOS web bridge publishes Guest task changes and consumes cold and warm Today links", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await page.addInitScript(() => {
      if (!sessionStorage.getItem("widget-test-initialized")) {
        sessionStorage.setItem("widget-test-initialized", "1");
        sessionStorage.setItem("widget-test-route", "today");
      }
      window.widgetSnapshots = [];
      const plugin = {
        async updateSnapshot({ snapshot }) { window.widgetSnapshots.push(snapshot); },
        async consumeRoute() { const route = sessionStorage.getItem("widget-test-route") || ""; sessionStorage.removeItem("widget-test-route"); return { route }; },
        async addListener(_, callback) { window.widgetRouteListener = callback; return { remove() {} }; },
      };
      window.Capacitor = { Plugins: {}, isNativePlatform: () => true, getPlatform: () => "ios",
        isPluginAvailable: name => name === "DailySpaceWidget", registerPlugin: () => plugin };
    });
    await page.goto(`${base}/planner.html?view=board`, { waitUntil: "commit" });
    await page.waitForURL("**/todo-m.html#today");
    await page.waitForFunction(() => window.widgetSnapshots?.some(snapshot => snapshot.ready && snapshot.days[0].total === 3));
    await page.evaluate(() => {
      window.DailySpaceTodo.createTasks([{ text: "Widget task", dueDate: window.DailySpaceTodo.getTasks()[0].dueDate, notes: "Private note excluded" }]);
    });
    await page.waitForFunction(() => window.widgetSnapshots.at(-1).days[0].total === 4);
    assert.doesNotMatch(await page.evaluate(() => JSON.stringify(window.widgetSnapshots.at(-1))), /Private note excluded/);
    await page.locator('#bento-menu-toggle').click();
    await page.locator('[data-tool=calendar]').click();
    await page.waitForURL("**/calendar.html");
    await page.waitForFunction(() => typeof window.widgetRouteListener === "function");
    await page.evaluate(() => { sessionStorage.setItem("widget-test-route", "today"); window.widgetRouteListener(); });
    await page.waitForURL("**/todo-m.html#today");
    await page.waitForFunction(() => window.widgetSnapshots?.at(-1)?.days[0]?.total === 4);
  });

  async function holdFxRequests(page) {
    const queued = [], waiting = [];
    await page.route("**/api/fx/rate?*", route => new Promise(release => {
      const params = new URL(route.request().url()).searchParams;
      const request = { from: params.get("from"), date: params.get("date"), async reply(rate, status = 200) {
        // Older requests may already have been aborted by the editor.
        await route.fulfill({ status, contentType: "application/json", body: JSON.stringify({ rate }) }).catch(() => {});
        release();
      } };
      if (waiting.length) waiting.shift()(request); else queued.push(request);
    }));
    return () => queued.length ? Promise.resolve(queued.shift()) : new Promise(resolve => waiting.push(resolve));
  }

  await browserCase("material keeps dialogs in the viewport and respects transparency and motion preferences", async () => {
    const page = await pageFor();
    await page.goto(`${base}/tally.html`, { waitUntil: "load" });
    await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
    const paint = () => page.locator(".layout").evaluate(node => ({
      containerBlur: getComputedStyle(node).backdropFilter,
      paintBlur: getComputedStyle(node, "::before").backdropFilter,
      background: getComputedStyle(node, "::before").backgroundColor,
      wallpaper: getComputedStyle(document.body, "::before").display,
    }));
    assert.equal((await paint()).containerBlur, "none", "The material must not contain fixed dialogs");
    assert.match((await paint()).paintBlur, /blur\(28px\)/);
    await page.locator("#tally-add-open").click();
    await page.locator("#tally-add-sheet").waitFor({ state: "visible" });
    const bounds = await page.locator("#tally-add-sheet").boundingBox();
    assert.equal(bounds.x, 0); assert.equal(bounds.y, 0);
    assert.equal(bounds.width, 1280); assert.equal(bounds.height, 900);
    await trapped(page, ".tally-sheet-panel");
    await page.keyboard.press("Escape");
    await page.locator("#tally-add-sheet").waitFor({ state: "hidden" });
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.match((await paint()).paintBlur, /blur\(16px\)/);
    const session = await page.context().newCDPSession(page);
    await session.send("Emulation.setEmulatedMedia", { features: [
      { name: "prefers-reduced-transparency", value: "reduce" },
      { name: "prefers-reduced-motion", value: "reduce" },
    ] });
    assert.ok(await page.evaluate(() => matchMedia("(prefers-reduced-transparency: reduce)").matches));
    const solid = await paint();
    assert.equal(solid.paintBlur, "none"); assert.equal(solid.wallpaper, "none");
    assert.equal(solid.background, "rgb(24, 27, 34)"); // DESIGN.md colors.panel-dark
    await session.detach();
  });

  await browserCase("foreign expense rates ignore old currency/date responses and protect manual input", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await seedWorkspace(page);
    const nextFx = await holdFxRequests(page);
    await page.goto(`${base}/tally.html`, { waitUntil: "load" });
    await page.locator("#tally-add-open").click();
    await page.locator("#tally-extra-options > summary").click();
    await page.locator("#tally-amount").fill("25");
    await page.locator("#tally-category").fill("Manual foreign rate");
    const originalCount = await page.evaluate(() => JSON.parse(localStorage.getItem("tally-book-v1")).records.length);
    await page.locator("#tally-record-currency").selectOption("USD");
    const usd = await nextFx();
    assert.equal(await page.locator("#tally-fx-rate").inputValue(), "");
    assert.equal(await page.locator("#tally-submit").isDisabled(), true);
    await page.locator("#tally-form").evaluate(form => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("tally-book-v1")).records.length), originalCount);
    await page.locator("#tally-record-currency").selectOption("EUR");
    const eur = await nextFx();
    await eur.reply(7.8);
    await page.waitForFunction(() => document.getElementById("tally-fx-rate").value === "7.8");
    await usd.reply(7.1);
    assert.equal(await page.locator("#tally-fx-rate").inputValue(), "7.8");
    assert.match(await page.locator("#tally-fx-help").textContent(), /EUR.*CNY/);
    await page.locator("#tally-date").evaluate(input => { input.value = "2026-12-01"; input.dispatchEvent(new Event("change", { bubbles: true })); });
    const oldDate = await nextFx();
    await page.locator("#tally-date").evaluate(input => { input.value = "2026-12-02"; input.dispatchEvent(new Event("change", { bubbles: true })); });
    const newDate = await nextFx();
    assert.equal(newDate.date, "2026-12-02");
    await newDate.reply(7.9);
    await page.waitForFunction(() => document.getElementById("tally-fx-rate").value === "7.9");
    await oldDate.reply(7.4);
    assert.equal(await page.locator("#tally-fx-rate").inputValue(), "7.9");
    await page.locator("#tally-date").evaluate(input => { input.value = "2026-12-03"; input.dispatchEvent(new Event("change", { bubbles: true })); });
    const manual = await nextFx();
    await page.locator("#tally-fx-rate").fill("6.95");
    await manual.reply(8.1);
    assert.equal(await page.locator("#tally-fx-rate").inputValue(), "6.95");
    assert.equal(await page.locator("#tally-submit").isDisabled(), false);
    await page.locator("#tally-submit").click();
    await page.locator("#tally-add-sheet").waitFor({ state: "hidden" });
    const record = await page.evaluate(() => JSON.parse(localStorage.getItem("tally-book-v1")).records.find(record => record.category === "Manual foreign rate"));
    assert.equal(record.currency, "EUR"); assert.equal(record.fxRate, 6.95); assert.equal(record.date, "2026-12-03");
  });

  await browserCase("FX requests cannot cross editor sessions or allow missing foreign rates to be saved", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await seedWorkspace(page);
    const nextFx = await holdFxRequests(page);
    await page.goto(`${base}/tally.html`, { waitUntil: "load" });
    await page.locator("#tally-add-open").click();
    await page.locator("#tally-extra-options > summary").click();
    await page.locator("#tally-record-currency").selectOption("USD");
    const closed = await nextFx();
    await page.keyboard.press("Escape"); await page.locator("#tally-add-sheet").waitFor({ state: "hidden" });
    await page.locator("#tally-add-open").click();
    const restored = await nextFx();
    await restored.reply(7.2); await page.waitForFunction(() => document.getElementById("tally-fx-rate").value === "7.2");
    await closed.reply(9.9); assert.equal(await page.locator("#tally-fx-rate").inputValue(), "7.2");
    await page.locator("#tally-record-currency").selectOption("EUR"); const oldForeign = await nextFx();
    await page.locator("#tally-record-currency").selectOption("CNY"); await oldForeign.reply(8.4);
    assert.equal(await page.locator("#tally-fx-rate").inputValue(), "1");
    assert.equal(await page.locator("#tally-fx-field").isVisible(), false);
    await page.locator("#tally-record-currency").selectOption("EUR"); const failed = await nextFx();
    await failed.reply(null, 503); await page.waitForFunction(() => document.getElementById("tally-fx-field").getAttribute("aria-busy") === "false");
    assert.equal(await page.locator("#tally-fx-rate").inputValue(), "");
    await page.locator("#tally-amount").fill("30"); await page.locator("#tally-category").fill("After rate failure");
    await page.locator("#tally-submit").click(); assert.equal(await page.locator("#tally-add-sheet").isVisible(), true);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("tally-book-v1")).records.some(record => record.category === "After rate failure")), false);
    await page.locator("#tally-fx-rate").fill("7.7"); await page.locator("#tally-submit").click();
    await page.locator("#tally-add-sheet").waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("tally-book-v1")).records.find(record => record.category === "After rate failure").fxRate), 7.7);
  });

  await browserCase("Agent Back and Forward preserve the page, unsent text and the opening control", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await page.goto(`${base}/tally.html`, { waitUntil: "load" });
    await page.goto(`${base}/calendar.html`, { waitUntil: "load" });
    const day = await page.locator("#selected-day-title").textContent();
    const agent = page.locator("[data-workspace-agent]");
    await agent.click();
    const portrait = page.locator("#todo-agent-panel svg.todo-agent-portrait");
    assert.equal(await portrait.getAttribute("viewBox"), "0 0 48 48");
    assert.equal(await portrait.evaluate(el => getComputedStyle(el).stroke), "rgb(27, 30, 38)");
    assert.equal(await agent.evaluate(el => getComputedStyle(el).color), "rgb(27, 30, 38)");
    assert.equal(await portrait.locator("path").first().getAttribute("fill-opacity"), "0.08");
    assert.equal(await portrait.evaluate(el => getComputedStyle(el).animationName), "ghost-float");
    assert.deepEqual(await portrait.evaluate(el => [el.clientWidth, el.clientHeight]), [48, 48]);
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(await portrait.evaluate(el => getComputedStyle(el).animationName), "none");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.locator(".todo-agent-input").fill("Unsent question");
    const length = await page.evaluate(() => history.length);
    await page.evaluate(() => window.DailySpaceAgentUi.setOpen(true));
    assert.equal(await page.evaluate(() => history.length), length);
    await page.goBack(); await page.locator("#todo-agent-overlay").waitFor({ state: "hidden" });
    assert.match(page.url(), /calendar\.html$/);
    assert.equal(await page.locator("#selected-day-title").textContent(), day);
    assert.equal(await agent.evaluate(node => node === document.activeElement), true);
    await page.goForward(); await page.locator("#todo-agent-overlay").waitFor({ state: "visible" });
    assert.equal(await page.locator(".todo-agent-input").inputValue(), "Unsent question");
    await page.keyboard.press("Escape"); await page.waitForFunction(() => history.state?.workspaceSheet?.key !== "agent");
    await agent.click(); await page.locator(".todo-agent-close").click();
    await page.waitForFunction(() => history.state?.workspaceSheet?.key !== "agent");
    await page.goBack({ waitUntil: "load" }); assert.match(page.url(), /tally\.html$/);
  });

  await browserCase("Agent outage fallback confirms deletion and never turns a question into a task", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await page.route('**/api/agent/status', route => route.fulfill({contentType:'application/json',body:JSON.stringify({configured:true})}));
    await page.route('**/api/agent', route => route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Simulated outage'})}));
    await page.goto(`${base}/todo-m.html?view=tasks`, {waitUntil:'load'});
    await page.locator('[data-workspace-agent]').tap();
    await page.waitForFunction(() => document.body.dataset.agentConfigured === '1');
    assert.match(await page.locator('.todo-agent-hint').textContent(), /not been verified/);
    let confirmations = 0, accept = false;
    page.on('dialog', async dialog => { confirmations++; if (accept) await dialog.accept(); else await dialog.dismiss(); });
    async function send(message) { await page.locator('.todo-agent-input').fill(message); await page.locator('.todo-agent-send').tap(); await page.waitForFunction(() => !document.querySelector('.todo-agent-send').disabled); }
    await send('delete Task a');
    assert.equal(confirmations,1); assert.ok(await page.evaluate(() => window.DailySpaceTodo.getTasks().some(task => task.id === 'a')));
    assert.equal(await page.locator('.todo-agent-input').inputValue(),'delete Task a');
    accept = true; await send('delete Task a');
    assert.equal(confirmations,2); assert.equal(await page.evaluate(() => window.DailySpaceTodo.getTasks().some(task => task.id === 'a')), false);
    const count = await page.evaluate(() => window.DailySpaceTodo.getTasks().length);
    await send('帮我分析一下最近的支出');
    assert.equal(await page.evaluate(() => window.DailySpaceTodo.getTasks().length), count);
    assert.equal(await page.locator('.todo-agent-input').inputValue(),'帮我分析一下最近的支出');
    await send('添加今天买牛奶');
    assert.equal(await page.evaluate(() => window.DailySpaceTodo.getTasks().filter(task => task.text === '买牛奶').length),1);
    await page.keyboard.press('Escape');
    await page.unroute('**/api/agent/status');
    await page.route('**/api/agent/status', route => route.fulfill({contentType:'application/json',body:JSON.stringify({configured:false})}));
    await page.locator('[data-workspace-agent]').tap();
    await page.waitForFunction(() => document.body.dataset.agentConfigured === '0');
    const offlineCount = await page.evaluate(() => window.DailySpaceTodo.getTasks().length);
    await send('What should I do today?');
    assert.equal(await page.evaluate(() => window.DailySpaceTodo.getTasks().length),offlineCount);
  });

  await browserCase("Agent rejects stale success and failure across account changes even when a fetch ignores abort", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await page.route('**/api/agent/status', route => route.fulfill({contentType:'application/json',body:JSON.stringify({configured:true})}));
    await page.route('**/api/user/snapshot', route => route.fulfill({contentType:'application/json',body:JSON.stringify({payload:{},revision:0})}));
    await page.addInitScript(() => {
      const realFetch = window.fetch.bind(window); window.pendingAgentResponses = [];
      window.fetch = (url, options) => String(url) === '/api/agent' ? new Promise(resolve => window.pendingAgentResponses.push(resolve)) : realFetch(url, options);
    });
    await page.goto(`${base}/todo-m.html?view=tasks`, {waitUntil:'load'});
    for (const failure of [false,true]) {
      await page.locator('[data-workspace-agent]').tap();
      await page.waitForFunction(() => document.body.dataset.agentConfigured === '1');
      await page.locator('.todo-agent-input').fill('Add a stale action'); await page.locator('.todo-agent-send').tap();
      await page.waitForFunction(() => window.pendingAgentResponses.length === 1);
      await page.evaluate(storageChange => {
        localStorage.setItem('daily-space-auth-v1', JSON.stringify({email:'agent-reader@example.test',provider:'Google',label:'Agent reader'}));
        if (!storageChange) window.dispatchEvent(new CustomEvent('daily-space-auth-updated'));
        localStorage.removeItem('daily-space-auth-v1');
        window.dispatchEvent(storageChange ? new StorageEvent('storage', {key:'daily-space-auth-v1',oldValue:'previous account',newValue:null}) : new CustomEvent('daily-space-auth-updated'));
      }, failure);
      assert.equal(await page.locator('.todo-agent-input').inputValue(),'');
      await page.evaluate(fail => {
        const resolve = window.pendingAgentResponses.shift();
        resolve(new Response(JSON.stringify(fail ? {error:'Late error'} : {reply:'Late private reply',actions:[{type:'todo_add',text:'Old reader action',dueDate:null}]}), {status:fail?503:200,headers:{'Content-Type':'application/json'}}));
      }, failure);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.equal(await page.evaluate(() => window.DailySpaceTodo.getTasks().some(task => task.text === 'Old reader action' || task.text === 'a stale action')),false);
      assert.equal(await page.locator('#todo-agent-messages').textContent(),'');
      assert.equal(await page.locator('.todo-agent-send').isDisabled(),false);
    }
    await page.locator('[data-workspace-agent]').tap();
    await page.waitForFunction(() => document.body.dataset.agentConfigured === '1');
    await page.locator('.todo-agent-input').fill('A new question'); await page.locator('.todo-agent-send').tap();
    await page.waitForFunction(() => window.pendingAgentResponses.length === 1);
    await page.evaluate(() => window.pendingAgentResponses.shift()(new Response(JSON.stringify({reply:'New reader reply',actions:[]}),{headers:{'Content-Type':'application/json'}})));
    await page.waitForFunction(() => !document.querySelector('.todo-agent-send').disabled);
    assert.match(await page.locator('.todo-agent-hint').textContent(), /responded successfully/);
  });

  await browserCase("Agent status errors do not claim connectivity or duplicate a submit while checking", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await page.addInitScript(() => {
      const realFetch = window.fetch.bind(window); window.pendingAgentStatus = [];
      window.fetch = (url, options) => String(url) === '/api/agent/status' ? new Promise(resolve => window.pendingAgentStatus.push(resolve)) : realFetch(url, options);
    });
    await page.goto(`${base}/todo-m.html?view=tasks`, {waitUntil:'load'}); await page.locator('[data-workspace-agent]').tap();
    await page.waitForFunction(() => window.pendingAgentStatus.length === 1);
    await page.locator('.todo-agent-input').fill('Add one diagnostic task');
    await page.locator('.todo-agent-form').evaluate(form => { form.requestSubmit(); form.requestSubmit(); });
    await page.waitForFunction(() => window.pendingAgentStatus.length === 2);
    await page.locator('.todo-agent-input').fill('Keep my next unsent question');
    await page.evaluate(() => window.pendingAgentStatus.pop()(new Response(JSON.stringify({configured:true}),{status:503,headers:{'Content-Type':'application/json'}})));
    await page.waitForFunction(() => !document.querySelector('.todo-agent-send').disabled);
    assert.equal(await page.evaluate(() => window.DailySpaceTodo.getTasks().filter(task => task.text === 'one diagnostic task').length),1);
    assert.equal(await page.locator('.todo-agent-input').inputValue(),'Keep my next unsent question');
    await page.evaluate(() => window.pendingAgentStatus.shift()(new Response(JSON.stringify({configured:true}),{headers:{'Content-Type':'application/json'}})));
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
    assert.equal(await page.evaluate(() => document.body.dataset.agentConfigured),'0');
    assert.match(await page.locator('.todo-agent-hint').textContent(),/Local commands ready/);
    const status = await page.request.get(`${base}/api/agent/status`);
    const data = await status.json(); assert.equal(data.modelVerified,false); assert.equal(data.connection, data.configured ? 'unverified' : 'unconfigured');
  });

  await browserCase("Back cancels a pending Agent reply and retains the message without stealing focus", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await page.route("**/api/agent/status", route => route.fulfill({ contentType: "application/json", body: JSON.stringify({ configured: true }) }));
    let answer, markRequested;
    const requested = new Promise(resolve => { markRequested = resolve; });
    await page.route("**/api/agent", route => new Promise(release => {
      answer = async () => { await route.fulfill({ contentType: "application/json", body: JSON.stringify({ reply: "Finished later", actions: [] }) }); release(); };
      markRequested();
    }));
    await page.goto(`${base}/calendar.html`, { waitUntil: "load" });
    await page.locator("[data-workspace-agent]").click();
    await page.waitForFunction(() => document.body.dataset.agentConfigured === "1");
    await page.locator(".todo-agent-input").fill("A question"); await page.locator(".todo-agent-send").click(); await requested;
    const animation = () => page.locator(".todo-agent-portrait").evaluate(el => getComputedStyle(el).animationName);
    assert.equal(await animation(), "ghost-nod");
    assert.ok(await page.locator(".todo-agent-header").evaluate(header => {
      const icon = header.querySelector(".todo-agent-portrait").getBoundingClientRect();
      const title = header.querySelector(".todo-agent-title").getBoundingClientRect();
      return icon.bottom <= title.top && Math.abs(title.left - header.getBoundingClientRect().left) < 1;
    }), "The phone portrait leaves the title its original width during a conversation");
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(await animation(), "none");
    await page.goBack(); await page.locator("#todo-agent-overlay").waitFor({ state: "hidden" });
    await answer(); await page.waitForFunction(() => document.querySelector("#todo-agent-messages").textContent.includes("Cancelled"));
    assert.equal(await page.locator('#todo-agent-messages').textContent().then(text => text.includes('Finished later')), false);
    assert.equal(await page.locator('.todo-agent-input').inputValue(), 'A question');
    assert.equal(await page.locator("[data-workspace-agent]").evaluate(node => node === document.activeElement), true);
    assert.equal(await page.locator("#todo-agent-overlay").isVisible(), false);
  });

  await browserCase("the nine outline welcome ghosts blink, track touch and mouse, and rest with reduced motion", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await page.goto(base + "/");
    const stage = await page.locator(".welcome-stage").boundingBox();
    const images = page.locator(".welcome-cast .spirit svg");
    assert.equal(await images.count(), 9);
    assert.ok(await images.evaluateAll(nodes => nodes.every(el => getComputedStyle(el).stroke === "rgb(27, 30, 38)")));
    assert.ok(await images.evaluateAll(nodes => nodes.every(img =>
      img.getAttribute("viewBox") === "0 0 28 28" && img.getBoundingClientRect().width > 0 && img.querySelectorAll("circle").length === 2)));
    const blinks = await page.locator(".spirit circle:last-child").evaluateAll(eyes => eyes.map(eye => {
      const { animationName, animationDelay } = getComputedStyle(eye);
      return [animationName, animationDelay];
    }));
    assert.ok(blinks.every(([name]) => name === "spirit-blink"));
    assert.equal(new Set(blinks.map(([, delay]) => delay)).size, 9);
    const gaze = () => parseFloat(document.querySelector(".spirit").style.getPropertyValue("--look-x")) || 0;
    await page.touchscreen.tap(Math.round(stage.x + 12), Math.round(stage.y + stage.height / 2));
    await page.waitForFunction(() => parseFloat(getComputedStyle(document.querySelector(".spirit circle:last-child")).translate) < 0);
    await page.waitForFunction(() => document.querySelector(".spirit").style.getPropertyValue("--look-x") === "0.0%");
    const cast = await page.locator(".welcome-cast").boundingBox();
    const finger = await page.context().newCDPSession(page);
    const start = { x: Math.round(cast.x + 8), y: Math.round(cast.y + cast.height * .7) };
    const end = { x: Math.round(cast.x + cast.width - 8), y: Math.round(cast.y + 12) };
    await finger.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [start] });
    await page.waitForFunction(() => parseFloat(document.querySelector(".spirit").style.getPropertyValue("--look-x")) < 0);
    await finger.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [end] });
    await page.waitForFunction(() => parseFloat(getComputedStyle(document.querySelector(".spirit circle:last-child")).translate) > 0);
    await finger.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForFunction(() => document.querySelector(".spirit").style.getPropertyValue("--look-x") === "0.0%");
    await page.mouse.move(stage.x + stage.width - 12, stage.y + stage.height / 2);
    await page.waitForFunction(() => parseFloat(getComputedStyle(document.querySelector(".spirit circle:first-of-type")).translate) > 0);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.touchscreen.tap(Math.round(stage.x + stage.width - 12), Math.round(stage.y + stage.height / 2));
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.evaluate(gaze), 0);
    assert.equal(await page.locator(".spirit circle").first().evaluate(eye => getComputedStyle(eye).animationName), "none");
  });

  await browserCase("the compact welcome panel softens the glass, centers the copy and honors reduced transparency", async () => {
    const page = await pageFor();
    await page.goto(base + "/");
    const glass = page.locator(".welcome-stage");
    assert.equal(await page.locator(".welcome-entry > :first-child").getAttribute("id"), "welcome-title");
    for (const [width, height] of [[393, 728], [393, 814], [320, 568]]) {
      await page.setViewportSize({ width, height });
      for (const selector of [".welcome-title", ".welcome-reveal-copy"]) {
        assert.equal(await page.locator(selector).evaluate(el => getComputedStyle(el).textAlign), "center");
      }
      const [top, bottom] = await glass.evaluate(el => {
        const screen = getComputedStyle(el.parentElement);
        const button = document.querySelector(".welcome-enter").getBoundingClientRect();
        return [
          el.getBoundingClientRect().top - parseFloat(screen.paddingTop),
          window.visualViewport.height - button.bottom - parseFloat(screen.paddingBottom),
        ];
      });
      assert.ok(top >= 0 && Math.abs(top - bottom) <= 1, "Center the entire login group inside the safe area");
    }
    await page.setViewportSize({ width: 320, height: 300 });
    assert.ok((await glass.boundingBox()).y >= 0, "Short screens keep the top of the illustration reachable");
    await page.locator(".welcome-enter").scrollIntoViewIfNeeded();
    assert.ok(await page.locator(".welcome-enter").evaluate(el => el.getBoundingClientRect().bottom <= window.visualViewport.height + 1));
    const material = await glass.evaluate(el => {
      const style = getComputedStyle(el, "::before");
      return [style.filter, style.backdropFilter, getComputedStyle(el).filter];
    });
    assert.match(material[0], /blur/);
    assert.match(material[1], /blur/);
    assert.equal(material[2], "none");
    const client = await page.context().newCDPSession(page);
    await client.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "reduce" }] });
    assert.equal(await glass.evaluate(el => getComputedStyle(el, "::before").backdropFilter), "none");
    assert.equal(await glass.evaluate(el => getComputedStyle(el, "::before").filter), "none");
  });

  await browserCase("Google sign-in and local Guest are consistent and preserve device data", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const signins = [];
    await page.route("**/api/auth/google/start", async route => {
      signins.push(route.request().postDataJSON());
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ authUrl: `${base}/todo-m.html?oauth-test=1#today` }) });
    });
    await page.goto(`${base}/index.html`, { waitUntil: "load" });
    assert.equal(await page.locator("[data-welcome-provider=google]").isVisible(), true);
    assert.equal(await page.locator(".welcome-enter").isVisible(), true);
    assert.equal(await page.locator("[data-welcome-provider]").count(), 1);
    assert.equal(await page.locator("[data-welcome-provider]").getAttribute("data-welcome-provider"), "google");
    await page.locator(".welcome-enter").click();
    await page.waitForURL(/todo-m\.html/);
    const saved = await page.evaluate(() => localStorage.getItem("todo-app-v2"));
    assert.equal(signins.length, 0, "Guest must not start OAuth");
    assert.equal(await page.locator("[data-guest-signin]").count(), 1);
    await page.locator("#bento-menu-toggle").click();
    await page.locator("[data-toolbox-account]").click();
    await page.locator(".auth-modal").waitFor({ state: "visible" });
    assert.equal(await page.locator(".auth-modal [data-provider]").count(), 1);
    assert.equal(await page.locator(".auth-modal [data-provider]").getAttribute("data-provider"), "google");
    await page.locator("[data-auth-guest]").click();
    await page.locator(".auth-modal").waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => localStorage.getItem("todo-app-v2")), saved);
    assert.equal(signins.length, 0);
    assert.equal(await page.evaluate(() => localStorage.getItem("daily-space-auth-v1")), null);
    await page.locator("[data-toolbox-account]").click();
    await page.locator('[data-provider="google"]').click();
    await page.waitForURL(/oauth-test=1/);
    assert.equal(signins.length, 1, "Google must still start OAuth");
    assert.ok(signins[0].returnTo.includes("tools.html"));
    assert.equal(await page.evaluate(() => localStorage.getItem("todo-app-v2")), saved);
    await page.goto(`${base}/mail.html`, { waitUntil: "load" });
    assert.equal(await page.locator('[data-quick-provider="outlook"]').count(), 0);
    assert.equal(await page.locator('[data-quick-provider="gmail"]').count(), 2);
    await page.locator("#mail-signin-space").waitFor({ state: "visible" });
    assert.equal(await page.locator("#guest-save-banner").count(), 0, "Mail must have only its dedicated Google prompt");
    assert.ok(!(await page.locator("#mail-tools").isVisible()));
    assert.equal(await page.evaluate(() => localStorage.getItem("todo-app-v2")), saved);
    await captureMail(page, "mail-guest-390-light.png");
    await page.locator("#mail-signin-space").click();
    await page.waitForURL(/oauth-test=1/);
    assert.equal(signins.length, 2, "Mail guest action must start Google directly");
    assert.ok(signins[1].returnTo.includes("mail.html"));
    assert.equal(await page.evaluate(() => localStorage.getItem("todo-app-v2")), saved);
  });

  await browserCase("completion and addition preserve unrelated rows and focus", async () => {
    const page = await pageFor();
    await page.goto(`${base}/todo.html?view=tasks`, { waitUntil: "load" });
    assert.equal(await page.evaluate(() => scrollY), 0, "Opening Today keeps the page title in view");
    assert.equal(await page.locator("#todo-input").evaluate(node => node === document.activeElement), false, "The composer only takes focus after user action");
    await clickTaskFilter(page,'.filter-btn[data-filter="active"]');
    await page.locator('#todo-list [data-id="c"]').evaluate(node => { window.unchanged = node; });
    await page.locator('#todo-list [data-id="a"] .todo-check').click();
    await page.locator('#todo-list [data-id="a"]').waitFor({ state: "detached" });
    assert.ok(await page.evaluate(() => JSON.parse(localStorage.getItem("todo-app-v2")).todos.find(todo => todo.id === "a").completed));
    assert.ok(await page.evaluate(() => window.unchanged === document.querySelector('#todo-list [data-id="c"]')));
    assert.ok(await page.evaluate(() => document.querySelector("#todo-list").contains(document.activeElement)));
    assert.equal(await page.evaluate(() => window.unchanged.getAnimations().filter(animation => animation.animationName === "enter").length), 0);
    await page.locator("#todo-input").fill("Added in browser");
    await page.locator("#todo-input").press("Enter");
    await page.waitForFunction(() => document.querySelectorAll("#todo-list .todo-item").length === 3);
    assert.ok(await page.evaluate(() => window.unchanged === document.querySelector('#todo-list [data-id="c"]')));
    const label = page.locator('#todo-list [data-id="b"] .todo-label');
    await label.fill("Renamed task");
    await label.press("Enter");
    assert.ok(await page.evaluate(() => JSON.parse(localStorage.getItem("todo-app-v2")).todos.some(todo => todo.text === "Renamed task")));
  });

  await browserCase("editing drafts survive an update to another task", async () => {
    const page = await pageFor();
    await page.goto(`${base}/todo.html?view=tasks`, { waitUntil: "load" });
    const label = page.locator('#todo-list [data-id="b"] .todo-label');
    await label.fill("Draft still typing");
    await label.evaluate(node => { window.editingNode = node; window.editingOffset = getSelection().anchorOffset; });
    await page.evaluate(() => {
      const data = JSON.parse(localStorage.getItem("todo-app-v2"));
      data.todos.find(todo => todo.id === "c").text = "Changed elsewhere";
      localStorage.setItem("todo-app-v2", JSON.stringify(data));
      window.dispatchEvent(new CustomEvent("daily-space-agent-data-updated", { detail: { domains: ["todo"] } }));
    });
    assert.ok(await page.evaluate(() => document.activeElement === window.editingNode));
    assert.equal(await label.innerText(), "Draft still typing");
    assert.ok(await page.evaluate(() => getSelection().anchorOffset === window.editingOffset));
    await label.press("Enter");
    assert.ok(await page.evaluate(() => JSON.parse(localStorage.getItem("todo-app-v2")).todos.some(todo => todo.text === "Draft still typing")));
  });

  await browserCase("Agent traps focus, isolates background, and restores its trigger", async () => {
    const page = await pageFor();
    await page.goto(`${base}/todo.html?view=tasks`, { waitUntil: "load" });
    await page.locator("#daily-loop-focus").click();
    await page.locator("#todo-agent-overlay").waitFor({ state: "visible" });
    assert.ok(await page.locator("#add-form").evaluate(node => !!node.closest("[inert]")));
    assert.equal(await page.evaluate(() => document.body.style.overflow), "hidden");
    await trapped(page, "#todo-agent-panel");
    await page.keyboard.press("Escape");
    await page.locator("#todo-agent-overlay").waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => document.activeElement.id), "daily-loop-focus");
    assert.ok(await page.locator("#add-form").evaluate(node => !node.closest("[inert]")));
  });

  await browserCase("expense and trip sheets trap focus and return to their opening button", async () => {
    const page = await pageFor();
    for (const [route, opener, sheet, panel] of [
      ["tally.html", "#tally-empty-cta", "#tally-add-sheet", ".tally-sheet-panel"],
      ["travel.html", "#travel-empty-add", "#travel-new-sheet", "#travel-new-sheet .travel-sheet-panel"],
    ]) {
      await page.goto(`${base}/${route}`, { waitUntil: "load" });
      await page.locator(opener).click();
      await page.locator(sheet).waitFor({ state: "visible" });
      await trapped(page, panel);
      await page.keyboard.press("Escape");
      await page.locator(sheet).waitFor({ state: "hidden" });
      assert.equal(await page.evaluate(() => document.activeElement.id), opener.slice(1));
    }
  });

  await browserCase("keyboard delete does not open expense editing and Undo restores the row", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await page.goto(`${base}/tally.html`, { waitUntil: "load" });
    await page.locator("#tally-quick-options > summary").click();
    await page.locator("#tally-quick-amount").fill("12");
    await page.locator("#tally-quick-category").fill("Lunch");
    await page.locator('#tally-quick-form button[type="submit"]').click();
    const row = page.locator(".tally-record").first();
    await row.waitFor();
    const control = row.locator(".tally-record-delete");
    const rect = await control.boundingBox();
    assert.ok(rect.width >= 44 && rect.height >= 44);
    await control.focus();
    await control.press("Enter");
    assert.equal(await page.locator(".tally-record").count(), 0);
    assert.ok(await page.locator("#tally-add-sheet").evaluate(node => node.hidden));
    await page.locator(".undo-bar-action").click();
    assert.equal(await page.locator(".tally-record").count(), 1);
    await row.click();
    await page.locator("#tally-add-sheet").waitFor({ state: "visible" });
    await page.keyboard.press("Escape");
    await page.locator("#tally-add-sheet").waitFor({ state: "hidden" });
    assert.ok(await row.evaluate(node => document.activeElement === node));
  });

  await browserCase("phone capture preserves drafts, supports consecutive entry, and respects IME composition", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await page.goto(`${base}/todo-m.html?view=tasks`, { waitUntil: "load" });
    await page.locator("#m-add-task").click();
    await page.locator("#m-task-title").fill("中文输入中的草稿");
    await page.locator("#m-task-title").dispatchEvent("compositionstart");
    await page.locator("#m-task-title").press("Enter");
    await page.locator("#m-task-form").evaluate(form => form.requestSubmit());
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("todo-app-v2")).todos.length), 3);
    await page.locator("#m-task-title").dispatchEvent("compositionend");
    await page.locator("#m-task-save").click();
    assert.equal(await page.locator("#m-task-title").inputValue(), "");
    assert.ok(await page.locator("#m-task-editor").isVisible());
    assert.equal(await page.evaluate(() => document.activeElement.id), "m-task-title");
    await page.locator("#m-task-title").fill("Second capture");
    await page.locator("#m-task-tomorrow").click();
    await page.locator("#m-task-save").click();
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("todo-app-v2")).todos.length), 5);
    const second = await page.evaluate(() => JSON.parse(localStorage.getItem("todo-app-v2")).todos.find(task => task.text === "Second capture"));
    assert.notEqual(second.dueDate, await page.evaluate(() => window.DailySpaceLoop.todayIso()));
    await page.locator("#m-task-title").fill("Remember this draft");
    await page.goBack();
    await page.locator("#m-task-editor").waitFor({ state: "hidden" });
    await page.locator("#m-add-task").click();
    assert.equal(await page.locator("#m-task-title").inputValue(), "Remember this draft");
    await page.reload({ waitUntil: "load" });
    assert.equal(await page.locator("#m-task-title").inputValue(), "Remember this draft");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !history.state?.mobileTaskSheet);
    const reopened = await page.context().newPage();
    await reopened.goto(`${base}/todo-m.html?view=tasks`, { waitUntil: "load" });
    await reopened.locator("#m-add-task").click();
    assert.equal(await reopened.locator("#m-task-title").inputValue(), "Remember this draft");
    await reopened.close();
  });

  await browserCase("phone task details save dates and repeat, delete with Undo, and remember the completed tab", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await page.goto(`${base}/todo-m.html?view=tasks`, { waitUntil: "load" });
    await page.locator('#todo-list [data-id="b"] .todo-main').click();
    assert.equal(await page.locator("#m-task-title").inputValue(), "Task b");
    await page.locator("#m-task-title").fill("Updated on phone");
    await page.locator("#m-task-details summary").click();
    await page.locator("#m-task-time").fill("09:30");
    await page.locator("#m-task-repeat").selectOption("weekly");
    await page.locator("#m-task-save").click();
    await page.waitForFunction(() => !history.state?.mobileTaskSheet);
    const task = await page.evaluate(() => JSON.parse(localStorage.getItem("todo-app-v2")).todos.find(task => task.id === "b"));
    assert.equal(task.text, "Updated on phone"); assert.equal(task.dueTime, "09:30"); assert.equal(task.repeat, "weekly");
    await page.locator('#todo-list [data-id="b"] .todo-main').click();
    await page.locator("#m-task-details summary").click();
    await page.locator("#m-task-delete").click();
    await page.waitForFunction(() => !history.state?.mobileTaskSheet);
    await page.waitForFunction(() => {
      const undo = document.querySelector("#undo-bar").getBoundingClientRect();
      const add = document.querySelector(".m-add-bar").getBoundingClientRect();
      return undo.bottom <= add.top;
    });
    await page.locator(".undo-bar-action").click();
    assert.equal(await page.locator('#todo-list [data-id="b"]').count(), 1);
    await page.locator('#todo-list [data-id="b"] .todo-check').click();
    await openTaskFilters(page);
    assert.ok(!(await page.locator("#clear-completed").isVisible()));
    await page.locator("#m-filter-completed").click();
    assert.ok(await page.locator("#clear-completed").isVisible());
    await closeTaskFilters(page);
    assert.equal(await page.locator('#todo-list [data-id="b"]').count(), 1);
    await page.goto(`${base}/calendar.html`, { waitUntil: "load" });
    await page.goto(`${base}/todo-m.html?view=tasks`, { waitUntil: "load" });
    assert.equal(await page.locator("#m-filter-completed").getAttribute("aria-selected"), "true");
  });

  async function touchDock(page, from, to, ending = "touchEnd") {
    const cdp = await page.context().newCDPSession(page);
    const points = { x: from.x, y: from.y };
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [points] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{
      x: from.x + (to.x - from.x) * 0.2, y: from.y + (to.y - from.y) * 0.2,
    }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [to] });
    if (ending) await cdp.send("Input.dispatchTouchEvent", { type: ending, touchPoints: [] });
    return cdp;
  }
  async function dockCenter(page, selector) {
    const rect = await page.locator(selector).boundingBox();
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  }

  await browserCase("native touch alone drags from the whole dock and ignores duplicate pointer cancellation", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await page.goto(`${base}/todo-m.html?view=tasks`, { waitUntil: "load" });
    await page.locator(".bento-rail-nav.dock-ready").waitFor();
    const before = await page.evaluate(() => history.length);
    const rail = await page.locator(".bento-rail").boundingBox();
    const to = await dockCenter(page, '[data-rail-page="planner"]');
    async function send(type, point) {
      await page.evaluate(({ type, point }) => {
        const target = document.querySelector(".bento-rail");
        const touch = new Touch({ identifier: 71, target, clientX: point.x, clientY: point.y });
        target.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true,
          touches: type === "touchend" ? [] : [touch],
          changedTouches: [touch], targetTouches: type === "touchend" ? [] : [touch] }));
      }, { type, point });
    }
    await send("touchstart", { x: rail.x + 2, y: rail.y + rail.height / 2 });
    await send("touchmove", to);
    await page.waitForFunction(x => {
      const capsule = document.querySelector(".bento-rail-lens").getBoundingClientRect();
      return Math.abs(capsule.x + capsule.width / 2 - x) < 2;
    }, to.x);
    assert.ok(page.url().includes("todo-m.html"), "moving only previews the destination");
    await page.locator(".bento-rail").dispatchEvent("pointercancel", { pointerType: "touch", pointerId: 71 });
    assert.ok(await page.locator(".bento-rail-nav").evaluate(node => node.classList.contains("is-dragging")));
    await send("touchend", to);
    await page.waitForURL(`${base}/planner.html`);
    assert.equal(await page.evaluate(() => history.length), before + 1, "one release creates one navigation");
  });

  await browserCase("dock padding accepts precise dragging and horizontal outside release cancels", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await page.goto(`${base}/todo-m.html?view=tasks`, { waitUntil: "load" });
    await page.locator(".bento-rail-nav.dock-ready").waitFor();
    const rail = await page.locator(".bento-rail").boundingBox();
    const to = await dockCenter(page, '[data-rail-page="planner"]');
    await page.mouse.move(rail.x + rail.width / 2, rail.y + 1);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 6 });
    assert.ok(await page.locator(".bento-rail-nav").evaluate(node => node.classList.contains("is-dragging")));
    await page.mouse.up();
    await page.waitForURL(`${base}/planner.html`);
    const from = await dockCenter(page, '[data-rail-page="planner"]');
    assert.ok(await page.evaluate(({ x, y }) =>
      !!document.elementFromPoint(x, y)?.closest('[data-rail-page="planner"]'), from),
    "Projects must receive touches immediately after navigation");
    await touchDock(page, from, { x: 450, y: from.y });
    assert.ok(page.url().endsWith("/planner.html"));
    await page.waitForFunction(() => document.querySelector('[data-rail-page="planner"]').hasAttribute("data-dock-active"));
  });

  await browserCase("vertical touch starting on the dock keeps page scrolling available", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await page.goto(`${base}/todo-m.html?view=tasks`, { waitUntil: "load" });
    await page.locator(".bento-rail-nav.dock-ready").waitFor();
    await page.evaluate(() => {
      const spacer = document.createElement("div"); spacer.style.height = "1800px";
      document.querySelector(".m-shell").appendChild(spacer);
    });
    const from = await dockCenter(page, '[data-rail-page="tasks"]');
    await touchDock(page, from, { x: from.x, y: from.y - 120 });
    await page.waitForFunction(() => scrollY > 0);
    assert.ok(page.url().includes("todo-m.html"));
    assert.ok(await page.locator('[data-rail-page="tasks"]').evaluate(node => node.hasAttribute("data-dock-active")));
  });

  await browserCase("desktop Workbench to Calendar honors reduced motion enabled during navigation", async () => {
    const page = await pageFor();
    await page.goto(base + "/todo.html?view=tasks&device=desktop");
    // The outgoing page has already committed to navigation when Calendar requests its CSS.
    await page.route("**/m-dock.css*", async route => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await route.continue();
    });
    await page.locator('[data-rail-page=calendar]').click();
    await page.waitForURL("**/calendar.html");
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.ok(await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches));
    assert.equal(await page.locator(".main-area").evaluate(el => getComputedStyle(el).animationName), "none");
  });

  // Hold only the section animation's clock. This lets slow CI inspect actual
  // rendered positions without racing a 320/400ms animationend event.
  async function holdSectionAnimation(page) {
    await page.addInitScript(() => {
      const observer = new MutationObserver(() => {
        if (!document.head) return;
        observer.disconnect();
        const style = document.createElement("style");
        style.textContent = ":root[data-section-entry] .main-area { animation-play-state: paused !important; }";
        document.head.append(style);
      });
      observer.observe(document, { childList: true, subtree: true });
      window.addEventListener("pageshow", event => {
        // Older engines queue their restore in this event. Inspect the held
        // animation after its rendering opportunity, even for a negative check.
        requestAnimationFrame(() => requestAnimationFrame(() => {
          window.sectionPageShown = event.persisted ? "restored" : "loaded";
        }));
      });
      window.addEventListener("pagehide", () => { delete window.sectionPageShown; });
    });
  }

  async function assertSectionSlide(page, direction) {
    await page.waitForFunction(() => document.querySelector(".main-area")?.getAnimations()
      .some(animation => animation.animationName === "section-arrive"));
    const samples = await page.locator(".main-area").evaluate(pane => {
      const animation = pane.getAnimations().find(effect => effect.animationName === "section-arrive");
      const rail = document.querySelector(".bento-rail");
      const duration = animation.effect.getTiming().duration;
      const mode = document.documentElement.dataset.sectionEntry;
      const frames = [0, duration / 2, duration].map(time => {
        animation.currentTime = time;
        const rect = rail.getBoundingClientRect();
        return { y: new DOMMatrix(getComputedStyle(pane).transform).m42, rail: [rect.x, rect.y, rect.width, rect.height] };
      });
      animation.finish();
      return { mode, frames };
    });
    assert.equal(samples.mode, direction);
    const [start, middle, end] = samples.frames;
    assert.ok(direction === "up" ? start.y > middle.y && middle.y > 0 : start.y < middle.y && middle.y < 0,
      "the live pane slides towards its resting position");
    assert.equal(end.y, 0);
    assert.deepEqual(start.rail, end.rail, "rail stays in its viewport position from start to finish");
    assert.deepEqual(middle.rail, end.rail, "rail also stays fixed halfway through the slide");
    await page.waitForFunction(() => !document.documentElement.hasAttribute("data-section-entry"));
    return end.rail;
  }

  async function assertNoSectionSlide(page) {
    await page.waitForFunction(() => window.sectionPageShown);
    const state = await page.locator(".main-area").evaluate(pane => ({
      entry: document.documentElement.hasAttribute("data-section-entry"),
      animation: getComputedStyle(pane).animationName,
    }));
    assert.deepEqual(state, { entry: false, animation: "none" });
  }

  await browserCase("primary navigation slides the content in rail order and respects reduced motion", async () => {
    for (const phone of [false, true]) {
      const page = await pageFor(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : {});
      await holdSectionAnimation(page);
      const home = phone ? "/todo-m.html#today" : "/todo.html#today";
      await page.goto(base + home);
      await assertNoSectionSlide(page);
      const calendar = page.locator(phone?'[data-rail-page="planner"]':'[data-rail-page="calendar"]');
      if (phone) await calendar.tap();
      else { await calendar.focus(); await page.keyboard.press("Enter"); }
      await page.waitForURL(phone?"**/planner.html":"**/calendar.html");
      await assertSectionSlide(page, "down");
      await page.goBack({ waitUntil: "commit" });
      await page.waitForURL(base + home);
      await assertSectionSlide(page, "up");
      await page.reload();
      await assertNoSectionSlide(page);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await calendar.click();
      await page.waitForURL(phone?"**/planner.html":"**/calendar.html");
      await assertNoSectionSlide(page);
    }
  });

  for (const mode of ["native", "without navigation", "without navigation or pagereveal"]) {
    await browserCase("section history restores Projects from Toolbox with the dock fixed: " + mode, async () => {
      const historyBrowser = await chromium.launch({ ...launchOptions, ignoreDefaultArgs: ["--disable-back-forward-cache"] });
      try {
        const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, historyBrowser);
        await page.addInitScript(mode => {
          if (mode !== "native") Object.defineProperty(window, "navigation", { value: undefined });
          if (mode === "without navigation or pagereveal") delete window.onpagereveal;
        }, mode);
        await holdSectionAnimation(page);
        await page.goto(base + "/todo-m.html#today");
        await page.locator('[data-rail-page="planner"]').tap();
        await page.waitForURL("**/planner.html");
        const plannerRail = await assertSectionSlide(page, "down");
        // A restored document can retain the timing entry of its previous reload.
        await page.reload();
        await assertNoSectionSlide(page);
        await page.locator('[data-rail-page="tools"]').tap();
        await page.waitForURL("**/tools.html");
        await assertSectionSlide(page, "down");
        await page.goBack({ waitUntil: "commit" });
        await page.waitForFunction(() => location.pathname === "/planner.html" && window.sectionPageShown === "restored");
        assert.deepEqual(await assertSectionSlide(page, "up"), plannerRail, "return restores the same dock geometry");
        await page.goForward({ waitUntil: "commit" });
        await page.waitForFunction(() => location.pathname === "/tools.html" && window.sectionPageShown === "restored");
        await assertSectionSlide(page, "down");
      } finally { await historyBrowser.close(); }
    });
  }

  await browserCase("section history cold returns honor known sections, storage denial and an external detour", async () => {
    for (const path of ["known", "denied", "external"]) {
      // Playwright's default browser disables BFCache. Require an actual cold history load.
      const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      await page.addInitScript(denyStorage => {
        Object.defineProperty(window, "navigation", { value: undefined });
        delete window.onpagereveal;
        if (denyStorage) {
          const read = Storage.prototype.getItem;
          Storage.prototype.getItem = function(key) {
            if (key === "dayfly-active-section") throw new DOMException("Storage denied", "SecurityError");
            return read.call(this, key);
          };
        }
      }, path === "denied");
      await holdSectionAnimation(page);
      await page.goto(base + "/todo-m.html#today");
      await page.locator('[data-rail-page="planner"]').tap();
      await assertSectionSlide(page, "down");
      if (path === "external") {
        const other = "http://outside.test/visit";
        await page.route(other, route => route.fulfill({ contentType: "text/html", body: '<a href="' + base + '/tools.html">Toolbox</a>' }));
        await page.goto(other);
        await page.getByRole("link", { name: "Toolbox" }).click();
        await assertNoSectionSlide(page);
        await page.goBack();
        assert.equal(page.url(), other);
      } else {
        await page.locator('[data-rail-page="tools"]').tap();
        await assertSectionSlide(page, "down");
      }
      await page.goBack();
      assert.equal(new URL(page.url()).pathname, "/planner.html");
      assert.equal(await page.evaluate(() => performance.getEntriesByType("navigation")[0].type), "back_forward");
      if (path === "known") await assertSectionSlide(page, "up");
      else await assertNoSectionSlide(page);
      await page.context().close();
    }
  });

  await browserCase("running section animation cancels when reduced motion is enabled", async () => {
    const page = await pageFor();
    await holdSectionAnimation(page);
    await page.goto(base + "/todo.html?view=tasks&device=desktop");
    await page.locator('[data-rail-page="calendar"]').click();
    await page.waitForURL("**/calendar.html");
    await page.waitForFunction(() => document.querySelector(".main-area")?.getAnimations().some(a => a.animationName === "section-arrive"));
    const running = await page.locator(".main-area").evaluate(async pane => {
      const animation = pane.getAnimations().find(a => a.animationName === "section-arrive");
      animation.currentTime = animation.effect.getTiming().duration / 2;
      animation.playbackRate = 0.01;
      pane.addEventListener("animationcancel", event => {
        if (event.animationName === "section-arrive") window.sectionCancelled = true;
      });
      animation.play();
      await animation.ready;
      return { playing: animation.playState, y: new DOMMatrix(getComputedStyle(pane).transform).m42 };
    });
    assert.equal(running.playing, "running");
    assert.ok(running.y < 0, "the arriving pane is still moving when the preference changes");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.waitForFunction(() => window.sectionCancelled);
    await assertNoSectionSlide(page);
    assert.equal(await page.locator(".main-area").evaluate(el => getComputedStyle(el).transform), "none");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await assertNoSectionSlide(page);
  });

  await browserCase("phone dock follows touch and navigates once on release", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await page.goto(`${base}/todo-m.html?view=tasks`, { waitUntil: "load" });
    await page.locator(".bento-rail-nav.dock-ready").waitFor();
    const from = await dockCenter(page, '[data-rail-page="tasks"]');
    const to = await dockCenter(page, '[data-rail-page="planner"]');
    const position = { x: to.x - 10, y: to.y };
    const cdp = await touchDock(page, from, position, null);
    assert.ok(page.url().includes("todo-m.html"), "preview must not navigate");
    await page.waitForFunction(x => {
      const rect = document.querySelector(".bento-rail-lens").getBoundingClientRect();
      return Math.abs(rect.x + rect.width / 2 - x) < 2;
    }, position.x);
    const capsule = await page.locator(".bento-rail-lens").boundingBox();
    assert.ok(Math.abs(capsule.x + capsule.width / 2 - position.x) < 2, "capsule follows the finger");
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForURL(`${base}/planner.html`);
    assert.equal(await page.locator('[data-rail-page="planner"]').getAttribute("aria-current"), "page");
    await page.locator('[data-rail-page="tools"]').click();
    await page.waitForURL(`${base}/tools.html`);
    assert.equal(await page.locator('[data-rail-page="tools"]').getAttribute("aria-current"), "page");
    assert.equal(await page.evaluate(() => sessionStorage.getItem("daily-space-dock-transition-v1")), null);
    assert.ok(await page.evaluate(() => history.length < 6), "a gesture must not create duplicate navigation");
  });

  await browserCase("dock cancellation restores selection and More opens once", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await page.goto(`${base}/todo-m.html?view=tasks`, { waitUntil: "load" });
    await page.locator(".bento-rail-nav.dock-ready").waitFor();
    const from = await dockCenter(page, '[data-rail-page="tasks"]');
    const to = await dockCenter(page, '[data-rail-page="planner"]');
    await touchDock(page, from, to, "touchCancel");
    assert.ok(page.url().includes("todo-m.html"));
    await page.waitForFunction(() => document.querySelector('[data-rail-page="tasks"]').hasAttribute("data-dock-active"));
    await touchDock(page, from, { x: from.x + 2, y: from.y - 50 });
    assert.ok(page.url().includes("todo-m.html"), "vertical movement must not change page");
    const more = await dockCenter(page, "#bento-menu-toggle");
    await touchDock(page, from, more);
    await page.waitForURL("**/tools.html");
    assert.equal(await page.locator("#bento-menu-toggle").getAttribute("aria-current"), "page");
    await page.goBack();
    await page.waitForFunction(() => document.querySelector('[data-rail-page="tasks"]').hasAttribute("data-dock-active"));
    await page.locator("#bento-menu-toggle").focus();
    await page.keyboard.press("Enter");
    await page.waitForURL("**/tools.html");
    assert.equal(await page.locator("#bento-menu-toggle").getAttribute("aria-current"), "page");
  });

  await browserCase("dock gestures work with reduced motion and after resizing", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
    await page.goto(`${base}/planner.html`, { waitUntil: "load" });
    await page.locator(".bento-rail-nav.dock-ready").waitFor();
    assert.equal(await page.locator(".bento-rail-lens").evaluate(node => getComputedStyle(node).transitionDuration), "0s");
    await touchDock(page, await dockCenter(page, '[data-rail-page="planner"]'), await dockCenter(page, '[data-rail-page="tools"]'));
    await page.waitForURL(`${base}/tools.html`);
    assert.equal(await page.locator(".main-area").evaluate(node => node.getAnimations().length), 0);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.waitForFunction(() => !document.body.classList.contains("has-mobile-dock"));
    assert.equal(await page.locator(".bento-rail-lens").evaluate(node => getComputedStyle(node).display), "none");
    await page.setViewportSize({ width: 360, height: 844 });
    await page.waitForFunction(() => document.body.classList.contains("has-mobile-dock"));
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
    await page.locator(".bento-rail-nav.dock-ready").waitFor();
    await touchDock(page, await dockCenter(page, '[data-rail-page="tools"]'), await dockCenter(page, '[data-rail-page="planner"]'));
    await page.waitForURL(`${base}/planner.html`);
  });

  await browserCase("phone layouts expose 44px task controls without horizontal overflow", async () => {
    for (const width of [360, 390, 768]) {
      const page = await pageFor({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true });
      await page.goto(`${base}/todo-m.html?view=tasks`, { waitUntil: "load" });
      for (const selector of ["#todo-list .todo-check-target", "#m-add-task"]) {
        const rect = await page.locator(selector).first().boundingBox();
        assert.ok(rect.width >= 44 && rect.height >= 44, `${selector} at ${width}px`);
      }
      await openTaskFilters(page);
      const filterRect=await page.locator('#m-filter-active').boundingBox();
      assert.ok(filterRect.width>=44&&filterRect.height>=44,`Status filter at ${width}px`);
      await closeTaskFilters(page);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${width}px overflow`);
      assert.equal(await page.locator('#todo-list [contenteditable="true"]').count(), 0);
      await page.locator("#m-add-task").click();
      await page.locator("#m-task-editor").waitFor({ state: "visible" });
      await page.locator("#m-task-title").fill("Phone keyboard check");
      await trapped(page, ".m-task-panel");
      await page.setViewportSize({ width, height: 420 });
      await page.locator("#m-task-details summary").click();
      const saveRect = await page.locator("#m-task-save").boundingBox();
      assert.ok(saveRect.y >= 0 && saveRect.y + saveRect.height <= 420, "Save stays above the viewport edge");
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => !history.state?.mobileTaskSheet);
      await page.setViewportSize({ width, height: 844 });
      const ghost = page.locator("#m-agent-toggle");
      await ghost.click();
      await page.locator("#todo-agent-overlay").waitFor({ state: "visible" });
      await trapped(page, "#todo-agent-panel");
      const panel = await page.locator("#todo-agent-panel").boundingBox();
      assert.ok(panel.x >= 0 && panel.x + panel.width <= width + 1);
      await page.setViewportSize({ width, height: 420 });
      const field = await page.locator(".todo-agent-input").boundingBox();
      assert.ok(field.y >= 0 && field.y + field.height <= 420, "Agent input stays visible in a short viewport");
      await page.keyboard.press("Escape");
      assert.equal(await page.evaluate(() => document.activeElement.id), "m-agent-toggle");
    }
  });

  await browserCase("reduced-motion preference removes task entry and completion animations", async () => {
    const page = await pageFor({ reducedMotion: "reduce" });
    await page.goto(`${base}/todo.html?view=tasks`, { waitUntil: "load" });
    await clickTaskFilter(page,'.filter-btn[data-filter="active"]');
    await page.locator("#todo-input").fill("Quiet task");
    await page.locator("#todo-input").press("Enter");
    const task = page.locator("#todo-list .todo-item").filter({ hasText: "Quiet task" });
    assert.equal(await task.evaluate(node => getComputedStyle(node).animationName), "none");
    await task.locator(".todo-check").click();
    await task.waitFor({ state: "detached" });
    assert.equal(await page.locator("#todo-list .is-leaving").count(), 0);
  });

  await browserCase("nested dialogs restore prior focus and preserve existing inert regions", async () => {
    const page = await pageFor();
    await page.goto(`${base}/todo.html?view=tasks`, { waitUntil: "load" });
    await page.evaluate(() => {
      const fixture = document.createElement("div");
      fixture.innerHTML = `<button id="sample-open">Sample dialog</button>
        <div id="sample-outer" data-dialog-root hidden><section role="dialog" aria-modal="true">
          <button id="sample-inner-open">Nested</button><button data-dialog-close id="sample-close">Close</button>
        </section></div>
        <div id="sample-inner" data-dialog-root hidden><section role="dialog" aria-modal="true">
          <button data-dialog-close id="sample-inner-close">Close nested</button>
        </section></div><div id="sample-inert" inert>Already inert</div>`;
      document.body.appendChild(fixture);
      document.querySelector("#sample-open").onclick = () => { document.querySelector("#sample-outer").hidden = false; };
      document.querySelector("#sample-inner-open").onclick = () => { document.querySelector("#sample-inner").hidden = false; };
      document.querySelector("#sample-close").onclick = () => { document.querySelector("#sample-outer").hidden = true; };
      document.querySelector("#sample-inner-close").onclick = () => { document.querySelector("#sample-inner").hidden = true; };
    });
    await page.locator("#sample-open").click();
    await page.locator("#sample-inner-open").click();
    await trapped(page, "#sample-inner [role=dialog]");
    await page.keyboard.press("Escape");
    assert.equal(await page.evaluate(() => document.activeElement.id), "sample-inner-open");
    await page.keyboard.press("Escape");
    assert.equal(await page.evaluate(() => document.activeElement.id), "sample-open");
    assert.ok(await page.locator("#sample-inert").evaluate(node => node.inert));
  });

  const mailAccounts = [
    { id: "personal", provider: "Gmail", email: "hello@gmail.com", hasCredentials: true, connectedAt: "2026-10-01T09:00:00Z" },
    { id: "work", provider: "Gmail", email: "work@gmail.com", hasCredentials: true, connectedAt: "2026-10-01T09:00:00Z" },
  ];
  const mailMessages = [
    { id: "project", threadId: "thread-project", from: '林夏 <lin@example.com>', subject: "下周的设计评审", receivedAt: new Date().toISOString(), snippet: "周三下午一起看一下新版界面，提前准备两三个你最想讨论的问题。", summary: "周三前准备设计评审的问题。" },
    { id: "hotel", from: 'Mori Hotel <stay@example.com>', subject: "Hotel booking · 京都的周末", receivedAt: new Date().toISOString(), snippet: "你的预订已确认。10 月 24 日入住，10 月 26 日退房。", summary: "确认入住时间，并把酒店安排加入旅行。" },
    { id: "invoice", from: "North Studio <team@example.com>", subject: "十月项目账单", receivedAt: "2026-10-12T09:00:00Z", snippet: "附件是本月项目账单，方便时请确认一下。", summary: "查看本月账单。" },
    { id: "notes", from: "阿远 <yuan@example.com>", subject: "给你的阅读清单", receivedAt: "2026-10-11T09:00:00Z", snippet: "挑了几篇可能对你有帮助的文章，有空的时候慢慢看。" },
    { id: "coffee", from: "小野 <ono@example.com>", subject: "周末见", receivedAt: "2026-10-10T09:00:00Z", snippet: "街角那家咖啡馆开了，周末一起去坐坐。" },
    { id: "unsafe", from: '<img src=x onerror="window.mailInjected=true">', subject: '<script>window.mailInjected=true</script>', receivedAt: null, snippet: "Plain-text mail preview." },
  ];
  const mailDigest = "准备周三的设计评审。\n确认京都酒店的入住时间。\n查看十月项目账单。\n有空看看阿远的阅读清单。";
  async function mockMail(page, respond = () => ({ messages: mailMessages, digest: mailDigest, summarized: true })) {
    let user = { userId: "mail-reader", email: "hello@gmail.com", label: "Mail reader", provider: "Google" };
    const requests = [];
    await page.addInitScript(() => localStorage.setItem("daily-space-auth-v1", JSON.stringify({ provider: "Google", label: "Mail reader", email: "hello@gmail.com", mailProvider: "gmail" })));
    const json = (route, value, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(value) });
    await page.route("**/api/auth/me", route => json(route, { user }));
    await page.route("**/api/user/snapshot", route => json(route, { payload: {}, revision: 0 }));
    await page.route("**/api/agent/status", route => json(route, { configured: true }));
    await page.route("**/api/mail/accounts", route => json(route, { accounts: mailAccounts }));
    await page.route("**/api/mail/accounts/*/digest?*", async route => {
      const accountId = new URL(route.request().url()).pathname.split("/")[4];
      requests.push(accountId);
      const value = await respond(accountId, requests.length);
      await json(route, value.body || value, value.status || 200).catch(() => {}); // Switching accounts can abort the request.
    });
    return { requests, setUser: value => { user = value; } };
  }
  async function captureMail(page, filename) {
    if (!process.env.UI_CAPTURE_DIR) return;
    fs.mkdirSync(process.env.UI_CAPTURE_DIR, { recursive: true });
    await page.mouse.move(1, 1);
    await page.screenshot({ path: path.join(process.env.UI_CAPTURE_DIR, filename), animations: "disabled", style: "#sidebar-hint { visibility: hidden; }" });
  }

  await browserCase("Mail reader is safe, keyboard accessible, and adds a task once", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await mockMail(page);
    await page.goto(`${base}/mail.html`, { waitUntil: "load" });
    await page.locator('[data-open-mail="project"]').waitFor();
    assert.ok(!(await page.locator(".mail-message-check").first().isVisible()));
    assert.equal(await page.locator(".mail-message-actions").count(), 0);
    assert.ok(!(await page.locator("#mail-import-pdf").isVisible()));
    assert.ok(!(await page.locator("#mail-digest-section").evaluate(node => node.open)));
    await page.locator("#mail-digest-section > summary").click();
    assert.equal(await page.locator("#mail-digest li").count(), 3);
    await page.locator("#mail-digest-rest > summary").click();
    assert.equal(await page.locator("#mail-digest-full").textContent(), mailDigest);
    await page.locator("#mail-digest-section > summary").click();
    await page.evaluate(() => { window.DailySpaceI18n.setLocale("zh"); document.documentElement.dataset.theme = "dark"; });
    await captureMail(page, "mail-390-dark.png");
    await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
    await captureMail(page, "mail-390-light.png");
    await page.setViewportSize({ width: 1280, height: 900 });
    await captureMail(page, "mail-desktop-light.png");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('[data-open-mail="project"]').click();
    await page.locator("#mail-detail-sheet").waitFor({ state: "visible" });
    await trapped(page, ".mail-detail-panel");
    assert.ok(await page.locator("#mail-inbox").evaluate(node => !!node.closest("[inert]")));
    assert.ok(!(await page.locator("#mail-detail-booking").isVisible()));
    assert.equal(await page.locator("#mail-detail-original").getAttribute("href"), "https://mail.google.com/mail/?authuser=hello%40gmail.com#all/thread-project");
    await captureMail(page, "mail-detail-390-light.png");
    const before = await page.evaluate(() => JSON.parse(localStorage.getItem("todo-app-v2") || '{"todos":[]}').todos.length);
    await page.locator("#mail-detail-add").click();
    assert.ok(await page.locator("#mail-detail-add").isDisabled());
    const added = await page.evaluate(() => JSON.parse(localStorage.getItem("todo-app-v2")).todos);
    assert.equal(added.length, before + 1);
    assert.equal(added.filter(item => item.sourceMailId === "mail:personal:project").length, 1);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.activeElement?.dataset.openMail === "project");
    await page.locator('[data-open-mail="project"]').click();
    assert.ok(await page.locator("#mail-detail-add").isDisabled());
    await page.keyboard.press("Escape");
    await page.locator('[data-open-mail="unsafe"]').click();
    assert.equal(await page.locator("#mail-detail-title").textContent(), mailMessages.at(-1).subject);
    assert.equal(await page.locator("#mail-detail-title script").count(), 0);
    assert.equal(await page.evaluate(() => window.mailInjected), undefined);
    assert.match(await page.locator("#mail-detail-time").textContent(), /Unknown time|时间未知/);
    await page.keyboard.press("Escape");
    await page.locator("#mail-tools > summary").click();
    assert.ok(await page.locator("#mail-import-pdf").isVisible());
    await page.locator("#notif-bell").click();
    assert.ok(!(await page.locator("#mail-import-pdf").isVisible()));
    assert.ok(await page.locator(".notif-panel").isVisible());
    const notification = await page.locator(".notif-panel").boundingBox();
    assert.ok(notification.x >= 0 && notification.x + notification.width <= 390);
    const bell = await page.locator("#notif-bell").boundingBox();
    assert.ok(bell.width >= 44 && bell.height >= 44);
    await page.keyboard.press("Escape");
    assert.ok(!(await page.locator("#mail-import-pdf").isVisible()));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  });

  await browserCase("Mail selection survives refresh errors, retries and excludes added tasks", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    let releaseRefresh;
    let response = null;
    await mockMail(page, () => response || ({ messages: mailMessages, digest: mailDigest, summarized: true }));
    await page.goto(`${base}/mail.html`, { waitUntil: "load" });
    await page.locator('[data-open-mail="project"]').waitFor();
    await page.locator("#mail-select-toggle").click();
    await page.locator('[data-mail-check="project"]').check();
    assert.ok(await page.locator("#mail-select-all").evaluate(node => node.indeterminate));
    const bar = await page.locator("#mail-batch-bar").boundingBox();
    const dock = await page.locator(".bento-rail").boundingBox();
    assert.ok(bar.y + bar.height <= dock.y, "batch actions must sit above the dock");
    response = new Promise(resolve => { releaseRefresh = resolve; });
    await page.locator("#mail-refresh").click();
    assert.ok(await page.locator('[data-mail-check="project"]').isChecked());
    assert.equal(await page.locator("#mail-digest li").count(), 3);
    releaseRefresh({ status: 502, body: { error: "Temporary mail service failure" } });
    await page.locator("#mail-status .mail-retry-btn").waitFor();
    assert.equal(await page.locator(".mail-message-item").count(), mailMessages.length);
    assert.ok(await page.locator('[data-mail-check="project"]').isChecked());
    assert.equal(await page.locator("#mail-digest-full").textContent(), mailDigest);
    response = null;
    await page.locator("#mail-status .mail-retry-btn").click();
    await page.locator("#mail-status").waitFor({ state: "hidden" });
    assert.ok(await page.locator('[data-mail-check="project"]').isChecked());
    await page.locator("#mail-select-all").check();
    assert.equal(await page.locator('[data-mail-check]:checked').count(), mailMessages.length);
    await page.evaluate(() => { window.DailySpaceI18n.setLocale("zh"); document.documentElement.dataset.theme = "dark"; });
    await captureMail(page, "mail-select-390-dark.png");
    await page.locator("#mail-add-selected").click();
    assert.ok(!(await page.locator("#mail-batch-bar").isVisible()));
    await page.locator("#mail-select-toggle").click();
    assert.ok(await page.locator("#mail-select-all").isDisabled());
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("todo-app-v2")).todos.filter(task => task.sourceMailId?.startsWith("mail:personal:")).length), mailMessages.length);
    await page.setViewportSize({ width: 320, height: 568 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const narrowBar = await page.locator("#mail-batch-bar").boundingBox();
    const narrowDock = await page.locator(".bento-rail").boundingBox();
    assert.ok(narrowBar.y + narrowBar.height <= narrowDock.y);
  });

  await browserCase("Mailbox changes and sign-out ignore old responses and clear private views", async () => {
    const page = await pageFor();
    let releasePersonal;
    let personalPending = false;
    const fixture = await mockMail(page, accountId => accountId === "work"
      ? ({ status: 502, body: { error: "Work mailbox unavailable" } })
      : personalPending ? new Promise(resolve => { releasePersonal = resolve; })
        : ({ messages: mailMessages, digest: mailDigest, summarized: true }));
    await page.goto(`${base}/mail.html`, { waitUntil: "load" });
    await page.locator('[data-open-mail="project"]').waitFor();
    await page.locator("#mail-select-toggle").click();
    await page.locator('[data-mail-check="project"]').check();
    personalPending = true;
    await page.locator("#mail-refresh").click();
    await page.waitForFunction(() => document.getElementById("mail-refresh").disabled);
    await page.locator("#mail-account-switcher").selectOption("work");
    await page.locator("#mail-status .mail-retry-btn").waitFor();
    releasePersonal({ messages: [{ ...mailMessages[0], subject: "Stale personal response" }], digest: "Stale digest", summarized: true });
    assert.equal(await page.locator(".mail-message-item").count(), 0);
    assert.ok(!(await page.locator("#mail-digest-section").isVisible()));
    assert.ok(!(await page.locator("#mail-batch-bar").isVisible()));
    personalPending = false;
    await page.locator("#mail-account-switcher").selectOption("personal");
    await page.locator('[data-open-mail="project"]').waitFor();
    assert.equal(await page.locator('[data-mail-check]:checked').count(), 0);
    await page.locator('[data-open-mail="project"]').click();
    fixture.setUser(null);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("daily-space-auth-updated")));
    await page.locator("#mail-signin-space").waitFor({ state: "visible" });
    assert.ok(!(await page.locator("#mail-detail-sheet").isVisible()));
    assert.ok(!(await page.locator("#mail-inbox").isVisible()));
    assert.ok(!(await page.locator("#mail-tools").isVisible()));
    assert.ok(!(await page.locator("#mail-refresh").isVisible()));
  });

  await browserCase("Mail booking details nest safely and reader actions remain visible on short screens", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 420 }, isMobile: true, hasTouch: true });
    const messages = mailMessages.map(message => message.id === "hotel"
      ? { ...message, subject: message.subject.repeat(12), snippet: message.snippet.repeat(30) } : message);
    await mockMail(page, () => ({ messages, digest: "", summarized: false, fallbackReason: "agent_not_configured" }));
    await page.route("**/api/mail/accounts/*/messages/*/booking-import", route => route.fulfill({ contentType: "application/json", body: JSON.stringify({ bookings: [], source: { subject: "Kyoto confirmation" }, parsedBy: "fallback" }) }));
    await page.goto(`${base}/mail.html`, { waitUntil: "load" });
    await page.locator('[data-open-mail="hotel"]').waitFor();
    await page.locator("#mail-digest-section > summary").click();
    assert.ok(await page.locator("#mail-ai-banner").isVisible());
    assert.ok(!(await page.locator("#mail-ai-banner").textContent()).includes("GROQ_API_KEY"));
    await page.locator('[data-open-mail="hotel"]').click();
    const button = await page.locator("#mail-detail-add").boundingBox();
    assert.ok(button.y >= 0 && button.y + button.height <= 420);
    await page.locator("#mail-detail-booking").click();
    await page.locator("#mail-booking-sheet").waitFor({ state: "visible" });
    await trapped(page, ".mail-booking-panel");
    await page.keyboard.press("Escape");
    assert.ok(await page.locator("#mail-detail-sheet").isVisible());
    assert.equal(await page.evaluate(() => document.activeElement.id), "mail-detail-booking");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.activeElement?.dataset.openMail === "hotel");
    let releaseBooking, finishBooking;
    const completed = new Promise(resolve => { finishBooking = resolve; });
    await page.route("**/api/mail/accounts/*/messages/*/booking-import", async route => {
      const payload = await new Promise(resolve => { releaseBooking = resolve; });
      await route.fulfill({ contentType: "application/json", body: JSON.stringify(payload) }).catch(() => {});
      finishBooking();
    });
    await page.locator('[data-open-mail="hotel"]').click();
    await page.locator("#mail-detail-booking").click();
    await page.keyboard.press("Escape");
    releaseBooking({ bookings: [], source: { subject: "Late booking" } });
    await completed;
    await page.waitForFunction(() => !document.getElementById("mail-detail-booking").disabled);
    assert.ok(!(await page.locator("#mail-booking-sheet").isVisible()), "closing the reader must discard pending booking results");
  });

  async function seedWorkspace(page, signedIn = false) {
    await page.addInitScript(signed => {
      if (sessionStorage.getItem("site-fixtures")) return;
      sessionStorage.setItem("site-fixtures", "1");
      sessionStorage.setItem("daily-space-guest-save-dismissed-v1", "1");
      const now = new Date();
      const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
      const old = "2025-02-15";
      localStorage.setItem("todo-app-v2", JSON.stringify({ categories: [], selectedCategoryKey: "__all__", todos: [
        { id: "focus-task:&", text: "Search destination task", completed: true, dueDate: old },
        { id: "design", text: "整理设计评审的问题", completed: false, dueDate: today, dueTime: "09:30" },
        { id: "walk", text: "傍晚去河边走走", completed: false, dueDate: today, dueTime: "18:00" },
      ] }));
      localStorage.setItem("calendar-app-v1", JSON.stringify({ selectedDate: today, reminders: [
        { id: "focus-reminder", text: "Search destination reminder", date: old, startTime: "10:00", endTime: "11:00", priority: "medium" },
        { id: "review", text: "和林夏讨论新版界面", date: today, startTime: "14:00", endTime: "15:00", priority: "medium" },
        { id: "coffee", text: "咖啡馆见小野", date: today, startTime: "16:30", endTime: "17:00", priority: "low" },
      ] }));
      localStorage.setItem("tally-book-v1", JSON.stringify({ baseCurrency: "CNY", budget: 3000, records: [
        { id: "focus-expense", date: old, amount: 108, category: "Search destination expense", note: "An older record", currency: "CNY", scope: "personal" },
        { id: "lunch", date: today, amount: 48, category: "午餐", note: "街角的面馆", currency: "CNY", scope: "personal" },
        { id: "taxi", date: today, amount: 16, category: "交通", note: "回家的地铁", currency: "CNY", scope: "personal" },
      ] }));
      const columns = ["planned", "progress", "done", "hold"].map((status, index) => ({ id: status, status, systemKey: status, title: ["Planned", "In Progress", "Done", "On Hold"][index], emoji: "○" }));
      localStorage.setItem("planner-app-v1", JSON.stringify({ version: 2, planners: [{ id: "board-a", name: "个人项目" }, { id: "board-b", name: "新网站" }], selectedPlannerId: "board-a", boards: {
        "board-a": { columns, entries: [] },
        "board-b": { columns, entries: [{ id: "focus-card", columnId: "hold", title: "Search destination card", note: "Details of the right card", completed: false, expanded: false, tags: [] }] },
      } }));
      localStorage.setItem("travel-book-v1", JSON.stringify({ version: 5, activeTripId: "trip-a", trips: [
        { id: "trip-a", name: "东京", destination: "Tokyo", startDate: "2026-11-01", endDate: "2026-11-03", lat: 35.68, lng: 139.69, zoom: 12, stops: [] },
        { id: "focus-trip", name: "Search destination trip", destination: "Kyoto", startDate: "2026-11-04", endDate: "2026-11-06", lat: 35.01, lng: 135.76, zoom: 12, stops: [] },
      ] }));
      if (signed) {
        localStorage.setItem("daily-space-auth-v1", JSON.stringify({ provider: "Google", label: "Reader", email: "reader@gmail.com" }));
        localStorage.setItem("daily-space-workspace-owner-v1", JSON.stringify({owner:"reader@gmail.com"}));
      }
    }, signedIn);
    await page.route("https://**/*", route => route.abort());
    if (signedIn) {
      const json = (route, body) => route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
      await page.route("**/api/auth/me", route => json(route, { user: { userId: "reader", email: "reader@gmail.com", label: "Reader", provider: "Google" } }));
      await page.route("**/api/user/snapshot", route => json(route, { payload: {}, revision: 0 }));
      await page.route("**/api/me/notifications?*", route => json(route, { notifications: [] }));
    }
  }
  async function openWorkspaceSearch(page, text) {
    const trigger=page.locator("[data-workspace-search]");
    if (!await trigger.isVisible()) await trigger.locator("xpath=ancestor::details[1]/summary").click();
    await trigger.click();
    const palette = page.locator(".command-palette:visible");
    await palette.locator("input[type=search]").fill(text);
    return palette;
  }

  await browserCase("phone Today dock keeps its height and working controls after rotation and wide resize", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await page.goto(`${base}/todo-m.html?view=tasks`, { waitUntil: "load" });
    for (const viewport of [{ width: 844, height: 390 }, { width: 1280, height: 768 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport);
      const dock = await page.locator(".bento-rail").boundingBox();
      assert.ok(dock.height >= 44 && dock.height <= 72, JSON.stringify(dock));
      assert.ok(dock.y > viewport.height - 110 && dock.y + dock.height <= viewport.height);
      const controls = await page.locator(".bento-rail-nav .bento-rail-link").evaluateAll(nodes => nodes.map(el => { const r = el.getBoundingClientRect(); return { x: r.x, right: r.right, width: r.width }; }));
      assert.ok(controls.every(control => control.width > 70), JSON.stringify(controls));
      assert.ok(controls.at(-1).right > dock.x + dock.width - 12, JSON.stringify(controls));
      await page.locator("[data-workspace-agent]").click();
      await page.locator("#todo-agent-overlay").waitFor({ state: "visible" });
      await page.keyboard.press("Escape");
      await page.locator("#todo-agent-overlay").waitFor({ state: "hidden" });
      await page.locator("#bento-menu-toggle").click();
      await page.waitForURL("**/tools.html");await page.locator("[data-tool=notes]").waitFor();
      await page.goBack();await page.waitForURL(/todo-m.html/);
    }
  });

  await browserCase("page switching restores the desktop content pane and phone document scroll", async () => {
    const page = await pageFor();
    await seedWorkspace(page);
    await page.goto(`${base}/tally.html`, { waitUntil: "load" });
    await page.evaluate(() => {
      const state = JSON.parse(localStorage.getItem("tally-book-v1"));
      state.records = Array.from({ length: 60 }, (_, i) => ({ ...state.records[1], id: `scroll-${i}`, note: `Expense ${i}` }));
      localStorage.setItem("tally-book-v1", JSON.stringify(state));
    });
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${base}/tally.html`, { waitUntil: "load" });
      await page.evaluate(() => {
        const main = document.querySelector(".main-area");
        const container = getComputedStyle(main).overflowY === "auto" ? main : document.scrollingElement;
        container.scrollTop = 700;
      });
      if (width<820) await page.locator('#bento-menu-toggle').click();
      await page.locator(width<820?'[data-tool=calendar]':'[data-rail-page="calendar"]').click();
      await page.waitForURL("**/calendar.html");
      if (width<820) await page.locator('#bento-menu-toggle').click();
      await page.locator(width<820?'[data-tool=tally]':'[data-rail-page="tally"]').click();
      await page.waitForURL("**/tally.html");
      await page.waitForFunction(() => {
        const main = document.querySelector(".main-area");
        return Math.abs((getComputedStyle(main).overflowY === "auto" ? main : document.scrollingElement).scrollTop - 700) <= 1;
      });
    }
  });

  await browserCase("desktop Today shows tasks once and keeps capture and the list in the first screen", async () => {
    const page = await pageFor({ viewport: { width: 1280, height: 768 } });
    await seedWorkspace(page);
    await page.goto(`${base}/todo.html?view=tasks`, { waitUntil: "load" });
    assert.equal(await page.locator('.today-tasks [data-id="design"]').count(), 1);
    assert.equal(await page.locator('.today-tasks [data-id="walk"]').count(), 1);
    assert.equal(await page.locator("#due-day-filter-bar").isVisible(), false);
    const input = await page.locator("#todo-input").boundingBox();
    const first = await page.locator("#todo-list .todo-item").first().boundingBox();
    assert.ok(input.y < 600 && first.y + first.height < 740, JSON.stringify({ input, first }));
    await page.click("#home-manual");
    assert.ok(await page.locator("#add-form").getByRole("button",{name:"Templates",exact:true}).isVisible());
    assert.equal(await page.locator("[data-workbench-tools-trigger]").count(),0);
    await openHomeTools(page); assert.equal(await page.locator(".today-list-actions #task-select-mode").isVisible(), true);
    await page.locator("#todo-input").fill("Capture stays available");
    await page.locator("#add-form").evaluate(form => form.requestSubmit());
    await page.waitForFunction(() => [...document.querySelectorAll("#todo-list .todo-label")].some(el => el.textContent === "Capture stays available"));
    assert.equal(await page.locator("#daily-loop-travel").getAttribute("href"), "travel.html");
    assert.ok(await page.locator("#daily-loop-reminders").evaluate(el => el.getBoundingClientRect().top > document.querySelector("#todo-list").getBoundingClientRect().bottom));
    const row = page.locator('#todo-list [data-id="design"]');
    assert.equal(await row.locator(".todo-repeat").isVisible(), false);
    assert.equal(await row.locator(".todo-delete").isVisible(), false);
    await row.locator(".task-details-open").click();
    await page.locator('.task-desktop-options [name="repeat"]').selectOption("weekly");
    await page.locator(".task-desktop-save").click();
    await page.locator(".task-desktop-editor").waitFor({ state: "hidden" });
    assert.equal(await row.locator(".todo-repeat-badge").textContent(), "Weekly");
    await row.locator(".task-details-open").click();
    await page.locator(".task-desktop-delete").click();
    await page.locator(".task-desktop-editor").waitFor({ state: "hidden" });
    await page.waitForFunction(() => document.activeElement.id === "todo-input");
    assert.equal(await row.count(), 0);
    await page.locator("#undo-bar button").click();
    assert.equal(await row.count(), 1);
    assert.equal(await row.locator(".todo-repeat-badge").textContent(), "Weekly");
  });

  await browserCase("phone project tools filter the board, preserve search on resize, clear done and manage boards", async () => {
    const page = await pageFor({ viewport: { width: 320, height: 844 }, isMobile: true, hasTouch: true });
    await seedWorkspace(page);
    await page.goto(`${base}/planner.html?view=board`, { waitUntil: "load" });
    await page.evaluate(() => {
      const state = JSON.parse(localStorage.getItem("planner-app-v1"));
      state.boards["board-a"].entries = [
        { id: "needle", columnId: "planned", title: "Needle card", note: "", tags: [], completed: false, expanded: false },
        { id: "finished", columnId: "planned", title: "Finished card", note: "", tags: [], completed: true, expanded: false },
      ];
      localStorage.setItem("planner-app-v1", JSON.stringify(state));
    });
    await page.reload();
    await page.locator("#planner-tools > summary").click();
    const bounds = await page.locator("#planner-tools .workspace-menu-panel").boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 320, JSON.stringify(bounds));
    await page.locator("#planner-search").fill("Needle");
    assert.equal(await page.locator('[data-entry-id="needle"]').isVisible(), true);
    assert.equal(await page.locator('[data-entry-id="finished"]').isVisible(), false);
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#planner-tools > summary").evaluate(el => el === document.activeElement), true);
    await page.setViewportSize({ width: 1280, height: 844 });
    assert.equal(await page.locator(".planner-toolbar #planner-search").inputValue(), "Needle");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator("#planner-tools > summary").click();
    assert.equal(await page.locator("#planner-tools #planner-search").inputValue(), "Needle");
    await page.locator("#planner-search").fill("");
    await page.locator("#planner-clear-done").click();
    assert.equal(await page.locator('[data-entry-id="needle"]').count(), 1);
    assert.equal(await page.locator('[data-entry-id="finished"]').count(), 0);
    await page.locator("#planner-tools > summary").click();
    assert.equal(await page.locator("#planner-clear-done").isVisible(), false);
    await page.locator("#planner-manage").click();
    assert.equal(await page.locator('[data-project-mode=personal]').evaluate(button => button === document.activeElement), true);
    assert.equal(await page.locator('#sidebar').evaluate(sidebar => sidebar.classList.contains('is-open') || document.body.classList.contains('sidebar-drawer-open')), false);
    assert.equal(await page.locator("#planner-workspace-list").isVisible(), true);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.body.classList.contains("sidebar-drawer-open"));
  });

  await browserCase("Travel creates one tagged task per trip, keeps links and completion, and supports task deletion and Undo", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await page.route("https://**/*", route => route.abort());
    await page.route("**/api/travel/places?*", route => route.fulfill({ contentType: "application/json", body: JSON.stringify({ places: [{ title: "Tokyo", label: "Tokyo, Japan", lat: 35.68, lng: 139.69 }] }) }));
    await page.goto(`${base}/travel.html`, { waitUntil: "load" });
    const today = await page.evaluate(() => window.DailySpaceLoop.todayIso());
    await page.locator("#travel-empty-add").click();
    await page.locator("#travel-new-name").fill("东京秋日旅行");
    await page.locator("#travel-new-dest").fill("Tokyo, Japan");
    await page.locator("#travel-new-start").fill(today);
    await page.locator("#travel-new-end").fill(today);
    await page.locator(".travel-submit").click();
    await page.locator("#travel-new-sheet").waitFor({ state: "hidden" });
    const trip = await page.evaluate(() => JSON.parse(localStorage.getItem("travel-book-v1")).trips[0]);
    assert.ok(trip.linkedTodoId);
    await page.reload();
    await page.locator('[data-travel-view="map"]').click();
    await page.locator("#travel-search-input").fill("Park");
    await page.locator("#travel-search-btn").click();
    await page.locator(".travel-place-result").first().click();
    assert.equal(await page.evaluate(id => JSON.parse(localStorage.getItem("todo-app-v2")).todos.filter(task => task.sourceTripId === id).length, trip.id), 1);

    await page.goto(`${base}/todo-m.html?view=tasks`, { waitUntil: "load" });
    const row = page.locator(`#todo-list [data-id="${trip.linkedTodoId}"]`);
    assert.equal(await row.locator(".todo-travel-tag").textContent(), "Travel");
    assert.equal(await row.locator(".todo-label").textContent(), "东京秋日旅行");
    assert.ok(await row.locator(".m-task-meta .todo-travel-tag").isVisible());
    await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
    await captureMail(page, "travel-task-390-light.png");
    await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
    await captureMail(page, "travel-task-390-dark.png");
    await row.locator(".todo-main").click();
    assert.equal(await page.locator(".task-source-link").getAttribute("href"), `travel.html?focus=trip&id=${encodeURIComponent(trip.id)}`);
    await page.locator(".task-source-link").click();
    await page.waitForURL("**/travel.html?focus=trip&*");
    assert.equal(await page.locator("#travel-side-title").textContent(), "东京秋日旅行");
    await page.goto(`${base}/todo-m.html?view=tasks`, { waitUntil: "load" });
    await row.locator(".todo-check").click();
    await page.goto(`${base}/travel.html`, { waitUntil: "load" });
    await page.reload();
    assert.equal(await page.evaluate(id => JSON.parse(localStorage.getItem("todo-app-v2")).todos.find(task => task.id === id).completed, trip.linkedTodoId), true);

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${base}/todo.html?view=tasks`, { waitUntil: "load" });
    await page.evaluate(() => window.DailySpaceTodo.setFilter("completed"));
    assert.ok(await row.locator(".todo-travel-tag").isVisible());
    await captureMail(page, "travel-task-desktop-dark.png");
    await page.evaluate(id => window.DailySpaceTodo.removeTask(id), trip.linkedTodoId);
    assert.equal(await page.evaluate(() => window.DailySpaceTodo.getTasks().filter(task => task.sourceTripId).length), 0);
    await page.locator("#undo-bar button").click();
    assert.equal(await row.locator(".todo-travel-tag").textContent(), "Travel");
    await page.evaluate(id => window.DailySpaceTodo.removeTask(id), trip.linkedTodoId);
    await page.reload();
    assert.equal(await page.evaluate(() => window.DailySpaceTodo.getTasks().filter(task => task.sourceTripId).length), 0);
    await page.goto(`${base}/travel.html`, { waitUntil: "load" });
    assert.equal(await page.locator("#travel-side-title").textContent(), "东京秋日旅行");
    await page.goto(`${base}/todo.html?view=tasks`, { waitUntil: "load" });
    assert.equal(await page.evaluate(() => window.DailySpaceTodo.getTasks().filter(task => task.sourceTripId).length), 0);
    await page.goto(`${base}/travel.html`, { waitUntil: "load" });
    await page.locator("#travel-new-open").click();
    await page.locator("#travel-new-name").fill("A trip to remove");
    await page.locator("#travel-new-dest").fill("Tokyo, Japan");
    await page.locator("#travel-new-start").fill(today);
    await page.locator("#travel-new-end").fill(today);
    await page.locator(".travel-submit").click();
    await page.locator("#travel-new-sheet").waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("todo-app-v2")).todos.filter(task => task.sourceTripId).length), 1);
    page.once("dialog", dialog => dialog.accept());
    await page.locator("#travel-delete-trip").click();
    assert.equal(await page.locator("#travel-side-title").textContent(), "东京秋日旅行");
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("todo-app-v2")).todos.filter(task => task.sourceTripId).length), 0);
  });

  await browserCase("travel initializes the phone map on demand and reuses it, including after a desktop transition", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await seedWorkspace(page);
    const tiles = [];
    await page.route("https://**/*", route => {
      if (/basemaps|tile\./.test(route.request().url())) tiles.push(route.request().url());
      return route.abort();
    });
    await page.goto(`${base}/travel.html`, { waitUntil: "load" });
    assert.equal(await page.locator("#travel-map.leaflet-container").count(), 0);
    assert.equal(tiles.length, 0);
    await page.locator('[data-travel-view="map"]').click();
    await page.locator("#travel-map.leaflet-container").waitFor();
    await page.waitForFunction(() => document.querySelectorAll("#travel-map .leaflet-tile").length > 0);
    assert.ok(tiles.length > 0);
    const mapId = await page.locator("#travel-map").evaluate(el => el._leaflet_id);
    await page.locator('[data-travel-view="itinerary"]').click();
    await page.locator('[data-travel-view="map"]').click();
    assert.equal(await page.locator("#travel-map").evaluate(el => el._leaflet_id), mapId);
    await page.locator('[data-travel-view="itinerary"]').click();
    await page.reload();
    assert.equal(await page.locator("#travel-map.leaflet-container").count(), 0);
    await page.setViewportSize({ width: 1280, height: 844 });
    await page.locator("#travel-map.leaflet-container").waitFor();
    assert.equal(await page.locator("#travel-map").isVisible(), true);
  });

  await browserCase("page headers group search and notifications without overlapping phone controls", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await seedWorkspace(page, true);
    await mockMail(page);
    for (const route of ["todo-m.html", "todo.html", "calendar.html", "tally.html", "mail.html", "planner.html", "teamwork.html", "travel.html"]) {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`${base}/${route}${route.startsWith('todo')?'?view=tasks':route==='planner.html'?'?view=board':''}`, { waitUntil: "load" });
      const header = page.locator("[data-page-header]").first();
      await header.locator("[data-workspace-search]").waitFor({state:"attached"});
      assert.equal(await page.locator("[data-workspace-agent]").count(), 1, route);
      assert.equal(await page.locator(".bento-rail .todo-agent-fab").count(), 0, route);
      const phoneHome = await page.locator('.home-chat-open').count();
      if (phoneHome) assert.equal(await header.locator('[data-workspace-agent]').count(),0);
      const agent = phoneHome ? page.locator('.home-chat-open') : header.locator("[data-workspace-agent]");
      const ghost = agent.locator('svg[viewBox="0 0 28 28"]');
      assert.equal(await ghost.getAttribute('stroke'), 'currentColor', route);
      assert.equal(await ghost.getAttribute('aria-hidden'), 'true', route);
      assert.deepEqual(await ghost.evaluate(el => [el.clientWidth, el.clientHeight]), phoneHome ? [19,19] : [22, 22], route);
      await agent.click();
      await page.locator("#todo-agent-overlay").waitFor({ state: "visible" });
      assert.equal(await agent.getAttribute("aria-expanded"), "true", route);
      await page.keyboard.press("Escape");
      await page.locator("#todo-agent-overlay").waitFor({ state: "hidden" });
      assert.equal(await agent.getAttribute("aria-expanded"), "false", route);
      assert.equal(await agent.evaluate(node => node === document.activeElement), true, route);
      for (const width of [320, 390, 1280]) {
        await page.setViewportSize({ width, height: 844 });
        const controls = await header.locator(".page-action-cluster > button, .page-action-cluster > details > summary, #notif-bell").evaluateAll(nodes => nodes.filter(node => node.getClientRects().length).map(node => {
          const box = node.getBoundingClientRect(); return { x: box.x, y: box.y, width: box.width, height: box.height };
        }));
        for (const rect of controls) assert.ok(rect.width >= 44 && rect.height >= 44 && rect.x >= 0 && rect.x + rect.width <= width, `${route} ${width}px: ${JSON.stringify(rect)}`);
        for (let a = 0; a < controls.length; a++) for (let b = a + 1; b < controls.length; b++) {
          const first = controls[a], second = controls[b];
          assert.ok(first.x + first.width <= second.x || second.x + second.width <= first.x || first.y + first.height <= second.y || second.y + second.height <= first.y, route);
        }
        if (!phoneHome) assert.ok(await agent.evaluate(node => { const box = node.getBoundingClientRect(), cluster = node.parentElement.getBoundingClientRect(); return Math.abs(box.right - cluster.right) <= 1 && Math.abs(box.top - cluster.top) <= 1; }), `${route} header corner`);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${route} ${width}px overflow`);
      }
      await page.setViewportSize({ width: 390, height: 844 });
      // The same control moves back into its phone menu on the media-query change.
      if (["calendar.html", "tally.html", "planner.html", "teamwork.html"].includes(route)) {
        await header.locator("details [data-workspace-search]").waitFor({state:"attached"});
      }
      const search = header.locator("[data-workspace-search]");
      if (!await search.isVisible()) await search.locator("xpath=ancestor::details[1]/summary").click();
      await search.click();
      await trapped(page, ".command-palette:visible");
      await page.keyboard.press("Escape");
      await page.locator(".command-palette:visible").waitFor({ state: "hidden" });
      assert.ok(await search.evaluate(node => node === document.activeElement), route + " restores search focus");
      const bell = page.locator("#notif-bell");
      if (!await bell.isVisible()) await bell.locator("xpath=ancestor::details[1]/summary").click();
      await bell.click();
      const panel = await page.locator(".notif-panel").boundingBox();
      assert.ok(panel.x >= 0 && panel.x + panel.width <= 390, route);
      await page.keyboard.press("Escape");
      if (route === "todo-m.html") {
        assert.ok(await page.locator(".notif-panel").isHidden());
        assert.ok(await page.locator(".editorial-home-menu").evaluate(el => el.open));
        assert.ok(await bell.evaluate(el => el === document.activeElement));
        await page.keyboard.press("Escape");
        assert.ok(await page.locator(".editorial-home-menu summary").evaluate(el => el === document.activeElement));
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), route);
    }
  });

  await browserCase("phone Calendar captures tasks and reminders, retains drafts and closes on Back", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await seedWorkspace(page);
    await page.goto(`${base}/calendar.html`, { waitUntil: "load" });
    assert.ok(await page.locator("#calendar-title").isVisible());
    assert.ok(await page.locator("#task-list").isVisible());
    assert.ok(!(await page.locator("#day-task-form").isVisible()));
    assert.ok(!(await page.locator("#reminder-form").isVisible()));
    assert.equal(await page.locator("#cal-search-input").isVisible(), false);
    await page.locator("[data-mobile-calendar-search] summary").click();
    assert.ok(await page.locator("[data-mobile-calendar-search] #cal-search-input").isVisible());
    await page.locator("[data-mobile-calendar-search] summary").click();
    const capture = await page.locator("#calendar-capture").boundingBox();
    const dock = await page.locator(".bento-rail").boundingBox();
    assert.ok(capture.y + capture.height <= dock.y);
    await page.evaluate(() => window.DailySpaceI18n.setLocale("zh"));
    await captureMail(page, "calendar-390-light.png");
    await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
    await captureMail(page, "calendar-390-dark.png");
    await page.locator("#calendar-capture").click();
    await page.locator("#calendar-editor-save").click();
    assert.ok(await page.locator("#calendar-editor-sheet").isVisible(), "an empty reminder must stay in the editor");
    await page.locator("#reminder-input").fill("Draft appointment");
    await trapped(page, ".calendar-editor-panel");
    await page.goBack();
    await page.locator("#calendar-editor-sheet").waitFor({ state: "hidden" });
    await page.locator("#calendar-capture").click();
    assert.equal(await page.locator("#reminder-input").inputValue(), "Draft appointment");
    await page.locator("#reminder-start-time").fill("13:30");
    await page.locator("#reminder-end-time").fill("14:00");
    await page.setViewportSize({ width: 390, height: 420 });
    await page.waitForFunction(() => {
      const rect = document.getElementById("calendar-editor-save").getBoundingClientRect();
      return rect.y >= 0 && rect.bottom <= innerHeight;
    });
    const save = await page.locator("#calendar-editor-save").boundingBox();
    assert.ok(save.y >= 0 && save.y + save.height <= 420);
    await page.locator("#calendar-editor-save").click();
    await page.waitForFunction(() => !history.state?.workspaceSheet);
    const appointment = await page.evaluate(() => JSON.parse(localStorage.getItem("calendar-app-v1")).reminders.find(item => item.text === "Draft appointment"));
    assert.equal(appointment.startTime, "13:30"); assert.equal(appointment.endTime, "14:00");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator("#calendar-capture").click();
    await page.locator('[data-calendar-kind="task"]').click();
    await page.locator("#day-task-input").fill("Task from Calendar");
    await captureMail(page, "calendar-editor-390-dark.png");
    await page.locator("#calendar-editor-save").click();
    await page.waitForFunction(() => !history.state?.workspaceSheet);
    assert.ok(await page.evaluate(() => JSON.parse(localStorage.getItem("todo-app-v2")).todos.some(item => item.text === "Task from Calendar")));
    if (!await page.locator("#cal-search-input").isVisible()) await page.locator("[data-mobile-calendar-search] > summary").click();
    await page.locator("#cal-search-input").fill("Draft appointment");
    await page.reload({ waitUntil: "load" });
    assert.equal(await page.locator("#cal-search-input").inputValue(), "Draft appointment");
    await page.setViewportSize({ width: 1280, height: 900 });
    await captureMail(page, "calendar-desktop-dark.png");
  });

  async function seedMonthlyLedger(page) {
    await seedWorkspace(page);
    await page.addInitScript(() => {
      if (sessionStorage.getItem("month-ledger-fixture")) return;
      sessionStorage.setItem("month-ledger-fixture", "1");
      localStorage.setItem("tally-book-v1", JSON.stringify({ baseCurrency: "CNY", budget: 3000, records: [
        { id: "month-first", date: "2024-02-01", amount: 100, currency: "CNY", category: "Groceries", scope: "personal" },
        { id: "month-usd", date: "2024-02-29", amount: 10, currency: "USD", fxRate: 7.2, category: "Transport", scope: "personal", tripId: "focus-trip", tripName: "Kyoto" },
        { id: "month-last", date: "2024-02-29", amount: 20, currency: "CNY", category: "Coffee", scope: "personal" },
        { id: "month-shared", date: "2024-02-29", amount: 90, currency: "CNY", category: "Dinner together", scope: "shared" },
        { id: "other-month", date: "2024-03-01", amount: 500, currency: "CNY", category: "Rent", scope: "personal" },
      ] }));
      sessionStorage.setItem("daily-space-view:guest:tally", JSON.stringify({ year: 2024, month: 2, mode: "personal", layout: "list", day: "2024-02-29" }));
    });
  }

  await browserCase("Tally month view sums converted daily expenses, adds and edits selected dates, and restores navigation", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await seedMonthlyLedger(page);
    await page.goto(`${base}/tally.html`, { waitUntil: "load" });
    assert.equal(await page.locator("#tally-month-view").isVisible(), false);
    assert.equal(await page.locator(".tally-record").count(), 3);
    await page.locator('[data-tally-layout="month"]').tap();
    assert.equal(await page.locator("[data-tally-day]").count(), 29);
    assert.equal(await page.locator("#tally-month-grid > :first-child").getAttribute("aria-hidden"), "true");
    assert.equal(await page.locator("#tally-calendar-total").textContent(), "¥192.00");
    assert.equal(await page.locator("#tally-calendar-average").textContent(), "¥6.62");
    assert.match(await page.locator('[data-tally-day="2024-02-29"]').getAttribute("aria-label"), /¥92\.00 · 2 expenses/);
    assert.equal(await page.locator(".tally-record").count(), 2);
    await page.locator('[data-tally-day="2024-02-01"]').tap();
    assert.equal(await page.locator(".tally-record").count(), 1);
    assert.ok(await page.locator('[data-record-id="month-first"]').isVisible());
    await page.locator('[data-tally-day="2024-02-02"]').tap();
    assert.equal(await page.locator("#tally-record-list").isVisible(), false);
    assert.equal(await page.locator("#tally-empty").textContent(), "No expenses on this day.");
    assert.equal(await page.locator("#tally-empty-cta").isVisible(), false);
    await page.locator("#tally-day-add").tap();
    assert.equal(await page.locator("#tally-date").inputValue(), "2024-02-02");
    await page.locator("#tally-amount").fill("12.50"); await page.locator("#tally-category").fill("Breakfast");
    await page.locator("#tally-submit").tap(); await page.locator("#tally-add-sheet").waitFor({ state: "hidden" });
    assert.equal(await page.locator("#tally-calendar-total").textContent(), "¥204.50");
    assert.match(await page.locator("#tally-day-meta").textContent(), /¥12\.50/);
    await page.locator(".tally-record").tap(); await page.locator("#tally-date").fill("2024-03-01");
    await page.locator("#tally-submit").tap(); await page.locator("#tally-add-sheet").waitFor({ state: "hidden" });
    assert.equal(await page.locator('[data-tally-day="2024-03-01"]').getAttribute("aria-pressed"), "true");
    assert.equal(await page.locator("#tally-calendar-total").textContent(), "¥512.50");
    await page.locator('[data-tally-day="2024-03-31"]').tap(); await page.locator(".editorial-period summary").tap(); await page.locator("#tally-prev").tap();
    assert.equal(await page.locator('[data-tally-day="2024-02-29"]').getAttribute("aria-pressed"), "true");
    await page.locator('[data-tally-view="shared"]').tap();
    assert.equal(await page.locator("#tally-calendar-total").textContent(), "¥90.00");
    assert.equal(await page.locator(".tally-record").count(), 1);
    assert.ok(await page.locator('[data-record-id="month-shared"]').isVisible());
    await page.locator('[data-tally-view="personal"]').tap();
    // Phone rows reveal Delete with a left swipe.
    await page.locator('[data-record-id="month-usd"]').evaluate(row => {
      const r = row.getBoundingClientRect(), y = r.top + r.height / 2, x = r.right - 40, touch = clientX => new Touch({ identifier: 1, target: row, clientX, clientY: y });
      row.dispatchEvent(new TouchEvent("touchstart", { touches: [touch(x)], changedTouches: [touch(x)], bubbles: true }));
      for (let i = 1; i <= 6; i += 1) row.dispatchEvent(new TouchEvent("touchmove", { touches: [touch(x - i * 20)], changedTouches: [touch(x - i * 20)], bubbles: true }));
      row.dispatchEvent(new TouchEvent("touchend", { touches: [], changedTouches: [touch(x - 120)], bubbles: true }));
    });
    assert.ok(await page.locator('[data-record-id="month-usd"]').evaluate(row => row.classList.contains("is-swipe-open")));
    await page.waitForTimeout(250);
    await page.locator('[data-record-id="month-usd"] .tally-record-delete').tap();
    assert.equal(await page.locator("#tally-calendar-total").textContent(), "¥120.00");
    assert.equal(await page.locator('[data-tally-day="2024-02-29"] .tally-month-amount').textContent(), "20");
    await page.locator("#undo-bar button").tap();
    assert.equal(await page.locator("#tally-calendar-total").textContent(), "¥192.00");
    await page.locator('[data-tally-layout="list"]').tap();
    assert.equal(await page.locator(".tally-record").count(), 3);
    await page.locator('[data-tally-layout="month"]').tap();
    await page.reload({ waitUntil: "load" });
    assert.equal(await page.locator('[data-tally-layout="month"]').getAttribute("aria-pressed"), "true");
    assert.equal(await page.locator('[data-tally-day="2024-02-29"]').getAttribute("aria-pressed"), "true");
    await page.locator('#bento-menu-toggle').click();
    await page.locator('[data-tool=calendar]').tap(); await page.waitForURL("**/calendar.html");
    await page.locator('#bento-menu-toggle').click();
    await page.locator('[data-tool=tally]').tap(); await page.waitForURL("**/tally.html");
    assert.equal(await page.locator('[data-tally-day="2024-02-29"]').getAttribute("aria-pressed"), "true");
  });

  await browserCase("Tally month view keeps full touch targets, focused days and keyboard navigation through updates", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await seedMonthlyLedger(page);
    await page.goto(`${base}/tally.html`, { waitUntil: "load" });
    await page.locator('[data-tally-layout="month"]').tap();
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      const sizes = await page.locator("[data-tally-day]").evaluateAll(nodes => nodes.map(node => { const r = node.getBoundingClientRect(); return { width: r.width, height: r.height }; }));
      assert.ok(sizes.every(size => size.width >= 44 && size.height >= 44), JSON.stringify({ width, sizes }));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `No overflow at ${width}px`);
    }
    await page.locator('[data-tally-day="2024-02-29"]').focus();
    await page.evaluate(() => {
      window.keptMonthDay = document.activeElement;
      const state = JSON.parse(localStorage.getItem("tally-book-v1"));
      state.records.find(record => record.id === "month-usd").amount = 1234567;
      localStorage.setItem("tally-book-v1", JSON.stringify(state));
      window.dispatchEvent(new CustomEvent("daily-space-agent-data-updated", { detail: { domains: ["tally"] } }));
    });
    assert.equal(await page.evaluate(() => document.activeElement === window.keptMonthDay), true);
    assert.equal(await page.locator('[data-tally-day="2024-02-29"] .tally-month-amount').textContent(), "8.9m");
    assert.match(await page.locator('[data-tally-day="2024-02-29"]').getAttribute("aria-label"), /¥8888902\.40/);
    await page.keyboard.press("ArrowRight");
    assert.equal(await page.evaluate(() => document.activeElement.dataset.tallyDay), "2024-03-01");
    await page.keyboard.press("ArrowLeft"); await page.keyboard.press("ArrowUp");
    assert.equal(await page.evaluate(() => document.activeElement.dataset.tallyDay), "2024-02-22");
    assert.equal(await page.locator('[data-tally-day="2024-02-22"]').getAttribute("aria-pressed"), "true");
    await page.setViewportSize({ width: 320, height: 568 });
    await page.evaluate(() => window.DailySpaceI18n.setLocale("zh"));
    assert.equal(await page.locator('[data-tally-layout="month"]').textContent(), "月历");
    assert.match(await page.locator("#tally-day-meta").textContent(), /0 笔支出/);
    await page.locator("#tally-add-open").tap();
    assert.equal(await page.locator("#tally-date").inputValue(), "2024-02-22");
    await page.locator("#tally-add-sheet").waitFor({ state: "visible" });
    const save = await page.locator("#tally-submit").boundingBox();
    assert.ok(save.y >= 0 && save.y + save.height <= 568);
    await page.goBack(); await page.locator("#tally-add-sheet").waitFor({ state: "hidden" });
    await page.locator('[data-tally-day="2024-02-23"]').tap(); await page.locator("#tally-day-add").tap();
    assert.equal(await page.locator("#tally-date").inputValue(), "2024-02-23", "An empty sheet must not leave a stale date-only draft");
    await page.goBack(); await page.locator("#tally-add-sheet").waitFor({ state: "hidden" });
    await page.evaluate(() => window.DailySpaceI18n.setLocale("en"));
    assert.equal(await page.locator('[data-tally-layout="month"]').textContent(), "Month");
    assert.equal(await page.locator("#tally-empty").textContent(), "No expenses on this day.");
    await page.locator('[data-tally-day="2024-02-23"]').focus(); await page.keyboard.press("ArrowDown");
    const focused = await page.locator('[data-tally-day="2024-03-01"]').boundingBox();
    const capture = await page.locator("#tally-add-open").boundingBox();
    assert.ok(focused.y >= 0 && focused.y + focused.height <= capture.y, "Keyboard day navigation clears the fixed capture and dock");
  });

  await browserCase("Tally month preferences stay account scoped and drafts, trip filters and expense links retain their dates", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await seedMonthlyLedger(page);
    await page.goto(`${base}/tally.html`, { waitUntil: "load" });
    await page.locator('[data-tally-layout="month"]').tap(); await page.locator('[data-tally-day="2024-02-01"]').tap();
    await page.locator("#tally-day-add").tap(); await page.locator("#tally-amount").fill("8"); await page.locator("#tally-category").fill("Draft breakfast");
    await page.goBack(); await page.locator("#tally-add-sheet").waitFor({ state: "hidden" });
    await page.locator('[data-tally-day="2024-02-29"]').tap(); await page.locator("#tally-day-add").tap();
    assert.equal(await page.locator("#tally-amount").inputValue(), "8");
    assert.equal(await page.locator("#tally-date").inputValue(), "2024-02-01", "A meaningful draft keeps its own date");
    await page.locator("#tally-submit").tap(); await page.locator("#tally-add-sheet").waitFor({ state: "hidden" });
    await page.goto(`${base}/tally.html?focus=expense&id=month-usd`, { waitUntil: "load" });
    await page.locator("#tally-add-sheet").waitFor({ state: "visible" });
    assert.equal(await page.locator("#tally-date").inputValue(), "2024-02-29");
    assert.equal(await page.locator("#tally-record-currency").inputValue(), "USD");
    await page.goBack(); await page.locator("#tally-add-sheet").waitFor({ state: "hidden" });
    assert.equal(await page.locator('[data-tally-day="2024-02-29"]').getAttribute("aria-pressed"), "true");
    await page.goto(`${base}/tally.html?tripFilter=focus-trip`, { waitUntil: "load" });
    assert.equal(await page.locator("#tally-calendar-total").textContent(), "¥72.00");
    await page.locator(".tally-trip-filter").tap();
    assert.equal(await page.locator("#tally-calendar-total").textContent(), "¥200.00");
    await page.locator('[data-tally-view="shared"]').tap(); await page.locator('[data-tally-day="2024-02-03"]').tap();
    await page.locator("#tally-quick-options > summary").tap();
    await page.locator("#tally-quick-amount").fill("15"); await page.locator("#tally-quick-category").fill("Shared quick entry");
    await page.locator("#tally-quick-form button[type=submit]").tap();
    const quickRecord = await page.evaluate(() => JSON.parse(localStorage.getItem("tally-book-v1")).records.find(record => record.category === "Shared quick entry"));
    assert.equal(quickRecord.date, "2024-02-03"); assert.equal(quickRecord.scope, "shared");
    assert.equal(await page.locator("#tally-calendar-total").textContent(), "¥105.00");
    await page.locator('[data-tally-view="personal"]').tap(); await page.locator('[data-tally-day="2024-02-29"]').tap();
    await page.evaluate(() => {
      sessionStorage.setItem("daily-space-view:other@gmail.com:tally", JSON.stringify({ year: 2025, month: 2, mode: "shared", layout: "list", day: "2025-02-14" }));
      localStorage.setItem("daily-space-auth-v1", JSON.stringify({ email: "other@gmail.com", provider: "Google", label: "Other" }));
      window.dispatchEvent(new CustomEvent("daily-space-auth-updated"));
    });
    assert.equal(await page.locator('[data-tally-layout="list"]').getAttribute("aria-pressed"), "true");
    assert.equal(await page.locator('[data-tally-view="shared"]').getAttribute("aria-pressed"), "true");
    assert.match(await page.locator("#tally-month-title").textContent(), /2025/);
    await page.evaluate(() => { localStorage.removeItem("daily-space-auth-v1"); window.dispatchEvent(new CustomEvent("daily-space-auth-updated")); });
    assert.equal(await page.locator('[data-tally-layout="month"]').getAttribute("aria-pressed"), "true");
    assert.equal(await page.locator('[data-tally-day="2024-02-29"]').getAttribute("aria-pressed"), "true");
  });

  await browserCase("Tally saves amount-only expenses without opening options and keeps custom base currencies selected", async () => {
    for (const [width, currency] of [[390,'CNY'],[320,'MYR'],[1280,'AUD']]) {
      const page=await pageFor({viewport:{width,height:844},isMobile:width<820,hasTouch:width<820});
      await seedWorkspace(page);
      await page.addInitScript(code=>{if(sessionStorage.getItem('capture-currency-fixture'))return;sessionStorage.setItem('capture-currency-fixture','1');const state=JSON.parse(localStorage.getItem('tally-book-v1'));state.baseCurrency=code;localStorage.setItem('tally-book-v1',JSON.stringify(state));},currency);
      await page.goto(`${base}/tally.html`,{waitUntil:'load'});
      await page.locator('#tally-add-open').click();
      assert.equal(await page.locator('#tally-record-currency').inputValue(),currency);
      assert.equal(await page.locator('#tally-extra-options').evaluate(node=>node.open),false);
      assert.equal(await page.locator('#tally-fx-rate').isDisabled(),true);
      const day=await page.locator('#tally-date').inputValue();
      await page.locator('#tally-amount').fill('35.75');
      if(width===390) await captureMail(page,'tally-simple-entry-390.png');
      await page.locator('#tally-submit').click(); await page.locator('#tally-add-sheet').waitFor({state:'hidden'});
      const record=await page.evaluate(()=>JSON.parse(localStorage.getItem('tally-book-v1')).records[0]);
      assert.equal(record.amount,35.75); assert.equal(record.category,'Other');assert.equal(record.currency,currency);assert.equal(record.date,day);assert.equal(record.scope,'personal');assert.equal(record.fxRate,1);
      await page.locator('#tally-add-open').click(); await page.locator('#tally-amount').fill('20'); await page.locator('#tally-category').fill('A new category typed directly');
      await page.locator('#tally-submit').click(); await page.locator('#tally-add-sheet').waitFor({state:'hidden'});
      assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('tally-book-v1')).records.filter(record=>record.category==='A new category typed directly').length),1);
      await page.evaluate(()=>window.DailySpaceI18n.setLocale('zh'));
      await page.locator('#tally-quick-options > summary').click(); await page.locator('#tally-quick-amount').fill('6.50');
      await page.locator('#tally-quick-form button[type=submit]').click();
      assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('tally-book-v1')).records[0].category),'其他');
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    }
  });

  await browserCase("Tally explains invalid amounts, inline rates and missing split participants beside Save", async () => {
    const page=await pageFor({viewport:{width:390,height:420},isMobile:true,hasTouch:true}); await seedWorkspace(page);
    const nextFx=await holdFxRequests(page);
    await page.goto(`${base}/tally.html`,{waitUntil:'load'}); await page.locator('#tally-add-open').click();
    const original=await page.evaluate(()=>JSON.parse(localStorage.getItem('tally-book-v1')).records.length);
    await page.locator('#tally-amount').fill('0'); await page.locator('#tally-submit').click();
    assert.ok((await page.locator('#tally-form-error').textContent()).includes('0.01'));
    assert.equal(await page.evaluate(()=>document.activeElement.id),'tally-amount');
    await page.locator('#tally-amount').fill('12');
    assert.equal(await page.locator('#tally-form-error').isVisible(),false);
    await page.locator('#tally-record-currency').selectOption('USD');
    const request=await nextFx(); assert.equal(await page.locator('#tally-submit').isDisabled(),true);
    assert.equal(await page.locator('#tally-submit').textContent(),'Fetching rate…');
    await request.reply(null,503); await page.waitForFunction(()=>!document.getElementById('tally-submit').disabled);
    await page.locator('#tally-submit').click();
    assert.equal(await page.locator('#tally-extra-options').evaluate(node=>node.open),false);
    assert.equal(await page.locator('#tally-fx-rate').isVisible(),true);
    assert.equal(await page.evaluate(()=>document.activeElement.id),'tally-fx-rate');
    assert.ok((await page.locator('#tally-form-error').textContent()).includes('exchange rate'));
    const save=await page.locator('#tally-submit').boundingBox();assert.ok(save.y>=0 && save.y+save.height<=420);
    await captureMail(page,'tally-rate-error-390-420.png');
    await page.locator('#tally-record-currency').selectOption('CNY');
    await page.locator('#tally-extra-options > summary').click(); await page.locator('#tally-scope').selectOption('shared');
    for(const checkbox of await page.locator('#tally-split-people input').all()) await checkbox.uncheck();
    await page.evaluate(()=>document.getElementById('tally-extra-options').open=false); await page.locator('#tally-submit').click();
    assert.ok((await page.locator('#tally-form-error').textContent()).includes('at least one person'));
    const person=await page.locator('#tally-split-people .tally-person-check span').first().boundingBox(); assert.ok(person.height>=44);
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('tally-book-v1')).records.length),original);
    await page.locator('#tally-split-people input').first().check(); await page.locator('#tally-submit').click();await page.locator('#tally-add-sheet').waitFor({state:'hidden'});
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('tally-book-v1')).records.length),original+1);
    // A saved foreign currency outside the preset list must also survive editing.
    await page.evaluate(()=>{const state=JSON.parse(localStorage.getItem('tally-book-v1'));state.records[0].currency='NZD';state.records[0].fxRate=4.2;localStorage.setItem('tally-book-v1',JSON.stringify(state));window.dispatchEvent(new CustomEvent('daily-space-agent-data-updated',{detail:{domains:['tally']}}));});
    await page.locator('.tally-record').first().click(); assert.equal(await page.locator('#tally-record-currency').inputValue(),'NZD');
    await page.locator('#tally-submit').click(); await page.locator('#tally-add-sheet').waitFor({state:'hidden'});
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('tally-book-v1')).records[0].currency),'NZD');
  });

  await browserCase("phone Tally saves editor drafts, exposes tools and preserves the selected month", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await seedWorkspace(page);
    await page.goto(`${base}/tally.html`, { waitUntil: "load" });
    assert.ok(!(await page.locator("#tally-export").isVisible()));
    assert.ok(!(await page.locator("#tally-category").isVisible()));
    const add = await page.locator("#tally-add-open").boundingBox();
    const dock = await page.locator(".bento-rail").boundingBox();
    assert.ok(add.y + add.height <= dock.y);
    await page.evaluate(() => window.DailySpaceI18n.setLocale("zh"));
    await captureMail(page, "tally-390-light.png");
    await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
    await captureMail(page, "tally-390-dark.png");
    await page.locator("#tally-add-open").click();
    await page.locator("#tally-amount").fill("0");
    await page.locator("#tally-submit").click();
    assert.ok(await page.locator("#tally-add-sheet").isVisible(), "a zero amount must stay in the editor");
    await page.locator("#tally-amount").fill("23");
    await page.locator("#tally-category").fill("Dinner");
    assert.equal(await page.locator("#tally-note").isVisible(), false);
    await page.locator("#tally-extra-options > summary").click();
    await page.locator("#tally-note").fill("A saved draft");
    await page.goBack();
    await page.locator("#tally-add-sheet").waitFor({ state: "hidden" });
    await page.locator("#tally-add-open").click();
    assert.equal(await page.locator("#tally-amount").inputValue(), "23");
    assert.equal(await page.locator("#tally-note").inputValue(), "A saved draft");
    await page.reload({ waitUntil: "load" });
    assert.ok(await page.locator("#tally-add-sheet").isVisible());
    assert.equal(await page.locator("#tally-note").inputValue(), "A saved draft");
    await page.setViewportSize({ width: 390, height: 420 });
    await page.waitForFunction(() => {
      const rect = document.getElementById("tally-submit").getBoundingClientRect();
      return rect.y >= 0 && rect.bottom <= innerHeight;
    });
    const save = await page.locator("#tally-submit").boundingBox();
    assert.ok(save.y >= 0 && save.y + save.height <= 420);
    await page.locator("#tally-submit").click();
    await page.waitForFunction(() => !history.state?.workspaceSheet);
    await page.locator("#tally-add-sheet").waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("tally-book-v1")).records.filter(item => item.note === "A saved draft").length), 1);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator("#tally-tools > summary").click();
    await page.locator("#tally-settings-toggle").click();
    assert.ok(await page.locator("#tally-settings").isVisible());
    await page.locator("#tally-tools > summary").click();
    const download = page.waitForEvent("download");
    await page.locator("#tally-export").click();
    assert.match((await download).suggestedFilename(), /\.csv$/);
    await page.locator(".editorial-period summary").click();
    await page.locator("#tally-prev").click();
    const month = await page.locator("#tally-month-title").textContent();
    await page.reload({ waitUntil: "load" });
    assert.equal(await page.locator("#tally-month-title").textContent(), month);
    await page.setViewportSize({ width: 1280, height: 900 });
    await captureMail(page, "tally-desktop-dark.png");
  });

  await browserCase("expense capture preserves optional fields through refresh and saves without rebuilding twice", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await seedWorkspace(page);
    await page.goto(`${base}/tally.html`, { waitUntil: "load" });
    await page.evaluate(() => {
      const state = JSON.parse(localStorage.getItem("tally-book-v1"));
      state.people.push({ id: "friend", name: "Friend", isSelf: false });
      localStorage.setItem("tally-book-v1", JSON.stringify(state));
      window.dispatchEvent(new CustomEvent("daily-space-agent-data-updated", { detail: { domains: ["tally"] } }));
      window.keptExpenseRow = document.querySelector(".tally-record");
    });
    await page.locator("#tally-add-open").click();
    assert.equal(await page.locator("#tally-extra-options").getAttribute("open"), null);
    await page.locator("#tally-amount").fill("25");
    await page.locator("#tally-category").fill("Lunch together");
    await page.locator("#tally-extra-options > summary").click();
    await page.locator("#tally-note").fill("Keep this draft");
    await page.locator("#tally-scope").selectOption("shared");
    await page.locator("#tally-paid-by").selectOption("friend");
    await page.locator('#tally-split-people input:not([value="friend"])').uncheck();
    await page.locator("#tally-note").focus();
    await page.evaluate(() => {
      const state = JSON.parse(localStorage.getItem("tally-book-v1"));
      state.budget += 50;
      localStorage.setItem("tally-book-v1", JSON.stringify(state));
      window.dispatchEvent(new CustomEvent("daily-space-agent-data-updated", { detail: { domains: ["tally"] } }));
    });
    assert.equal(await page.evaluate(() => window.keptExpenseRow === document.querySelector(".tally-record")), true, "budget refresh must keep the unchanged record row");
    assert.equal(await page.locator("#tally-paid-by").inputValue(), "friend");
    assert.equal(await page.locator("#tally-split-people input:checked").count(), 1);
    assert.equal(await page.evaluate(() => document.activeElement.id), "tally-note");
    await page.keyboard.press("Escape");
    await page.locator("#tally-add-sheet").waitFor({ state: "hidden" });
    await page.locator("#tally-add-open").click();
    assert.equal(await page.locator("#tally-note").isVisible(), true);
    assert.equal(await page.locator("#tally-paid-by").inputValue(), "friend");
    await page.evaluate(() => {
      window.recordGroupsAdded = 0;
      new MutationObserver(changes => { for (const change of changes) for (const node of change.addedNodes) if (node.classList?.contains("tally-record-group")) window.recordGroupsAdded++; }).observe(document.getElementById("tally-record-list"), { childList: true });
    });
    await page.locator("#tally-submit").click();
    await page.locator("#tally-add-sheet").waitFor({ state: "hidden" });
    const result = await page.evaluate(() => ({ added: window.recordGroupsAdded, record: JSON.parse(localStorage.getItem("tally-book-v1")).records.find(record => record.note === "Keep this draft"), draft: window.DailySpaceView.read("tally").draft }));
    assert.equal(result.added, 1, "saving should insert the shared date group once");
    assert.equal(result.record.paidById, "friend");
    assert.deepEqual(result.record.splitAmongIds, ["friend"]);
    assert.equal(result.draft, null);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.locator("#tally-add-open").click();
    assert.equal(await page.evaluate(() => { document.getElementById("tally-add-close").click(); return document.getElementById("tally-add-sheet").hidden; }), true);
  });

  await browserCase("workspace search opens the exact completed task, old expense, reminder, card and trip", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await seedWorkspace(page);
    await page.goto(`${base}/calendar.html`, { waitUntil: "load" });
    let palette = await openWorkspaceSearch(page, "Search destination task");
    assert.equal(await palette.locator(".command-palette-item").count(), 1);
    await palette.locator("input[type=search]").press("Enter");
    await page.waitForURL(/todo-m\.html.*focus=todo/);
    await page.locator("#m-task-editor").waitFor({ state: "visible" });
    assert.equal(await page.locator("#m-task-title").inputValue(), "Search destination task");
    assert.equal(await page.locator("#m-task-date").inputValue(), "2025-02-15");
    await page.reload({ waitUntil: "load" });
    await page.locator("#m-task-editor").waitFor({ state: "visible" });
    await page.goBack();
    await page.locator("#m-task-editor").waitFor({ state: "hidden" });
    await page.waitForFunction(() => !history.state?.mobileTaskSheet);
    for (const [query, route, target, expected] of [
      ["Search destination expense", /tally\.html.*focus=expense/, "#tally-category", "Search destination expense"],
      ["Search destination reminder", /calendar\.html.*focus=reminder/, '[data-reminder-id="focus-reminder"]', "Search destination reminder"],
      ["Search destination card", /planner\.html.*focus=card/, '[data-entry-id="focus-card"] .planner-card-title', "Search destination card"],
      ["Search destination trip", /travel\.html.*focus=trip/, "#travel-side-title", "Search destination trip"],
    ]) {
      if (await page.locator("#tally-add-sheet:visible").count()) {
        await page.keyboard.press("Escape"); await page.waitForFunction(() => !history.state?.workspaceSheet);
      }
      palette = await openWorkspaceSearch(page, query);
      await palette.locator(".command-palette-item").click();
      await page.waitForURL(route);
      await page.locator(target).waitFor();
      const value = await page.locator(target).evaluate(node => node instanceof HTMLInputElement ? node.value : node.textContent);
      assert.ok(value.includes(expected), query);
      if (query.includes("expense")) assert.equal(await page.locator("#tally-date").inputValue(), "2025-02-15");
      if (query.includes("card")) assert.ok(await page.locator('[data-entry-id="focus-card"]').evaluate(node => !node.classList.contains("is-collapsed") && !!node.closest(".is-phone-active")));
    }
    await page.locator('[data-travel-view="map"]').click();
    assert.ok(await page.locator("#travel-map").isVisible());
    assert.ok(await page.locator("#travel-search-input").isVisible());
    await page.locator('[data-travel-view="itinerary"]').click();
    assert.ok(await page.locator("#travel-side-title").isVisible());
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("travel-book-v1")).activeTripId), "focus-trip");
    await page.goto(`${base}/tally.html?focus=expense&id=missing`, { waitUntil: "load" });
    await page.locator("#workspace-target-status").waitFor();
    assert.ok(!(await page.locator("#tally-add-sheet").isVisible()));
    await page.setViewportSize({ width: 320, height: 568 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  });

  await browserCase("task notes and subtasks preserve drafts, sources, calendar edits and recurrence", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await page.addInitScript(() => { const state = JSON.parse(localStorage.getItem("todo-app-v2")); state.todos[0].sourceMailId = "mail:fixture:a"; state.todos[0].sourceMailUrl = "https://mail.google.com/mail/?authuser=fixture%40example.test#all/a"; localStorage.setItem("todo-app-v2", JSON.stringify(state)); });
    await page.goto(`${base}/todo-m.html?view=tasks`, { waitUntil: "load" });
    await page.locator('#todo-list [data-id="a"] .todo-main').click();
    await page.locator('.task-detail-fields summary').click();
    await page.locator('[data-task-notes]').fill("设计评审：先整理交互问题，再确认移动端方案。");
    await page.locator('[data-subtask-add]').click();
    await page.locator('[data-subtask-text]').fill("整理移动端反馈");
    await page.locator('[data-subtask-add]').click();
    await page.locator('[data-subtask-text]').nth(1).fill("确认下一步安排");
    await page.locator('.task-subtask-check').first().click();
    await page.goBack();
    await page.locator('#m-task-editor').waitFor({ state: "hidden" });
    await page.reload(); await page.locator('#todo-list [data-id="a"] .todo-main').click();
    assert.ok((await page.locator('[data-task-notes]').inputValue()).includes("设计评审"));
    assert.equal(await page.locator('[data-subtask-text]').count(), 2);
    assert.equal(await page.locator('.task-subtask-check input').first().isChecked(), true);
    assert.ok((await page.locator('.task-source-link').getAttribute('href')).startsWith('https://mail.google.com/'));
    await page.locator('#m-task-details summary').click(); await page.locator('#m-task-repeat').selectOption('weekly');
    await page.evaluate(() => document.documentElement.dataset.theme = 'dark');
    await captureMail(page, 'task-details-390-dark.png');
    await page.locator('#m-task-save').click(); await page.locator('#m-task-editor').waitFor({ state: "hidden" });
    await page.goto(`${base}/calendar.html`, { waitUntil: "load" });
    await page.locator('#calendar-capture').click(); await page.locator('[data-calendar-kind=task]').click();
    await page.locator('#day-task-input').fill('Calendar compatibility fixture'); await page.locator('#calendar-editor-save').click();
    await page.locator('#calendar-editor-sheet').waitFor({ state: 'hidden' });
    await page.goto(`${base}/todo-m.html?view=tasks`, { waitUntil: "load" });
    await page.locator('#todo-list [data-id="a"] .todo-check').click();
    const state = await page.evaluate(() => JSON.parse(localStorage.getItem('todo-app-v2')));
    const next = state.todos.find(task => task.repeat === 'weekly' && !task.completed);
    assert.equal(next.notes, state.todos.find(task => task.id === 'a').notes); assert.equal(next.subtasks.length, 2); assert.equal(next.subtasks.every(task => !task.completed), true);
    assert.notEqual(next.subtasks[0].id, state.todos.find(task => task.id === 'a').subtasks[0].id);
  });

  await browserCase("batch selection is scoped, reschedules and categorises tasks with reversible recurrence", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await page.addInitScript(() => { const state = JSON.parse(localStorage.getItem('todo-app-v2')); state.categories = [{ id: 'work', name: '工作' }]; state.todos[0].repeat = 'weekly'; state.todos.push({ id: 'hidden-future', text: 'Future', dueDate: '2027-02-01', completed: false }); localStorage.setItem('todo-app-v2', JSON.stringify(state)); });
    await page.goto(`${base}/todo-m.html?view=tasks`, { waitUntil: 'load' });
    await openHomeTools(page); await page.locator('[data-task-filters-open]').click(); await page.locator('#task-select-mode').click(); await page.locator('#task-select-all').click();
    assert.equal(await page.locator('.task-batch-check input:checked').count(), 3);
    await page.locator('.task-batch-options summary').click(); await page.locator('.task-batch-bar select').selectOption('work');
    await page.locator('.task-batch-choices button').nth(1).click();
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('todo-app-v2')).todos.filter(task => task.categoryId === 'work').length), 3);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('todo-app-v2')).todos.find(task => task.id === 'hidden-future').categoryId), null);
    await openHomeTools(page); await page.locator('[data-task-filters-open]').click(); await page.locator('#task-select-mode').click(); await page.locator('#task-select-all').click();
    await page.evaluate(() => document.documentElement.dataset.theme = 'dark'); await captureMail(page, 'task-batch-390-dark.png');
    const bar = await page.locator('.task-batch-bar').boundingBox(); const dock = await page.locator('.bento-rail').boundingBox();
    assert.ok(bar.y + bar.height <= dock.y, 'batch bar must clear the dock');
    await page.locator('.task-batch-primary button').first().click();
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('todo-app-v2')).todos.filter(task => task.completed).length), 3);
    await page.locator('#undo-bar button').click();
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('todo-app-v2')).todos.length), 4);
    await openHomeTools(page); await page.locator('[data-task-filters-open]').click(); await page.locator('#task-select-mode').click(); await page.locator('#todo-list [data-id="b"] .todo-main').click();
    assert.equal(await page.locator('#task-select-all').evaluate(input => input.indeterminate), true);
    await page.locator('.task-batch-primary button').nth(1).click();
    assert.ok(await page.evaluate(() => { const value = new Date(); value.setDate(value.getDate()+1); const task = JSON.parse(localStorage.getItem('todo-app-v2')).todos.find(task => task.id === 'b'); return task.dueDate === `${value.getFullYear()}-${String(value.getMonth()+1).padStart(2,'0')}-${String(value.getDate()).padStart(2,'0')}`; }));
    await page.setViewportSize({ width: 320, height: 568 }); await openHomeTools(page); await page.locator('[data-task-filters-open]').click(); await page.locator('#task-select-mode').click(); await page.locator('#task-select-all').click(); await page.locator('.task-batch-options summary').click();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.locator('.task-batch-choices input').fill('2026-11-01'); await page.locator('.task-batch-choices button').first().click();
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('todo-app-v2')).todos.filter(task => task.dueDate === '2026-11-01').length), 2);
  });

  await browserCase("desktop details trap focus and Guest snooze stays local", async () => {
    const page = await pageFor(); const remote = []; page.on('request', request => { if (request.url().includes('/api/reminders/')) remote.push(request.url()); });
    await page.goto(`${base}/todo.html?view=tasks`, { waitUntil: 'load' });
    await page.locator('#todo-list [data-id="a"] .task-details-open').click();
    await trapped(page, '.task-desktop-panel');
    await page.locator('.task-desktop-panel .task-detail-fields summary').click();
    await page.locator('.task-desktop-panel [data-task-notes]').fill('A desktop note');
    await page.locator('.task-desktop-save').click(); await page.locator('.task-desktop-editor').waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('todo-app-v2')).todos.find(task => task.id === 'a').notes), 'A desktop note');
    const before = await page.evaluate(() => Date.now()); await page.evaluate(() => window.DailySpaceReminders.defer('todo', 'a', 10));
    assert.ok(await page.evaluate(before => JSON.parse(localStorage.getItem('todo-app-v2')).todos.find(task => task.id === 'a').remindAt >= before + 600000, before));
    assert.deepEqual(remote, [], 'Guest reminders must never send tasks to a server');
    await openHomeTools(page); await page.locator('#task-select-mode').click(); await page.locator('#task-select-all').click();
    assert.equal(await page.locator('#todo-list .todo-label').first().getAttribute('contenteditable'), 'false');
    await captureMail(page, 'task-batch-desktop-light.png');
    await page.locator('.task-batch-primary button').first().click();
    await page.evaluate(() => { const task = window.DailySpaceTodo.getTasks().find(task => task.id === 'a'); window.DailySpaceTodo.saveTask({ ...task, notes: 'Edited after the batch' }, task.id); });
    await page.locator('#undo-bar button').click();
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('todo-app-v2')).todos.find(task => task.id === 'a').notes), 'Edited after the batch');
  });

  await browserCase("Google background opt-in syncs changes and avoids simultaneous local alerts", async () => {
    const page = await pageFor({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await seedWorkspace(page, true);
    await page.addInitScript(() => {
      let sub = null; let localAlerts = 0;
      class TestNotification { static permission = 'default'; static async requestPermission() { this.permission = 'granted'; return 'granted'; } constructor() { localAlerts++; } }
      window.Notification = TestNotification;
      const registration = { showNotification: async () => { localAlerts++; }, pushManager: { getSubscription: async () => sub, subscribe: async () => {
        sub = { endpoint: 'https://fcm.googleapis.com/fixture-browser', toJSON: () => ({ endpoint: sub.endpoint, keys: { p256dh: 'fixture', auth: 'fixture' } }), unsubscribe: async () => { sub = null; return true; } }; return sub;
      } } };
      Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { ready: Promise.resolve(registration), addEventListener() {}, register: async () => registration } });
      window.localAlertCount = () => localAlerts;
    });
    let active = false; const schedules = []; const requests = [];
    await page.route('**/api/reminders/**', async route => {
      const request = route.request(); requests.push(request.method() + ':' + new URL(request.url()).pathname);
      let response;
      if (request.url().includes('/status')) response = { configured: true, publicKey: 'AAAA', enabled: active };
      else if (request.method() === 'DELETE') { active = false; response = { ok: true }; }
      else { active = true; schedules.push(request.postDataJSON().jobs); response = { ok: true }; }
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify(response) });
    });
    await page.goto(`${base}/todo-m.html?view=tasks`, { waitUntil: 'load' });
    await openHomeTools(page); await page.locator('.reminder-settings summary').click(); await page.locator('.reminder-settings button').click();
    await page.waitForFunction(() => document.querySelector('.reminder-settings [role=status]').textContent.includes('Background reminders on'));
    assert.ok(schedules.length > 0); assert.ok(schedules[0].some(job => job.source === 'todo:design'));
    await page.evaluate(() => window.DailySpaceReminders.tick()); assert.equal(await page.evaluate(() => window.localAlertCount()), 0);
    await page.locator('#todo-list [data-id=design] .todo-check').click();
    await page.waitForFunction(() => document.querySelector('.reminder-settings [role=status]').textContent.includes('Background reminders on'));
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('daily-space-user-sync-updated', { detail: { status: 'ok' } })));
    await page.waitForTimeout(100);
    assert.ok(!schedules.at(-1).some(job => job.source === 'todo:design'), 'completed task must leave the schedule');
    const disabled = page.waitForResponse(response => response.url().includes('/api/reminders/subscription') && response.request().method() === 'DELETE');
    await page.locator('.reminder-settings button').click();
    await disabled;
    await page.waitForFunction(() => document.querySelector('.reminder-settings [role=status]').textContent.includes('Background reminders off'));
    assert.ok(requests.some(request => request.startsWith('DELETE:')));
  });

  await browserCase("templates apply fresh checklists on a chosen date, save selections and undo creation", async () => {
    const page=await pageFor({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    await page.goto(`${base}/todo-m.html?view=tasks`,{waitUntil:'load'});
    assert.equal(await page.locator('.task-selection-head .workspace-task-shortcuts').count(),0);
    assert.equal(await page.locator('.m-add-bar .workspace-task-shortcuts button').count(),0,'Templates is secondary inside Tools');
    const newTask = page.locator('#m-add-task');
    assert.equal(await newTask.count(),1,'The floating New task action has one instance');
    await newTask.click();
    await page.locator('#m-task-editor').waitFor({state:'visible'});
    await page.locator('#m-task-close').click();
    await page.locator('#m-task-editor').waitFor({state:'hidden'});
    await page.locator('#todo-list .todo-item').first().scrollIntoViewIfNeeded();
    await page.locator('.m-add-bar #m-add-task').waitFor({state:'visible'});
    await openTemplates(page);
    await page.locator('[data-template-id=builtin-review]').click();
    assert.equal(await page.locator('[data-template-id=builtin-review]').getAttribute('aria-pressed'),'true');
    assert.equal(await page.locator('[data-template-id=builtin-focus]').getAttribute('aria-pressed'),'false');
    assert.equal(await page.locator('#workspace-tools-sheet .workspace-tool-footer button').count(),1);
    await page.locator('#workspace-tools-sheet .workspace-tool-body input[type=date]').fill('2026-12-31');
    await trapped(page,'#workspace-tools-sheet .workspace-tool-panel');
    await captureMail(page,'templates-390-light.png');
    await page.locator('#workspace-tools-sheet .workspace-tool-footer .btn-primary').click();
    const created=await page.evaluate(()=>window.DailySpaceTodo.getTasks().find(task=>task.text==='Review the week'));
    assert.equal(created.dueDate,'2026-12-31');assert.equal(created.subtasks.length,3);assert.equal(created.subtasks.every(task=>!task.completed),true);
    await page.locator('#undo-bar button').click();assert.equal(await page.evaluate(()=>window.DailySpaceTodo.getTasks().length),3);
    await page.evaluate(()=>window.DailySpaceTodo.selectDueDay(window.DailySpaceLoop.todayIso()));
    await openHomeTools(page); await page.locator('[data-task-filters-open]').click();
    await page.locator('#task-select-mode').click();await page.locator('#task-select-all').click();await page.locator('.task-batch-options summary').click();await page.locator('[data-save-template]').click();
    await page.locator('[data-template-name]').fill('Morning routine');
    await page.goBack();await page.locator('#workspace-tools-sheet').waitFor({state:'hidden'});
    await page.locator('[data-save-template]').click();assert.equal(await page.locator('[data-template-name]').inputValue(),'Morning routine');
    await page.locator('#workspace-tools-sheet .workspace-tool-footer .btn-primary').click();
    const templates=await page.evaluate(()=>JSON.parse(localStorage.getItem('task-templates-v1')).templates);assert.equal(templates.length,1);assert.equal(templates[0].items.length,3);
    await page.locator(`[data-template-id="${templates[0].id}"]`).click();await page.locator('#workspace-tools-sheet .workspace-tool-footer .btn-primary').click();
    assert.equal(await page.evaluate(()=>window.DailySpaceTodo.getTasks().length),6);
    await openTemplates(page);
    await page.locator(`[data-template-id="${templates[0].id}"]`).locator('..').locator('button').last().click();
    await page.locator('#workspace-tools-sheet').waitFor({state:'hidden'});assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('task-templates-v1')).templates.length),0);
    await page.locator('#undo-bar button').click();assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('task-templates-v1')).templates.length),1);
    await page.evaluate(()=>{window.DailySpaceUndo.offer('Private undo',()=>{window.wrongIdentityUndo=true;});window.dispatchEvent(new Event('daily-space-auth-updated'));});
    assert.equal(await page.locator('#undo-bar').isVisible(),false);assert.equal(await page.evaluate(()=>window.wrongIdentityUndo),undefined);
    await page.setViewportSize({width:320,height:568});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  });

  await browserCase("file preview merges CSV safely, re-imports once and rejects stale or malformed data", async () => {
    const page=await pageFor({viewport:{width:390,height:844},isMobile:true,hasTouch:true});const remote=[];page.on('request',request=>{if(request.url().includes('/api/user/snapshot')&&request.method()==='PUT')remote.push(request.url());});
    await page.goto(`${base}/todo-m.html?view=tasks`,{waitUntil:'load'});
    await page.evaluate(()=>window.DailySpaceWorkspaceTools.open());
    await page.locator('#workspace-import-format').selectOption('todo');
    const file={name:'tasks.csv',mimeType:'text/csv',buffer:Buffer.from('text,dueDate,dueTime,category,notes\n"A new, useful task",2026-10-14,14:00,Work,"Two lines\nwith detail"')};
    await page.locator('#workspace-import-file').setInputFiles(file);await page.locator('#workspace-import-apply:not([disabled])').waitFor();
    assert.equal(await page.evaluate(()=>window.DailySpaceTodo.getTasks().length),3);await captureMail(page,'import-preview-390-light.png');
    await page.locator('#workspace-import-apply').click();assert.equal(await page.evaluate(()=>window.DailySpaceTodo.getTasks().length),4);
    await page.locator('#workspace-import-file').setInputFiles(file);await page.locator('#workspace-import-preview').getByText(/existing kept/).waitFor();assert.equal(await page.locator('#workspace-import-apply').isDisabled(),true);
    const another={...file,buffer:Buffer.from('text,dueDate\nAnother task,2026-10-14')};await page.locator('#workspace-import-file').setInputFiles(another);await page.locator('#workspace-import-apply:not([disabled])').waitFor();
    await page.evaluate(()=>window.DailySpaceTodo.saveTask({text:'Edited while previewing',dueDate:window.DailySpaceLoop.todayIso()},'a'));
    await page.locator('#workspace-import-apply').click();assert.ok((await page.locator('#workspace-tools-sheet .workspace-tool-status').textContent()).includes('changed'));assert.equal(await page.evaluate(()=>window.DailySpaceTodo.getTasks().some(task=>task.text==='Another task')),false);
    await page.locator('#workspace-import-file').setInputFiles({...file,buffer:Buffer.from('text,dueDate\nBad date,2026-02-30')});await page.locator('#workspace-tools-sheet .workspace-tool-status').getByText(/Invalid date/).waitFor();assert.equal(await page.locator('#workspace-import-apply').isDisabled(),true);assert.deepEqual(remote,[]);
    await page.setViewportSize({width:320,height:420});const save=await page.locator('#workspace-import-apply').boundingBox();assert.ok(save.y+save.height<=420);await trapped(page,'#workspace-tools-sheet .workspace-tool-panel');
  });

  await browserCase("travel costs use saved exchange rates, persist budget and link capture back to the trip", async () => {
    const page=await pageFor({viewport:{width:390,height:844},isMobile:true,hasTouch:true});await seedWorkspace(page);
    await page.addInitScript(()=>{if(sessionStorage.getItem('trip-expense-fixture'))return;sessionStorage.setItem('trip-expense-fixture','1');const state=JSON.parse(localStorage.getItem('tally-book-v1'));const lunch=state.records.find(record=>record.id==='lunch');lunch.tripId='focus-trip';lunch.tripName='Search destination trip';lunch.date='2026-11-04';state.records.push({id:'hotel-cost',date:'2026-11-04',amount:20,currency:'USD',fxRate:7.1,category:'Hotel',scope:'personal',tripId:'focus-trip',tripName:'Search destination trip'});localStorage.setItem('tally-book-v1',JSON.stringify(state));});
    await page.goto(`${base}/travel.html?focus=trip&id=focus-trip`,{waitUntil:'load'});
    await page.locator('#travel-expenses > summary').click();assert.ok((await page.locator('#travel-expenses > summary').textContent()).includes('190.00'));
    await page.locator('.trip-expense-history > summary').click();
    await page.locator('.trip-expense-budget input').fill('200');
    await page.evaluate(() => { window.keptTripBudget = document.querySelector('.trip-expense-budget input'); window.keptTripRecord = document.querySelector('.trip-expense-records a'); window.tripBudgetY = window.keptTripBudget.getBoundingClientRect().y; });
    await page.locator('.trip-expense-budget input').dispatchEvent('change');
    assert.ok((await page.locator('#travel-expenses').textContent()).includes('10.00'));
    assert.equal(await page.locator('.trip-expense-history').evaluate(node => node.open), true);
    assert.equal(await page.evaluate(() => window.keptTripBudget === document.querySelector('.trip-expense-budget input') && document.activeElement === window.keptTripBudget), true);
    assert.equal(await page.evaluate(() => window.keptTripRecord === document.querySelector('.trip-expense-records a')), true);
    assert.ok(await page.evaluate(() => Math.abs(window.keptTripBudget.getBoundingClientRect().y - window.tripBudgetY) < 2));
    await page.locator('.trip-expense-budget input').fill('245');
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('daily-space-agent-data-updated', { detail: { domains: ['tally'] } })));
    assert.equal(await page.locator('.trip-expense-budget input').inputValue(), '245', 'ledger refresh must not replace an unfinished budget');
    await page.locator('.trip-expense-budget input').fill('200');await page.locator('.trip-expense-budget input').dispatchEvent('change');
    await page.evaluate(()=>document.documentElement.dataset.theme='dark');await captureMail(page,'travel-expenses-390-dark.png');
    await page.locator('#travel-days .travel-day-chip').nth(1).click();
    const capture=await page.locator('.trip-expense-add').boundingBox(),rail=await page.locator('.bento-rail').boundingBox();assert.ok(capture.y+capture.height<=rail.y,'trip capture must clear the dock');
    await page.locator('.trip-expense-add').click();await page.waitForURL(/tally.html/);await page.locator('#tally-add-sheet').waitFor({state:'visible'});
    assert.equal(await page.locator('#tally-trip').inputValue(),'focus-trip');assert.equal(await page.locator('#tally-date').inputValue(),'2026-11-05');
    await page.locator('#tally-amount').fill('50');await page.locator('#tally-category').fill('Transport');await captureMail(page,'trip-expense-editor-390-dark.png');await page.locator('#tally-submit').click();await page.locator('#tally-add-sheet').waitFor({state:'hidden'});
    const expense=await page.evaluate(()=>JSON.parse(localStorage.getItem('tally-book-v1')).records.find(record=>record.category==='Transport'));assert.equal(expense.tripId,'focus-trip');assert.equal(expense.tripName,'Search destination trip');
    await page.goto(`${base}/travel.html?focus=trip&id=focus-trip`,{waitUntil:'load'});await page.locator('#travel-expenses > summary').click();assert.ok((await page.locator('#travel-expenses > summary').textContent()).includes('240.00'));assert.ok((await page.locator('#travel-expenses').textContent()).includes('40.00'));
    await page.locator(".trip-expense-history summary").click();
    await page.locator(`.trip-expense-records a[href*="${expense.id}"]`).click();await page.waitForURL(/focus=expense/);await page.locator('#tally-add-sheet').waitFor({state:'visible'});assert.equal(await page.locator('#tally-trip').inputValue(),'focus-trip');
    await page.locator('#tally-trip').selectOption('');await page.locator('#tally-submit').click();assert.equal(await page.evaluate(id=>JSON.parse(localStorage.getItem('tally-book-v1')).records.find(record=>record.id===id).tripId,expense.id),null);
  });

  assert.deepEqual(errors, [], "no uncaught browser errors");
});
