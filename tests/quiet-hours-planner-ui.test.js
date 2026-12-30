const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { setup } = require('./day-plan-fixture');

test('Pure Paper board keeps moves local to the selected workspace', { timeout: 60000 }, async t => {
  const fx = await setup();
  t.after(fx.close);
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
    args: process.env.CHROMIUM_NO_SANDBOX === '1' ? ['--no-sandbox'] : [] });
  t.after(() => browser.close());
  const errors = [];
  async function load(phone) {
    const page = await browser.newPage({ viewport: { width: phone ? 390 : 1440, height: 844 }, hasTouch: phone,
      isMobile: phone, colorScheme: 'light', serviceWorkers: 'block', reducedMotion: phone ? 'reduce' : 'no-preference' });
    page.setDefaultTimeout(5000);
    page.on('pageerror', e => errors.push(e.message));
    await page.route('https://**/*', route => route.abort());
    await page.addInitScript(() => {
      if (sessionStorage.getItem('board-seeded')) return;
      sessionStorage.setItem('board-seeded', '1');
      sessionStorage.setItem('daily-space-guest-save-dismissed-v1', '1');
      localStorage.setItem('daily-space-language-v1', 'en');
      const columns = ['planned', 'progress', 'done', 'hold'].map(id => ({ id, status: id, systemKey: id, title: id }));
      const entries = ['alpha', 'beta', 'gamma'].map(id => ({ id, columnId: 'planned', title: id,
        note: 'Draft', completed: false, expanded: false, tags: ['art'] }));
      localStorage.setItem('planner-app-v1', JSON.stringify({ version: 2, selectedPlannerId: 'demo',
        planners: [{ id: 'demo', name: 'Exhibition' }], boards: { demo: { columns, entries } } }));
    });
    await page.goto(fx.base + '/planner.html?view=board');
    await page.locator('[data-entry-id=alpha] .planner-card-grip').waitFor();
    await page.waitForFunction(() => window.DailySpaceWorkbenchPreferences.ready());
    return page;
  }
  const saved = page => page.evaluate(() => JSON.parse(localStorage.getItem('planner-app-v1')).boards.demo.entries);
  const point = async locator => {
    const box = await locator.boundingBox();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  await t.test('command bar aligns on desktop and phone disclosure keeps board actions local', async () => {
    const page = await load(false);
    const toolbar = page.locator('.project-command-bar');
    const geometry = () => toolbar.locator('.workspace-modes, #planner-workspace-list > li, #toggle-new-planner, .planner-search input')
      .evaluateAll(nodes => nodes.map(node => { const { top, height } = node.getBoundingClientRect(); return [top, height]; }));
    const checkBar = async () => {
      const controls = await geometry();
      assert.deepEqual(controls, Array.from({ length: 4 }, () => [controls[0][0], 36]));
      assert.equal(await page.locator('.planner-column-head').first().evaluate(el => getComputedStyle(el).borderBottomWidth), '0px');
      const surfaces = await toolbar.locator('.workspace-modes, .planner-sidebar-row, #toggle-new-planner, .planner-search input')
        .evaluateAll(async nodes => {
          // Resizing out of phone mode starts the new-board button's color transition.
          await Promise.all(nodes.flatMap(el => el.getAnimations().map(animation => animation.finished)));
          return nodes.map(el => [getComputedStyle(el).borderWidth, getComputedStyle(el).backgroundColor]);
        });
      assert.deepEqual(surfaces, Array.from({ length: 4 }, () => ['0px', 'rgb(243, 241, 236)']));
    };
    const checkCard = async () => {
      const card = page.locator('[data-entry-id=alpha]');
      assert.deepEqual(await card.evaluate(el => {
        const css = getComputedStyle(el);
        return [css.borderWidth, css.borderRadius, css.backgroundColor];
      }), ['0px', '12px', 'rgb(243, 241, 236)']);
    };
    await checkBar();
    await checkCard();
    await page.setViewportSize({ width: 390, height: 844 });
    const picker = page.locator('#planner-board-toggle');
    await picker.waitFor();
    assert.equal(await picker.locator('#planner-month-title').textContent(), 'Exhibition');
    assert.equal(await page.locator('.planner-heading-row [data-project-mode]').count(), 2);
    assert.equal(await page.locator('.planner-heading-row h1').textContent(), 'PROJECTS');
    assert.equal(await picker.locator('.planner-progress').isVisible(), false);
    await checkCard();
    const chip = page.locator('.planner-status-chip[aria-pressed=true]');
    assert.deepEqual(await chip.evaluate(el => [getComputedStyle(el).backgroundColor, getComputedStyle(el).fontWeight]), ['rgba(0, 0, 0, 0)', '600']);
    const add = page.locator('.planner-add-card:visible');
    const fab = await add.boundingBox();
    const dock = await page.locator('.bento-rail').boundingBox();
    assert.ok(fab.width === fab.height && fab.width === 48 && fab.y + fab.height < dock.y);
    await page.locator('#toggle-new-planner').click();
    await page.locator('#new-planner-name').fill('Winter');
    await page.locator('#save-planner').click();
    assert.equal(await picker.locator('#planner-month-title').textContent(), 'Winter');
    await picker.press('Enter');
    assert.equal(await picker.locator('.planner-progress').isVisible(), false);
    await page.locator('[aria-label="Planner Exhibition"]').press('Enter');
    assert.equal(await page.locator('.planner-board-picker').evaluate(el => el.open), false);
    assert.equal(await picker.locator('#planner-month-title').textContent(), 'Exhibition');
    await picker.click();
    assert.equal(await picker.locator('.planner-progress').isVisible(), true);
    page.once('dialog', dialog => dialog.accept());
    await page.locator('[aria-label="Delete planner Winter"]').press('Enter');
    assert.equal(await page.locator('#planner-workspace-list li').count(), 1);
    assert.deepEqual((await saved(page)).map(e => e.id), ['alpha', 'beta', 'gamma']);
    await page.locator('[data-project-mode=team]').click();
    assert.equal(await picker.isVisible(), false);
    assert.equal(await add.count(), 0);
    await page.locator('#planner-tools > summary').click();
    assert.equal(await page.locator('#planner-search').isVisible(), false);
    await page.keyboard.press('Escape');
    await page.locator('[data-project-mode=personal]').click();
    assert.equal(await picker.locator('#planner-month-title').textContent(), 'Exhibition');
    await page.setViewportSize({ width: 320, height: 740 });
    const preview = await page.locator('.planner-card-preview').last().boundingBox();
    assert.ok(preview.x + preview.width < (await add.boundingBox()).x);
    await page.setViewportSize({ width: 1440, height: 844 });
    await page.locator('.project-command-bar .workspace-modes').waitFor();
    await checkBar();
    await page.close();
  });
  await t.test('desktop drag reorders, cancels, and commits completion through the usual move action', async () => {
    const page = await load(false);
    const grip = page.locator('[data-entry-id=alpha] .planner-card-grip');
    const drag = async target => {
      await grip.hover();
      await page.mouse.down();
      await page.mouse.move(target.x, target.y, { steps: 5 });
      await page.locator('.planner-paper').waitFor();
    };
    const last = await point(page.locator('[data-entry-id=gamma]'));
    await drag({ x: last.x, y: last.y + 50 });
    await page.mouse.up();
    assert.deepEqual((await saved(page)).map(e => e.id), ['beta', 'gamma', 'alpha']);
    await page.reload();
    await grip.waitFor();
    assert.equal(await page.locator('.planner-cards .planner-card').last().getAttribute('data-entry-id'), 'alpha');
    await grip.press('Alt+ArrowUp');
    assert.deepEqual((await saved(page)).map(e => e.id), ['beta', 'alpha', 'gamma']);
    const done = await point(page.locator('.planner-column[data-column-id=done]'));
    await drag(done);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    assert.equal(await page.locator('.planner-paper, .is-drag-slot, .is-drop-target').count(), 0);
    assert.deepEqual((await saved(page)).map(e => e.columnId), ['planned', 'planned', 'planned']);
    await drag(done);
    await page.mouse.up();
    const moved = (await saved(page)).find(e => e.id === 'alpha');
    assert.equal(moved.columnId, 'done');
    assert.equal(moved.completed, true);
    assert.equal(moved.expanded, false);
    await grip.press('Enter');
    assert.equal(await page.locator('.planner-card-move:focus').count(), 1);
  });
  await t.test('phone grip targets status chips with reduced motion and no accidental expansion', async () => {
    const page = await load(true);
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, point) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [point] : [] });
    const grip = page.locator('[data-entry-id=alpha] .planner-card-grip');
    const chip = page.locator('.planner-status-chip[data-column-id=progress]');
    await touch('touchStart', await point(grip));
    await touch('touchMove', await point(chip));
    await page.locator('.planner-paper').waitFor();
    assert.ok(await page.locator('.planner-paper').evaluate(el => !el.style.transform.includes('rotate')));
    await touch('touchEnd');
    await page.locator('.planner-column[data-column-id=progress] .planner-card.is-collapsed').waitFor();
    assert.equal((await saved(page)).find(e => e.id === 'alpha').columnId, 'progress');
    assert.equal(await chip.getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('.planner-paper').count(), 0);
  });
  assert.deepEqual(errors, []);
});
