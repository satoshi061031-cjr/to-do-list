const { once } = require('node:events');
const { fork } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const host = '127.0.0.1';

// Pass a test context for automatic teardown, or call close() from a standalone fixture.
// Each child gets a dedicated SQLite directory and only the explicit fixture credentials.
async function startTestServer(t, { env = {}, localMcp = false, prepare, timeoutMs = 10_000 } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dayfly-test-'));
  const database = path.join(directory, 'test.sqlite');
  let child, closed, closing;
  function close() {
    return closing ??= (async () => {
      if (child?.pid && child.exitCode === null && child.signalCode === null) {
        const force = setTimeout(() => child.kill('SIGKILL'), 3500);
        try {
          child.kill('SIGTERM');
          await closed;
        } finally { clearTimeout(force); }
      }
      fs.rmSync(directory, { recursive: true, force: true });
    })();
  }

  let stage = 'prepare', diagnostics = '';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`timeout after ${timeoutMs} ms`)), timeoutMs);
  try {
    prepare?.(database);
    stage = 'listen';
    child = fork(require.resolve('./test-server-child'), localMcp ? ['--local-mcp'] : [], {
      cwd: path.resolve(__dirname, '..'),
      execArgv: ['--experimental-sqlite', '--disable-warning=ExperimentalWarning'],
      env: { ...env, PORT: '0', DAYFLY_BIND_HOST: host, DAILY_SPACE_DB_PATH: database, DAYFLY_SKIP_DOTENV: '1' },
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    });
    // Drain stderr, but only surface error codes, never credentials or request bodies.
    child.stderr.on('data', chunk => { diagnostics = (diagnostics + chunk).slice(-4096); });
    closed = new Promise(resolve => child.once('close', (code, signal) => {
      controller.abort(new Error(`child exited (code=${code}, signal=${signal})`));
      resolve();
    }));
    child.on('error', error => controller.abort(error));
    const { signal } = controller;
    const [{ address, port, error }] = await once(child, 'message', { signal });
    if (error) throw new Error(error);
    if (address !== host || !Number.isInteger(port) || port <= 0 || port > 65535) throw new Error('Invalid listening address');
    const base = `http://${host}:${port}`;
    stage = `GET ${base}/api/health`;
    const response = await fetch(base + '/api/health', { signal, redirect: 'error' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const ready = (await response.json()).ok === true;
    if (!ready) throw new Error('Expected health.ok === true');
    signal.throwIfAborted();
    t?.after(close);
    return { base, directory, ready, output: `${stage} returned HTTP ${response.status}`, close };
  } catch (error) {
    const reason = controller.signal.reason || error;
    await close();
    const code = diagnostics.match(/\bcode: ['"]([A-Z0-9_]+)['"]/)?.[1] || reason.cause?.code;
    throw new Error(`Dayfly test server [${stage}]: ${reason.message}${code ? ' ' + code : ''}`, { cause: error });
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { startTestServer };
