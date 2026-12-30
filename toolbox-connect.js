/**
 * Toolbox: connect an AI assistant (Claude, ChatGPT, …) to dayfly over MCP.
 * The server issues a personal key that is shown once, with setup snippets.
 * The server owns the active identifier independently of workspace sync.
 * The card is one persistent element, so re-rendering the Toolbox never loses
 * a key that is still on screen.
 */
(function () {
  const t = (en, zh) => window.DailySpaceI18n?.t(en, zh) || en;
  const owner = () => (window.DailySpaceView?.owner() || 'guest').trim().toLowerCase();
  const ready = () => window.DailySpaceWorkbenchPreferences?.ready() === true;
  const usable = () => ready() && owner() !== 'guest';
  let root = null, render = () => {};

  function build() {
    const node = (tag, cls = '', text = '') => { const el = document.createElement(tag); if (cls) el.className = cls; if (text) el.textContent = text; return el; };
    const copy = (el, en, zh) => { el.dataset.connectEn = en; el.dataset.connectZh = zh; el.textContent = t(en, zh); return el; };
    const button = (en, zh, run) => { const el = copy(node('button'), en, zh); el.type = 'button'; el.addEventListener('click', run); return el; };
    root = node('details', 'toolbox-connect'); root.dataset.i18nIgnore = ''; root.dataset.connect = '';

    const summary = node('summary');
    const icon = node('span', 'toolbox-icon'); icon.setAttribute('aria-hidden', 'true');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    for (const [key, value] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) svg.setAttribute(key, value);
    const plug = document.createElementNS(svg.namespaceURI, 'path'); plug.setAttribute('d', 'M9 2v6 M15 2v6 M6 8h12v3a6 6 0 0 1-12 0z M12 17v5'); svg.append(plug); icon.append(svg);
    const title = node('span', 'toolbox-connect-title'), state = node('span', 'toolbox-connect-state');
    title.append(copy(node('strong'), 'Connect an AI assistant (MCP)', '连接 AI 助手（MCP）'), state);
    const chevron = node('span', 'toolbox-connect-chevron', '›'); chevron.setAttribute('aria-hidden', 'true');
    summary.append(icon, title, chevron);

    const body = node('div', 'toolbox-connect-body');
    const help = copy(node('p'), 'Let Claude, ChatGPT or another assistant that supports MCP work with your ghostly data.', '让 Claude、ChatGPT 或其他支持 MCP 的助手使用你的 ghostly 数据。');
    const scope = copy(node('p', 'toolbox-connect-scope'), 'The key can read and change your tasks, expenses and reminders. Keep it private; you can turn it off here at any time.', '密钥可以读取和修改你的待办、账目和提醒。请妥善保管；随时可以在这里停用。');
    const status = node('p', 'toolbox-connect-status'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
    const create = button('Create key', '生成密钥', createKey); create.dataset.connectPrimary = '';
    const revoke = button('Turn off', '停用', turnOff);
    const actions = node('div', 'toolbox-connect-actions'); const retry = button('Verify link again', '重新验证链接', check);
    actions.append(create, revoke, retry);

    const fields = [];
    function field(en, zh, copyEn, copyZh, kind = 'input') {
      const label = node('label', 'toolbox-connect-field'), control = node(kind);
      control.readOnly = true; control.spellcheck = false; control.setAttribute('autocomplete', 'off'); control.setAttribute('autocapitalize', 'off');
      if (kind === 'textarea') control.rows = 3; else control.type = 'text';
      control.addEventListener('focus', () => control.select());
      const copyButton = button('Copy', '复制', async () => {
        clearTimeout(copyButton.resetTimer);
        try { await navigator.clipboard.writeText(control.value); copyButton.textContent = t('Copied', '已复制'); }
        catch (_) { control.focus(); control.select(); copyButton.textContent = t('Select and copy', '请手动复制'); }
        copyButton.resetTimer = setTimeout(() => { copyButton.textContent = t('Copy', '复制'); }, 2500);
      });
      copyButton.dataset.connectLabelEn = copyEn; copyButton.dataset.connectLabelZh = copyZh;
      const row = node('span', kind === 'textarea' ? 'toolbox-connect-row is-stacked' : 'toolbox-connect-row'); row.append(control, copyButton);
      label.append(copy(node('span'), en, zh), row); fields.push(control);
      return { label, control };
    }
    const reveal = node('div', 'toolbox-connect-reveal'); reveal.hidden = true;
    const endpoint = field('Endpoint', '接口地址', 'Copy endpoint', '复制接口地址');
    const secret = field('Key (Authorization: Bearer) — shown only once', '密钥（Authorization: Bearer）— 只显示这一次', 'Copy key', '复制密钥');
    const claudeCode = field('Claude Code — run in a terminal', 'Claude Code — 在终端中运行', 'Copy Claude Code command', '复制 Claude Code 命令', 'textarea');
    const pathUrl = field('Claude, ChatGPT and other apps that take only a URL', '只能填写网址的 Claude、ChatGPT 等应用', 'Copy connector address', '复制连接器地址');
    const urlWarning = copy(node('p', 'toolbox-connect-warning'), 'This address contains your key: anyone who has it can read and change your data. Paste it only into your own assistant.', '这个地址包含你的密钥：任何拿到它的人都能读取和修改你的数据。只粘贴到你自己的助手里。');
    const hide = button('Hide key', '隐藏密钥', () => { clearReveal(); render(); create.focus({ preventScroll: true }); });
    reveal.append(endpoint.label, secret.label, claudeCode.label, pathUrl.label, urlWarning, hide);
    body.append(help, scope, status, actions, reveal); root.append(summary, body);

    let busy = false, notice = '', shown = null, keyId = null, loaded = false;
    let account = '', generation = 0;

    function clearReveal() {
      shown = null; reveal.hidden = true;
      for (const control of fields) control.value = '';
    }

    async function request(url, options = {}) {
      const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', redirect: 'error', ...options });
      if (!response.ok) throw new Error('Request failed');
      return response.json();
    }

    async function load() {
      if (!root.open || !usable() || busy) return;
      const seq = ++generation;
      try {
        const data = await request('/api/mcp/key');
        if (seq !== generation || account !== owner()) return;
        if (data.owner !== account) throw new Error('Account changed');
        keyId = data.keyId;
        if (shown && shown.keyId !== keyId) clearReveal();
        loaded = true; notice = '';
      } catch (_) {
        if (seq !== generation) return;
        loaded = false; notice = 'error'; clearReveal();
      }
      render();
    }

    async function change(method) {
      if (owner() === 'guest') { root.querySelector('dialog[open]')?.close(); document.querySelector('.sidebar-auth-entry')?.click(); return; }
      if (busy || !usable() || !loaded) return;
      const seq = ++generation;
      busy = true; notice = ''; clearReveal(); render();
      try {
        const options = { method };
        if (method === 'POST') {
          options.headers = { 'Content-Type': 'application/json' };
          options.body = JSON.stringify({ timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || '' });
        }
        const data = await request('/api/mcp/key', options);
        if (seq !== generation || account !== owner() || !usable()) return;
        keyId = data.keyId || null;
        if (method === 'POST') {
          if (!keyId || !data.token || !data.endpoint || !data.pathEndpoint) throw new Error('Incomplete key');
          shown = { keyId, verification: 'pending' };
          endpoint.control.value = data.endpoint; secret.control.value = data.token; pathUrl.control.value = data.pathEndpoint;
          claudeCode.control.value = `claude mcp add --transport http dayfly ${data.endpoint} --header "Authorization: Bearer ${data.token}"`;
          reveal.hidden = false;
          await check();
        }
      } catch (_) {
        if (seq === generation) { loaded = false; notice = 'error'; }
      } finally {
        if (seq === generation) { busy = false; render(); }
      }
    }

    function createKey() { return change('POST'); }
    function turnOff() { return change('DELETE'); }

    async function check() {
      const current = shown;
      if (!current || current.checking) return;
      current.checking = true; current.verification = 'pending'; render();
      const link = pathUrl.control.value;
      const options = { method: 'POST', signal: AbortSignal.timeout(12000), headers: { 'Content-Type': 'application/json' } };
      try {
        let verified;
        if (new URL(link).origin === location.origin) {
          const id = crypto.randomUUID();
          const reply = await request(link, { ...options, credentials: 'omit', referrerPolicy: 'no-referrer',
            body: JSON.stringify({ jsonrpc: '2.0', method: 'ping', id }) });
          verified = reply.jsonrpc === '2.0' && reply.id === id && reply.result && !reply.error;
        } else {
          const reply = await request('/api/mcp/key/verify', { ...options,
            body: JSON.stringify({ token: secret.control.value, pathEndpoint: link }) });
          verified = reply.verified === true;
        }
        current.verification = verified ? 'ok' : 'failed';
      } catch (_) { current.verification = 'failed'; }
      finally { current.checking = false; render(); }
    }

    function message() {
      if (!ready()) return t('Your workspace is loading…', '工作台正在加载…');
      if (owner() === 'guest') return t('Sign in with Google to connect an assistant.', '使用 Google 登录后即可连接助手。');
      if (notice === 'error') return t('Could not confirm the server state. Reopen this card to retry.', '暂时无法确认服务器状态。请收起后重新打开以重试。');
      if (!loaded) return t('Checking the server…', '正在查询服务器…');
      if (shown?.verification === 'ok') return t('Connector link verified. Copy it now.', '密钥已生效。请复制已验证的连接器地址。');
      if (shown?.verification === 'failed') return t('Key saved. The connector link could not be verified.', '密钥已保存，连接器地址验证失败。');
      if (shown) return t('Verifying the connector link…', '正在验证连接器地址…');
      return keyId ? t('A key is registered on the server.', '服务器已登记一把密钥。') : t('No key is registered.', '尚未登记密钥。');
    }

    render = function () {
      const who = usable() ? owner() : '';
      if (who !== account) {
        account = who; ++generation; clearReveal(); loaded = false; busy = false; keyId = null; notice = '';
        if (who && root.open) void load();
      }
      root.querySelectorAll('[data-connect-en]').forEach(el => { el.textContent = t(el.dataset.connectEn, el.dataset.connectZh); });
      root.querySelectorAll('[data-connect-label-en]').forEach(el => el.setAttribute('aria-label', t(el.dataset.connectLabelEn, el.dataset.connectLabelZh)));
      const member = owner() !== 'guest';
      state.textContent = !member ? t('Sign in to use', '登录后可用') : shown?.verification === 'ok' ? t('Verified', '已生效')
        : loaded && keyId ? t('Registered', '已登记') : loaded ? t('Off', '未开启') : t('Tasks, expenses and reminders', '待办、记账与日程提醒');
      create.disabled = busy || !ready() || (member && !loaded);
      create.textContent = !member ? t('Sign in', '登录') : keyId ? t('Replace key', '更换密钥') : t('Create key', '生成密钥');
      revoke.hidden = !loaded || !keyId; revoke.disabled = busy || !usable();
      retry.hidden = shown?.verification !== 'failed'; retry.disabled = busy;
      status.textContent = message();
      status.classList.toggle('is-error', notice === 'error' || shown?.verification === 'failed');
    };

    function conceal() {
      ++generation; busy = false; loaded = false; notice = '';
      clearReveal(); render();
    }
    root.addEventListener('toggle', () => { if (root.open) void load(); else conceal(); });
    window.addEventListener('pagehide', conceal);
    window.addEventListener('focus', load);
    for (const event of ['daily-space-auth-updated', 'daily-space-user-sync-updated', 'daily-space-locale-changed']) {
      window.addEventListener(event, render);
    }
  }

  window.DailySpaceAssistantConnect = {
    /** The card element, created once; Toolbox appends it wherever it renders its groups. */
    element() { if (!root) build(); render(); return root; },
  };
})();
