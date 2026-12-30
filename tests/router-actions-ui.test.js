const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { fixture } = require('./groq-fixture');

test('Router binds consent to one unchanged task, in device and cloud modes', { timeout: 60000 }, async t => {
  const fx = await fixture(t, { groq: true });
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
    args: process.env.CHROMIUM_NO_SANDBOX === '1' ? ['--no-sandbox'] : [],
  });
  t.after(() => browser.close());

  for (const device of [true, false]) await t.test(device ? 'device' : 'cloud', async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    page.setDefaultTimeout(6000);
    const dialogs = [], errors = [], requests = [];
    let accept = false;
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', dialog => {
      dialogs.push(dialog.message());
      return accept ? dialog.accept() : dialog.dismiss();
    });
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== fx.base) return route.abort();
      if (url.pathname === '/api/agent') {
        requests.push(route.request().postDataJSON());
        return route.fulfill({ json: { reply: '', actions: [{ type: 'todo_delete', todoId: 'C' }] } });
      }
      return route.continue();
    });
    await page.addInitScript(local => {
      const prefix = local ? 'dayfly-device-store-v1:' : '';
      if (local) sessionStorage.setItem('dayfly-workspace-mode-v1', 'device');
      sessionStorage.setItem(prefix+'daily-space-guest-save-dismissed-v1', '1');
      localStorage.setItem(prefix+'daily-space-language-v1', 'zh');
      localStorage.setItem(prefix+'todo-app-v2', JSON.stringify({ categories: [], todos: [
        { id: 'A', text: '买牛奶', completed: true, completedAt: Date.now() },
        { id: 'B', text: '任务 买牛奶', completed: false },
        { id: 'C', text: '买菜', completed: false },
        { id: 'D', text: '还书', completed: false },
        { id: 'E', text: '还书', completed: true, completedAt: Date.now() },
      ] }));
    }, device);
    await page.goto(fx.base + '/todo-m.html?view=tasks');
    await page.tap('.home-chat-open');
    if (device) await page.getByRole('button', { name: '开启 Groq' }).waitFor();
    else await page.getByText('Groq · 待验证').waitFor();

    const tasks = () => page.evaluate(() => JSON.parse(localStorage.getItem('todo-app-v2')).todos);
    async function send(text) {
      const size = await page.evaluate(() => window.GhostlyRouter.evidence().length);
      await page.fill('.todo-agent-input', text);
      await page.tap('.todo-agent-send');
      await page.waitForFunction(n => window.GhostlyRouter.evidence().length > n && !document.querySelector('.todo-agent-send').disabled, size);
      return page.evaluate(() => window.GhostlyRouter.evidence().at(-1));
    }

    const reopened = await send('取消完成 买牛奶');
    assert.equal(reopened.route, 'local_rule');
    assert.deepEqual(reopened.calls, ['local_rule', 'write']);
    const initial = await tasks();
    assert.equal(initial.find(row => row.id === 'A').completed, false);
    for (const command of ['删除任务 买牛奶', '删除待办 还书', '删除任务 不存在']) {
      const ambiguous = await send(command);
      assert.equal(ambiguous.result, 'clarify');
      assert.deepEqual(ambiguous.calls, ['local_rule']);
      assert.match(await page.locator('.todo-agent-msg-assistant').last().innerText(), /无法确定唯一任务/);
      assert.deepEqual(await tasks(), initial);
      assert.deepEqual(dialogs, []);
    }

    assert.equal((await send('删除待办 买牛奶')).result, 'cancelled');
    assert.match(dialogs[0], /删除待办.*买牛奶/);
    assert.deepEqual(await tasks(), initial);
    accept = true;
    assert.equal((await send('删除待办 买牛奶')).result, 'applied');
    assert.equal(dialogs.length, 2);
    const remaining = initial.filter(row => row.id !== 'A');
    assert.deepEqual(await tasks(), remaining);
    assert.equal(requests.length, 0);

    // Simulate another tab renaming, replacing or editing a task while the
    // user is reading its confirmation. Every mutation must invalidate consent.
    await page.evaluate(() => {
      window.originalConfirm = window.confirm;
      window.confirm = prompt => {
        if (!prompt.includes('买菜')) throw Error('Missing title');
        const state = JSON.parse(localStorage.getItem('todo-app-v2'));
        if (window.concurrentEdit.insert) state.todos.push(window.concurrentEdit.insert);
        else Object.assign(state.todos.find(row => row.id === 'C'), window.concurrentEdit);
        localStorage.setItem('todo-app-v2', JSON.stringify(state));
        return true;
      };
    });
    for (const edit of [{ text: '买水果' }, { notes: 'changed' }, { id: 'replacement' },
      { insert: { id: 'new', text: '买菜', completed: false } }]) {
      await page.evaluate(({rows, edit}) => {
        const state = JSON.parse(localStorage.getItem('todo-app-v2'));
        state.todos = rows;
        localStorage.setItem('todo-app-v2', JSON.stringify(state));
        window.concurrentEdit = edit;
      }, { rows: remaining, edit });
      const change = await send('删除任务 买菜');
      assert.equal(change.result, 'conflict');
      assert.deepEqual(change.calls, ['local_rule']);
      const expected = edit.insert ? [...remaining, edit.insert] :
        remaining.map(row => row.id === 'C' ? { ...row, ...edit } : row);
      assert.deepEqual(await tasks(), expected);
    }
    assert.equal(requests.length, 0);

    if (!device) {
      await page.evaluate(rows => {
        window.confirm = window.originalConfirm;
        const state = JSON.parse(localStorage.getItem('todo-app-v2'));
        state.todos = rows;
        localStorage.setItem('todo-app-v2', JSON.stringify(state));
      }, remaining);
      const rejected = await send('请删除任务 还书');
      assert.equal(rejected.result, 'clarify', JSON.stringify(rejected));
      assert.equal(dialogs.length, 2);
      assert.deepEqual(await tasks(), remaining);
      const resolved = await send('请删除任务 买菜');
      assert.equal(resolved.route, 'cloud_llm');
      assert.equal(resolved.result, 'applied');
      assert.equal(requests.length, 2);
      assert.equal(dialogs.length, 3);
      assert.match(dialogs[2], /删除待办.*买菜/);
      assert.deepEqual(await tasks(), remaining.filter(row => row.id !== 'C'));
    }
    assert.deepEqual(errors, []);
    assert.equal(fx.callCount(), 0);
    await page.close();
  });
});
