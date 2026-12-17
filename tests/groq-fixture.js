const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { once } = require("node:events");
const { spawn } = require("node:child_process");


const ownerHeader = "x-dayfly-workspace-owner";
// Child process only. Run the real HTTP routes without reading any local .env,
// and replace all outbound fetch calls before the first server module loads.
function runServer() {
  const fs = require("node:fs");
  const exists = fs.existsSync;
  fs.existsSync = file => file !== require("node:path").resolve(".env") && exists(file);
  const http = require("node:http");
  const createServer = http.createServer;
  http.createServer = (...args) => {
    const server = createServer(...args);
    server.once("error", error => process.send({ error: error.code }));
    server.once("listening", () => process.send({ port: server.address().port }));
    return server;
  };
  global.fetch = async (url, options) => {
    const authorization = options.headers.Authorization;
    fs.appendFileSync(process.env.TEST_CALLS, "1");
    if (url === "https://api.groq.com/openai/v1/chat/completions" && authorization === "Bearer sk-fixture-groq") {
      const payload = JSON.parse(JSON.parse(options.body).messages[1].content);
      fs.writeFileSync(process.env.TEST_CALLS + '.prompt', JSON.stringify(payload));
      const {message, today} = payload;
      if (message.includes("unavailable") || message.includes("88 元")) return Response.json({}, {status:503});
      if (message.includes("wait here")) {
        const resume = require("node:events").once(process, "message");
        process.send("pending");
        await resume;
      }
      const actions = message.includes("remove") ? [{type:"todo_delete", matchText:"secret"}]
        : [{type:"tally_add_expense", amount:message.includes("116") ? 999 : 35,
          category:"餐饮", currency:"CNY", date:today}];
      const content = JSON.stringify({reply:'已为您记账。', actions});
      return Response.json({choices:[{message:{content}}]});
    }
    throw Error("Unexpected test provider");
  };
  require("./server/index.js");
}

async function fixture(t, { groq = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dayfly-agent-"));
  const file = path.join(dir, "settings.sqlite"), calls = path.join(dir, "calls");
  fs.writeFileSync(calls, "");
  const secret = crypto.randomBytes(32).toString("hex");
  const server = spawn(process.execPath, ["--experimental-sqlite", "--disable-warning=ExperimentalWarning",
    "-e", "(" + runServer.toString() + ")()"], {
    cwd: path.resolve(__dirname, ".."), stdio: ["ignore", "pipe", "pipe", "ipc"],
    env: { ...(groq ? { GROQ_API_KEY:"sk-fixture-groq" } : {}), PORT: "0", DAYFLY_BIND_HOST: "127.0.0.1", TEST_CALLS: calls, DAILY_SPACE_DB_PATH: file,
      APP_SESSION_SECRET: secret },
  });
  let logs = "";
  for (const stream of [server.stdout, server.stderr]) stream.on("data", chunk => { logs += chunk; });
  t.after(async () => {
    if (server.exitCode === null && server.signalCode === null) {
      const closed = once(server, "close");
      server.kill();
      await closed;
    }
    fs.rmSync(dir, { recursive: true, force: true });
    assert.doesNotMatch(logs, /sk-fixture-|v1:[\w-]{38,}/);
  });
  const [{ port, error }] = await once(server, "message", { signal: AbortSignal.timeout(10_000) });
  assert.ok(port, "Loopback test server did not start: " + error);
  const base = "http://127.0.0.1:" + port;
  function cookie(owner) {
    const json = JSON.stringify({ userId: owner, email: owner, provider: "Google" });
    const key = crypto.createHash("sha256").update(secret).digest("hex");
    const mac = crypto.createHmac("sha256", key).update(json).digest("base64url");
    return "daily_space_session=" + Buffer.from(json).toString("base64url") + "." + mac;
  }
  async function request(owner, method, route, body, overrides = {}, expected = 200) {
    const headers = { cookie: cookie(owner), origin: base, [ownerHeader]: owner,
      "content-type": "application/json", ...overrides };
    for (const name in headers) if (headers[name] === null) delete headers[name];
    const response = await fetch(base + route, { method, headers, body: JSON.stringify(body), redirect: "error" });
    const text = await response.text();
    assert.doesNotMatch(text + JSON.stringify([...response.headers]), /sk-fixture-|v1:[\w-]{38,}/);
    assert.equal(response.status, expected, method + " " + route + " returned " + response.status);
    assert.equal(response.headers.get("cache-control"), "no-store");
    return JSON.parse(text);
  }
  return {
    base, cookie, request,
    resume: () => server.send("resume"),
    lastGroqPrompt: () => JSON.parse(fs.readFileSync(calls + '.prompt','utf8')),
    callCount: () => fs.statSync(calls).size,
  };
}

module.exports = { fixture };
