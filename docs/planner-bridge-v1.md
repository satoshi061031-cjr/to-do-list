# Planner Agent Bridge V1

A signed-in user can open **Ask Agent** on a synced personal Projects card. Pick Codex, its authorized Mac project and a dedicated existing thread. The default setting is account-scoped and takes effect with the first confirmed request. Team boards, local workspaces and private items have no Agent action.

## Enroll a thread on the Mac

Use the Node version required by the repository, a signed-in Codex CLI with app-server support and a separate trusted project. Use the same site origin and exact Ghostly owner at enrollment and pairing. A local example follows. The account and absolute path are placeholders.

```sh
ORIGIN=http://localhost:3000
OWNER=preview@example.test
PROJECT=/absolute/path/to/my-test-project
node scripts/bridge-new-thread.js "$ORIGIN" "$OWNER" "$PROJECT"
# Use the ID from the previous command. Later pairings reuse this ID.
npm run bridge -- "$ORIGIN" --project "$PROJECT" --threads "$THREAD_ID"
```

Set THREAD_ID to the returned UUID before running the second command. To grant several threads to this one project, supply up to twelve space-separated IDs after --threads. Each thread comes from a separate explicit enrollment. Enrollment creates a persistent Codex conversation without issuing a model turn. The Mac does not import arbitrary existing conversations or enumerate personal chats. Changing the project directory's identity, account, origin or Codex identity requires a new grant.

1. Open Toolbox → Ghostly Bridge in a signed-in cloud workspace. Request a pairing code and enter it at the CLI prompt.
2. Check the account and project displayed by the Mac. Authorize by typing the exact account. Pairing in project mode also enables the existing project broker. Use a trusted directory. Files relevant to project requests may be shared with OpenAI.
3. Enter the six digits from the Mac in the website. Complete both steps within five minutes. A standard pairing lasts up to eight hours. Use Ctrl+C to disconnect. Pair again with the same enrolled IDs to continue.
4. In Projects, select a personal card with a saved title. Preview the scope, title and instruction. **Confirm and send** creates a run. Change the instruction before confirming if the scope looks wrong.
5. Open the same card to see the result, files, observed test evidence and execution details. The receipt becomes **For review**. The card stays in its current lane. A follow-up gets a new request and run ID with the selected native thread. A multi-step operation can have several turn IDs.

## Reconnecting a Mac

While the worker is running, it retries polling after short outages and temporary server errors. Ambiguous dispatches are never automatically resubmitted. Check the original run before starting another one.

On a private Mac, optionally pass `--trust` immediately after the server URL at pairing. Verify the owner and scope on the Mac and approve the 30-day trust request on the web. Ctrl+C pauses this connection. Use `--resume` in the same position with the same account, Codex identity, project and thread selection to reconnect. The Mac signs a fresh challenge to renew its short session. The trust expiry is fixed at enrollment. Sign out or unlink on the web to revoke trust. Expired, revoked or changed scopes need fresh authorization.

The device private key stays in an owner-only file under `~/.ghostly-bridge` on the Mac. With Supabase enabled, replacing the web process or its working disk preserves the binding. Losing the Mac key or the authoritative store requires pairing again. A trusted device does not extend chat retention or authorize any extra threads.

## Contract and safeguards

- `scripts/planner-adapter.js` exposes connection(), projects(), threads(project), start(job, controller), status(runId), result(runId) and cancel(runId). The in-process adapter tracks the active run and last result. The server owns durable receipts. Only codex is enabled. Claude Code and Antigravity are reserved names.
- Planner uses Router V1 plus the shared source selector. An owner-scoped snapshot verifies the synced title on submission. The local projection and server discard notes, tags, other cards and history. Only the title (up to 300 characters) and instruction (up to 2,000) form the initial Planner prompt. Relevant project filenames, content and observations may be requested separately inside the existing broker. Calendar, MCP and page content are never auto-attached.
- The server checks the authenticated web session, same origin, workspace owner, binding, project, thread and last seen run. A second tab's stale preview is refused. The phone sends a fresh requestId at confirmation. Repeating the same request returns the same receipt. A single active request per owner is shared with the original Home Bridge. Planner allows 50 requests per owner per eight hours and also uses the existing HTTP limits.
- The worker rechecks local identity and grant. Codex runs with read-only sandbox, no network tools, approval requests denied and MCP servers disabled for this session. Explicit edits and offline Node tests go through the bounded Mac broker. Push and deploy are unavailable. Mac-only test execution uses a disposable copy in a sandbox.
- Execution IDs come from the native app-server. The hash of the account, site, Codex identity and project, the card binding, last native turn and anti-replay markers live in a private Mac registry under `~/.ghostly-bridge`. Keep the dedicated thread exclusive to its card. Changes to its last turn outside the worker block continuation.
- Planner receipts use the same authority as trusted devices. With both Supabase settings absent, the standalone version uses one persistent SQLite file on a single host. Restoring a user snapshot alone never restores Bridge permissions. A link revocation invalidates transport credentials, grants and legacy Home jobs. Account deletion purges Planner receipts and defaults. The queued payload is cleared at claim, cancellation or expiry. Completion retains a bounded answer, identifiers, times, changed paths and test summaries. Only the latest run is shown. Clearing a binding removes its receipts and leaves a request tombstone. It does not delete or transfer a native thread, undo edits, or delete the Mac's anti-replay markers.
- Queued work expires after 60 seconds. An active worker heartbeats every 3.5 seconds. A 30-second missed lease, lost pairing or uncertain handoff yields **Check Mac** (unknown). Expiry is checked at the next request. The 145-second worker guard remains. Legacy Home conversations remain ephemeral. No automatic replay or background continuation is promised.
- Cancelling queued work prevents dispatch. Cancelling active work requests an interrupt. Check Mac before assuming a previous write was undone. Acknowledged step evidence survives a later failure. An interruption before acknowledgement can leave unreported changes. Inspect files and native results before clearing an unknown receipt. An unresolved pending marker blocks further turns on that thread. Use a newly enrolled thread after manual reconciliation. Never remove the guard to force a retry.

## Bridge storage and upgrade

Use the existing server-only Supabase project. Apply migrations 001, 005 and the other enabled features before 009. The private table is outside the user snapshot. Five restricted SQL functions support owner-scoped reads and version-checked commits, idle heartbeat, expiry and guarded publication. A request runs the same Bridge checks in a transient single-owner SQLite database. No local copy is authoritative in Supabase mode. Partial configuration stops startup. Storage outages reject affected operations. Only a reported version conflict is retried. Lost claim acknowledgments never put a job back in the queue.

Keep the origin, application session secret, Mac key, Codex login and thread permissions unchanged. Do not mix processes using the old and new storage authorities. For the first cutover:

1. Pause new work. Stop all old writers and workers before the old disk is replaced. Take a consistent final SQLite backup with its committed WAL contents. Do not import an older backup, which could contain revoked grants.
2. Apply `supabase/migrations/009_bridge_state.sql` to the intended database. Validate the source and inspect aggregate counts with the first command. The second command is an explicit offline import using the existing server environment. It must run only in an authorized cutover. Neither command reads a local dotenv file.
3. Check the inserted and protected counts. An existing state, including a cleared owner, cannot be replaced. A per-owner database clock and bounded retry handle deadlines crossing during import. Repeated timing conflicts stop the import and are distinct from a protected owner. Investigate any skipped owner before enabling traffic. Partial imports are safe to repeat on the same frozen source.
4. Start only the new service. Resume trusted Macs with the same scope. The old bearer is discarded. A pending or untrusted pairing needs approval again. An in-flight run is unknown and must be checked manually. If the last live disk cannot be preserved, pair once again rather than reconstructing trust from a snapshot. Never roll back to a stale authority.

```sh
node --experimental-sqlite scripts/migrate-bridge.js /absolute/path/frozen.sqlite --dry-run
node --experimental-sqlite scripts/migrate-bridge.js /absolute/path/frozen.sqlite --apply-frozen-source
```

Home chat text expires after eight hours and is removed on unlink. During the binding, spent request IDs prevent replay after cleanup. A trusted device expires 30 days after approval even when reconnected. A cleared account retains a hash and revision fence. Per-owner state includes retained Planner receipts and is read for non-idle work, so check row sizes before rolling this out to high-volume accounts.

## Mail follow-up in development

The existing recent-inbox digest can return a specific reply, preparation or decision request with a short verbatim excerpt. Model references are local to the batch. Rule-only results never dispatch work. The reader shows the exact text to share with Codex. Only explicit approval starts a new text-only Bridge chat. It does not reuse a project or mail thread, grant access to attachments or send an email. The same message has a stable request ID within its account and binding. Changed or forgotten requests cannot dispatch a second draft for the same message on the same binding. Check the earlier result in Bridge. If the web session has already expired, local sign-out warns that Bridge access was not revoked. Sign in again and unlink the device.

## Validation

For the isolated database test, supply an absolute PostgreSQL binary directory as BRIDGE_PG_BIN, an absolute PostgREST executable as BRIDGE_POSTGREST and an external Node module directory containing pg as NODE_PATH. Run `node --experimental-sqlite scripts/verify-bridge-storage.js`. It creates a disposable cluster, applies migrations, runs local web processes and a synthetic Codex worker, then shuts down and removes the cluster. It needs neither a hosted project nor a real device.


Run `npm run lint`, `npm test` and `npm run test:ui`. The UI test uses a mock Codex and a signed synthetic session. Set PLANNER_SHOTS to a local output folder to save screenshots. The standalone command below creates a dedicated named thread and sends **two actual read-only model turns** in a fresh local fixture. It requires deliberate opt-in, a Codex login and model capacity. The automatic test suite and performance measurements never use it.

```sh
node --experimental-sqlite --disable-warning=ExperimentalWarning scripts/verify-planner-thread.js --two-read-only-turns
```
