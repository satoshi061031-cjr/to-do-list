const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startTestServer } = require('./test-server');

test('concurrent Dayfly servers keep distinct live loopback ports and SQLite directories', async t => {
  const servers = await Promise.all(Array.from({ length: 4 }, () => startTestServer(t)));
  assert.equal(new Set(servers.map(s => s.base)).size, servers.length);
  assert.equal(new Set(servers.map(s => s.directory)).size, servers.length);
  for (const server of servers) {
    assert.match(server.base, /^http:\/\/127\.0\.0\.1:[1-9]\d*$/);
    assert.ok(fs.existsSync(path.join(server.directory, 'test.sqlite')));
    const health = await (await fetch(server.base + '/api/health')).json();
    assert.equal(health.ok, true);
    assert.equal(health.supabaseConfigured, false);
  }
  const [first, second] = servers;
  await first.close();
  assert.equal(fs.existsSync(first.directory), false);
  assert.equal((await fetch(second.base + '/api/health')).ok, true);
});

test('SQLite failure reports child exit and the startup error before any health check', async t => {
  let directory;
  await assert.rejects(startTestServer(t, {
    prepare(database) {
      directory = path.dirname(database);
      fs.mkdirSync(database);
    },
  }), /\[listen\].*child exited.*ERR_SQLITE_ERROR/);
  assert.equal(fs.existsSync(directory), false);
});

test('startup deadline terminates the child and cleans up its temporary data', async t => {
  let directory;
  await assert.rejects(startTestServer(t, {
    timeoutMs: 1,
    prepare(database) { directory = path.dirname(database); },
  }), /timeout after 1 ms/);
  assert.equal(fs.existsSync(directory), false);
});

test('a successful HTTP status without a healthy Dayfly body cannot start a suite', async t => {
  let directory;
  t.mock.method(globalThis, 'fetch', async () => Response.json({ ok: false }));
  await assert.rejects(startTestServer(t, {
    prepare(database) { directory = path.dirname(database); },
  }), /GET http:\/\/127\.0\.0\.1:\d+\/api\/health.*Expected health.ok/);
  assert.equal(fs.existsSync(directory), false);
});
