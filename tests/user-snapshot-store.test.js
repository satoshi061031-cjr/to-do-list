const test = require("node:test");
const assert = require("node:assert/strict");
const {
  MAX_SNAPSHOT_BYTES,
  createSnapshotStore,
  sanitizeSnapshotPayload,
} = require("../server/user-snapshot-store");

function createFakeSupabase() {
  const rows = new Map(), keys = new Map();

  return {
    rows, keys,
    client: {
      async rpc(name, { p_user_id: id, p_payload: payload, p_base_revision: base }) {
        assert.equal(name, "save_user_snapshot");
        const old = rows.get(id);
        if ((!old && base !== 0) || (old && old.revision !== base)) return { data: [], error: null };
        const saved = { user_id: id, payload, updated_at: new Date().toISOString(), revision: base + 1 };
        rows.set(id, saved);
        return { data: [saved], error: null };
      },
      from(table) {
        if (table === "mcp_keys") return {
          select: () => ({ eq: (_column, id) => ({ maybeSingle: async () => ({ data: keys.get(id) || null }) }) }),
          upsert: async row => { keys.set(row.user_id, row); return { error: null }; },
          delete: () => ({ eq: async (_column, id) => { keys.delete(id); return { error: null }; } }),
        };
        assert.equal(table, "user_snapshots");
        let selectedUserId = "";
        let pendingRow = null;
        let mode = "read";
        let ignoreDuplicates = false;
        const builder = {
          select() {
            return builder;
          },
          eq(column, value) {
            assert.equal(column, "user_id");
            selectedUserId = value;
            if (mode === "delete") {
              const existed = rows.has(selectedUserId);
              rows.delete(selectedUserId);
              return Promise.resolve({ error: null, count: existed ? 1 : 0 });
            }
            return builder;
          },
          async maybeSingle() {
            if (pendingRow) {
              if (ignoreDuplicates && rows.has(pendingRow.user_id)) return { data: null, error: null };
              rows.set(pendingRow.user_id, pendingRow);
              return { data: pendingRow, error: null };
            }
            return { data: rows.get(selectedUserId) || null, error: null };
          },
          upsert(row, options = {}) {
            ignoreDuplicates = options.ignoreDuplicates;
            pendingRow = row;
            return builder;
          },
          delete() {
            mode = "delete";
            return builder;
          },
          async single() {
            if (pendingRow) {
              const stored = {
                user_id: pendingRow.user_id,
                payload: pendingRow.payload,
                updated_at: pendingRow.updated_at,
              };
              rows.set(pendingRow.user_id, stored);
              return { data: stored, error: null };
            }
            return { data: null, error: null };
          },
        };
        return builder;
      },
    },
  };
}

test("Supabase snapshot store keeps users isolated", async () => {
  const fake = createFakeSupabase();
  const store = createSnapshotStore({
    supabase: fake.client,
    sqliteGet: () => null,
    sqliteUpsert: () => {
      throw new Error("SQLite should not be used.");
    },
  });

  await store.upsertSnapshot("ALICE@example.com", {
    "todo-app-v2": JSON.stringify({ todos: [{ id: "a" }] }),
  });
  await store.upsertSnapshot("bob@example.com", {
    "todo-app-v2": JSON.stringify({ todos: [{ id: "b" }] }),
  });

  const alice = await store.getSnapshot("alice@example.com");
  const bob = await store.getSnapshot("bob@example.com");
  assert.match(alice.payload["todo-app-v2"], /"a"/);
  assert.match(bob.payload["todo-app-v2"], /"b"/);
  assert.equal(fake.rows.size, 2);

  const restartedStore = createSnapshotStore({
    supabase: fake.client,
    sqliteGet: () => null,
  });
  const restored = await restartedStore.getSnapshot("alice@example.com");
  assert.match(restored.payload["todo-app-v2"], /"a"/);
});

test("missing Supabase row migrates the legacy SQLite snapshot", async () => {
  const fake = createFakeSupabase();
  const store = createSnapshotStore({
    supabase: fake.client,
    sqliteGet: () => ({
      payload: { "tally-book-v1": JSON.stringify({ budget: 800, records: [] }) },
      updatedAt: "2026-07-13T08:00:00.000Z",
    }),
  });

  const snapshot = await store.getSnapshot("legacy@example.com");
  assert.equal(snapshot.migrated, true);
  assert.equal(snapshot.updatedAt, "2026-07-13T08:00:00.000Z");
  assert.ok(fake.rows.has("legacy@example.com"));
});

test("unconfigured Supabase uses the SQLite development fallback", async () => {
  let saved = null;
  const store = createSnapshotStore({
    config: { url: "", serviceRoleKey: "" },
    sqliteGet: (userId) => ({ payload: { "todo-theme": userId }, updatedAt: "now" }),
    sqliteUpsert: (userId, payload) => {
      saved = { userId, payload };
      return { userId, updatedAt: "now" };
    },
  });

  assert.equal(store.configured, false);
  assert.equal((await store.getSnapshot("local@example.com")).payload["todo-theme"], "local@example.com");
  await store.upsertSnapshot("local@example.com", { "todo-theme": "dark" });
  assert.deepEqual(saved, {
    userId: "local@example.com",
    payload: { "todo-theme": "dark" },
  });
});

test("snapshot validation filters unknown keys and rejects unsafe payloads", () => {
  assert.deepEqual(
    sanitizeSnapshotPayload({ "todo-theme": "dark", unexpected: "ignored" }),
    { "todo-theme": "dark" }
  );
  assert.throws(
    () => sanitizeSnapshotPayload({ "todo-app-v2": { todos: [] } }),
    /must be a string/
  );
  assert.throws(
    () => sanitizeSnapshotPayload({ "todo-app-v2": "x".repeat(MAX_SNAPSHOT_BYTES + 1) }),
    /too large/
  );
});

test("deleteSnapshot removes cloud and sqlite copies", async () => {
  const fake = createFakeSupabase();
  let sqliteDeleted = false;
  const store = createSnapshotStore({
    supabase: fake.client,
    sqliteGet: () => null,
    sqliteUpsert: () => {
      throw new Error("SQLite should not be used.");
    },
    sqliteDelete: (userId) => {
      assert.equal(userId, "gone@example.com");
      sqliteDeleted = true;
      return { removed: true };
    },
  });

  await store.upsertSnapshot("gone@example.com", { "todo-theme": "dark" });
  assert.equal(fake.rows.size, 1);
  const result = await store.deleteSnapshot("gone@example.com");
  assert.equal(result.removed, true);
  assert.equal(fake.rows.size, 0);
  assert.equal(sqliteDeleted, true);
});

test("sqlite-only store can delete snapshots", async () => {
  const rows = new Map();
  const store = createSnapshotStore({
    config: { url: "", serviceRoleKey: "" },
    sqliteGet: (userId) => rows.get(userId) || null,
    sqliteUpsert: (userId, payload) => {
      rows.set(userId, { payload, updatedAt: "now" });
      return { userId, updatedAt: "now" };
    },
    sqliteDelete: (userId) => {
      const existed = rows.has(userId);
      rows.delete(userId);
      return { removed: existed };
    },
  });

  await store.upsertSnapshot("local-delete@example.com", { "todo-theme": "light" });
  assert.equal(rows.size, 1);
  const result = await store.deleteSnapshot("local-delete@example.com");
  assert.equal(result.removed, true);
  assert.equal(rows.size, 0);
});


test("Supabase rejects stale writes and duplicate first creation", async () => {
  const fake = createFakeSupabase();
  const store = createSnapshotStore({ supabase: fake.client, sqliteGet: () => null });
  const first = await store.upsertSnapshot("alice@example.com", { "todo-theme": "light" }, 0);
  assert.equal(first.revision, 1);
  const newer = await store.upsertSnapshot("alice@example.com", { "todo-theme": "dark" }, 1);
  assert.equal(newer.revision, 2);
  for (const base of [0, 1]) {
    await assert.rejects(store.upsertSnapshot("alice@example.com", { "todo-theme": "stale" }, base),
      error => error.statusCode === 409 && error.currentRevision === 2);
  }
  assert.equal((await store.getSnapshot("alice@example.com")).payload["todo-theme"], "dark");
  await assert.rejects(store.upsertSnapshot("alice@example.com", {}, null), /nonnegative integer/);
});

test("legacy migration never overwrites a concurrent cloud creation", async () => {
  const fake = createFakeSupabase();
  const store = createSnapshotStore({ supabase: fake.client, sqliteGet: () => {
    fake.rows.set("alice@example.com", {
      user_id: "alice@example.com", payload: { "todo-theme": "dark" }, revision: 3, updated_at: "cloud",
    });
    return { payload: { "todo-theme": "light" }, updatedAt: "legacy" };
  } });
  const snapshot = await store.getSnapshot("alice@example.com");
  assert.equal(snapshot.revision, 3);
  assert.equal(snapshot.payload["todo-theme"], "dark");
});

test('snapshot storage retains personal workbench configuration and still excludes unsupported credentials', () => {
  const key = 'daily-space-workbench-v1', config = JSON.stringify({ version: 1, name: 'My workbench', hidden: ['travel'] });
  assert.deepEqual(sanitizeSnapshotPayload({ [key]: config, 'daily-space-auth-v1': 'secret' }), { [key]: config });
});

test("Supabase MCP registrations survive restart and snapshots cannot replace or restore them", async () => {
  const fake = createFakeSupabase();
  const store = createSnapshotStore({ supabase: fake.client });
  fake.keys.set("a@test", { legacy_connection: JSON.stringify({ mcpKeyId: "legacy" }) });
  assert.equal(await store.getMcpKey("a@test"), "legacy");
  await store.setMcpKey("A@test", "replacement");
  await store.setMcpKey("b@test", "other");
  const restarted = createSnapshotStore({ supabase: fake.client });
  assert.equal(await restarted.getMcpKey("a@test"), "replacement");
  assert.equal(fake.keys.get("a@test").legacy_connection, null);
  await restarted.setMcpKey("a@test", null);
  await restarted.upsertSnapshot("a@test", { "dayfly-connections-v1": JSON.stringify({ mcpKeyId: "legacy" }) });
  assert.equal(await restarted.getMcpKey("a@test"), null);
  assert.equal(await restarted.getMcpKey("b@test"), "other");
});
