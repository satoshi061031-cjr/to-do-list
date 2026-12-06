// Real local server and two separate credentials for phone and MCP. No production configuration.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const net = require('node:net');
const { spawn } = require('node:child_process');
async function setup() {
  const probe = net.createServer();
  await new Promise((resolve, reject) => probe.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const base = 'http://127.0.0.1:' + port;
  const secret = crypto.randomBytes(32).toString('hex'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'day-plan-'));
  const owner = 'preview@example.test', user = { userId: owner, email: owner, provider: 'Google', label: 'Dayfly Demo' };
  function cookieFor(account) {
    const json = JSON.stringify(account);
    const signature = crypto.createHmac('sha256', crypto.createHash('sha256').update(secret).digest('hex')).update(json).digest('base64url');
    return 'daily_space_session=' + Buffer.from(json).toString('base64url') + '.' + signature;
  }
  const cookie = cookieFor(user);
  const server = spawn(process.execPath, ['--experimental-sqlite', '--disable-warning=ExperimentalWarning', 'server/index.js'], {
    cwd: path.join(__dirname, '..'), env: { PATH: process.env.PATH, PORT: String(port), DAYFLY_BIND_HOST: '127.0.0.1',
      DAILY_SPACE_DB_PATH: path.join(dir, 'test.sqlite'), APP_SESSION_SECRET: secret, SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '', MCP_PUBLIC_URL: base }, stdio: 'ignore',
  });
  async function close() {
    if (server.exitCode === null && server.signalCode === null) await new Promise(resolve => { server.once('exit', resolve); server.kill(); });
    fs.rmSync(dir, { recursive: true, force: true });
  }
  let ready = false;
  try {
    for (let n = 0; n < 80; n++) {
      try { if ((await fetch(base + '/api/health')).ok) { ready = true; break; } } catch (_) {}
      await new Promise(r => setTimeout(r, 100));
    }
    if (!ready) throw Error('Local test server unavailable');
    async function api(route, body, method = body ? 'POST' : 'GET') {
      const res = await fetch(base + route, { method, headers: { cookie, origin: base, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
      const data = await res.json(); if (!res.ok) throw Error(JSON.stringify(data)); return data;
    }
    // Pick a zone where the demo starts in the morning, even on an overnight CI runner.
    let offset = 8 - new Date().getUTCHours();
    if (offset < -12) offset += 24;
    const actualZone = offset === 0 ? 'UTC' : 'Etc/GMT' + (offset > 0 ? '-' : '+') + Math.abs(offset);
    const issued = await api('/api/mcp/key', { timeZone: actualZone });
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: actualZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    await api('/api/user/snapshot', { baseRevision: 0, payload: { 'todo-app-v2': JSON.stringify({ categories: [], todos: [
      { id: 'report', text: '写报告', notes: '整理本周进展', completed: false, dueDate: date, createdAt: Date.now() }
    ] }), 'calendar-app-v1': JSON.stringify({ reminders: [{ id: 'meeting', text: '项目例会', date, startTime: '13:00', endTime: '14:00', linkedTodoId: 'meeting-task' }] }) } }, 'PUT');
    async function call(name, args) {
      const res = await fetch(base + '/api/mcp', { method: 'POST', headers: { authorization: 'Bearer ' + issued.token, 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
      const data = await res.json();
      if (data.result?.isError || !data.result?.structuredContent) throw Error(data.result?.content?.[0]?.text || 'MCP call failed');
      return data.result.structuredContent;
    }
    return { base, owner, user, cookie, cookieFor, zone: actualZone, date, call, api, close, token: issued.token };
  } catch (error) { await close(); throw error; }
}
module.exports = { setup };
