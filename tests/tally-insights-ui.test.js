const test = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./test-server');
const { chromium } = require('playwright-core');

const pad = value => String(value).padStart(2, '0');
const iso = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const now = new Date();
const today = iso(now);
const monthStart = offset => new Date(now.getFullYear(), now.getMonth() + offset, 1);
const day = (offset, dayOfMonth) => iso(new Date(now.getFullYear(), now.getMonth() + offset, dayOfMonth));
const monthName = (offset, options = { month: 'long', year: 'numeric' }) => monthStart(offset).toLocaleDateString('en-US', options);

/** A ledger relative to today: two subscriptions, eight categories this month, a foreign expense and a shared one. */
function ledger() {
  const records = [];
  const add = (id, date, amount, category, note = '', extra = {}) => records.push({ id, date, amount, currency: 'CNY', fxRate: 1, category, note, scope: 'personal', ...extra });
  for (const offset of [-3, -2, -1, 0]) add(`netflix${offset}`, day(offset, 1), 68, 'Streaming', 'Netflix · Premium');
  for (const offset of [-2, -1, 0]) add(`spotify${offset}`, day(offset, 1), 15, 'Music', 'Spotify');
  const thisMonth = { Rent: 4200, Groceries: 600, Dining: 300, Travel: 250, Coffee: 120, Transport: 80, Gifts: 30 };
  Object.entries(thisMonth).forEach(([category, amount]) => add(`now-${category}`, day(0, 1), amount, category));
  add('now-books', day(0, 1), 10, 'Books', 'Kindle', { currency: 'USD', fxRate: 7 });
  add('now-shared', day(0, 1), 900, 'Dining', 'Team dinner', { scope: 'shared' });
  add('last-rent', day(-1, 3), 4200, 'Rent');
  add('last-food', day(-1, 9), 500, 'Groceries');
  add('older', day(-4, 12), 300, 'Shopping');
  return { baseCurrency: 'CNY', records };
}
const THIS_MONTH_TOTAL = 68 + 15 + 4200 + 600 + 300 + 250 + 120 + 80 + 30 + 70;
const LAST_MONTH_TOTAL = 68 + 15 + 4200 + 500;

async function startServer(t) {
  const { base } = await startTestServer(t);
  return base;
}

async function launch(t) {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: process.env.CHROMIUM_NO_SANDBOX === '1' ? ['--no-sandbox'] : [] });
  t.after(() => browser.close());
  return browser;
}

async function guestPage(browser, t, options, book = ledger()) {
  const context = await browser.newContext({ serviceWorkers: 'block', ...options });
  t.after(() => context.close());
  const page = await context.newPage(), errors = [];
  page.setDefaultTimeout(6000); page.on('pageerror', error => errors.push(error.message));
  await page.route('https://**/*', route => route.abort());
  await page.addInitScript(book => {
    if (sessionStorage.getItem('insights-fixture')) return;
    sessionStorage.setItem('insights-fixture', '1'); sessionStorage.setItem('daily-space-guest-save-dismissed-v1', '1');
    localStorage.setItem('daily-space-language-v1', 'en');
    localStorage.setItem('tally-book-v1', JSON.stringify(book));
  }, book);
  return { page, errors };
}

const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem('tally-book-v1')));

test('headline totals use the same currency display as records in English and Chinese', async t => {
  const base = await startServer(t), browser = await launch(t);
  const book = { baseCurrency: 'CNY', records: [{ id: 'lunch', date: today, amount: 35.59, currency: 'CNY', category: 'Lunch' }] };
  const { page } = await guestPage(browser, t, { viewport: { width: 390, height: 844 } }, book);
  await page.goto(base + '/tally.html');
  for (const language of ['en', 'zh']) {
    if (language === 'zh') {
      await page.evaluate(() => localStorage.setItem('daily-space-language-v1', 'zh'));
      await page.reload();
    }
    await page.locator('html[lang^=' + language + '] .tally-record-amount').first().waitFor();
    for (const selector of ['#tally-today-total', '#tally-week-total', '#tally-month-total', '.tally-record-amount']) {
      assert.equal((await page.locator(selector).first().textContent()).trim(), '¥35.59');
    }
  }
});

test('phone Tally menu stays inside both margins and returns focus on Escape', async t => {
  const base = await startServer(t), browser = await launch(t);
  const { page, errors } = await guestPage(browser, t, {
    viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce'
  });
  await page.goto(base + '/tally.html');
  const trigger = page.locator('#tally-tools summary');
  const panel = page.locator('#tally-tools .workspace-menu-panel');
  for (const language of ['en', 'zh']) {
    if (language === 'zh') {
      await page.evaluate(() => localStorage.setItem('daily-space-language-v1', 'zh'));
      await page.reload();
    }
    await page.locator('html[lang^=' + language + '] body.has-mobile-dock').waitFor();
    await trigger.tap();
    await panel.waitFor();
    for (const width of [320, 360, 375, 390]) {
      await page.setViewportSize({ width, height: 640 });
      const box = await panel.boundingBox();
      assert.ok(box.x >= 12 && box.x + box.width <= width - 12, language + width + JSON.stringify(box));
      const buttons = panel.locator('button:visible');
      assert.equal(await buttons.count(), 7);
      assert.ok(await buttons.evaluateAll(nodes => nodes.every(n =>
        n.getBoundingClientRect().height >= 44 && n.scrollWidth <= n.clientWidth + 1)));
    }
    await panel.locator('button').last().focus();
    await page.keyboard.press('Escape');
    assert.ok(await trigger.evaluate(el => document.activeElement === el && !el.parentElement.open));
  }
  assert.deepEqual(errors, []);
});

test('phone totals stay above the fade and clear of the capture button across date groups', async t => {
  const base = await startServer(t), browser = await launch(t);
  const records = [18.5, 6, 62, 35, 72, 90].map((amount, index) => ({
    id: 'e' + index, date: index < 3 ? '2026-12-13' : '2026-12-12', amount, currency: 'CNY', category: 'Food', note: 'Lunch'
  }));
  const { page } = await guestPage(browser, t, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, { baseCurrency: 'CNY', budget: 1200, budgetConfigured: true, records });
  await page.clock.setFixedTime(new Date('2026-12-13T10:45:00Z'));
  await page.goto(base + '/tally.html');
  await page.locator('.tally-record-amount').nth(2).waitFor();
  for (const theme of ['light', 'dark']) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    const button = await page.locator('#tally-add-open').boundingBox();
    assert.equal(button.width, 48);
    assert.equal(button.height, 48);
    assert.equal(button.x + button.width, 374);
    assert.equal((await page.locator('#tally-daily-bars').boundingBox()).height, 56);
    const groups = await page.locator('.tally-record-group').evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().toJSON()));
    assert.equal(groups[1].top - groups[0].bottom, 24);
    assert.equal(await page.locator('.tally-record').evaluateAll(nodes => nodes.every(n => {
      const style = getComputedStyle(n);
      return style.borderTopWidth === '0px' && style.borderBottomWidth === '0px' && n.getBoundingClientRect().height >= 44;
    })), true);
    const rows = await page.locator('.tally-record-amount').evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().toJSON()));
    assert.equal(rows.length, 6);
    assert.ok(rows[2].bottom < button.y);
    const chart = await page.locator('#tally-daily-bars').boundingBox();
    const edge = chart.x + chart.width;
    const aligned = () => page.evaluate(({edge,button}) => {
      const items = document.querySelectorAll('.tally-record-amount, .tally-record-group-title span');
      let beside = 0, flush = 0;
      for (const item of items) {
        const box = item.getBoundingClientRect();
        const row = item.parentElement.getBoundingClientRect();
        if (row.bottom >= button.y - 4 && row.top <= button.y + button.height + 4) {
          if (box.right >= button.x) return false;
          beside++;
        } else {
          if (Math.abs(box.right - edge) > 1) return false;
          flush++;
        }
      }
      return beside > 0 && flush > 0;
    }, {edge,button});
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.ok(await aligned(), 'only rows beside + reserve space');
    assert.ok(rows[4].bottom < 844 - 5.25 * 16, 'the first five expense amounts clear the dock fade');
    const delta = Math.round(rows[5].y + rows[5].height / 2 - button.y - button.height / 2);
    await page.evaluate(y => window.scrollTo(0, y), delta);
    await page.waitForFunction(() => {
      const amount = [...document.querySelectorAll('.tally-record-amount')].pop().getBoundingClientRect();
      const fab = document.querySelector('#tally-add-open').getBoundingClientRect();
      return amount.bottom > fab.top && amount.top < fab.bottom && amount.right < fab.left;
    });
    assert.ok(await aligned());
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForFunction(() => {
      const amount = [...document.querySelectorAll('.tally-record-amount')].pop().getBoundingClientRect();
      return amount.bottom < document.querySelector('#tally-add-open').getBoundingClientRect().top &&
        Math.abs(amount.right - document.querySelector('#tally-daily-bars').getBoundingClientRect().right) < 1;
    });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForFunction(() => scrollY === 0);
    assert.equal(await page.locator('#tally-today-total .editorial-fraction').textContent(), '.50');
  }
});

test('weekly spending includes the opening Sunday and closing Saturday only within the local week', async t => {
  const base = await startServer(t), browser = await launch(t);
  const book = { baseCurrency: 'CNY', records: [
    { id: 'previous-saturday', date: '2026-12-05', amount: 100, currency: 'CNY' },
    { id: 'opening-sunday', date: '2026-12-06', amount: 35.59, currency: 'CNY' },
    { id: 'closing-saturday', date: '2026-12-12', amount: 10, currency: 'CNY' },
    { id: 'next-sunday', date: '2026-12-13', amount: 200, currency: 'CNY' },
  ] };
  const { page } = await guestPage(browser, t, { timezoneId: 'Asia/Kuala_Lumpur' }, book);
  await page.clock.setFixedTime(new Date('2026-12-06T00:45:00+08:00'));
  await page.goto(base + '/tally.html');
  await page.locator('.tally-record-amount').first().waitFor();
  assert.equal(await page.locator('#tally-today-total').textContent(), '¥35.59');
  assert.equal(await page.locator('#tally-week-total').textContent(), '¥45.59');
});

test('watch pairing opens in ledger settings on desktop and mobile and clears the code on disconnect', async t => {
  const base = await startServer(t), browser = await launch(t);
  for (const width of [1280, 390]) {
    const { page, errors } = await guestPage(browser, t, { viewport: { width, height: 850 } });
    await page.goto(base + '/tally.html');
    await page.locator('#tally-tools > summary').click();
    await page.locator('#tally-settings-toggle').click();
    await page.locator('#watch-pairing > summary').click();
    await page.locator('#watch-pair').click();
    await page.getByText('Sign in to your ghostly account first.').waitFor();
    await page.route('**/api/watch/pairing', route => route.fulfill({ json: route.request().method() === 'POST'
      ? { code: 'ABCDE-ABCDE', expiresAt: Date.now() + 600000 } : { ok: true } }));
    await page.locator('#watch-pair').click();
    await page.locator('#watch-status').filter({ hasText: 'ABCDE-ABCDE' }).waitFor();
    await page.locator('#watch-revoke').click();
    await page.locator('#watch-status').filter({ hasText: 'Watch access and pending codes removed.' }).waitFor();
    assert.deepEqual(errors, []);
  }
});

test('spending insights chart the personal ledger, navigate months and turn subscriptions into bills', { timeout: 90_000 }, async t => {
  const base = await startServer(t), browser = await launch(t);
  const { page, errors } = await guestPage(browser, t, { viewport: { width: 1280, height: 900 } });
  await page.goto(`${base}/tally.html`, { waitUntil: 'load' });
  const insights = page.locator('#tally-spending-insights');
  assert.equal(await insights.evaluate(el => el.open), true, 'open on desktop');
  assert.deepEqual(await page.evaluate(() => [document.getElementById('tally-spending-insights').previousElementSibling.id, document.getElementById('tally-spending-insights').nextElementSibling.id]),
    ['tally-quick-options', 'tally-planning'], 'placed just before Budgets & bills');
  assert.equal(await insights.locator(':scope > summary').textContent(), 'Trends & subscriptions · 2 possible subscriptions');

  assert.ok(await page.locator('#ledger-category-rows').isVisible());
  const categories = await page.locator('#ledger-category-rows').boundingBox();
  const firstRow = page.locator('.tally-record').first();
  assert.ok(categories.x + categories.width < (await firstRow.boundingBox()).x, 'categories belong in the left column');
  assert.equal(await firstRow.evaluate(row => getComputedStyle(row).borderBottomWidth), '0px');
  await firstRow.hover();
  await page.waitForFunction(() => {
    const row = document.querySelector('.tally-record:hover');
    return row && getComputedStyle(row).backgroundColor !== 'rgba(0, 0, 0, 0)';
  });
  assert.equal(await insights.locator('.tally-category-bars').isVisible(), false);
  assert.equal(await insights.locator('.tally-insight-total strong').isVisible(), false);
  assert.equal(await insights.locator('#tally-categories-heading').textContent(), 'Month over month');
  assert.ok(await insights.locator('.tally-insight-total span').isVisible());
  // Narrow layouts keep the detailed breakdown. Verify it reappears without reloading.
  await page.setViewportSize({ width: 900, height: 900 });
  await insights.locator('.tally-category-bars').waitFor();
  assert.equal(await page.locator('#ledger-category-rows').isVisible(), false);
  // This month by category: base currency, personal only, top six plus Other.
  assert.equal(await page.locator('#tally-categories-heading').textContent(), 'This month by category');
  assert.equal(await insights.locator('.tally-insight-total strong').textContent(), `¥${THIS_MONTH_TOTAL.toFixed(2)}`);
  const change = Math.round(Math.abs((THIS_MONTH_TOTAL - LAST_MONTH_TOTAL) / LAST_MONTH_TOTAL * 100));
  assert.equal(await insights.locator('.tally-insight-total span').textContent(), `↑ ${change}% vs ${monthName(-1, { month: 'long' })} (¥${LAST_MONTH_TOTAL.toFixed(2)})`);
  const rows = insights.locator('.tally-category-row');
  assert.deepEqual(await rows.locator('.tally-category-name').allTextContents(), ['Rent', 'Groceries', 'Dining', 'Travel', 'Coffee', 'Transport', 'Other · 4 categories']);
  assert.equal(await rows.first().locator('.tally-category-value').textContent(), `¥4200.00 · ${Math.round(4200 / THIS_MONTH_TOTAL * 100)}%`);
  assert.equal(await rows.last().getAttribute('class'), 'tally-category-row is-other');
  assert.match(await insights.locator('.tally-category-bars').getAttribute('aria-label'), new RegExp(`^Spending by category, ${monthName(0)}: Rent \\d+%, Groceries`));
  assert.equal(await rows.first().locator('.tally-category-track').getAttribute('aria-hidden'), 'true');

  // Six-month trend: every bar has visible text, the viewed month is pressed.
  const bars = insights.locator('.tally-trend-bar');
  assert.equal(await bars.count(), 6);
  assert.deepEqual(await bars.locator('.tally-trend-month').allTextContents(), [-5, -4, -3, -2, -1, 0].map(offset => monthName(offset, { month: 'short' })));
  for (const text of await bars.locator('.tally-trend-value').allTextContents()) assert.ok(text.trim(), 'value text');
  assert.equal(await bars.nth(0).locator('.tally-trend-value').textContent(), '–', 'a month without spending says so');
  assert.equal(await bars.nth(5).getAttribute('aria-pressed'), 'true');
  assert.match(await bars.nth(5).getAttribute('aria-label'), new RegExp(`^${monthName(0)} so far · ¥${THIS_MONTH_TOTAL.toFixed(2)} · 10 expenses$`));
  assert.match(await insights.locator('.tally-trend').getAttribute('aria-label'), /^Monthly personal spending, .+\. Highest: .+, ¥\d+\.\d\d\.$/);

  // Choosing a bar moves the ledger to that month; the chart window stays put.
  await bars.nth(4).click();
  assert.equal(await page.locator('#tally-month-title').textContent(), monthName(-1));
  assert.equal(await bars.nth(4).getAttribute('aria-pressed'), 'true');
  assert.equal(await bars.nth(5).getAttribute('aria-pressed'), 'false');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.month), day(-1, 1).slice(0, 7), 'focus stays on the chosen bar');
  assert.equal(await page.locator('#tally-categories-heading').textContent(), `${monthName(-1)} by category`);
  assert.equal(await page.locator('[data-record-id="last-rent"]').count(), 1);
  assert.equal(await page.locator('[data-record-id="now-Rent"]').count(), 0);
  assert.deepEqual(await bars.locator('.tally-trend-month').allTextContents(), [-5, -4, -3, -2, -1, 0].map(offset => monthName(offset, { month: 'short' })));
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.locator('#tally-month-title').textContent(), monthName(0));
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-pressed')), 'true');

  await page.setViewportSize({ width: 1280, height: 900 });
  await insights.locator('.tally-category-bars').waitFor({state: 'hidden'});
  assert.ok(await page.locator('#ledger-category-rows').isVisible());
  // "Add as bill" goes through the recurring-bill save path and records nothing yet.
  const recordsBefore = (await stored(page)).records.length;
  const netflix = insights.locator('[data-subscription-key="netflix"]');
  assert.equal(await netflix.locator('strong').textContent(), 'Netflix · ¥68.00 / month');
  await netflix.getByRole('button', { name: 'Add as bill', exact: true }).click();
  let book = await stored(page);
  assert.equal(book.records.length, recordsBefore);
  assert.deepEqual(book.recurringBills.map(bill => [bill.name, bill.amount, bill.currency, bill.category, bill.interval, bill.nextDate, bill.enabled]),
    [['Netflix', 68, 'CNY', 'Streaming', 'monthly', day(1, 1), true]]);
  assert.equal(await netflix.count(), 0);
  assert.match(await insights.locator('.tally-planning-status').textContent(), /Netflix is now a recurring bill/);
  assert.equal(await insights.locator(':scope > summary').textContent(), 'Trends & subscriptions · 1 possible subscription');
  await page.locator('#tally-planning > summary').click();
  assert.equal(await page.locator('#tally-planning [data-recurring-bill-id]').count(), 1);

  // "Not a subscription" is remembered, can be undone, and survives a reload.
  const spotify = insights.locator('[data-subscription-key="spotify"]');
  await spotify.getByRole('button', { name: 'Not a subscription', exact: true }).click();
  assert.deepEqual((await stored(page)).dismissedSubscriptions, ['spotify']);
  assert.equal(await spotify.count(), 0);
  assert.equal(await insights.locator('.tally-subscription-list').isVisible(), false);
  await page.locator('#undo-bar .undo-bar-action').click();
  assert.deepEqual((await stored(page)).dismissedSubscriptions, []);
  assert.equal(await spotify.count(), 1);
  await spotify.getByRole('button', { name: 'Not a subscription', exact: true }).click();
  await page.reload();
  assert.equal(await page.locator('[data-subscription-key="spotify"]').count(), 0);
  assert.equal(await page.locator('#tally-spending-insights > summary').textContent(), 'Trends & subscriptions');
  assert.deepEqual(errors, []);

  await t.test('quiet months show calm empty states', async () => {
    const empty = await guestPage(browser, t, { viewport: { width: 1280, height: 900 } }, { baseCurrency: 'CNY', records: [] });
    await empty.page.goto(`${base}/tally.html`, { waitUntil: 'load' });
    const panel = empty.page.locator('#tally-spending-insights');
    assert.equal(await panel.locator('.tally-category-bars').isVisible(), false);
    assert.equal(await panel.locator('.tally-insight-total').isVisible(), false);
    const messages = await panel.locator('.tally-insight-empty').evaluateAll(nodes => nodes.filter(node => !node.hidden).map(node => node.textContent));
    assert.equal(await empty.page.locator('#ledger-category-empty').innerText(), 'No expenses this month.');
    assert.equal(messages.length, 1, 'no second empty category summary');
    assert.match(messages[0], new RegExp(`^No personal expenses in ${monthName(-5, { month: 'long' })}.+${monthName(0)}\\.$`));
    assert.equal(await panel.locator('.tally-trend').isVisible(), false);
    assert.equal(await panel.locator('#tally-subscriptions-heading').isVisible(), false);
    assert.deepEqual(empty.errors, []);
  });

  await t.test('on a 320px phone the panel starts closed, fits and keeps 44px targets', async () => {
    const phone = await guestPage(browser, t, { viewport: { width: 320, height: 700 }, isMobile: true, hasTouch: true });
    await phone.page.goto(`${base}/tally.html`, { waitUntil: 'load' });
    for (const width of [320, 360, 381, 390]) {
      await phone.page.setViewportSize({ width, height: width === 320 ? 568 : 700 });
      const period = await phone.page.locator('.editorial-period summary').boundingBox();
      const personal = await phone.page.locator('#tally-view-switch button').first().boundingBox();
      assert.ok(personal.y >= period.y + period.height || personal.x >= period.x + period.width,
        'Month and Personal must not overlap at ' + width + 'px');
      const views = await phone.page.locator('#tally-layout-switch').boundingBox();
      const fab = await phone.page.locator('#tally-add-open').boundingBox();
      assert.ok(views.y + views.height <= fab.y || views.x + views.width <= fab.x,
        'Layout switch clears expense action at ' + width + 'px');
    }
    await phone.page.setViewportSize({ width: 320, height: 700 });
    const panel = phone.page.locator('#tally-spending-insights');
    assert.equal(await panel.evaluate(el => el.open), false);
    await panel.locator(':scope > summary').click();
    await panel.locator('.tally-trend').waitFor();
    const sizes = await panel.locator('.tally-trend-bar').evaluateAll(nodes => nodes.map(node => { const box = node.getBoundingClientRect(); return [box.width, box.height]; }));
    for (const [width, height] of sizes) assert.ok(width >= 44 && height >= 44, `${width}×${height}`);
    for (const button of await panel.locator('.tally-subscription button').all()) { const box = await button.boundingBox(); assert.ok(box.height >= 44); }
    assert.ok(await phone.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no horizontal scroll');
    const outside = await panel.evaluate(root => {
      const inside = (inner, outer) => inner.left >= outer.left - 1 && inner.right <= outer.right + 1;
      const bars = [...root.querySelectorAll('.tally-trend-bar')].flatMap(bar => [...bar.querySelectorAll('.tally-trend-value, .tally-trend-month')].filter(label => !inside(label.getBoundingClientRect(), bar.getBoundingClientRect())));
      const list = root.querySelector('.tally-category-bars').getBoundingClientRect();
      return bars.length + [...root.querySelectorAll('.tally-category-value')].filter(value => !inside(value.getBoundingClientRect(), list)).length;
    });
    assert.equal(outside, 0, 'labels fit their columns');
    await phone.page.reload();
    assert.equal(await phone.page.locator('#tally-spending-insights').evaluate(el => el.open), true, 'the open choice lasts for the session');
    assert.deepEqual(phone.errors, []);
  });
});

/** Minimal JPEG reader for the frame size of the photo the page uploads. */
function jpegSize(buffer) {
  for (let offset = 2; offset + 9 < buffer.length;) {
    if (buffer[offset] !== 0xff) return null;
    const marker = buffer[offset + 1];
    if (marker >= 0xc0 && marker <= 0xc3) return { height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) };
    offset += 2 + buffer.readUInt16BE(offset + 2);
  }
  return null;
}

test('receipt scanning fills the expense form for signed-in people and never saves on its own', { timeout: 90_000 }, async t => {
  const base = await startServer(t), browser = await launch(t);
  const user = { provider: 'Google', email: 'alice@example.com', label: 'Alice', userId: 'alice@example.com' };
  const cloudBook = { baseCurrency: 'CNY', records: [{ id: 'existing', date: day(0, 1), amount: 20, currency: 'CNY', fxRate: 1, category: 'Coffee', note: '', scope: 'personal' }] };

  async function accountPage({ signedIn = true, receiptScan = true, receipt } = {}) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    t.after(() => context.close());
    const page = await context.newPage(), errors = [], scans = [];
    page.setDefaultTimeout(8000); page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(({ user, signedIn, book }) => {
      if (sessionStorage.getItem('receipt-fixture')) return;
      sessionStorage.setItem('receipt-fixture', '1'); sessionStorage.setItem('daily-space-guest-save-dismissed-v1', '1');
      localStorage.setItem('daily-space-language-v1', 'en');
      if (signedIn) localStorage.setItem('daily-space-auth-v1', JSON.stringify(user));
      else localStorage.setItem('tally-book-v1', JSON.stringify(book));
    }, { user, signedIn, book: cloudBook });
    await page.route('https://**/*', route => route.abort());
    let cloud = { payload: { 'tally-book-v1': JSON.stringify(cloudBook) }, revision: 1, updatedAt: '2026-01-01T00:00:00.000Z' };
    await page.route('**/api/**', route => {
      const request = route.request(), pathname = new URL(request.url()).pathname;
      const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      if (pathname === '/api/agent/status') return json({ ok: true, configured: true, connection: 'unverified', modelVerified: false, receiptScan });
      if (pathname === '/api/auth/me') return json({ user: signedIn ? user : null });
      if (pathname === '/api/user/snapshot') {
        if (request.method() === 'PUT') cloud = { payload: request.postDataJSON().payload, revision: cloud.revision + 1, updatedAt: new Date().toISOString() };
        return json({ ok: true, userId: user.userId, ...cloud });
      }
      if (pathname === '/api/fx/rate') return json({ ok: true, rate: 7.1 });
      if (pathname === '/api/tally/receipt') { scans.push(request.postDataJSON()); const next = receipt(); return json(next.body, next.status || 200); }
      return json({ notifications: [], tasks: [], workspaces: [], accounts: [] });
    });
    await page.goto(`${base}/tally.html`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.DailySpaceTallyCore.readState().records.length === 1 && document.documentElement.dataset.workspaceReady !== 'false');
    return { page, errors, scans };
  }
  const openSheet = async page => { await page.locator('#tally-add-open').click(); await page.locator('#tally-add-sheet').waitFor({ state: 'visible' }); };
  const choosePhoto = page => page.evaluate(async () => {
    const canvas = document.createElement('canvas'); canvas.width = 2400; canvas.height = 1200;
    const context = canvas.getContext('2d'); context.fillStyle = 'white'; context.fillRect(0, 0, 2400, 1200); context.fillStyle = 'black'; context.fillRect(200, 200, 800, 80);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    const transfer = new DataTransfer(); transfer.items.add(new File([blob], 'receipt.png', { type: 'image/png' }));
    const input = document.getElementById('tally-receipt-file'); input.files = transfer.files; input.dispatchEvent(new Event('change', { bubbles: true }));
  });

  await t.test('hidden for guests and when the server cannot read receipts', async () => {
    for (const options of [{ signedIn: false }, { receiptScan: false }]) {
      const { page, errors } = await accountPage(options);
      await openSheet(page);
      assert.equal(await page.locator('#tally-receipt-scan').isVisible(), false, JSON.stringify(options));
      assert.deepEqual(errors, []);
    }
  });

  await t.test('a scan pre-fills amount, currency, date, category and note, then the person saves', async () => {
    const yesterday = day(0, 1); // a date in this month that the form would not default to (unless today is the 1st)
    const { page, errors, scans } = await accountPage({ receipt: () => ({ body: { ok: true, receipt: { amount: 23.5, currency: 'USD', date: yesterday, merchant: 'Blue Bottle', category: 'Coffee', note: 'Latte' } } }) });
    await openSheet(page);
    const scan = page.locator('#tally-receipt-scan');
    assert.equal(await scan.textContent(), 'Scan receipt');
    assert.equal(await page.locator('#tally-receipt-file').getAttribute('accept'), 'image/*');
    assert.equal(await page.locator('#tally-receipt-file').getAttribute('capture'), 'environment');
    await choosePhoto(page);
    await page.waitForFunction(() => /^Filled /.test(document.getElementById('tally-receipt-status').textContent));
    assert.equal(await page.locator('#tally-receipt-status').textContent(), 'Filled amount, currency, date, category and note from the receipt. Check them before saving.');
    await page.waitForFunction(() => document.getElementById('tally-fx-rate').value === '7.1');
    assert.deepEqual(await page.evaluate(() => ['tally-amount', 'tally-record-currency', 'tally-date', 'tally-category', 'tally-note'].map(id => document.getElementById(id).value)),
      ['23.5', 'USD', yesterday, 'Coffee', 'Blue Bottle · Latte']);
    assert.equal(await page.locator('#tally-extra-options').evaluate(el => el.open), true, 'More options shows the note and currency');
    assert.equal(scans.length, 1);
    assert.deepEqual([scans[0].lang, scans[0].today], ['en', today]);
    assert.match(scans[0].image, /^data:image\/jpeg;base64,/);
    assert.deepEqual(jpegSize(Buffer.from(scans[0].image.split(',')[1], 'base64')), { width: 1600, height: 800 }, 'downscaled to 1600px on the long side');
    assert.equal(await page.evaluate(() => window.DailySpaceTallyCore.readState().records.length), 1, 'scanning never saves');
    assert.equal(await page.locator('#tally-add-sheet').isVisible(), true);
    await page.locator('#tally-submit').click();
    await page.locator('#tally-add-sheet').waitFor({ state: 'hidden' });
    const saved = await page.evaluate(() => window.DailySpaceTallyCore.readState().records.find(record => record.id !== 'existing'));
    assert.deepEqual([saved.amount, saved.currency, saved.fxRate, saved.date, saved.category, saved.note], [23.5, 'USD', 7.1, yesterday, 'Coffee', 'Blue Bottle · Latte']);
    await page.locator('[data-record-id="existing"]').click();
    await page.locator('#tally-add-sheet').waitFor({ state: 'visible' });
    assert.equal(await scan.isVisible(), false, 'editing an existing expense offers no scan');
    assert.deepEqual(errors, []);
  });

  await t.test('errors keep the form usable, and an unavailable reader hides the button next time', async () => {
    const replies = [{ status: 422, body: { error: 'No receipt details were found in this photo.', code: 'RECEIPT_UNREADABLE' } }, { status: 503, body: { error: 'off', code: 'RECEIPT_SCAN_UNAVAILABLE' } }];
    const { page, errors } = await accountPage({ receipt: () => replies.shift() });
    await openSheet(page);
    await page.locator('#tally-amount').fill('12');
    await choosePhoto(page);
    await page.waitForFunction(() => document.getElementById('tally-receipt-status').classList.contains('is-error'));
    assert.equal(await page.locator('#tally-receipt-status').textContent(), 'No receipt details were found in this photo. Enter the expense yourself.');
    assert.equal(await page.locator('#tally-amount').inputValue(), '12');
    assert.equal(await page.locator('#tally-receipt-scan').getAttribute('aria-disabled'), 'false');
    await choosePhoto(page);
    await page.waitForFunction(() => /not available/.test(document.getElementById('tally-receipt-status').textContent));
    await page.locator('#tally-category').fill('Snacks');
    await page.locator('#tally-submit').click();
    await page.locator('#tally-add-sheet').waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => window.DailySpaceTallyCore.readState().records.filter(record => record.category === 'Snacks' && record.amount === 12).length), 1);
    await openSheet(page);
    assert.equal(await page.locator('#tally-receipt-scan').isVisible(), false);
    assert.equal(await page.locator('#tally-receipt-status').textContent(), '', 'a new expense starts without old scan messages');
    assert.deepEqual(errors, []);
  });
});

test('Pure Paper previews converted spending without writing a filter into calendar or ledger state', async t => {
  const base = await startServer(t), browser = await launch(t);
  const { page, errors } = await guestPage(browser, t, { viewport: { width: 1440, height: 900 } }, {
    baseCurrency: 'CNY', records: [
      { id: 'foreign', date: '2024-02-01', amount: 9, currency: 'USD', fxRate: 7, tripId: 'a' },
      { id: 'otherTrip', date: '2024-02-01', amount: 41, currency: 'CNY', tripId: 'b' },
      { id: 'last', date: '2024-02-29', amount: 8, currency: 'CNY', tripId: 'a' },
      { id: 'shared', date: '2024-02-01', amount: 3, currency: 'CNY', tripId: 'a', scope: 'shared' }
    ]
  });
  await page.addInitScript(() => sessionStorage.setItem('daily-space-view:guest:tally', JSON.stringify({ year: 2024, month: 2, day: '2024-02-27' })));
  await page.goto(base + '/tally.html?tripFilter=a');
  const chart = page.locator('#tally-daily-chart'), total = page.locator('#tally-today-total');
  const rows = page.locator('.tally-record'), clear = page.locator('#tally-show-all');
  const before = await stored(page);
  assert.ok(await page.locator('#tally-spending-insights .tally-category-bars').isVisible(), 'trip totals never replace the whole personal breakdown');
  assert.equal(await page.locator('#tally-spending-insights .tally-category-track:visible').count(), 0, 'only the left ledger has progress bars');
  assert.equal(await page.locator('#tally-categories-heading').textContent(), 'Personal spending · February 2024');
  assert.equal(await chart.getAttribute('aria-valuemax'), '29');
  assert.equal(await page.locator('#tally-chart-total').textContent(), '¥71.00');
  const box = await chart.boundingBox();
  await page.mouse.move(box.x + 6, box.y + 24);
  assert.equal(await total.textContent(), '¥63.00');
  assert.equal(await rows.count(), 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 3, box.y + 24, { steps: 8 });
  await page.mouse.up();
  assert.equal(await rows.getAttribute('data-record-id'), 'last');
  await chart.press('Home');
  await chart.press('Enter');
  assert.equal(await rows.getAttribute('data-record-id'), 'foreign');
  await chart.press('ArrowRight');
  await chart.press('Space');
  assert.equal(await rows.count(), 0);
  assert.match(await page.locator('#tally-empty').textContent(), /on this day/);
  await chart.press('Escape');
  assert.equal(await rows.count(), 2);
  assert.equal(await clear.isVisible(), false);
  assert.deepEqual(await stored(page), before);
  await chart.press('Home');
  await chart.press('Enter');
  await page.locator('[data-tally-layout="month"]').click();
  assert.equal(await chart.isVisible(), false);
  assert.equal(await page.locator('[data-tally-day="2024-02-27"]').getAttribute('aria-pressed'), 'true');
  await page.locator('[data-tally-layout="list"]').click();
  assert.equal(await rows.count(), 2);
  await chart.press('Home');
  await chart.press('Enter');
  await page.locator('[data-tally-view="shared"]').click();
  assert.equal(await clear.isVisible(), false);
  assert.equal(await page.locator('#tally-chart-total').textContent(), '¥3.00');
  await chart.press('Home');
  await chart.press('Enter');
  await page.locator('#tally-next').click();
  assert.equal(await clear.isVisible(), false);
  assert.equal(await chart.getAttribute('aria-valuemax'), '31');
  assert.deepEqual(errors, []);
});

test('Pure Paper chart owns the horizontal gesture on phones and clears the active day at account change', async t => {
  const base = await startServer(t), browser = await launch(t);
  const { page, errors } = await guestPage(browser, t, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  await page.goto(base + '/tally.html');
  const chart = page.locator('#tally-daily-chart'), clear = page.locator('#tally-show-all');
  assert.equal(await chart.evaluate(el => el.getAnimations({ subtree: true }).length), 0);
  const box = await chart.boundingBox(), session = await page.context().newCDPSession(page);
  const touch = (type, x) => session.send('Input.dispatchTouchEvent', { type, touchPoints: x ? [{ x, y: box.y + 32 }] : [] });
  await touch('touchStart', box.x + 255);
  await touch('touchMove', box.x + 125);
  await touch('touchMove', box.x + 5);
  await touch('touchEnd');
  await clear.waitFor();
  assert.equal(await chart.getAttribute('aria-valuenow'), '1');
  assert.equal(await page.locator('#tally-today-total').textContent(), '¥' + THIS_MONTH_TOTAL.toFixed(2));
  assert.match(page.url(), /tally\.html$/);
  // The very first tap after a fast chart drag must open the form.
  await page.locator('#tally-add-open').tap();
  await page.locator('#tally-add-sheet').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#tally-date').inputValue(), day(0, 1));
  await page.locator('#tally-add-close').tap();
  await page.locator('#tally-add-sheet').waitFor({ state: 'hidden' });
  await clear.tap();
  await clear.waitFor({ state: 'hidden' });
  assert.equal(await clear.isVisible(), false);
  await chart.press('Home');
  await chart.press('Enter');
  await page.evaluate(() => {
    localStorage.setItem('daily-space-auth-v1', JSON.stringify({ email: 'next@example.com', provider: 'Google', label: 'Next' }));
    localStorage.setItem('tally-book-v1', JSON.stringify({ baseCurrency: 'CNY', records: [] }));
    window.dispatchEvent(new CustomEvent('daily-space-auth-updated'));
  });
  assert.equal(await clear.isVisible(), false);
  assert.equal(await page.locator('#tally-chart-total').textContent(), '¥0.00');
  assert.equal(await page.locator('#tally-today-total').textContent(), '¥0.00');
  assert.deepEqual(errors, []);
});

test('a vertical swipe starting on the daily chart scrolls the ledger without selecting a day', async t => {
  const base = await startServer(t), browser = await launch(t);
  const { page, errors } = await guestPage(browser, t, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await page.goto(base + '/tally.html');
  const chart = page.locator('#tally-daily-chart'), box = await chart.boundingBox();
  const session = await page.context().newCDPSession(page);
  const initialDay = await chart.getAttribute('aria-valuenow');
  const touch = (type, dy) => session.send('Input.dispatchTouchEvent', {
    type, touchPoints: dy == null ? [] : [{ x: box.x + 90, y: box.y + 54 + dy }],
  });
  await touch('touchStart', 0);
  await touch('touchMove', -48);
  await touch('touchMove', -118);
  await touch('touchEnd');
  await page.waitForFunction(() => window.scrollY > 0);
  assert.equal(await chart.getAttribute('aria-valuenow'), initialDay);
  assert.equal(await page.locator('#tally-show-all').isVisible(), false);
  assert.match(page.url(), /tally\.html$/);
  assert.deepEqual(errors, []);
});

test('Pure Paper actions keep native menus, segment focus, exact totals and reversible saves on desktop and phone', async t => {
  const base = await startServer(t), browser = await launch(t);
  for (const width of [1440, 390]) {
    const phone = width === 390;
    const { page, errors } = await guestPage(browser, t, {
      viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone,
    }, { baseCurrency: 'CNY', budget: 200, records: [{ id: 'seed', date: today, amount: 10, category: 'Tea' }] });
    await page.goto(base + '/tally.html');
    const press = selector => phone ? page.locator(selector).tap() : page.locator(selector).click();
    // Observe effects when created, without sampling a specific frame on slow CI.
    await page.evaluate(() => {
      const animate = Element.prototype.animate;
      window.paperEffects = [];
      Element.prototype.animate = function (keyframes, options) {
        const result = animate.call(this, keyframes, options);
        if ((this.matches('.paper-menu-flight') && keyframes[0].transform) || options?.pseudoElement) {
          window.paperEffects.push([options.pseudoElement || 'menu', options.duration + (options.delay || 0), this.inert]);
        }
        return result;
      };
      const observer = new MutationObserver(events => {
        for (const event of events) for (const child of event.addedNodes) {
          if (child.classList?.contains('paper-counter')) window.counterSeen = child.getAttribute('aria-hidden');
        }
      });
      observer.observe(document.querySelector('#tally-today-total'), { childList: true });
    });
    const menu = page.locator('#tally-tools summary');
    await press('#tally-tools summary');
    await page.locator('#tally-export').focus();
    await page.keyboard.press('Escape');
    assert.equal(await menu.evaluate(el => document.activeElement === el && !el.parentElement.open), true);
    await page.waitForFunction(() => window.paperEffects.length >= 2);
    assert.deepEqual(await page.evaluate(() => window.paperEffects.slice(0, 2)),
      [['menu', phone ? 360 : 240, true], ['menu', phone ? 300 : 200, true]]);
    // A rapid reversal leaves one native menu, and changing the OS preference
    // cancels the decorative layer without cancelling the open control.
    await page.evaluate(async () => {
      const details = document.querySelector('#tally-tools');
      for (const open of [true, false, true]) { details.open = open; await Promise.resolve(); }
    });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.locator('.paper-menu-flight').waitFor({ state: 'detached' });
    assert.equal(await page.locator('#tally-export').isVisible(), true);
    await page.keyboard.press('Escape');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.locator('[data-tally-view="shared"]').press('Enter');
    await page.waitForFunction(() => window.paperEffects.some(([name]) => name === '::after'));
    assert.equal(await page.locator('[data-tally-view="shared"]').evaluate(el =>
      el === document.activeElement && el.getAttribute('aria-pressed') === 'true'), true);
    await press('[data-tally-view="personal"]');
    await press('[data-tally-layout="month"]');
    assert.equal(await page.locator('#tally-today-total').textContent(), '');
    await press('[data-tally-layout="list"]');
    await press('#tally-add-open');
    await page.fill('#tally-amount', '7.25');
    await page.fill('#tally-category', 'Fruit');
    await press('#tally-submit');
    await page.locator('#tally-add-sheet').waitFor({ state: 'hidden' });
    const undo = page.locator('#undo-bar button');
    await undo.waitFor();
    assert.equal(await page.evaluate(() => window.counterSeen), 'true');
    assert.equal(await page.locator('#tally-today-total').textContent(), '¥17.25');
    assert.equal(await page.locator('#tally-chart-total').textContent(), '¥17.25');
    assert.equal(await page.locator('#tally-chart-progress').getAttribute('value'), '9');
    // A fractional translate can report 43.999996px mid-flight for a 44px
    // button. Check the actual hit area now and its final geometry at rest.
    assert.ok(await undo.evaluate(el => el.offsetHeight >= 44 && el.offsetWidth >= 44));
    await undo.evaluate(el => Promise.all(el.parentElement.getAnimations().map(animation => animation.finished)));
    const box = await undo.boundingBox();
    assert.ok(box.y < 160 && box.height >= 44 && box.width >= 44 && box.x >= 0 && box.x + box.width <= width, JSON.stringify(box));
    assert.equal((await stored(page)).records.length, 2);
    await press('#undo-bar button');
    assert.deepEqual((await stored(page)).records.map(r => r.id), ['seed']);
    assert.equal(await page.locator('#tally-today-total').textContent(), '¥10.00');
    assert.ok(await page.locator('#undo-bar.undo-notice').evaluate(el => {
      const style = getComputedStyle(el);
      return style.paddingLeft === style.paddingRight;
    }));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.locator('.paper-counter, .paper-menu-flight').first().waitFor({ state: 'detached' });
    await page.evaluate(() => { window.paperEffects = []; window.counterSeen = null; });
    await press('#tally-tools summary');
    await press('#tally-tools summary');
    await press('[data-tally-view="shared"]');
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.deepEqual(await page.evaluate(() => [window.paperEffects, window.counterSeen]), [[], null]);
    assert.equal(await page.locator('#tally-chart-total').textContent(), '¥0.00');
    assert.deepEqual(errors, []);
  }
});

test('Pure Paper quick-entry undo checks the current record, workspace and storage before changing anything', async t => {
  const base = await startServer(t), browser = await launch(t);
  const { page, errors } = await guestPage(browser, t, { viewport: { width: 1440, height: 900 } }, { baseCurrency: 'CNY', records: [] });
  await page.goto(base + '/tally.html');
  await page.click('#tally-quick-options summary');
  async function save(amount) {
    await page.fill('#tally-quick-amount', amount);
    await page.fill('#tally-quick-category', 'Books');
    await page.click('.tally-quick-submit');
    await page.locator('#undo-bar button').waitFor();
  }
  await save('12');
  await page.evaluate(() => {
    const book = JSON.parse(localStorage.getItem('tally-book-v1'));
    book.records.unshift({ ...book.records[0], id: 'elsewhere', amount: 9 });
    localStorage.setItem('tally-book-v1', JSON.stringify(book));
  });
  await page.click('#undo-bar button');
  assert.deepEqual((await stored(page)).records.map(r => r.id), ['elsewhere']);
  await save('17');
  await page.evaluate(() => {
    const book = JSON.parse(localStorage.getItem('tally-book-v1'));
    book.records[0].note = 'changed in another tab';
    localStorage.setItem('tally-book-v1', JSON.stringify(book));
  });
  const changed = await stored(page);
  await page.click('#undo-bar button');
  assert.deepEqual(await stored(page), changed);
  assert.match(await page.locator('#undo-bar').textContent(), /changed/i);
  await save('19');
  const saved = await stored(page);
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'tally-book-v1') throw new DOMException('Full', 'QuotaExceededError');
      return original.call(this, key, value);
    };
    try { document.querySelector('#undo-bar button').click(); }
    finally { Storage.prototype.setItem = original; }
  });
  assert.deepEqual(await stored(page), saved);
  assert.match(await page.locator('#undo-bar').textContent(), /Could not undo/);
  await save('24');
  const locked = await stored(page);
  await page.evaluate(() => { document.documentElement.dataset.workspaceLocked = 'true'; document.querySelector('#undo-bar button').click(); });
  assert.deepEqual(await stored(page), locked);
  await page.evaluate(() => { delete document.documentElement.dataset.workspaceLocked; });
  await save('25');
  await page.evaluate(() => {
    localStorage.setItem('daily-space-auth-v1', JSON.stringify({ email: 'other@example.com', provider: 'Google' }));
    localStorage.setItem('tally-book-v1', JSON.stringify({ baseCurrency: 'CNY', records: [] }));
    window.dispatchEvent(new CustomEvent('daily-space-auth-updated'));
  });
  assert.equal(await page.locator('.paper-counter,.paper-menu-flight,.undo-bar:not([hidden])').count(), 0);
  assert.deepEqual((await stored(page)).records, []);
  assert.deepEqual(errors, []);
});
