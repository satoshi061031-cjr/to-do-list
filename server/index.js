const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const crypto = require("node:crypto");
const tls = require("node:tls");
const Receipts = require("./mcp-receipts");
const DayPlan = require("./day-plan");
const TravelPlan = require("./travel-plan");
const PUBLIC_ASSETS = new Set(require("./public-assets"));
const { createAgentLimiter } = require("./agent-limiter");
const agentLimiter = createAgentLimiter();
const {
  consumeOauthState,
  createOauthState,
  getDb,
  getMailAccountById,
  listMailAccounts,
  removeMailAccount,
  removeMailAccountByProviderEmail,
  exportMailAccounts,
  importMailAccounts,
  setMailAccountsChangeListener,
  removeAllMailAccountsForUser,
  upsertMailAccount,
} = require("./db");
const { isAgentConfigured, runTodoAgent } = require("./agent");
const { runGlobalAgent, builtInGroq } = require("./global-agent");
const { searchTravelPlaces, travelPlacesStatus } = require("./travel-places");
const { getTravelCollabStore } = require("./travel-collab-store");
const { summarizeInboxMessages } = require("./mail-digest");
const { decodePayload } = require("./snapshot-values");
const { parseMailBookings } = require("./mail-booking");
const {
  GOOGLE_WORKSPACE_SCOPES,
  OUTLOOK_WORKSPACE_SCOPES,
  shouldForceWorkspaceConsent,
  googleEventToWorkspace,
  graphEventToWorkspace,
  buildGoogleEventBody,
  buildGraphEventBody,
} = require("./workspace-oauth");
const {
  getDefaultStore: getUserSnapshotStore,
  isSupabaseSnapshotStoreConfigured,
} = require("./user-snapshot-store");
const {
  acceptWorkspaceInvite,
  createWorkspace,
  createWorkspaceInvite,
  deleteWorkspace,
  getInviteByToken,
  leaveWorkspace,
  listPendingInvitesForWorkspace,
  listWorkspaceMembers,
  listWorkspacesForUser,
  removeWorkspaceMember,
  revokeWorkspaceInvite,
  updateMemberRole,
} = require("./workspace-store");
const {
  addColumn,
  addTask,
  createBoard,
  deleteBoard,
  deleteColumn,
  deleteTask,
  ensureDefaultBoardForWorkspace,
  getBoard,
  listAssignedTasksForUser,
  listBoardsForWorkspace,
  listWorkspaceTaskSummary,
  updateColumn,
  updateTask,
} = require("./board-store");
const {
  countUnreadNotifications,
  ensureNotificationTables,
  listNotificationsForUser,
  markAllNotificationsRead,
  markNotificationRead,
} = require("./notification-store");

const ROOT_DIR = path.resolve(__dirname, "..");
const PORT = Number(process.env.PORT || 3000);
const SESSION_COOKIE_NAME = "daily_space_session";

if (process.env.DAYFLY_SKIP_DOTENV !== "1") loadEnv();
getDb();
// Mailboxes survive a wiped SQLite file through a Supabase copy (when configured).
const mailBackup = require("./mail-account-backup").createMailAccountBackup({ exportRows: exportMailAccounts, importRows: importMailAccounts });
setMailAccountsChangeListener(mailBackup.scheduleSave);
const staticAssets = require("./static-assets").createStaticAssets({ rootDir: ROOT_DIR, publicAssets: PUBLIC_ASSETS, contentType });
const quickAdd = require("./quick-add").createQuickAdd({ getSecret: getSessionSecret, getSnapshotStore: getUserSnapshotStore });
const watchSpending = require("./watch-spending").createWatchSpending(getDb(), getUserSnapshotStore, Date.now,
  require("./watch-push").createAppleSender());
const receiptScanner = require("./receipt-scan").createReceiptScanner();
const attachments = require("./attachments").createAttachments({ getSnapshotStore: getUserSnapshotStore });
const { createMcp, serverOrigins } = require("./mcp");
const ProjectMcp = require("./project-mcp");
const bridge = require('./ghostly-bridge').createBridge(getDb(), {
  store: require('./bridge-store').configuredStore(),
});
const mcp = createMcp({
  bridgeBusy: async (owner,board,card)=>(await bridge.run("phone",owner,"planboard",{board})).cards.some(
    row=>row.card===card && ["running","queued","cancelling","unknown","review","accepted"].includes(row.state)),
  getSecret: getSessionSecret, getSnapshotStore: getUserSnapshotStore });
const mcpPublicUrl = () => process.env.MCP_PUBLIC_URL || process.env.MAIL_OAUTH_BASE_URL || process.env.RENDER_EXTERNAL_URL || "";
const mcpOrigins = request => serverOrigins(request, mcpPublicUrl());
const bridgeCleanup = setInterval(async () => {
  try { await bridge.expire(); } catch { console.error('Bridge cleanup unavailable.'); }
}, 60000);
bridgeCleanup.unref();
// Background reminders also survive a wiped SQLite file through a Supabase copy (when configured).
let reminderBackup = null;
const reminderStore = require("./reminder-store").createReminderStore(getDb(), { onChange: owner => reminderBackup?.scheduleSave(owner) });
reminderBackup = require("./reminder-backup").createReminderBackup({ store: reminderStore });
// Nothing reminder-related runs before the copy is back: a browser told "not subscribed" drops its push key.
const remindersReady = reminderBackup.restoreAll().catch(() => 0);
const runReminderTick = () => remindersReady.then(() => reminderStore.tick());
const reminderTimer = setInterval(() => runReminderTick().catch(() => console.error("Reminder scheduler failed.")), 15000);
reminderTimer.unref();
runReminderTick().catch(() => console.error("Reminder scheduler failed."));
// On a host that sleeps when idle, the scheduler above only runs while the server is awake.
require("./keep-awake").createKeepAwake({ enabled: reminderStore.configured }).start();
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.once(signal, () => { reminderBackup.flush().finally(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); });
}

/** Constant-time check of the wake-up secret an external scheduler sends. */
function validTickSecret(header) {
  const secret = String(process.env.REMINDER_TICK_SECRET || "");
  const match = /^Bearer\s+(\S+)$/i.exec(String(header || "").trim());
  if (secret.length < 16 || !match) return false;
  const given = crypto.createHash("sha256").update(match[1]).digest();
  const expected = crypto.createHash("sha256").update(secret).digest();
  return crypto.timingSafeEqual(given, expected);
}

const server = http.createServer((request, response) => {
  handleRequest(request, response).catch((error) => {
    sendError(response, error);
  });
});

server.listen(PORT, process.env.DAYFLY_BIND_HOST || undefined, () => {
  console.log(`ghostly server running at http://localhost:${server.address().port}`);
});
module.exports = server;

async function handleRequest(request, response) {
  const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
  if (url.pathname.startsWith("/api/") || /^\/mcp(?:\/|$)/.test(url.pathname)) {
    await handleApi(request, response, url);
    return;
  }
  await serveStatic(request, response, url);
}

async function handleApi(request, response, url) {
  const method = request.method || "GET";
  const session = readSessionFromRequest(request);
  if (url.pathname.startsWith('/api/bridge/')) {
    return bridge.handle(request, response, url.pathname, session, {readJson, sendJson, origins: mcpOrigins,getUserSnapshotStore});
  }
  const expectedOwner = request.headers["x-dayfly-workspace-owner"];
  if (expectedOwner && !["GET", "HEAD", "OPTIONS"].includes(method) &&
      expectedOwner !== String(session?.userId || "").trim().toLowerCase()) {
    sendJson(response, { error: "Account changed. Reopen the workspace." }, session ? 409 : 401);
    return;
  }
  if (session?.userId && (url.pathname.startsWith("/api/mail/") || url.pathname.startsWith("/api/calendar/"))) {
    await mailBackup.ensureRestored(String(session.userId).trim().toLowerCase());
  }
  if (url.pathname.startsWith("/api/reminders/")) {
    // Wake-up call from an external scheduler (see README): keeps a sleeping free-plan server firing on time.
    if (method === "POST" && url.pathname === "/api/reminders/tick") {
      if (!validTickSecret(request.headers.authorization)) throw Object.assign(new Error("Invalid reminder tick secret."), { statusCode: 401 });
      const result = await runReminderTick();
      sendJson(response, { ok: true, configured: reminderStore.configured, sent: result?.sent || 0 }); return;
    }
    await remindersReady;
    if (method !== "GET") {
      const origin = request.headers.origin;
      const forwardedProtocol = String(request.headers["x-forwarded-proto"] || "").split(",")[0].trim();
      const expectedOrigin = `${forwardedProtocol === "https" || request.socket.encrypted ? "https" : "http"}://${request.headers.host}`;
      if (origin && origin !== expectedOrigin) throw Object.assign(new Error("Cross-origin reminder request denied."), { statusCode: 403 });
      if (request.headers["sec-fetch-site"] === "cross-site") throw Object.assign(new Error("Cross-site reminder request denied."), { statusCode: 403 });
    }
    if (method === "GET" && url.pathname === "/api/reminders/status") {
      sendJson(response, reminderStore.status(session?.userId, url.searchParams.get("endpoint"))); return;
    }
    if (method === "POST" && url.pathname === "/api/reminders/action") {
      const body = await readJson(request);
      sendJson(response, { ok: true, dueAt: reminderStore.defer(body?.jobId, body?.token, body?.action) }); return;
    }
    enforceUserSession(session);
    if (!isGoogleAccountProvider(session.provider)) throw Object.assign(new Error("Background reminders require Google sign-in."), { statusCode: 403, code: "GOOGLE_SESSION_REQUIRED" });
    const body = await readJson(request);
    if (method === "POST" && url.pathname === "/api/reminders/subscription") {
      reminderStore.subscribe(session.userId, body?.subscription); reminderStore.sync(session.userId, body?.jobs); sendJson(response, { ok: true }); return;
    }
    if (method === "DELETE" && url.pathname === "/api/reminders/subscription") {
      reminderStore.unsubscribe(session.userId, body?.endpoint); sendJson(response, { ok: true }); return;
    }
    if (method === "PUT" && url.pathname === "/api/reminders/schedule") {
      sendJson(response, { ok: true, count: reminderStore.sync(session.userId, body?.jobs) }); return;
    }
    throw Object.assign(new Error("Reminder route not found."), { statusCode: 404 });
  }

  if (url.pathname === "/api/watch/pairing" && (method === "POST" || method === "DELETE")) {
    enforceUserSession(session);
    if (request.headers.origin !== mcpOrigins(request).hostOrigin || request.headers["sec-fetch-site"] === "cross-site") {
      throw Object.assign(new Error("Same-origin request required."), { statusCode: 403 });
    }
    if (method === "DELETE") {
      watchSpending.revoke(session.userId);
      sendJson(response, { ok: true });
    } else sendJson(response, watchSpending.issue(session.userId));
    return;
  }
  if (method === "POST" && url.pathname === "/api/watch/redeem") {
    const body = await readJson(request, 512);
    sendJson(response, watchSpending.redeem(body?.code, request.socket.remoteAddress));
    return;
  }
  if (method === "GET" && url.pathname === "/api/watch/today") {
    const controller = new AbortController();
    response.once("close", () => controller.abort());
    const value = await watchSpending.read(request.headers.authorization, url.searchParams.get("timeZone"),
      request.headers["x-dayfly-watch-since"], controller.signal);
    if (controller.signal.aborted) return;
    response.setHeader("X-Dayfly-Watch-Tag", watchSpending.changeTag(value));
    sendJson(response, value);
    return;
  }
  if (url.pathname === "/api/watch/widget-push" && (method === "PUT" || method === "DELETE")) {
    const body = method === "PUT" ? await readJson(request, 1024) : null;
    watchSpending.configurePush(request.headers.authorization, method === "DELETE" ? null : body?.deviceToken ?? "");
    sendJson(response, { ok: true });
    return;
  }

  // Quick add: an expense sent from outside the app (e.g. an iOS Shortcut) with a personal key.
  if (url.pathname === "/api/tally/quick-add") {
    if (method !== "POST") throw Object.assign(new Error("Use POST."), { statusCode: 405 });
    const body = await readJson(request, 10_000);
    sendJson(response, await quickAdd.addExpense({ authorization: request.headers.authorization, body, ip: request.socket.remoteAddress }));
    return;
  }
  // Creating a key needs the signed-in browser session and a same-origin request.
  if (method === "POST" && url.pathname === "/api/tally/quick-add/key") {
    enforceUserSession(session);
    const origin = request.headers.origin;
    const forwardedProtocol = String(request.headers["x-forwarded-proto"] || "").split(",")[0].trim();
    const expectedOrigin = `${forwardedProtocol === "https" || request.socket.encrypted ? "https" : "http"}://${request.headers.host}`;
    if ((origin && origin !== expectedOrigin) || request.headers["sec-fetch-site"] === "cross-site") {
      throw Object.assign(new Error("Cross-origin request denied."), { statusCode: 403 });
    }
    const body = await readJson(request, 2_000);
    const issued = quickAdd.issueKey(session.userId, body?.timeZone);
    sendJson(response, { ok: true, keyId: issued.keyId, token: issued.token, endpoint: `${expectedOrigin}/api/tally/quick-add` });
    return;
  }
  // Receipt scanning reads one photo for the signed-in person's expense form; nothing is saved here.
  if (url.pathname === "/api/tally/receipt") {
    if (method !== "POST") throw Object.assign(new Error("Use POST."), { statusCode: 405 });
    enforceUserSession(session);
    const origin = request.headers.origin;
    const forwardedProtocol = String(request.headers["x-forwarded-proto"] || "").split(",")[0].trim();
    const expectedOrigin = `${forwardedProtocol === "https" || request.socket.encrypted ? "https" : "http"}://${request.headers.host}`;
    if ((origin && origin !== expectedOrigin) || request.headers["sec-fetch-site"] === "cross-site") {
      throw Object.assign(new Error("Cross-origin request denied."), { statusCode: 403 });
    }
    receiptScanner.admit({ userId: session.userId, contentLength: request.headers["content-length"] });
    const body = await readJson(request, receiptScanner.MAX_BODY_BYTES);
    sendJson(response, await receiptScanner.scan({ userId: session.userId, body }));
    return;
  }

  // MCP: an assistant (Claude, ChatGPT, …) reads and changes tasks, expenses and reminders with a personal key.
  const project = /^\/(?:api\/)?mcp\/p\/([\w.:-]{1,128})(?:\/(key|card))?\/?$/.exec(url.pathname);
  if (project) {
    const [,boardId,resource]=project;
    const origins=mcpOrigins(request);
    if (!resource) return mcp.handleHttp(request,response,{boardId,allowedOrigins:origins.allowed});
    enforceGoogleSession(session);
    if (expectedOwner!==session.userId || request.headers.authorization ||
        (method!=="GET" && request.headers.origin!==origins.hostOrigin) ||
        (request.headers.origin && request.headers.origin!==origins.hostOrigin) ||
        request.headers["sec-fetch-site"]==="cross-site") {
      return sendJson(response,{error:"Project owner required."},403);
    }
    const readView=url.searchParams.get("view");
    const op=resource==="card" ? (method==="POST"?"card":null)
      : ({GET:["summary","review"].includes(readView)?readView:"get",POST:"reset",DELETE:"revoke"})[method];
    if (!op) return sendJson(response,{error:"Invalid method."},405);
    const input=method==="GET"?{}:await readJson(request,24000);
    if (!input || Array.isArray(input) || typeof input!=="object") return sendJson(response,{error:"Invalid project operation."},400);
    response.setHeader("Cache-Control","no-store");
    return sendJson(response,await mcp.project.manage(session.userId,boardId,op,input));
  }

  if (url.pathname === "/api/mcp/key" || url.pathname === "/api/mcp/key/verify") {
    enforceUserSession(session);
    const origins = mcpOrigins(request);
    if ((request.headers.origin && request.headers.origin !== origins.hostOrigin) || request.headers["sec-fetch-site"] === "cross-site") {
      throw Object.assign(new Error("Cross-origin request denied."), { statusCode: 403 });
    }
    const store = getUserSnapshotStore();
    if (url.pathname.endsWith("/verify")) {
      if (method !== "POST") { sendJson(response, { error: "POST required." }, 405); return; }
      const { token, pathEndpoint } = await readJson(request, 4000);
      // Browsers cannot probe a connector on another origin without CORS. Probe the exact
      // advertised path from here, using only a configured origin, never a caller-provided URL.
      const key = mcp.verify(token);
      if (!key || key.userId !== session.userId || !mcpPublicUrl()) {
        sendJson(response, { verified: false }); return;
      }
      const target = new URL(mcpPublicUrl());
      const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(target.hostname);
      if (target.protocol !== "https:" && !(loopback && target.protocol === "http:")) {
        sendJson(response, { verified: false }); return;
      }
      if (pathEndpoint !== `${target.origin}/api/mcp/k/${token}`) {
        sendJson(response, { verified: false }); return;
      }
      const id = crypto.randomUUID();
      let verified = false;
      try {
        const probe = await fetch(pathEndpoint, { method: "POST", redirect: "error",
          signal: AbortSignal.timeout(8000), headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id, method: "ping" }) });
        const reply = probe.ok && await probe.json();
        verified = Boolean(reply && reply.jsonrpc === "2.0" && reply.id === id && reply.result && !reply.error);
      } catch (_) { /* An unreachable connector stays unverified. */ }
      sendJson(response, { verified }); return;
    }
    if (method === "GET") {
      sendJson(response, { keyId: await store.getMcpKey(session.userId), owner: session.userId }); return;
    }
    if (method === "DELETE") {
      await store.setMcpKey(session.userId, null);
      sendJson(response, { ok: true }); return;
    }
    if (method !== "POST") { sendJson(response, { error: "Unsupported method." }, 405); return; }
    const body = await readJson(request, 2_000);
    const issued = mcp.issueKey(session.userId, body?.timeZone);
    await store.setMcpKey(session.userId, issued.keyId);
    sendJson(response, { ok: true, keyId: issued.keyId, token: issued.token,
      endpoint: `${origins.publicOrigin}/api/mcp`, pathEndpoint: `${origins.publicOrigin}/api/mcp/k/${issued.token}` });
    return;
  }
  const mcpRoute = /^\/(?:api\/)?mcp(?:\/k\/([^/]*))?\/?$/.exec(url.pathname);
  if (mcpRoute) {
    let pathKey = mcpRoute[1] ?? null;
    try { pathKey = pathKey === null ? null : decodeURIComponent(pathKey); } catch (_) { pathKey = ""; }
    await mcp.handleHttp(request, response, { pathKey, allowedOrigins: mcpOrigins(request).allowed });
    return;
  }

  if (method === "GET" && url.pathname === "/api/health") {
    sendJson(response, {
      ok: true,
      now: new Date().toISOString(),
      agentConfigured: isAgentConfigured(),
      supabaseConfigured: isSupabaseSnapshotStoreConfigured(),
      travelPlaces: travelPlacesStatus(),
    });
    return;
  }

  if (method === "GET" && url.pathname === "/api/fx/rate") {
    const from = String(url.searchParams.get("from") || "").trim().toUpperCase();
    const to = String(url.searchParams.get("to") || "").trim().toUpperCase();
    const requestedDate = String(url.searchParams.get("date") || "").trim();
    if (!/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to)) {
      const error = new Error("Valid ISO currency codes are required.");
      error.statusCode = 400;
      throw error;
    }
    if (from === to) {
      sendJson(response, { ok: true, from, to, rate: 1, date: requestedDate || null });
      return;
    }
    const today = new Date().toISOString().slice(0, 10);
    const date = /^\d{4}-\d{2}-\d{2}$/.test(requestedDate) && requestedDate <= today
      ? requestedDate
      : "latest";
    const endpoint = new URL(`https://api.frankfurter.app/${date}`);
    endpoint.searchParams.set("amount", "1");
    endpoint.searchParams.set("from", from);
    endpoint.searchParams.set("to", to);
    const fxResponse = await fetch(endpoint, { signal: AbortSignal.timeout(8_000) });
    if (!fxResponse.ok) {
      const error = new Error("Exchange rate is unavailable.");
      error.statusCode = 502;
      throw error;
    }
    const payload = await fxResponse.json();
    const rate = Number(payload?.rates?.[to]);
    if (!(rate > 0)) {
      const error = new Error("Exchange rate is unavailable.");
      error.statusCode = 502;
      throw error;
    }
    sendJson(response, { ok: true, from, to, rate, date: payload.date || requestedDate || null });
    return;
  }

  if (method === "GET" && url.pathname === "/api/travel/places") {
    const query = String(url.searchParams.get("q") || "").trim();
    if (!query) {
      sendJson(response, { ok: true, places: [], provider: "none" });
      return;
    }
    const result = await searchTravelPlaces({
      query,
      lat: url.searchParams.get("lat"),
      lng: url.searchParams.get("lng"),
      zoom: url.searchParams.get("zoom"),
      destination: url.searchParams.get("destination"),
      limit: url.searchParams.get("limit"),
      lang: url.searchParams.get("lang"),
    });
    sendJson(response, { ok: true, ...result });
    return;
  }

  const travelInvitePreviewMatch = url.pathname.match(
    /^\/api\/travel\/invites\/([^/]+)\/preview$/
  );
  if (method === "GET" && travelInvitePreviewMatch) {
    const token = decodeURIComponent(travelInvitePreviewMatch[1]);
    sendJson(response, {
      ok: true,
      invite: getTravelCollabStore().previewInvite(token),
    });
    return;
  }

  if (method === "POST" && url.pathname === "/api/travel/invites/accept") {
    enforceGoogleSession(session);
    const body = await readJson(request);
    const result = getTravelCollabStore().acceptInvite(
      body.token,
      session.userId,
      session.label || session.email
    );
    sendJson(response, { ok: true, ...result });
    return;
  }

  if (url.pathname === "/api/travel/trips") {
    enforceGoogleSession(session);
    if (method === "GET") {
      sendJson(response, {
        ok: true,
        trips: getTravelCollabStore().listTrips(session.userId),
      });
      return;
    }
    if (method === "POST") {
      const body = await readJson(request);
      const trip = getTravelCollabStore().createTrip({
        ownerUserId: session.userId,
        ownerLabel: session.label || session.email,
        title: body.title,
        data: body.data,
      });
      sendJson(response, { ok: true, trip }, 201);
      return;
    }
  }

  const travelStopsMatch = url.pathname.match(/^\/api\/travel\/trips\/([^/]+)\/stops$/);
  if (travelStopsMatch) {
    enforceGoogleSession(session);
    const tripId = decodeURIComponent(travelStopsMatch[1]);
    if (method === "GET") {
      sendJson(response, {
        ok: true,
        stops: getTravelCollabStore().listStops(tripId, session.userId),
      });
      return;
    }
    if (method === "POST") {
      const body = await readJson(request);
      sendJson(
        response,
        { ok: true, ...getTravelCollabStore().createStop(tripId, session.userId, body) },
        201
      );
      return;
    }
  }

  const travelReorderMatch = url.pathname.match(/^\/api\/travel\/trips\/([^/]+)\/stops\/reorder$/);
  if (method === "POST" && travelReorderMatch) {
    enforceGoogleSession(session);
    const body = await readJson(request);
    sendJson(response, { ok: true, ...getTravelCollabStore().reorderStops(decodeURIComponent(travelReorderMatch[1]), session.userId, body) });
    return;
  }

  const travelStopMatch = url.pathname.match(
    /^\/api\/travel\/trips\/([^/]+)\/stops\/([^/]+)$/
  );
  if (travelStopMatch) {
    enforceGoogleSession(session);
    const tripId = decodeURIComponent(travelStopMatch[1]);
    const stopId = decodeURIComponent(travelStopMatch[2]);
    if (method === "PATCH") {
      const body = await readJson(request);
      sendJson(response, {
        ok: true,
        ...getTravelCollabStore().updateStop(tripId, stopId, session.userId, body),
      });
      return;
    }
    if (method === "DELETE") {
      sendJson(response, {
        ok: true,
        ...getTravelCollabStore().deleteStop(
          tripId,
          stopId,
          session.userId,
          url.searchParams.get("baseRevision")
        ),
      });
      return;
    }
  }

  const travelReservationImportMatch = url.pathname.match(
    /^\/api\/travel\/trips\/([^/]+)\/reservations\/import$/
  );
  if (method === "POST" && travelReservationImportMatch) {
    enforceGoogleSession(session);
    const tripId = decodeURIComponent(travelReservationImportMatch[1]);
    const body = await readJson(request);
    sendJson(response, {
      ok: true,
      ...getTravelCollabStore().importReservations(tripId, session.userId, body),
    });
    return;
  }

  const travelReservationsMatch = url.pathname.match(
    /^\/api\/travel\/trips\/([^/]+)\/reservations$/
  );
  if (travelReservationsMatch) {
    enforceGoogleSession(session);
    const tripId = decodeURIComponent(travelReservationsMatch[1]);
    if (method === "GET") {
      sendJson(response, {
        ok: true,
        reservations: getTravelCollabStore().listReservations(tripId, session.userId),
      });
      return;
    }
    if (method === "POST") {
      const body = await readJson(request);
      sendJson(
        response,
        {
          ok: true,
          ...getTravelCollabStore().createReservation(tripId, session.userId, body),
        },
        201
      );
      return;
    }
  }

  const travelReservationMatch = url.pathname.match(
    /^\/api\/travel\/trips\/([^/]+)\/reservations\/([^/]+)$/
  );
  if (travelReservationMatch) {
    enforceGoogleSession(session);
    const tripId = decodeURIComponent(travelReservationMatch[1]);
    const reservationId = decodeURIComponent(travelReservationMatch[2]);
    if (method === "PATCH") {
      const body = await readJson(request);
      sendJson(response, {
        ok: true,
        ...getTravelCollabStore().updateReservation(
          tripId,
          reservationId,
          session.userId,
          body
        ),
      });
      return;
    }
    if (method === "DELETE") {
      sendJson(response, {
        ok: true,
        ...getTravelCollabStore().deleteReservation(
          tripId,
          reservationId,
          session.userId,
          url.searchParams.get("baseRevision")
        ),
      });
      return;
    }
  }

  const travelMembersMatch = url.pathname.match(
    /^\/api\/travel\/trips\/([^/]+)\/members$/
  );
  if (method === "GET" && travelMembersMatch) {
    enforceGoogleSession(session);
    const tripId = decodeURIComponent(travelMembersMatch[1]);
    sendJson(response, {
      ok: true,
      members: getTravelCollabStore().listMembers(tripId, session.userId),
    });
    return;
  }

  const travelMemberMatch = url.pathname.match(
    /^\/api\/travel\/trips\/([^/]+)\/members\/([^/]+)$/
  );
  if (method === "DELETE" && travelMemberMatch) {
    enforceGoogleSession(session);
    const tripId = decodeURIComponent(travelMemberMatch[1]);
    const targetUserId = decodeURIComponent(travelMemberMatch[2]);
    sendJson(response, {
      ok: true,
      ...getTravelCollabStore().removeMember(
        tripId,
        targetUserId,
        session.userId,
        url.searchParams.get("baseRevision")
      ),
    });
    return;
  }

  const travelInvitesMatch = url.pathname.match(
    /^\/api\/travel\/trips\/([^/]+)\/invites$/
  );
  if (travelInvitesMatch) {
    enforceGoogleSession(session);
    const tripId = decodeURIComponent(travelInvitesMatch[1]);
    if (method === "GET") {
      sendJson(response, {
        ok: true,
        invites: getTravelCollabStore().listInvites(tripId, session.userId),
      });
      return;
    }
    if (method === "POST") {
      const body = await readJson(request);
      sendJson(
        response,
        {
          ok: true,
          ...getTravelCollabStore().createInvite(tripId, session.userId, body),
        },
        201
      );
      return;
    }
  }

  const travelInviteMatch = url.pathname.match(
    /^\/api\/travel\/trips\/([^/]+)\/invites\/([^/]+)$/
  );
  if (method === "DELETE" && travelInviteMatch) {
    enforceGoogleSession(session);
    const tripId = decodeURIComponent(travelInviteMatch[1]);
    const inviteId = decodeURIComponent(travelInviteMatch[2]);
    sendJson(response, {
      ok: true,
      ...getTravelCollabStore().revokeInvite(
        tripId,
        inviteId,
        session.userId,
        url.searchParams.get("baseRevision")
      ),
    });
    return;
  }

  const travelTripMatch = url.pathname.match(/^\/api\/travel\/trips\/([^/]+)$/);
  if (travelTripMatch) {
    enforceGoogleSession(session);
    const tripId = decodeURIComponent(travelTripMatch[1]);
    if (method === "GET") {
      sendJson(response, {
        ok: true,
        trip: getTravelCollabStore().getTrip(tripId, session.userId, {
          revision: url.searchParams.get("revision"),
        }),
      });
      return;
    }
    if (method === "PATCH") {
      const body = await readJson(request);
      sendJson(response, {
        ok: true,
        trip: getTravelCollabStore().updateTrip(tripId, session.userId, body),
      });
      return;
    }
    if (method === "DELETE") {
      sendJson(response, {
        ok: true,
        ...getTravelCollabStore().deleteTrip(
          tripId,
          session.userId,
          url.searchParams.get("baseRevision")
        ),
      });
      return;
    }
  }

  if (method === "GET" && url.pathname === "/api/agent/status") {
    const configured = isAgentConfigured();
    // Configuration presence is not an upstream model connectivity probe.
    sendJson(response, { ok: true, configured, builtInGroq: builtInGroq(), connection: configured ? "unverified" : "unconfigured", modelVerified: false,
      receiptScan: configured && receiptScanner.enabled() });
    return;
  }

  // Device AI only accepts the explicitly submitted message and local date.
  if (url.pathname === "/api/agent/device") {
    const reject = (code, status) => sendJson(response, { ok: false, code }, status);
    const { headers } = request;
    if (method !== "POST") return reject("AGENT_METHOD", 405);
    if (headers.origin !== mcpOrigins(request).hostOrigin || headers["sec-fetch-site"] === "cross-site" ||
        session || headers.cookie || headers.authorization) return reject("AGENT_ORIGIN", 403);
    if (!/^application\/json(?:\s*;|$)/i.test(headers["content-type"] || "")) return reject("AGENT_JSON", 415);
    const input = await readJson(request, 16384);
    if (!input || typeof input.message !== "string" || !input.message.trim() || input.message.length > 2000 ||
        typeof input.today !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(input.today) ||
        Object.keys(input).some(k => k !== "today" && k !== "message")) return reject("AGENT_INPUT", 400);
    if (!builtInGroq()) return reject("AGENT_UNCONFIGURED", 503);
    const release = agentLimiter.acquire(request.socket.remoteAddress);
    try {
      const result = await runGlobalAgent({ message: input.message, today: input.today, device:true, allowedSources:[], homeCapture: true, currentPage: "todo" });
      if (result.actions.some(a => !["note_add", "calendar_add_reminder", "tally_add_expense", "todo_add"].includes(a.type)
        || a.scope === "shared")) return reject("AGENT_DEVICE_LIMIT", 422);
      return sendJson(response, { ok: true, reply: result.reply, actions: result.actions, provider: "groq" });
    } catch (error) {
      return reject(["AGENT_DEVICE_LIMIT","AGENT_TOO_LARGE","AGENT_TIMEOUT"].includes(error.code) ? error.code : "AGENT_UPSTREAM", error.statusCode || 502);
    } finally { release(); }
  }

  if (method === "POST" && url.pathname === "/api/agent") {
    const body = await readJson(request);
    const release = agentLimiter.acquire(request.socket.remoteAddress, session?.userId);
    let result;
    try {
      result = await runGlobalAgent({
        message: body.message, requestId:body.requestId, localOnly:body.localOnly, allowedSources:body.allowedSources,
        context: body.context,
        today: body.today,
        currentPage: body.currentPage,
        homeCapture: body.homeCapture === true && body.currentPage === "todo",
        conversation: body.conversation,
      });
    } finally { release(); }
    sendJson(response, { ok: true, ...result });
    return;
  }

  if (method === "POST" && url.pathname === "/api/agent/todo") {
    const body = await readJson(request);
    const release = agentLimiter.acquire(request.socket.remoteAddress, session?.userId);
    let result;
    try {
      result = await runTodoAgent({
        message: body.message, requestId:body.requestId, localOnly:body.localOnly, allowedSources:body.allowedSources,
        todos: body.todos,
        categories: body.categories,
        today: body.today,
      });
    } finally { release(); }
    sendJson(response, { ok: true, ...result });
    return;
  }

  if (method === "GET" && url.pathname === "/api/auth/me") {
    sendJson(response, { user: session || null });
    return;
  }

  if (method === "POST" && url.pathname === "/api/auth/logout") {
    const bridgeRevoked = Boolean(session?.userId && session.userId !== "guest");
    if (bridgeRevoked) { await bridge.clear(session.userId); reminderStore.revokeOwner(session.userId); }
    clearSessionCookie(response);
    sendJson(response, { ok: true, bridgeRevoked });
    return;
  }

  if (url.pathname === "/api/user/travel-plan") {
    enforceUserSession(session);
    response.setHeader("Cache-Control", "no-store");
    const store = getUserSnapshotStore();
    const owner = session.userId;
    if (method === "GET") {
      const row = await store.getSnapshot(owner);
      sendJson(response, { owner, plans: TravelPlan.visible(row?.payload || {}) });
      return;
    }
    if (method !== "POST") { sendJson(response, { error: "POST required." }, 405); return; }
    if (request.headers.origin !== mcpOrigins(request).hostOrigin || request.headers["sec-fetch-site"] === "cross-site") {
      sendJson(response, { error: "Same-origin request required." }, 403); return;
    }
    const input = await readJson(request, 4000);
    const row = await store.getSnapshot(owner);
    if (input?.owner !== owner || !row || !Number.isSafeInteger(input.revision) || row.revision !== input.revision) {
      sendJson(response, { code: "SNAPSHOT_CONFLICT", error: "Workspace changed. Review again." }, 409); return;
    }
    const outcome = TravelPlan.change(row.payload, input);
    const next = input.action === "dismiss" ? DayPlan.markDraftOnly(outcome.payload, row.payload, row.revision) : outcome.payload;
    await store.upsertSnapshot(owner, next, row.revision);
    sendJson(response, { owner, plan: outcome.plan });
    return;
  }

  if (url.pathname === "/api/user/day-plan") {
    enforceUserSession(session);
    const store = getUserSnapshotStore();
    response.setHeader("Cache-Control", "no-store");
    if (method === "GET") {
      const row = await store.getSnapshot(session.userId);
      sendJson(response, { owner: session.userId, plans: DayPlan.visible(row?.payload || {}, Date.now()) });
      return;
    }
    if (method !== "POST") { sendJson(response, { error: "POST required." }, 405); return; }
    if (request.headers.origin !== mcpOrigins(request).hostOrigin || request.headers["sec-fetch-site"] === "cross-site") {
      sendJson(response, { error: "Same-origin request required." }, 403); return;
    }
    const input = await readJson(request, 4000);
    if (!input || input.owner !== session.userId || !Number.isSafeInteger(input.revision)) {
      sendJson(response, { error: "Refresh your workspace." }, 409); return;
    }
    const row = await store.getSnapshot(session.userId);
    const outcome = DayPlan.change(row?.payload || {}, input);
    if (outcome.payload) {
      if (row.revision !== input.revision) { sendJson(response, { error: "Workspace changed. Review again." }, 409); return; }
      const next = input.action === "revise" ? DayPlan.markDraftOnly(outcome.payload, row.payload, row.revision) : outcome.payload;
      await store.upsertSnapshot(session.userId, next, row.revision);
    }
    sendJson(response, { owner: session.userId, plan: outcome.plan });
    return;
  }

  if (method === "GET" && url.pathname === "/api/user/snapshot") {
    enforceUserSession(session);
    const snapshot = await getUserSnapshotStore().getSnapshot(session.userId);
    sendJson(response, {
      ok: true,
      userId: session.userId,
      payload: Object.fromEntries(Object.entries(snapshot?.payload || {}).filter(([key]) => key !== Receipts.KEY && key !== ProjectMcp.KEY && key !== DayPlan.KEY && key !== TravelPlan.KEY)),
      updatedAt: snapshot?.updatedAt || null,
      revision: snapshot?.revision || 0,
    });
    return;
  }

  if (method === "PUT" && url.pathname === "/api/user/snapshot") {
    enforceUserSession(session);
    const body = await readJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw Object.assign(new Error("Snapshot request must be an object."), { statusCode: 400 });
    }
    const payload = body && typeof body.payload === "object" && body.payload ? body.payload : {};
    if (!Object.hasOwn(body, "baseRevision")) {
      throw Object.assign(new Error("baseRevision is required. Refresh the app before syncing."), { statusCode: 428 });
    }
    // Only the proposal API may replace proposal history. Older clients submit whole workspaces.
    delete payload[Receipts.KEY];
    delete payload[DayPlan.KEY];
    delete payload[TravelPlan.KEY];
    const store = getUserSnapshotStore();
    const existing = await store.getSnapshot(session.userId);
    const revision = existing?.revision || 0;
    const base = DayPlan.canRebase(existing?.payload || {}, body.baseRevision, revision) ? revision : body.baseRevision;
    if (Number.isSafeInteger(base) && base >= 0 && base !== revision) {
      throw Object.assign(new Error("Your cloud data changed. Choose which version to keep."), {
        code: "SNAPSHOT_CONFLICT", statusCode: 409, currentRevision: existing?.revision || 0 });
    }
    ProjectMcp.preserve(payload,existing?.payload);
    for (const key of [DayPlan.KEY, TravelPlan.KEY, Receipts.KEY]) {
      if (Object.hasOwn(existing?.payload || {}, key)) payload[key] = existing.payload[key];
    }
    const saved = await store.upsertSnapshot(session.userId, payload, base);
    // Files no task, note or history entry mentions any more are deleted a few days later.
    attachments.scheduleSweep(session.userId);
    sendJson(response, {
      ok: true,
      userId: saved.userId,
      updatedAt: saved.updatedAt,
      revision: saved.revision,
    });
    return;
  }

  if (method === "GET" && url.pathname === "/api/user/export") {
    enforceUserSession(session);
    const snapshot = await getUserSnapshotStore().getSnapshot(session.userId);
    const exportedAt = new Date().toISOString();
    const body = {
      ok: true,
      exportedAt,
      userId: session.userId,
      // Exports are plain JSON even when stores are kept compressed.
      payload: decodePayload(Object.fromEntries(Object.entries(snapshot?.payload||{}).filter(([k])=>k!==ProjectMcp.KEY && k!==Receipts.KEY))),
      updatedAt: snapshot?.updatedAt || null,
      revision: snapshot?.revision || 0,
    };
    response.setHeader(
      "Content-Disposition",
      `attachment; filename="ghostly-export-${exportedAt.slice(0, 10)}.json"`
    );
    sendJson(response, body);
    return;
  }

  if (method === "DELETE" && url.pathname === "/api/user/account") {
    enforceUserSession(session);
    const userId = session.userId;
    await getUserSnapshotStore().setMcpKey(userId, null);
    watchSpending.revoke(userId);
    await bridge.purge(userId);
    reminderStore.revokeOwner(userId);
    const mail = removeAllMailAccountsForUser(userId);
    const snapshot = await getUserSnapshotStore().deleteSnapshot(userId);
    clearSessionCookie(response);
    sendJson(response, {
      ok: true,
      removedSnapshot: Boolean(snapshot?.removed),
      removedMailAccounts: Number(mail?.removed || 0),
    });
    return;
  }

  if (method === "GET" && url.pathname === "/api/workspaces") {
    enforceUserSession(session);
    sendJson(response, { workspaces: listWorkspacesForUser(session.userId) });
    return;
  }

  if (method === "POST" && url.pathname === "/api/workspaces") {
    enforceUserSession(session);
    const body = await readJson(request);
    const workspace = createWorkspace({
      ownerUserId: session.userId,
      name: body.name,
      ownerLabel: session.label || session.email || session.userId,
    });
    const board = ensureDefaultBoardForWorkspace(workspace.id, session.userId);
    sendJson(response, { workspace, board }, 201);
    return;
  }

  const workspaceBoardsMatch = url.pathname.match(/^\/api\/workspaces\/([^/]+)\/boards$/);
  if (method === "GET" && workspaceBoardsMatch) {
    enforceUserSession(session);
    const workspaceId = decodeURIComponent(workspaceBoardsMatch[1]);
    sendJson(response, { boards: listBoardsForWorkspace(workspaceId, session.userId) });
    return;
  }

  if (method === "POST" && workspaceBoardsMatch) {
    enforceUserSession(session);
    const workspaceId = decodeURIComponent(workspaceBoardsMatch[1]);
    const body = await readJson(request);
    const board = createBoard({
      workspaceId,
      name: body.name,
      userId: session.userId,
    });
    sendJson(response, { board }, 201);
    return;
  }

  const workspaceTaskSummaryMatch = url.pathname.match(/^\/api\/workspaces\/([^/]+)\/task-summary$/);
  if (method === "GET" && workspaceTaskSummaryMatch) {
    enforceUserSession(session);
    const workspaceId = decodeURIComponent(workspaceTaskSummaryMatch[1]);
    sendJson(response, {
      summary: listWorkspaceTaskSummary(workspaceId, session.userId),
    });
    return;
  }

  const boardMatch = url.pathname.match(/^\/api\/boards\/([^/]+)$/);
  if (method === "GET" && boardMatch) {
    enforceUserSession(session);
    const boardId = decodeURIComponent(boardMatch[1]);
    sendJson(response, { board: getBoard(boardId, session.userId) });
    return;
  }

  if (method === "DELETE" && boardMatch) {
    enforceUserSession(session);
    const boardId = decodeURIComponent(boardMatch[1]);
    sendJson(response, deleteBoard(boardId, session.userId));
    return;
  }

  const boardColumnsMatch = url.pathname.match(/^\/api\/boards\/([^/]+)\/columns$/);
  if (method === "POST" && boardColumnsMatch) {
    enforceUserSession(session);
    const boardId = decodeURIComponent(boardColumnsMatch[1]);
    const body = await readJson(request);
    const column = addColumn(boardId, session.userId, body || {});
    sendJson(response, { column }, 201);
    return;
  }

  const boardColumnMatch = url.pathname.match(/^\/api\/boards\/([^/]+)\/columns\/([^/]+)$/);
  if (method === "PATCH" && boardColumnMatch) {
    enforceUserSession(session);
    const boardId = decodeURIComponent(boardColumnMatch[1]);
    const columnId = decodeURIComponent(boardColumnMatch[2]);
    const body = await readJson(request);
    const column = updateColumn(boardId, columnId, session.userId, body || {});
    sendJson(response, { column });
    return;
  }

  if (method === "DELETE" && boardColumnMatch) {
    enforceUserSession(session);
    const boardId = decodeURIComponent(boardColumnMatch[1]);
    const columnId = decodeURIComponent(boardColumnMatch[2]);
    sendJson(response, deleteColumn(boardId, columnId, session.userId));
    return;
  }

  const boardTasksMatch = url.pathname.match(/^\/api\/boards\/([^/]+)\/tasks$/);
  if (method === "POST" && boardTasksMatch) {
    enforceUserSession(session);
    const boardId = decodeURIComponent(boardTasksMatch[1]);
    const body = await readJson(request);
    const task = addTask(boardId, session.userId, body || {});
    sendJson(response, { task }, 201);
    return;
  }

  if (method === "GET" && url.pathname === "/api/me/tasks") {
    enforceUserSession(session);
    sendJson(response, {
      tasks: listAssignedTasksForUser(session.userId),
    });
    return;
  }

  if (method === "GET" && url.pathname === "/api/me/notifications") {
    enforceUserSession(session);
    ensureNotificationTables();
    const limit = Number(url.searchParams.get("limit") || 40);
    sendJson(response, {
      notifications: listNotificationsForUser(session.userId, { limit }),
      unreadCount: countUnreadNotifications(session.userId),
    });
    return;
  }

  if (method === "POST" && url.pathname === "/api/me/notifications/read-all") {
    enforceUserSession(session);
    sendJson(response, markAllNotificationsRead(session.userId));
    return;
  }

  const notificationReadMatch = url.pathname.match(/^\/api\/me\/notifications\/([^/]+)\/read$/);
  if (method === "POST" && notificationReadMatch) {
    enforceUserSession(session);
    const notificationId = decodeURIComponent(notificationReadMatch[1]);
    sendJson(response, {
      notification: markNotificationRead(notificationId, session.userId),
    });
    return;
  }

  const taskMatch = url.pathname.match(/^\/api\/tasks\/([^/]+)$/);
  if (method === "PATCH" && taskMatch) {
    enforceUserSession(session);
    const taskId = decodeURIComponent(taskMatch[1]);
    const body = await readJson(request);
    const task = updateTask(taskId, session.userId, body || {});
    sendJson(response, { task });
    return;
  }

  if (method === "DELETE" && taskMatch) {
    enforceUserSession(session);
    const taskId = decodeURIComponent(taskMatch[1]);
    sendJson(response, deleteTask(taskId, session.userId));
    return;
  }

  const workspaceMembersMatch = url.pathname.match(/^\/api\/workspaces\/([^/]+)\/members$/);
  if (method === "GET" && workspaceMembersMatch) {
    enforceUserSession(session);
    const workspaceId = decodeURIComponent(workspaceMembersMatch[1]);
    sendJson(response, {
      members: listWorkspaceMembers(workspaceId, session.userId),
    });
    return;
  }

  const workspaceMemberMatch = url.pathname.match(/^\/api\/workspaces\/([^/]+)\/members\/([^/]+)$/);
  if (method === "PATCH" && workspaceMemberMatch) {
    enforceUserSession(session);
    const workspaceId = decodeURIComponent(workspaceMemberMatch[1]);
    const targetUserId = decodeURIComponent(workspaceMemberMatch[2]);
    const body = await readJson(request);
    sendJson(response, {
      member: updateMemberRole(workspaceId, session.userId, targetUserId, body.role),
    });
    return;
  }

  if (method === "DELETE" && workspaceMemberMatch) {
    enforceUserSession(session);
    const workspaceId = decodeURIComponent(workspaceMemberMatch[1]);
    const targetUserId = decodeURIComponent(workspaceMemberMatch[2]);
    sendJson(response, removeWorkspaceMember(workspaceId, session.userId, targetUserId));
    return;
  }

  const workspaceLeaveMatch = url.pathname.match(/^\/api\/workspaces\/([^/]+)\/leave$/);
  if (method === "POST" && workspaceLeaveMatch) {
    enforceUserSession(session);
    const workspaceId = decodeURIComponent(workspaceLeaveMatch[1]);
    sendJson(response, leaveWorkspace(workspaceId, session.userId));
    return;
  }

  const workspaceDeleteMatch = url.pathname.match(/^\/api\/workspaces\/([^/]+)$/);
  if (method === "DELETE" && workspaceDeleteMatch) {
    enforceUserSession(session);
    const workspaceId = decodeURIComponent(workspaceDeleteMatch[1]);
    sendJson(response, deleteWorkspace(workspaceId, session.userId));
    return;
  }

  const workspaceInvitesMatch = url.pathname.match(/^\/api\/workspaces\/([^/]+)\/invites$/);
  if (method === "GET" && workspaceInvitesMatch) {
    enforceUserSession(session);
    const workspaceId = decodeURIComponent(workspaceInvitesMatch[1]);
    sendJson(response, {
      invites: listPendingInvitesForWorkspace(workspaceId, session.userId),
    });
    return;
  }

  if (method === "POST" && workspaceInvitesMatch) {
    enforceUserSession(session);
    const workspaceId = decodeURIComponent(workspaceInvitesMatch[1]);
    const body = await readJson(request);
    const invite = createWorkspaceInvite({
      workspaceId,
      invitedBy: session.userId,
      email: body.email,
      role: body.role,
      inviterLabel: session.label || session.email || session.userId,
    });
    sendJson(response, { invite }, 201);
    return;
  }

  const workspaceInviteDeleteMatch = url.pathname.match(
    /^\/api\/workspaces\/([^/]+)\/invites\/([^/]+)$/
  );
  if (method === "DELETE" && workspaceInviteDeleteMatch) {
    enforceUserSession(session);
    const workspaceId = decodeURIComponent(workspaceInviteDeleteMatch[1]);
    const inviteId = decodeURIComponent(workspaceInviteDeleteMatch[2]);
    sendJson(response, revokeWorkspaceInvite(workspaceId, session.userId, inviteId));
    return;
  }

  const inviteTokenMatch = url.pathname.match(/^\/api\/invites\/([^/]+)$/);
  if (method === "GET" && inviteTokenMatch) {
    const token = decodeURIComponent(inviteTokenMatch[1]);
    const invite = getInviteByToken(token);
    if (!invite || invite.acceptedAt) {
      const error = new Error("Invite not found or already used.");
      error.statusCode = 404;
      throw error;
    }
    if (Date.parse(invite.expiresAt) < Date.now()) {
      const error = new Error("This invite has expired.");
      error.statusCode = 410;
      throw error;
    }
    sendJson(response, {
      invite: {
        workspaceId: invite.workspaceId,
        workspaceName: invite.workspaceName,
        email: invite.email,
        role: invite.role,
        expiresAt: invite.expiresAt,
      },
    });
    return;
  }

  if (method === "POST" && url.pathname === "/api/invites/accept") {
    enforceUserSession(session);
    const body = await readJson(request);
    const workspace = acceptWorkspaceInvite({
      token: body.token,
      userId: session.userId,
      userLabel: session.label || session.email || session.userId,
    });
    sendJson(response, { workspace });
    return;
  }

  if (method === "POST" && url.pathname === "/api/auth/google/start") {
    const body = await readJson(request);
    const returnTo = sanitizeReturnTo(body.returnTo || "/todo.html");
    const state = crypto.randomUUID();
    const providerConfig = getGoogleSignInConfig(request);
    const forceConsent = shouldForceWorkspaceConsent(
      session && session.userId ? listMailAccounts(session.userId) : [],
      "gmail",
      Boolean(body.forceConsent)
    );
    createOauthState({
      state,
      provider: "google-login",
      returnTo,
    });
    sendJson(response, {
      ok: true,
      authUrl: buildSignInAuthUrl("google", providerConfig, state, { forceConsent }),
    });
    return;
  }

  if (method === "GET" && url.pathname === "/api/auth/google/callback") {
    const state = url.searchParams.get("state") || "";
    const code = url.searchParams.get("code") || "";
    const oauthError = url.searchParams.get("error");
    const oauthErrorDescription = url.searchParams.get("error_description");
    const stateInfo = consumeOauthState(state);
    const returnTo = sanitizeReturnTo(stateInfo?.returnTo || "/todo.html");

    const consentRetry = stateInfo?.provider === "google-login-consent";
    if (!stateInfo || (stateInfo.provider !== "google-login" && !consentRetry)) {
      sendRedirect(
        response,
        withQuery(returnTo, {
          userauth: "error",
          message: "Sign-in state expired. Please try again.",
        })
      );
      return;
    }

    if (oauthError) {
      // Declining the extra Gmail consent still leaves the user signed in (the
      // first pass set the session); return as a normal sign-in.
      if (consentRetry && isValidEmail(stateInfo.emailHint || "")) {
        sendRedirect(response, withQuery(returnTo, { userauth: "success", provider: "Google", label: stateInfo.emailHint, email: stateInfo.emailHint }));
        return;
      }
      sendRedirect(
        response,
        withQuery(returnTo, {
          userauth: "error",
          message: oauthErrorDescription || oauthError,
        })
      );
      return;
    }

    if (!code) {
      sendRedirect(
        response,
        withQuery(returnTo, {
          userauth: "error",
          message: "Missing OAuth code.",
        })
      );
      return;
    }

    try {
      const config = getGoogleSignInConfig(request);
      const token = await exchangeOauthCode("gmail", config, code);
      const profile = await fetchOauthProfile("gmail", token.access_token);
      const tokenClaims = parseJwtClaims(token.id_token);
      const email = String(profile.email || tokenClaims.email || "").trim().toLowerCase();
      const label = resolveDisplayName(profile, tokenClaims, email, "Google user");
      if (isValidEmail(email) && token.access_token) {
        // A redeployed server may have lost this mailbox; bring back the stored copy first.
        await mailBackup.ensureRestored(email);
        try {
          persistMailboxFromOauth({
            userId: email,
            provider: "gmail",
            email,
            token,
            profile,
            source: "google-signin",
            scope: token.scope || config.scope,
          });
        } catch (_) {
          /* Login still succeeds if mailbox persistence is unavailable. */
        }
      }
      const sessionCookie = buildSessionCookieValue({ userId: email, email, provider: "Google", label });
      // Google only returns a long-lived refresh token on a consent screen. Without
      // one, Mail would stop working an hour after sign-in, so ask once, for this
      // same account, before returning. The user is already signed in either way.
      const storedMailbox = isValidEmail(email) ? exportMailAccounts(email).find((row) => row.provider === "gmail" && row.email === email) : null;
      if (!consentRetry && isValidEmail(email) && token.access_token && !storedMailbox?.refresh_token) {
        const retryState = crypto.randomUUID();
        createOauthState({ state: retryState, provider: "google-login-consent", returnTo, emailHint: email });
        sendRedirect(response, buildSignInAuthUrl("google", config, retryState, { forceConsent: true, loginHint: email }), 302, { "Set-Cookie": sessionCookie });
        return;
      }
      sendRedirect(
        response,
        withQuery(returnTo, {
          userauth: "success",
          provider: "Google",
          label: label.slice(0, 80),
          email: email.slice(0, 120),
        }),
        302,
        {
          "Set-Cookie": buildSessionCookieValue({
            userId: email,
            email,
            provider: "Google",
            label,
          }),
        }
      );
      return;
    } catch (error) {
      sendRedirect(
        response,
        withQuery(returnTo, {
          userauth: "error",
          message: error.message || "Google sign-in failed.",
        })
      );
      return;
    }
  }

  if (method === "POST" && url.pathname === "/api/auth/outlook/start") {
    sendJson(response, {
      error: "Sign in with Google or continue as a local guest.",
      code: "AUTH_PROVIDER_DISABLED",
    }, 410);
    return;
  }

  if (method === "GET" && url.pathname === "/api/auth/outlook/callback") {
    const state = url.searchParams.get("state") || "";
    const code = url.searchParams.get("code") || "";
    const oauthError = url.searchParams.get("error");
    const oauthErrorDescription = url.searchParams.get("error_description");
    const stateInfo = consumeOauthState(state);
    const returnTo = sanitizeReturnTo(stateInfo?.returnTo || "/todo.html");

    if (!stateInfo || stateInfo.provider !== "outlook-login") {
      sendRedirect(
        response,
        withQuery(returnTo, {
          userauth: "error",
          message: "Outlook sign-in state expired. Please try again.",
        })
      );
      return;
    }

    if (oauthError) {
      sendRedirect(
        response,
        withQuery(returnTo, {
          userauth: "error",
          message: oauthErrorDescription || oauthError,
        })
      );
      return;
    }

    if (!code) {
      sendRedirect(
        response,
        withQuery(returnTo, {
          userauth: "error",
          message: "Missing Outlook OAuth code.",
        })
      );
      return;
    }

    try {
      const config = getOutlookSignInConfig(request);
      const token = await exchangeOauthCode("outlook", config, code);
      const profile = await fetchOauthProfile("outlook", token.access_token);
      const tokenClaims = parseJwtClaims(token.id_token);
      const email = String(
        profile.mail || profile.userPrincipalName || tokenClaims.email || tokenClaims.preferred_username || ""
      )
        .trim()
        .toLowerCase();
      if (!isValidEmail(email)) {
        throw Object.assign(new Error("Unable to read email from Microsoft profile."), { statusCode: 502 });
      }
      const label = resolveDisplayName(profile, tokenClaims, email, "Outlook user");
      try {
        persistMailboxFromOauth({
          userId: email,
          provider: "outlook",
          email,
          token,
          profile,
          source: "outlook-signin",
          scope: token.scope || config.scope,
        });
      } catch (_) {
        /* Login still succeeds if mailbox persistence is unavailable. */
      }
      sendRedirect(
        response,
        withQuery(returnTo, {
          userauth: "success",
          provider: "Outlook",
          label: label.slice(0, 80),
          email: email.slice(0, 120),
        }),
        302,
        {
          "Set-Cookie": buildSessionCookieValue({
            userId: email,
            email,
            provider: "Outlook",
            label,
          }),
        }
      );
      return;
    } catch (error) {
      sendRedirect(
        response,
        withQuery(returnTo, {
          userauth: "error",
          message: error.message || "Outlook sign-in failed.",
        })
      );
      return;
    }
  }

  if (method === "POST" && url.pathname === "/api/auth/wechat/start") {
    sendJson(response, {
      error: "Sign in with Google or continue as a local guest.",
      code: "AUTH_PROVIDER_DISABLED",
    }, 410);
    return;
  }

  if (method === "GET" && url.pathname === "/api/auth/wechat/callback") {
    const state = url.searchParams.get("state") || "";
    const code = url.searchParams.get("code") || "";
    const oauthError = url.searchParams.get("error") || url.searchParams.get("errcode");
    const oauthErrorDescription =
      url.searchParams.get("error_description") || url.searchParams.get("errmsg") || "";
    const stateInfo = consumeOauthState(state);
    const returnTo = sanitizeReturnTo(stateInfo?.returnTo || "/todo.html");

    if (!stateInfo || stateInfo.provider !== "wechat-login") {
      sendRedirect(
        response,
        withQuery(returnTo, {
          userauth: "error",
          message: "WeChat sign-in state expired. Please try again.",
        })
      );
      return;
    }

    if (oauthError) {
      sendRedirect(
        response,
        withQuery(returnTo, {
          userauth: "error",
          message: oauthErrorDescription || String(oauthError),
        })
      );
      return;
    }

    if (!code) {
      sendRedirect(
        response,
        withQuery(returnTo, {
          userauth: "error",
          message: "Missing WeChat OAuth code.",
        })
      );
      return;
    }

    try {
      const config = getWeChatSignInConfig(request);
      const token = await exchangeWeChatCode(config, code);
      const openid = String(token.openid || "").trim();
      if (!openid) {
        throw Object.assign(new Error("Unable to read WeChat openid."), { statusCode: 502 });
      }
      const profile = await fetchWeChatUserInfo(token.access_token, openid);
      const userId = `wechat:${openid}`.toLowerCase();
      const label =
        String(profile.nickname || "").trim().slice(0, 80) ||
        `WeChat ${openid.slice(0, 6)}`;
      sendRedirect(
        response,
        withQuery(returnTo, {
          userauth: "success",
          provider: "WeChat",
          label: label.slice(0, 80),
          email: userId.slice(0, 120),
        }),
        302,
        {
          "Set-Cookie": buildSessionCookieValue({
            userId,
            email: userId,
            provider: "WeChat",
            label,
          }),
        }
      );
      return;
    } catch (error) {
      sendRedirect(
        response,
        withQuery(returnTo, {
          userauth: "error",
          message: error.message || "WeChat sign-in failed.",
        })
      );
      return;
    }
  }

  if (method === "GET" && url.pathname === "/api/mail/accounts") {
    enforceUserSession(session);
    sendJson(response, {
      accounts: listMailAccounts(session.userId).map((account) => ({
        id: account.id,
        provider: formatProviderLabel(account.provider),
        email: account.email,
        tokenType: account.tokenType,
        scope: account.scope,
        expiresAt: account.expiresAt,
        connectedAt: account.connectedAt,
        updatedAt: account.updatedAt,
        hasCredentials: Boolean(account.hasCredentials),
        needsMailOAuth: Boolean(account.needsMailOAuth),
        source: account.source || null,
      })),
    });
    return;
  }

  const mailDeleteMatch = url.pathname.match(/^\/api\/mail\/accounts\/([^/]+)$/);
  if (method === "DELETE" && mailDeleteMatch) {
    enforceUserSession(session);
    const removed = removeMailAccount(session.userId, decodeURIComponent(mailDeleteMatch[1]));
    sendJson(response, { removed });
    return;
  }

  if (method === "POST" && url.pathname === "/api/mail/accounts/disconnect-linked") {
    enforceUserSession(session);
    const body = await readJson(request);
    const provider = normalizeMailProvider(body.provider);
    const email = String(body.email || "").trim().toLowerCase();
    if (!provider || !isValidEmail(email)) {
      const error = new Error("Provider and email are required for linked disconnect.");
      error.statusCode = 400;
      throw error;
    }
    const removed = removeMailAccountByProviderEmail(session.userId, provider, email);
    sendJson(response, { removed });
    return;
  }

  const mailMessagesMatch = url.pathname.match(/^\/api\/mail\/accounts\/([^/]+)\/messages$/);
  if (method === "GET" && mailMessagesMatch) {
    enforceUserSession(session);
    const accountId = decodeURIComponent(mailMessagesMatch[1]);
    const account = getMailAccountById(session.userId, accountId);
    if (!account) {
      const error = new Error("Mail account not found.");
      error.statusCode = 404;
      throw error;
    }
    const limit = Math.max(1, Math.min(50, Number(url.searchParams.get("limit") || 20)));
    const messages = await fetchRecentMessagesForAccount(account, limit, request);
    sendJson(response, {
      account: {
        id: account.id,
        provider: formatProviderLabel(account.provider),
        email: account.email,
      },
      messages,
    });
    return;
  }

  const mailBookingMatch = url.pathname.match(
    /^\/api\/mail\/accounts\/([^/]+)\/messages\/([^/]+)\/booking-import$/
  );
  if (method === "POST" && mailBookingMatch) {
    enforceUserSession(session);
    const accountId = decodeURIComponent(mailBookingMatch[1]);
    const messageId = decodeURIComponent(mailBookingMatch[2]);
    const account = getMailAccountById(session.userId, accountId);
    if (!account) {
      const error = new Error("Mail account not found.");
      error.statusCode = 404;
      throw error;
    }
    const body = await readJson(request);
    const source = await fetchMailBookingSource(account, messageId, request);
    const parsed = await parseMailBookings({
      message: source.message,
      bodyText: source.bodyText,
      pdfTexts: source.pdfTexts,
      today: body.today,
      lang: body.lang,
    });
    sendJson(response, {
      ok: true,
      source: {
        accountId: account.id,
        messageId,
        subject: source.message.subject,
        attachments: source.attachmentNames,
      },
      ...parsed,
    });
    return;
  }

  if (method === "POST" && url.pathname === "/api/mail/booking-import") {
    enforceUserSession(session);
    const body = await readJson(request, 8_000_000);
    const encoded = String(body.pdfBase64 || "").replace(/^data:application\/pdf;base64,/i, "");
    if (!encoded) {
      const error = new Error("A PDF file is required.");
      error.statusCode = 400;
      throw error;
    }
    const pdfBuffer = Buffer.from(encoded, "base64");
    if (!pdfBuffer.length || pdfBuffer.length > 5_000_000) {
      const error = new Error("PDF must be smaller than 5 MB.");
      error.statusCode = 413;
      throw error;
    }
    const pdfText = await extractPdfText(pdfBuffer);
    const filename = String(body.filename || "Booking confirmation.pdf").slice(0, 180);
    const parsed = await parseMailBookings({
      message: { subject: filename, from: "Uploaded PDF", receivedAt: null },
      bodyText: "",
      pdfTexts: [pdfText],
      today: body.today,
      lang: body.lang,
    });
    sendJson(response, {
      ok: true,
      source: { accountId: null, messageId: null, subject: filename, attachments: [filename] },
      ...parsed,
    });
    return;
  }

  const mailDigestMatch = url.pathname.match(/^\/api\/mail\/accounts\/([^/]+)\/digest$/);
  if (method === "GET" && mailDigestMatch) {
    enforceUserSession(session);
    const accountId = decodeURIComponent(mailDigestMatch[1]);
    const account = getMailAccountById(session.userId, accountId);
    if (!account) {
      const error = new Error("Mail account not found.");
      error.statusCode = 404;
      throw error;
    }
    const limit = Math.max(1, Math.min(30, Number(url.searchParams.get("limit") || 12)));
    const messages = await fetchRecentMessagesForAccount(account, limit, request);
    const today =
      typeof url.searchParams.get("today") === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get("today") || "")
        ? url.searchParams.get("today")
        : new Date().toISOString().slice(0, 10);
    const lang = String(url.searchParams.get("lang") || "").trim() || "en";
    const { digest, summaries, summarized, fallbackReason, important } = await summarizeInboxMessages(
      messages,
      today,
      { lang }
    );
    sendJson(response, {
      account: {
        id: account.id,
        provider: formatProviderLabel(account.provider),
        email: account.email,
      },
      digest,
      important: important || [],
      summarized,
      fallbackReason: fallbackReason || null,
      agentConfigured: isAgentConfigured(),
      messages: messages.map((item) => ({
        ...item,
        summary: summaries[item.id] || item.snippet || item.subject || "",
      })),
    });
    return;
  }

  if (method === "POST" && url.pathname === "/api/mail/accounts/manual") {
    enforceUserSession(session);
    const body = await readJson(request);
    const provider = normalizeMailProvider(body.provider);
    if (!provider) {
      const error = new Error("Unsupported mail provider.");
      error.statusCode = 400;
      throw error;
    }
    const email = String(body.email || "").trim().toLowerCase();
    if (!isValidEmail(email)) {
      const error = new Error("Please enter a valid email address.");
      error.statusCode = 400;
      throw error;
    }
    const row = upsertMailAccount({
      userId: session.userId,
      provider,
      email,
      profile: { source: "manual" },
    });
    sendJson(
      response,
      {
        account: {
          id: row.id,
          provider: formatProviderLabel(row.provider),
          email: row.email,
          connectedAt: row.connected_at,
          updatedAt: row.updated_at,
        },
      },
      201
    );
    return;
  }

  if (method === "POST" && url.pathname === "/api/mail/accounts/link-from-auth") {
    enforceUserSession(session);
    const ready = listMailAccounts(session.userId).find(
      (account) =>
        (account.provider === "gmail" || account.provider === "outlook") && account.hasCredentials
    );
    sendJson(response, {
      linked: Boolean(ready),
      skipped: !ready,
      reason: ready ? "already_connected" : "mail_oauth_required",
    });
    return;
  }

  if (method === "GET" && url.pathname === "/api/calendar/events") {
    if (!session || !session.userId) {
      sendJson(response, { connected: false, events: [] });
      return;
    }
    const from = String(url.searchParams.get("from") || "").trim();
    const to = String(url.searchParams.get("to") || "").trim();
    const payload = await listWorkspaceCalendarEvents(session, request, from, to);
    sendJson(response, payload);
    return;
  }

  if (method === "POST" && url.pathname === "/api/calendar/events") {
    enforceUserSession(session);
    const body = await readJson(request);
    const created = await createWorkspaceCalendarEvent(session, request, body);
    sendJson(response, created, created.event ? 201 : 200);
    return;
  }

  if (url.pathname === "/api/attachments" || url.pathname.startsWith("/api/attachments/")) {
    enforceUserSession(session);
    if (method !== "GET") {
      // Same-origin only: a page elsewhere must not upload into a signed-in account.
      const origin = request.headers.origin;
      const forwardedProtocol = String(request.headers["x-forwarded-proto"] || "").split(",")[0].trim();
      const expectedOrigin = `${forwardedProtocol === "https" || request.socket.encrypted ? "https" : "http"}://${request.headers.host}`;
      if ((origin && origin !== expectedOrigin) || request.headers["sec-fetch-site"] === "cross-site") {
        throw Object.assign(new Error("Cross-origin attachment request denied."), { statusCode: 403 });
      }
    }
    if (method === "POST" && url.pathname === "/api/attachments") {
      const result = await attachments.upload(session.userId, request, { name: url.searchParams.get("name"), type: request.headers["content-type"] });
      sendJson(response, { ok: true, ...result }, 201);
      return;
    }
    if (method === "GET" && url.pathname === "/api/attachments/usage") {
      sendJson(response, { ok: true, ...(await attachments.usage(session.userId)) });
      return;
    }
    const fileMatch = url.pathname.match(/^\/api\/attachments\/([A-Za-z0-9_-]{1,64})$/);
    if (method === "GET" && fileMatch) {
      const file = await attachments.download(session.userId, fileMatch[1], url.searchParams.get("name"));
      response.writeHead(200, file.headers);
      response.end(file.body);
      return;
    }
    throw Object.assign(new Error("Attachment route not found."), { statusCode: 404 });
  }

  const calendarEventMatch = url.pathname.match(/^\/api\/calendar\/events\/([^/]{1,1024})$/);
  if (calendarEventMatch && (method === "PATCH" || method === "DELETE")) {
    enforceUserSession(session);
    const eventId = decodeURIComponent(calendarEventMatch[1]);
    const body = method === "PATCH" ? await readJson(request) : {};
    const provider = String((method === "PATCH" ? body.provider : url.searchParams.get("provider")) || "").trim();
    const result = method === "PATCH"
      ? await updateWorkspaceCalendarEvent(session, request, eventId, body, provider)
      : await deleteWorkspaceCalendarEvent(session, request, eventId, provider);
    sendJson(response, result, result.connected && !result.ok ? 502 : 200);
    return;
  }

  if (method === "POST" && url.pathname === "/api/mail/accounts/icloud") {
    enforceUserSession(session);
    const body = await readJson(request);
    const email = String(body.email || "").trim().toLowerCase();
    const appPassword = String(body.appPassword || "").trim();
    if (!isValidEmail(email)) {
      const error = new Error("Please enter a valid iCloud email address.");
      error.statusCode = 400;
      throw error;
    }
    if (!appPassword || appPassword.replace(/[\s-]/g, "").length < 16) {
      const error = new Error("Please enter a valid iCloud app-specific password.");
      error.statusCode = 400;
      throw error;
    }

    await verifyIcloudImapLogin(email, appPassword);
    const encryptedAppPassword = sealToken(appPassword.replace(/\s+/g, ""));
    const row = upsertMailAccount({
      userId: session.userId,
      provider: "icloud",
      email,
      refreshToken: encryptedAppPassword,
      tokenType: "app-password",
      scope: "imap",
      profile: { source: "icloud-imap", host: "imap.mail.me.com", port: 993 },
    });
    sendJson(
      response,
      {
        account: {
          id: row.id,
          provider: formatProviderLabel(row.provider),
          email: row.email,
          connectedAt: row.connected_at,
          updatedAt: row.updated_at,
        },
      },
      201
    );
    return;
  }

  if (method === "POST" && url.pathname === "/api/mail/oauth/start") {
    enforceUserSession(session);
    const body = await readJson(request);
    const provider = normalizeMailProvider(body.provider);
    if (!provider || (provider !== "gmail" && provider !== "outlook")) {
      const error = new Error("OAuth currently supports Gmail and Outlook only.");
      error.statusCode = 400;
      throw error;
    }
    const emailHint = String(body.email || "").trim().toLowerCase();
    if (emailHint && !isValidEmail(emailHint)) {
      const error = new Error("Please enter a valid email address.");
      error.statusCode = 400;
      throw error;
    }
    const providerConfig = getOauthProviderConfig(provider, request);
    const state = crypto.randomUUID();
    const returnTo = sanitizeReturnTo(body.returnTo);
    createOauthState({
      state,
      provider,
      emailHint: emailHint || null,
      returnTo,
      userId: session.userId,
    });
    sendJson(response, {
      ok: true,
      authUrl: buildOauthAuthUrl(provider, providerConfig, state, emailHint),
    });
    return;
  }

  const callbackMatch = url.pathname.match(/^\/api\/mail\/oauth\/(google|outlook)\/callback$/);
  if (method === "GET" && callbackMatch) {
    const callbackProvider = callbackMatch[1] === "google" ? "gmail" : "outlook";
    const providerLabel = formatProviderLabel(callbackProvider);
    const state = url.searchParams.get("state") || "";
    const code = url.searchParams.get("code") || "";
    const oauthError = url.searchParams.get("error");
    const oauthErrorDescription = url.searchParams.get("error_description");

    const stateInfo = consumeOauthState(state);
    const returnTo = sanitizeReturnTo(stateInfo?.returnTo || "/mail.html");
    if (!stateInfo || stateInfo.provider !== callbackProvider) {
      sendRedirect(
        response,
        withQuery(returnTo, {
          oauth: "error",
          provider: providerLabel,
          message: "OAuth state expired. Please retry.",
        })
      );
      return;
    }

    if (oauthError) {
      sendRedirect(
        response,
        withQuery(returnTo, {
          oauth: "error",
          provider: providerLabel,
          message: oauthErrorDescription || oauthError,
        })
      );
      return;
    }

    if (!code) {
      sendRedirect(
        response,
        withQuery(returnTo, {
          oauth: "error",
          provider: providerLabel,
          message: "Missing OAuth code.",
        })
      );
      return;
    }

    try {
      const config = getOauthProviderConfig(callbackProvider, request);
      const token = await exchangeOauthCode(callbackProvider, config, code);
      const profile = await fetchOauthProfile(callbackProvider, token.access_token);
      const email =
        (profile.email || profile.mail || profile.userPrincipalName || stateInfo.emailHint || "").trim().toLowerCase();
      if (!isValidEmail(email)) {
        throw Object.assign(new Error("Unable to read mailbox email from provider profile."), { statusCode: 502 });
      }
      const ownerUserId = normalizeUserId(stateInfo.userId) || (session && session.userId) || email;
      const encryptedAccessToken = sealToken(token.access_token);
      const encryptedRefreshToken = token.refresh_token ? sealToken(token.refresh_token) : null;
      upsertMailAccount({
        userId: ownerUserId,
        provider: callbackProvider,
        email,
        accessToken: encryptedAccessToken,
        refreshToken: encryptedRefreshToken,
        tokenType: token.token_type || "Bearer",
        scope: token.scope || null,
        expiresAt: token.expires_in ? new Date(Date.now() + Number(token.expires_in) * 1000).toISOString() : null,
        profile: {
          source: "mail-oauth",
          displayName: profile.name || profile.displayName || null,
          id: profile.sub || profile.id || null,
          raw: profile,
        },
      });
      const label = String(profile.name || profile.displayName || email || `${providerLabel} user`).trim();
      const redirectHeaders = {};
      // Keep an existing dayfly session; only mint one when connecting while signed out.
      if (!session || !session.userId) {
        redirectHeaders["Set-Cookie"] = buildSessionCookieValue({
          userId: ownerUserId,
          email: session?.email || email,
          provider: providerLabel,
          label: session?.label || label,
        });
      }
      sendRedirect(
        response,
        withQuery(returnTo, {
          oauth: "success",
          provider: providerLabel,
          label: label.slice(0, 80),
          email,
        }),
        302,
        redirectHeaders
      );
      return;
    } catch (error) {
      sendRedirect(
        response,
        withQuery(returnTo, {
          oauth: "error",
          provider: providerLabel,
          message: error.message || "Authorization failed.",
        })
      );
      return;
    }
  }

  const error = new Error("API route not found.");
  error.statusCode = 404;
  throw error;
}

async function serveStatic(request, response, url) {
  let cleanPath;
  try { cleanPath = decodeURIComponent(url.pathname); } catch (_) {
    sendText(response, "Bad request", 400);
    return;
  }
  const relative = cleanPath === "/" ? "index.html" : cleanPath.replace(/^\/+/, "");
  if (relative === "stocks" || relative === "stocks.html") {
    sendText(response, "Stock signals were removed from ghostly.", 410);
    return;
  }
  if (!(await staticAssets.serve(request, response, relative, url.searchParams))) sendText(response, "Not found", 404);
}

function sendJson(response, payload, status = 200) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(payload));
}

function sendText(response, text, status = 200) {
  response.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
  response.end(text);
}

function sendRedirect(response, location, status = 302, extraHeaders = {}) {
  response.writeHead(status, {
    Location: location,
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  response.end();
}

function enforceUserSession(session) {
  if (session && session.userId) return;
  const error = new Error("Please sign in first.");
  error.statusCode = 401;
  throw error;
}

function isGoogleAccountProvider(provider) {
  const value = String(provider || "").trim().toLowerCase();
  return value === "google" || value === "gmail" || value.includes("google") || value.includes("gmail");
}

function enforceGoogleSession(session) {
  enforceUserSession(session);
  if (isGoogleAccountProvider(session.provider)) return;
  const error = new Error("Shared Travel requires a Google sign-in.");
  error.statusCode = 403;
  error.code = "GOOGLE_SESSION_REQUIRED";
  throw error;
}

function getSessionSecret() {
  const source = String(process.env.APP_SESSION_SECRET || process.env.MAIL_TOKEN_ENCRYPTION_KEY || "").trim();
  if (!source) return null;
  return crypto.createHash("sha256").update(source).digest("hex");
}

function signSessionPayload(payloadJson) {
  const secret = getSessionSecret();
  if (!secret) return "";
  return crypto.createHmac("sha256", secret).update(payloadJson).digest("base64url");
}

function serializeSession(session) {
  const payloadJson = JSON.stringify(session);
  const payload = Buffer.from(payloadJson, "utf8").toString("base64url");
  const signature = signSessionPayload(payloadJson);
  if (!signature) return "";
  return `${payload}.${signature}`;
}

function parseCookieHeader(header) {
  const raw = String(header || "");
  if (!raw) return {};
  const result = {};
  raw.split(";").forEach((part) => {
    const index = part.indexOf("=");
    if (index === -1) return;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!key) return;
    result[key] = value;
  });
  return result;
}

function readSessionFromRequest(request) {
  const cookies = parseCookieHeader(request.headers.cookie || "");
  const token = cookies[SESSION_COOKIE_NAME];
  if (!token || !token.includes(".")) return null;
  const [payloadPart, signaturePart] = token.split(".");
  if (!payloadPart || !signaturePart) return null;
  let payloadJson = "";
  try {
    payloadJson = Buffer.from(payloadPart, "base64url").toString("utf8");
  } catch (_) {
    return null;
  }
  const expectedSignature = signSessionPayload(payloadJson);
  if (!expectedSignature || signaturePart !== expectedSignature) return null;
  let parsed;
  try {
    parsed = JSON.parse(payloadJson);
  } catch (_) {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const userId = String(parsed.userId || "").trim().toLowerCase();
  const email = String(parsed.email || "").trim().toLowerCase();
  if (!userId || !email) return null;
  return {
    userId,
    email,
    provider: String(parsed.provider || "").trim() || "User",
    label: String(parsed.label || "").trim() || email,
  };
}

function sessionCookieSecuritySuffix() {
  const publicUrl = String(process.env.MAIL_OAUTH_BASE_URL || process.env.RENDER_EXTERNAL_URL || "");
  return process.env.NODE_ENV === "production" || publicUrl.startsWith("https://") ? "; Secure" : "";
}

function buildSessionCookieValue(session) {
  const token = serializeSession(session);
  if (!token) return "";
  return `${SESSION_COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${sessionCookieSecuritySuffix()}`;
}

function setSessionCookie(response, session) {
  const cookie = buildSessionCookieValue(session);
  if (!cookie) return;
  response.setHeader("Set-Cookie", cookie);
}

function clearSessionCookie(response) {
  response.setHeader(
    "Set-Cookie",
    `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT${sessionCookieSecuritySuffix()}`
  );
}

function sendError(response, error) {
  const status = error.statusCode || 500;
  if (status >= 500) {
    if (error.evidence) console.error("Agent request failed", status);
    else { console.error(error); notifyCriticalError(error, status); }
  }
  if (error.retryAfter) response.setHeader("Retry-After", String(error.retryAfter));
  const body = { error: error.message || "Unexpected server error." };
  if (error.code) body.code = error.code;
  if (error.evidence) body.evidence = error.evidence;
  if (Number.isInteger(error.currentRevision)) {
    body.currentRevision = error.currentRevision;
  }
  sendJson(response, body, status);
}

function notifyCriticalError(error, status) {
  const webhook = String(process.env.ALERT_WEBHOOK_URL || "").trim();
  if (!webhook) return;
  const payload = JSON.stringify({
    source: "daily-space",
    status: status || 500,
    message: error && error.message ? String(error.message).slice(0, 500) : "Unexpected server error",
    at: new Date().toISOString(),
  });
  fetch(webhook, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: payload,
  }).catch((notifyError) => {
    console.error("Alert webhook failed:", notifyError);
  });
}

function installProcessGuards() {
  process.on("unhandledRejection", (reason) => {
    console.error("Unhandled rejection:", reason);
    notifyCriticalError(reason instanceof Error ? reason : new Error(String(reason)), 500);
  });
  process.on("uncaughtException", (error) => {
    console.error("Uncaught exception:", error);
    notifyCriticalError(error, 500);
  });
}

installProcessGuards();

function readJson(request, maxBytes = 1_000_000) {
  return new Promise((resolve, reject) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
      if (body.length > maxBytes) {
        reject(Object.assign(new Error("Request body too large."), { statusCode: 413 }));
        request.destroy();
      }
    });
    request.on("end", () => {
      if (!body) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(body));
      } catch (_) {
        reject(Object.assign(new Error("Invalid JSON body."), { statusCode: 400 }));
      }
    });
    request.on("error", reject);
  });
}

function contentType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return (
    {
      ".html": "text/html; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".js": "text/javascript; charset=utf-8",
      ".json": "application/json; charset=utf-8",
      ".png": "image/png",
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".svg": "image/svg+xml",
      ".webp": "image/webp",
      ".woff2": "font/woff2",
      ".txt": "text/plain; charset=utf-8",
    }[ext] || "application/octet-stream"
  );
}

function normalizeMailProvider(value) {
  const normalized = String(value || "")
    .trim()
    .toLowerCase();
  if (normalized === "google") return "gmail";
  if (normalized === "microsoft") return "outlook";
  if (normalized === "gmail" || normalized === "outlook" || normalized === "icloud" || normalized === "other")
    return normalized;
  return "";
}

function normalizeUserId(userId) {
  return String(userId || "").trim().toLowerCase();
}

function formatProviderLabel(provider) {
  if (provider === "gmail") return "Gmail";
  if (provider === "outlook") return "Outlook";
  if (provider === "icloud") return "iCloud";
  if (provider === "other") return "Other mail";
  return provider;
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || ""));
}

function sanitizeReturnTo(input) {
  const raw = String(input || "/mail.html").trim();
  if (!raw.startsWith("/")) return "/mail.html";
  if (raw.startsWith("//")) return "/mail.html";
  return raw;
}

function withQuery(pathname, params) {
  const path = String(pathname || '/mail.html');
  const hashAt = path.indexOf('#');
  const hash = hashAt >= 0 ? path.slice(hashAt) : '';
  const route = hashAt >= 0 ? path.slice(0,hashAt) : path;
  const queryAt = route.indexOf('?');
  const base = queryAt >= 0 ? route.slice(0,queryAt) : route;
  const query = new URLSearchParams(queryAt >= 0 ? route.slice(queryAt+1) : '');
  for (const [key,value] of Object.entries(params || {})) {
    if (value != null && value !== '') query.set(key,String(value));
  }
  return base + (query.size ? '?' + query.toString() : '') + hash;
}

function getBaseUrl(request) {
  const host = request.headers.host || "localhost:3000";
  const configured = String(process.env.MAIL_OAUTH_BASE_URL || process.env.RENDER_EXTERNAL_URL || "")
    .trim()
    .replace(/\/+$/, "");
  if (configured) return configured;
  return `http://${host}`;
}

function getOauthProviderConfig(provider, request) {
  const baseUrl = getBaseUrl(request);
  if (provider === "gmail") {
    const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
    const redirectUri = process.env.GOOGLE_OAUTH_REDIRECT_URI || `${baseUrl}/api/mail/oauth/google/callback`;
    if (!clientId || !clientSecret) {
      const error = new Error("Google OAuth env is missing (GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET).");
      error.statusCode = 500;
      throw error;
    }
    return {
      clientId,
      clientSecret,
      redirectUri,
      scope: GOOGLE_WORKSPACE_SCOPES,
      authUrl: "https://accounts.google.com/o/oauth2/v2/auth",
      tokenUrl: "https://oauth2.googleapis.com/token",
    };
  }

  if (provider === "outlook") {
    const clientId = process.env.MICROSOFT_OAUTH_CLIENT_ID;
    const clientSecret = process.env.MICROSOFT_OAUTH_CLIENT_SECRET;
    const redirectUri = process.env.MICROSOFT_OAUTH_REDIRECT_URI || `${baseUrl}/api/mail/oauth/outlook/callback`;
    if (!clientId || !clientSecret) {
      const error = new Error(
        "Microsoft OAuth env is missing (MICROSOFT_OAUTH_CLIENT_ID / MICROSOFT_OAUTH_CLIENT_SECRET)."
      );
      error.statusCode = 500;
      throw error;
    }
    return {
      clientId,
      clientSecret,
      redirectUri,
      scope: OUTLOOK_WORKSPACE_SCOPES,
      authUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
      tokenUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    };
  }

  const error = new Error("Unsupported OAuth provider.");
  error.statusCode = 400;
  throw error;
}

function getGoogleSignInConfig(request) {
  const baseUrl = getBaseUrl(request);
  const clientId = process.env.GOOGLE_SIGNIN_CLIENT_ID || process.env.GOOGLE_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_SIGNIN_CLIENT_SECRET || process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  const redirectUri = process.env.GOOGLE_SIGNIN_REDIRECT_URI || `${baseUrl}/api/auth/google/callback`;
  if (!clientId || !clientSecret) {
    const error = new Error(
      "Google sign-in env is missing (GOOGLE_SIGNIN_CLIENT_ID / GOOGLE_SIGNIN_CLIENT_SECRET, or GOOGLE_OAUTH_* fallback)."
    );
    error.statusCode = 500;
    throw error;
  }
  return {
    clientId,
    clientSecret,
    redirectUri,
    scope: GOOGLE_WORKSPACE_SCOPES,
    authUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
  };
}

function getOutlookSignInConfig(request) {
  const baseUrl = getBaseUrl(request);
  const clientId = process.env.MICROSOFT_SIGNIN_CLIENT_ID || process.env.MICROSOFT_OAUTH_CLIENT_ID;
  const clientSecret = process.env.MICROSOFT_SIGNIN_CLIENT_SECRET || process.env.MICROSOFT_OAUTH_CLIENT_SECRET;
  const redirectUri = process.env.MICROSOFT_SIGNIN_REDIRECT_URI || `${baseUrl}/api/auth/outlook/callback`;
  if (!clientId || !clientSecret) {
    const error = new Error(
      "Microsoft sign-in env is missing (MICROSOFT_SIGNIN_CLIENT_ID / MICROSOFT_SIGNIN_CLIENT_SECRET, or MICROSOFT_OAUTH_* fallback)."
    );
    error.statusCode = 500;
    throw error;
  }
  return {
    clientId,
    clientSecret,
    redirectUri,
    scope: OUTLOOK_WORKSPACE_SCOPES,
    authUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    tokenUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
  };
}

function getWeChatSignInConfig(request) {
  const baseUrl = getBaseUrl(request);
  const clientId = process.env.WECHAT_OAUTH_APP_ID;
  const clientSecret = process.env.WECHAT_OAUTH_APP_SECRET;
  const redirectUri = process.env.WECHAT_SIGNIN_REDIRECT_URI || `${baseUrl}/api/auth/wechat/callback`;
  if (!clientId || !clientSecret) {
    const error = new Error("WeChat OAuth env is missing (WECHAT_OAUTH_APP_ID / WECHAT_OAUTH_APP_SECRET).");
    error.statusCode = 500;
    throw error;
  }
  return {
    clientId,
    clientSecret,
    redirectUri,
    scope: "snsapi_login",
    authUrl: "https://open.weixin.qq.com/connect/qrconnect",
  };
}

function buildWeChatAuthUrl(config, state) {
  const params = new URLSearchParams({
    appid: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: "code",
    scope: config.scope || "snsapi_login",
    state,
  });
  return `${config.authUrl}?${params.toString()}#wechat_redirect`;
}

async function exchangeWeChatCode(config, code) {
  const params = new URLSearchParams({
    appid: config.clientId,
    secret: config.clientSecret,
    code,
    grant_type: "authorization_code",
  });
  const response = await fetch(`https://api.weixin.qq.com/sns/oauth2/access_token?${params.toString()}`);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.errcode) {
    const error = new Error(payload.errmsg || "WeChat token exchange failed.");
    error.statusCode = 502;
    throw error;
  }
  if (!payload.access_token || !payload.openid) {
    const error = new Error("WeChat token response missing access_token or openid.");
    error.statusCode = 502;
    throw error;
  }
  return payload;
}

async function fetchWeChatUserInfo(accessToken, openid) {
  if (!accessToken || !openid) return {};
  try {
    const params = new URLSearchParams({
      access_token: accessToken,
      openid,
    });
    const response = await fetch(`https://api.weixin.qq.com/sns/userinfo?${params.toString()}`);
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload.errcode) return {};
    return payload && typeof payload === "object" ? payload : {};
  } catch (_) {
    return {};
  }
}

function parseJwtClaims(jwt) {
  const token = String(jwt || "").trim();
  if (!token || !token.includes(".")) return {};
  const parts = token.split(".");
  if (parts.length < 2) return {};
  try {
    const normalized = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4 || 4)) % 4);
    const decoded = Buffer.from(padded, "base64").toString("utf8");
    const parsed = JSON.parse(decoded);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (_) {
    return {};
  }
}

function resolveDisplayName(profile, tokenClaims, email, fallback) {
  const fromProfile =
    profile?.name ||
    profile?.displayName ||
    [profile?.given_name, profile?.family_name].filter(Boolean).join(" ").trim() ||
    tokenClaims?.name ||
    [tokenClaims?.given_name, tokenClaims?.family_name].filter(Boolean).join(" ").trim();
  if (fromProfile) return String(fromProfile).trim();
  if (email && email.includes("@")) {
    return email.split("@")[0];
  }
  return fallback;
}

function buildSignInAuthUrl(provider, config, state, options) {
  const forceConsent = Boolean(options && options.forceConsent);
  const params = new URLSearchParams({
    response_type: "code",
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    scope: config.scope,
    state,
  });
  if (provider === "google") {
    params.set("access_type", "offline");
    params.set("include_granted_scopes", "true");
    params.set("prompt", forceConsent ? "consent" : "select_account");
    if (options?.loginHint) params.set("login_hint", String(options.loginHint));
  } else if (provider === "outlook") {
    params.set("response_mode", "query");
    params.set("prompt", forceConsent ? "consent" : "select_account");
  }
  return `${config.authUrl}?${params.toString()}`;
}

function buildOauthAuthUrl(provider, config, state, emailHint) {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    scope: config.scope,
    state,
  });
  if (provider === "gmail") {
    params.set("access_type", "offline");
    params.set("include_granted_scopes", "true");
    params.set("prompt", "consent");
    if (emailHint) params.set("login_hint", emailHint);
  } else if (provider === "outlook") {
    params.set("response_mode", "query");
    params.set("prompt", "select_account");
    if (emailHint) params.set("login_hint", emailHint);
  }
  return `${config.authUrl}?${params.toString()}`;
}

async function exchangeOauthCode(provider, config, code) {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: config.clientId,
    client_secret: config.clientSecret,
    code,
    redirect_uri: config.redirectUri,
  });
  const response = await fetch(config.tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.access_token) {
    const message = payload.error_description || payload.error || "Token exchange failed.";
    const error = new Error(`${formatProviderLabel(provider)} OAuth token exchange failed: ${message}`);
    error.statusCode = 502;
    throw error;
  }
  return payload;
}

async function fetchOauthProfile(provider, accessToken) {
  if (provider === "gmail") {
    const response = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(payload.error_description || "Unable to read Google profile.");
      error.statusCode = 502;
      throw error;
    }
    return payload;
  }
  if (provider === "outlook") {
    const response = await fetch("https://graph.microsoft.com/v1.0/me", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(payload.error?.message || "Unable to read Microsoft profile.");
      error.statusCode = 502;
      throw error;
    }
    return payload;
  }
  const error = new Error("Unsupported OAuth profile provider.");
  error.statusCode = 400;
  throw error;
}

function getTokenEncryptionKey() {
  const encoded = String(process.env.MAIL_TOKEN_ENCRYPTION_KEY || "").trim();
  if (!encoded) {
    const error = new Error("MAIL_TOKEN_ENCRYPTION_KEY is required for secure token storage.");
    error.statusCode = 500;
    throw error;
  }
  let key;
  try {
    key = Buffer.from(encoded, "base64");
  } catch (_) {
    key = null;
  }
  if (!key || key.length !== 32) {
    const error = new Error("MAIL_TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key.");
    error.statusCode = 500;
    throw error;
  }
  return key;
}

function sealToken(value) {
  const key = getTokenEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(String(value), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
}

function openToken(value) {
  const raw = String(value || "");
  if (!raw.startsWith("enc:v1:")) {
    const error = new Error("Token format is invalid.");
    error.statusCode = 500;
    throw error;
  }
  const parts = raw.split(":");
  if (parts.length !== 5) {
    const error = new Error("Token format is invalid.");
    error.statusCode = 500;
    throw error;
  }
  const [, , ivBase64, tagBase64, dataBase64] = parts;
  const key = getTokenEncryptionKey();
  const iv = Buffer.from(ivBase64, "base64");
  const tag = Buffer.from(tagBase64, "base64");
  const data = Buffer.from(dataBase64, "base64");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

function escapeImapQuoted(value) {
  return String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

async function verifyIcloudImapLogin(email, appPassword) {
  const host = process.env.ICLOUD_IMAP_HOST || "imap.mail.me.com";
  const port = Number(process.env.ICLOUD_IMAP_PORT || 993);
  const timeoutMs = Number(process.env.ICLOUD_IMAP_TIMEOUT_MS || 12_000);

  return new Promise((resolve, reject) => {
    const socket = tls.connect(
      {
        host,
        port,
        servername: host,
      },
      () => {
        const loginCommand = `a001 LOGIN "${escapeImapQuoted(email)}" "${escapeImapQuoted(
          appPassword.replace(/\s+/g, "")
        )}"\r\n`;
        socket.write(loginCommand);
      }
    );

    let settled = false;
    let transcript = "";

    const finishOk = () => {
      if (settled) return;
      settled = true;
      socket.end("a002 LOGOUT\r\n");
      resolve();
    };

    const finishError = (message) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      const error = new Error(message);
      error.statusCode = 401;
      reject(error);
    };

    socket.setEncoding("utf8");
    socket.setTimeout(timeoutMs, () => {
      finishError("iCloud IMAP verification timed out. Please try again.");
    });
    socket.on("error", (error) => {
      if (settled) return;
      settled = true;
      const wrapped = new Error(`Unable to reach iCloud IMAP: ${error.message || "network error"}`);
      wrapped.statusCode = 502;
      reject(wrapped);
    });
    socket.on("data", (chunk) => {
      transcript += chunk;
      if (/^a001 OK\b/m.test(transcript)) {
        finishOk();
        return;
      }
      if (/^a001 (NO|BAD)\b/m.test(transcript)) {
        finishError("iCloud login rejected. Use your Apple app-specific password.");
      }
    });
  });
}

async function fetchRecentMessagesForAccount(account, limit, request) {
  const ready = await ensureFreshMailAccount(account, request);
  if (ready.provider === "gmail") {
    return fetchRecentGmailMessages(ready, limit);
  }
  if (ready.provider === "outlook") {
    return fetchRecentOutlookMessages(ready, limit);
  }
  if (ready.provider === "icloud") {
    return fetchRecentIcloudMessages(ready, limit);
  }
  return [];
}

function decodeBase64Url(value) {
  const normalized = String(value || "").replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(normalized, "base64");
}

function plainTextFromHtml(value) {
  return String(value || "")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#(?:39|x27);/gi, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

async function extractPdfText(buffer) {
  let library;
  try {
    library = require("pdf-parse");
  } catch (_) {
    const error = new Error("PDF import is unavailable on this server.");
    error.statusCode = 503;
    throw error;
  }

  if (typeof library === "function") {
    const result = await library(buffer);
    return String(result?.text || "").trim().slice(0, 60_000);
  }
  const PDFParse = library?.PDFParse || library?.default?.PDFParse;
  if (typeof PDFParse === "function") {
    const parser = new PDFParse({ data: buffer });
    try {
      const result = await parser.getText();
      return String(result?.text || "").trim().slice(0, 60_000);
    } finally {
      await parser.destroy?.();
    }
  }
  const error = new Error("Installed PDF parser is unsupported.");
  error.statusCode = 500;
  throw error;
}

function collectGmailParts(part, collected) {
  if (!part || typeof part !== "object") return;
  const mimeType = String(part.mimeType || "").toLowerCase();
  const filename = String(part.filename || "").trim();
  const data = part.body?.data;
  if (data && (mimeType === "text/plain" || mimeType === "text/html")) {
    const decoded = decodeBase64Url(data).toString("utf8");
    collected.bodyChunks.push(mimeType === "text/html" ? plainTextFromHtml(decoded) : decoded);
  }
  if (
    (mimeType === "application/pdf" || filename.toLowerCase().endsWith(".pdf")) &&
    (data || part.body?.attachmentId)
  ) {
    collected.pdfParts.push({
      filename: filename || "Booking confirmation.pdf",
      data: data || null,
      attachmentId: part.body?.attachmentId || null,
      size: Number(part.body?.size || 0),
    });
  }
  const children = Array.isArray(part.parts) ? part.parts : [];
  children.forEach((child) => collectGmailParts(child, collected));
}

async function fetchGmailBookingSource(account, messageId) {
  const accessToken = openToken(account.accessToken);
  const response = await fetch(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}?format=full`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw mailReauthError("Gmail access expired. Reconnect to continue.");
    }
    const error = new Error(payload.error?.message || "Unable to read Gmail message.");
    error.statusCode = 502;
    throw error;
  }
  const headers = Array.isArray(payload.payload?.headers) ? payload.payload.headers : [];
  const getHeader = (name) =>
    headers.find((item) => String(item.name || "").toLowerCase() === name)?.value || "";
  const collected = { bodyChunks: [], pdfParts: [] };
  collectGmailParts(payload.payload, collected);
  const pdfTexts = [];
  const attachmentNames = [];
  let pdfBytes = 0;
  for (const part of collected.pdfParts.slice(0, 4)) {
    if (part.size > 5_000_000 || pdfBytes + part.size > 8_000_000) continue;
    let buffer = part.data ? decodeBase64Url(part.data) : null;
    if (!buffer && part.attachmentId) {
      const attachmentResponse = await fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(
          messageId
        )}/attachments/${encodeURIComponent(part.attachmentId)}`,
        { headers: { Authorization: `Bearer ${accessToken}` } }
      );
      const attachmentPayload = await attachmentResponse.json().catch(() => ({}));
      if (attachmentResponse.ok && attachmentPayload.data) {
        buffer = decodeBase64Url(attachmentPayload.data);
      }
    }
    if (!buffer || buffer.length > 5_000_000 || pdfBytes + buffer.length > 8_000_000) continue;
    pdfBytes += buffer.length;
    pdfTexts.push(await extractPdfText(buffer));
    attachmentNames.push(part.filename);
    if (pdfTexts.length >= 2) break;
  }
  return {
    message: {
      id: messageId,
      subject: getHeader("subject") || "(No subject)",
      from: getHeader("from") || "Unknown sender",
      receivedAt: payload.internalDate ? new Date(Number(payload.internalDate)).toISOString() : null,
    },
    bodyText: collected.bodyChunks.join("\n\n").slice(0, 60_000),
    pdfTexts,
    attachmentNames,
  };
}

async function fetchOutlookBookingSource(account, messageId) {
  const accessToken = openToken(account.accessToken);
  const detailUrl = new URL(
    `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(messageId)}`
  );
  detailUrl.searchParams.set("$select", "id,subject,receivedDateTime,from,body,hasAttachments");
  const response = await fetch(detailUrl, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw mailReauthError("Outlook access expired. Reconnect to continue.");
    }
    const error = new Error(payload.error?.message || "Unable to read Outlook message.");
    error.statusCode = 502;
    throw error;
  }
  const pdfTexts = [];
  const attachmentNames = [];
  let pdfBytes = 0;
  if (payload.hasAttachments) {
    const attachmentsResponse = await fetch(
      `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(
        messageId
      )}/attachments?$select=id,name,contentType,size,contentBytes`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    const attachmentsPayload = await attachmentsResponse.json().catch(() => ({}));
    const attachments = Array.isArray(attachmentsPayload.value) ? attachmentsPayload.value : [];
    for (const attachment of attachments.slice(0, 8)) {
      const name = String(attachment.name || "");
      const isPdf =
        String(attachment.contentType || "").toLowerCase() === "application/pdf" ||
        name.toLowerCase().endsWith(".pdf");
      const size = Number(attachment.size || 0);
      if (!isPdf || size > 5_000_000 || pdfBytes + size > 8_000_000 || !attachment.contentBytes) continue;
      const buffer = Buffer.from(attachment.contentBytes, "base64");
      if (pdfBytes + buffer.length > 8_000_000) continue;
      pdfBytes += buffer.length;
      pdfTexts.push(await extractPdfText(buffer));
      attachmentNames.push(name || "Booking confirmation.pdf");
      if (pdfTexts.length >= 2) break;
    }
  }
  const bodyContent = String(payload.body?.content || "");
  return {
    message: {
      id: messageId,
      subject: payload.subject || "(No subject)",
      from: payload.from?.emailAddress?.address || payload.from?.emailAddress?.name || "Unknown sender",
      receivedAt: payload.receivedDateTime || null,
    },
    bodyText:
      String(payload.body?.contentType || "").toLowerCase() === "html"
        ? plainTextFromHtml(bodyContent).slice(0, 60_000)
        : bodyContent.slice(0, 60_000),
    pdfTexts,
    attachmentNames,
  };
}

async function fetchMailBookingSource(account, messageId, request) {
  const ready = await ensureFreshMailAccount(account, request);
  if (ready.provider === "gmail") return fetchGmailBookingSource(ready, messageId);
  if (ready.provider === "outlook") return fetchOutlookBookingSource(ready, messageId);
  const error = new Error("Booking import from iCloud mail is not supported yet. Upload the PDF instead.");
  error.statusCode = 400;
  throw error;
}

function mailReauthError(message) {
  const error = new Error(message || "Mailbox access expired. Reconnect to continue.");
  error.statusCode = 401;
  error.code = "mail_reauth_required";
  return error;
}

async function ensureFreshMailAccount(account, request) {
  if (!account) throw mailReauthError("Mail account not found.");
  if (account.provider === "icloud") {
    if (!account.refreshToken) throw mailReauthError("iCloud app-specific password missing for this account.");
    return account;
  }
  if (account.provider !== "gmail" && account.provider !== "outlook") return account;

  const expiresAtMs = account.expiresAt ? Date.parse(account.expiresAt) : NaN;
  const stillFresh = Number.isFinite(expiresAtMs) && expiresAtMs > Date.now() + 60_000;
  if (account.accessToken && (stillFresh || !Number.isFinite(expiresAtMs))) {
    return account;
  }
  if (!account.refreshToken) {
    if (account.accessToken && !Number.isFinite(expiresAtMs)) return account;
    throw mailReauthError("Mailbox not authorized for reading. Connect Gmail or Outlook again.");
  }

  const config = getTokenClientConfig(account, request);
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    client_id: config.clientId,
    client_secret: config.clientSecret,
    refresh_token: openToken(account.refreshToken),
  });
  if (account.provider === "outlook") {
    body.set("scope", config.scope);
  }
  const response = await fetch(config.tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.access_token) {
    throw mailReauthError(
      payload.error_description || payload.error || "Mailbox access expired. Reconnect to continue."
    );
  }

  const encryptedAccessToken = sealToken(payload.access_token);
  const encryptedRefreshToken = payload.refresh_token
    ? sealToken(payload.refresh_token)
    : account.refreshToken;
  const expiresAt = payload.expires_in
    ? new Date(Date.now() + Number(payload.expires_in) * 1000).toISOString()
    : account.expiresAt;
  upsertMailAccount({
    userId: account.userId,
    provider: account.provider,
    email: account.email,
    accessToken: encryptedAccessToken,
    refreshToken: encryptedRefreshToken,
    tokenType: payload.token_type || account.tokenType || "Bearer",
    scope: payload.scope || account.scope || null,
    expiresAt,
    profile: account.profile || {},
  });
  return {
    ...account,
    accessToken: encryptedAccessToken,
    refreshToken: encryptedRefreshToken,
    tokenType: payload.token_type || account.tokenType || "Bearer",
    scope: payload.scope || account.scope || null,
    expiresAt,
  };
}

function persistMailboxFromOauth(input) {
  const email = String(input.email || "").trim().toLowerCase();
  const userId = String(input.userId || email).trim().toLowerCase();
  const token = input.token || {};
  if (!userId || !email || !token.access_token) return null;
  return upsertMailAccount({
    userId,
    provider: input.provider,
    email,
    accessToken: sealToken(token.access_token),
    refreshToken: token.refresh_token ? sealToken(token.refresh_token) : null,
    tokenType: token.token_type || "Bearer",
    scope: input.scope || token.scope || null,
    expiresAt: token.expires_in
      ? new Date(Date.now() + Number(token.expires_in) * 1000).toISOString()
      : null,
    profile: {
      source: input.source || "oauth",
      displayName: input.profile?.name || input.profile?.displayName || null,
      id: input.profile?.sub || input.profile?.id || null,
      raw: input.profile || {},
    },
  });
}

function getTokenClientConfig(account, request) {
  const source = String(account?.profile?.source || "").toLowerCase();
  if (account?.provider === "gmail" && source === "google-signin") {
    return getGoogleSignInConfig(request);
  }
  if (account?.provider === "outlook" && source === "outlook-signin") {
    return getOutlookSignInConfig(request);
  }
  return getOauthProviderConfig(account.provider, request);
}

async function loadReadyMailbox(session, provider, request) {
  const listed = listMailAccounts(session.userId).find(
    (account) => account.provider === provider && account.hasCredentials
  );
  if (!listed) return null;
  const full = getMailAccountById(session.userId, listed.id);
  if (!full) return null;
  return ensureFreshMailAccount(full, request);
}

async function listWorkspaceCalendarEvents(session, request, fromIso, toIso) {
  const from = /^\d{4}-\d{2}-\d{2}$/.test(fromIso) ? fromIso : new Date().toISOString().slice(0, 10);
  const to = /^\d{4}-\d{2}-\d{2}$/.test(toIso) ? toIso : from;
  const events = [];
  let provider = "";
  let connected = false;
  const gmail = await loadReadyMailbox(session, "gmail", request).catch(() => null);
  if (gmail) {
    connected = true;
    provider = "google";
    const googleEvents = await fetchGoogleCalendarEvents(gmail, from, to).catch(() => []);
    events.push(...googleEvents);
  }
  const outlook = await loadReadyMailbox(session, "outlook", request).catch(() => null);
  if (outlook) {
    connected = true;
    if (!provider) provider = "outlook";
    const graphEvents = await fetchOutlookCalendarEvents(outlook, from, to).catch(() => []);
    events.push(...graphEvents);
  }
  return { connected, provider, events };
}

async function createWorkspaceCalendarEvent(session, request, body) {
  const gmail = await loadReadyMailbox(session, "gmail", request).catch(() => null);
  if (gmail) {
    const event = await createGoogleCalendarEvent(gmail, body || {});
    return { connected: true, provider: "google", event };
  }
  const outlook = await loadReadyMailbox(session, "outlook", request).catch(() => null);
  if (outlook) {
    const event = await createOutlookCalendarEvent(outlook, body || {});
    return { connected: true, provider: "outlook", event };
  }
  return { connected: false, event: null, reason: "mailbox_required" };
}

/**
 * Mailboxes to try for an event this app created, preferred provider first.
 * The id alone does not say which calendar holds it, so the other provider is
 * tried when the preferred one does not know the event.
 */
async function calendarMailboxes(session, request, preferred) {
  const order = preferred === "outlook" ? ["outlook", "gmail"] : ["gmail", "outlook"];
  const boxes = [];
  for (const provider of order) {
    const account = await loadReadyMailbox(session, provider, request).catch(() => null);
    if (account?.accessToken) boxes.push({ provider: provider === "gmail" ? "google" : "outlook", account });
  }
  return boxes;
}

function calendarEventUrl(provider, eventId) {
  const id = encodeURIComponent(eventId);
  return provider === "google"
    ? `https://www.googleapis.com/calendar/v3/calendars/primary/events/${id}`
    : `https://graph.microsoft.com/v1.0/me/events/${id}`;
}

/** Event fields for a PATCH: switching between timed and all-day clears the other form. */
function calendarPatchBody(provider, input) {
  if (provider === "google") {
    const body = buildGoogleEventBody(input);
    if (!body) return null;
    if (body.start.date) {
      body.start = { date: body.start.date, dateTime: null, timeZone: null };
      body.end = { date: body.end.date, dateTime: null, timeZone: null };
    } else {
      body.start = { ...body.start, date: null };
      body.end = { ...body.end, date: null };
    }
    return body;
  }
  const body = buildGraphEventBody(input);
  if (!body) return null;
  if (!body.isAllDay) body.isAllDay = false;
  return body;
}

async function updateWorkspaceCalendarEvent(session, request, eventId, body, preferred) {
  const boxes = await calendarMailboxes(session, request, preferred);
  if (!boxes.length) return { connected: false, ok: false, reason: "mailbox_required" };
  for (const { provider, account } of boxes) {
    const patch = calendarPatchBody(provider, body || {});
    if (!patch) return { connected: true, ok: false, reason: "invalid_event" };
    const response = await fetch(calendarEventUrl(provider, eventId), {
      method: "PATCH",
      headers: { Authorization: `Bearer ${openToken(account.accessToken)}`, "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    }).catch(() => null);
    if (!response) continue;
    if (response.status === 404 || response.status === 410) continue;
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) return { connected: true, ok: false, provider, reason: "provider_error" };
    return { connected: true, ok: true, provider, event: provider === "google" ? googleEventToWorkspace(payload) : graphEventToWorkspace(payload) };
  }
  // No connected calendar knows the event (for example it was deleted there): nothing to update.
  return { connected: true, ok: true, gone: true };
}

async function deleteWorkspaceCalendarEvent(session, request, eventId, preferred) {
  const boxes = await calendarMailboxes(session, request, preferred);
  if (!boxes.length) return { connected: false, ok: false, reason: "mailbox_required" };
  let failed = null;
  for (const { provider, account } of boxes) {
    const response = await fetch(calendarEventUrl(provider, eventId), {
      method: "DELETE",
      headers: { Authorization: `Bearer ${openToken(account.accessToken)}` },
    }).catch(() => null);
    if (!response) { failed = provider; continue; }
    if (response.ok) return { connected: true, ok: true, provider, deleted: true };
    if (response.status !== 404 && response.status !== 410) failed = provider;
  }
  return failed
    ? { connected: true, ok: false, provider: failed, reason: "provider_error" }
    : { connected: true, ok: true, gone: true };
}

async function fetchGoogleCalendarEvents(account, fromIso, toIso) {
  if (!account.accessToken) return [];
  const accessToken = openToken(account.accessToken);
  const params = new URLSearchParams({
    timeMin: `${fromIso}T00:00:00Z`,
    timeMax: `${toIso}T23:59:59Z`,
    singleEvents: "true",
    orderBy: "startTime",
    maxResults: "250",
  });
  const response = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events?${params.toString()}`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) return [];
  return (Array.isArray(payload.items) ? payload.items : [])
    .map((item) => googleEventToWorkspace(item))
    .filter(Boolean);
}

async function fetchOutlookCalendarEvents(account, fromIso, toIso) {
  if (!account.accessToken) return [];
  const accessToken = openToken(account.accessToken);
  const params = new URLSearchParams({
    startDateTime: `${fromIso}T00:00:00`,
    endDateTime: `${toIso}T23:59:59`,
    $top: "250",
  });
  const response = await fetch(
    `https://graph.microsoft.com/v1.0/me/calendarView?${params.toString()}`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Prefer: 'outlook.timezone="UTC"',
      },
    }
  );
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) return [];
  return (Array.isArray(payload.value) ? payload.value : [])
    .map((item) => graphEventToWorkspace(item))
    .filter(Boolean);
}

async function createGoogleCalendarEvent(account, body) {
  const eventBody = buildGoogleEventBody(body);
  if (!eventBody || !account.accessToken) return null;
  const accessToken = openToken(account.accessToken);
  const response = await fetch("https://www.googleapis.com/calendar/v3/calendars/primary/events", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(eventBody),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) return null;
  return googleEventToWorkspace(payload);
}

async function createOutlookCalendarEvent(account, body) {
  const eventBody = buildGraphEventBody(body);
  if (!eventBody || !account.accessToken) return null;
  const accessToken = openToken(account.accessToken);
  const response = await fetch("https://graph.microsoft.com/v1.0/me/events", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(eventBody),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) return null;
  return graphEventToWorkspace(payload);
}

async function fetchRecentGmailMessages(account, limit) {
  if (!account.accessToken) {
    throw mailReauthError("Gmail token missing for this account.");
  }
  const accessToken = openToken(account.accessToken);
  const listUrl = new URL("https://gmail.googleapis.com/gmail/v1/users/me/messages");
  listUrl.searchParams.set("maxResults", String(limit));
  listUrl.searchParams.set("q", "in:inbox");
  const listResponse = await fetch(listUrl, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const listPayload = await listResponse.json().catch(() => ({}));
  if (!listResponse.ok) {
    if (listResponse.status === 401 || listResponse.status === 403) {
      throw mailReauthError("Gmail access expired. Reconnect to continue.");
    }
    const error = new Error(
      listPayload.error?.message || listPayload.error_description || "Unable to read Gmail inbox list."
    );
    error.statusCode = 502;
    throw error;
  }
  const ids = Array.isArray(listPayload.messages) ? listPayload.messages.map((item) => item.id).filter(Boolean) : [];
  const tasks = ids.map(async (id) => {
    const detailResponse = await fetch(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=full`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
    const detailPayload = await detailResponse.json().catch(() => ({}));
    if (!detailResponse.ok) return null;
    const headers = Array.isArray(detailPayload.payload?.headers) ? detailPayload.payload.headers : [];
    const getHeader = (name) => headers.find((item) => String(item.name || "").toLowerCase() === name)?.value || "";
    return {
      id,
      subject: getHeader("subject") || "(No subject)",
      from: getHeader("from") || "Unknown sender",
      receivedAt: detailPayload.internalDate ? new Date(Number(detailPayload.internalDate)).toISOString() : null,
      snippet: String(detailPayload.snippet || "").trim().slice(0, 280),
      threadId: String(detailPayload.threadId || id),
      ...gmailSignals(detailPayload.labelIds),
    };
  });
  const results = await Promise.all(tasks);
  return results.filter(Boolean);
}

/** Gmail's own labels are the strongest importance hints available without reading the body. */
function gmailSignals(labelIds) {
  const labels = new Set(Array.isArray(labelIds) ? labelIds : []);
  const category = ["PROMOTIONS", "SOCIAL", "UPDATES", "FORUMS"].find(name => labels.has(`CATEGORY_${name}`));
  return { unread: labels.has("UNREAD"), starred: labels.has("STARRED"), markedImportant: labels.has("IMPORTANT"), category: category ? category.toLowerCase() : "primary" };
}

async function fetchRecentOutlookMessages(account, limit) {
  if (!account.accessToken) {
    throw mailReauthError("Outlook token missing for this account.");
  }
  const accessToken = openToken(account.accessToken);
  const url = new URL("https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages");
  url.searchParams.set("$top", String(limit));
  url.searchParams.set("$select", "id,subject,receivedDateTime,from,bodyPreview,isRead,importance,flag,inferenceClassification");
  url.searchParams.set("$orderby", "receivedDateTime DESC");
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw mailReauthError("Outlook access expired. Reconnect to continue.");
    }
    const error = new Error(payload.error?.message || "Unable to read Outlook inbox.");
    error.statusCode = 502;
    throw error;
  }
  const rows = Array.isArray(payload.value) ? payload.value : [];
  return rows.map((item) => ({
    id: item.id,
    subject: item.subject || "(No subject)",
    from: item.from?.emailAddress?.address || item.from?.emailAddress?.name || "Unknown sender",
    receivedAt: item.receivedDateTime || null,
    snippet: String(item.bodyPreview || "").trim().slice(0, 280),
    unread: item.isRead === false,
    starred: item.flag?.flagStatus === "flagged",
    markedImportant: item.importance === "high",
    category: item.inferenceClassification === "other" ? "updates" : "primary",
  }));
}

async function fetchRecentIcloudMessages(account, limit) {
  if (!account.refreshToken) {
    const error = new Error("iCloud app-specific password missing for this account.");
    error.statusCode = 400;
    throw error;
  }
  const appPassword = openToken(account.refreshToken);
  return fetchIcloudImapEnvelopeList(account.email, appPassword, limit);
}

async function fetchIcloudImapEnvelopeList(email, appPassword, limit) {
  const host = process.env.ICLOUD_IMAP_HOST || "imap.mail.me.com";
  const port = Number(process.env.ICLOUD_IMAP_PORT || 993);
  const timeoutMs = Number(process.env.ICLOUD_IMAP_TIMEOUT_MS || 12_000);

  return new Promise((resolve, reject) => {
    const socket = tls.connect(
      {
        host,
        port,
        servername: host,
      },
      () => {
        socket.write(
          `a001 LOGIN "${escapeImapQuoted(email)}" "${escapeImapQuoted(appPassword.replace(/\s+/g, ""))}"\r\n`
        );
      }
    );

    socket.setEncoding("utf8");
    socket.setTimeout(timeoutMs, () => {
      socket.destroy();
      reject(Object.assign(new Error("iCloud IMAP read timed out."), { statusCode: 504 }));
    });
    socket.on("error", (error) => {
      reject(Object.assign(new Error(`Unable to read iCloud inbox: ${error.message || "network error"}`), { statusCode: 502 }));
    });

    let stage = "login";
    let buffer = "";
    let searchResult = "";
    let fetchResult = "";

    socket.on("data", (chunk) => {
      buffer += chunk;
      if (stage === "login") {
        if (/^a001 OK\b/m.test(buffer)) {
          stage = "select";
          buffer = "";
          socket.write("a002 SELECT INBOX\r\n");
          return;
        }
        if (/^a001 (NO|BAD)\b/m.test(buffer)) {
          socket.destroy();
          reject(Object.assign(new Error("iCloud login rejected while reading inbox."), { statusCode: 401 }));
        }
      }
      if (stage === "select") {
        if (/^a002 OK\b/m.test(buffer)) {
          stage = "search";
          buffer = "";
          socket.write("a003 SEARCH ALL\r\n");
          return;
        }
        if (/^a002 (NO|BAD)\b/m.test(buffer)) {
          socket.destroy();
          reject(Object.assign(new Error("Unable to select iCloud INBOX."), { statusCode: 502 }));
        }
      }
      if (stage === "search") {
        const searchMatch = buffer.match(/\* SEARCH ([\d ]*)\r?\n/i);
        if (searchMatch) {
          searchResult = searchMatch[1] || "";
        }
        if (/^a003 OK\b/m.test(buffer)) {
          const ids = searchResult
            .trim()
            .split(/\s+/)
            .filter(Boolean)
            .map((value) => Number(value))
            .filter((value) => Number.isFinite(value));
          const selected = ids.slice(-limit);
          if (!selected.length) {
            socket.end("a999 LOGOUT\r\n");
            resolve([]);
            return;
          }
          stage = "fetch";
          buffer = "";
          socket.write(`a004 FETCH ${selected.join(",")} (ENVELOPE)\r\n`);
          return;
        }
        if (/^a003 (NO|BAD)\b/m.test(buffer)) {
          socket.destroy();
          reject(Object.assign(new Error("Unable to search iCloud inbox."), { statusCode: 502 }));
        }
      }
      if (stage === "fetch") {
        fetchResult += chunk;
        if (/^a004 OK\b/m.test(fetchResult)) {
          const messages = parseImapEnvelopeFetch(fetchResult).slice(-limit).reverse();
          socket.end("a999 LOGOUT\r\n");
          resolve(messages);
        } else if (/^a004 (NO|BAD)\b/m.test(fetchResult)) {
          socket.destroy();
          reject(Object.assign(new Error("Unable to fetch iCloud message envelopes."), { statusCode: 502 }));
        }
      }
    });
  });
}

function parseImapEnvelopeFetch(raw) {
  const matches = [...raw.matchAll(/\* (\d+) FETCH .*?ENVELOPE \("([^"]*)" "([^"]*)" \(\("([^"]*)" (?:NIL|"([^"]*)") "([^"]*)" "([^"]*)"\)\) .*?\)\r?\n/gs)];
  return matches.map((match) => {
    const seq = match[1];
    const dateRaw = match[2];
    const subject = match[3] || "(No subject)";
    const fromName = match[4] && match[4] !== "NIL" ? match[4] : "";
    const mailbox = match[6] || "";
    const host = match[7] || "";
    const fromAddress = mailbox && host ? `${mailbox}@${host}` : fromName || "Unknown sender";
    let receivedAt = null;
    const parsedDate = Date.parse(dateRaw);
    if (Number.isFinite(parsedDate)) receivedAt = new Date(parsedDate).toISOString();
    return {
      id: `imap-${seq}`,
      subject,
      from: fromName ? `${fromName} <${fromAddress}>` : fromAddress,
      receivedAt,
      snippet: "",
    };
  });
}

function loadEnv() {
  const envPath = path.join(ROOT_DIR, ".env");
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const index = trimmed.indexOf("=");
    if (index === -1) continue;
    const key = trimmed.slice(0, index).trim();
    const value = trimmed.slice(index + 1).trim().replace(/^["']|["']$/g, "");
    if (key && process.env[key] == null) process.env[key] = value;
  }
}
