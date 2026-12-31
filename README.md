# dayfly

[![Tests](https://github.com/satoshi061031-cjr/to-do-list/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/satoshi061031-cjr/to-do-list/actions/workflows/test.yml)

A personal workbench for work, life and plans. Start with today's tasks and arrangements, then open projects, mail, expenses or travel when you need them. dayfly keeps its quiet glass surfaces, original ghost assistant and optional collaboration tools.

Live app: start at `/todo.html` (PWA start URL). Welcome screen: `/` or `/index.html`.

## Screenshots

<p>
  <a href="docs/screenshots/workbench-desktop-light.png"><img src="docs/screenshots/workbench-desktop-light.png" width="49%" alt="Desktop workbench in the light theme: today's progress, the next arrangement, a task to focus on and today's spending above the task list"></a>
  <a href="docs/screenshots/calendar-desktop-light.png"><img src="docs/screenshots/calendar-desktop-light.png" width="49%" alt="Desktop Calendar: a week grid of reminders and dated tasks"></a>
</p>
<p>
  <a href="docs/screenshots/workbench-phone-dark.png"><img src="docs/screenshots/workbench-phone-dark.png" width="32%" alt="Phone workbench in the dark theme: overview tiles and today's tasks above the dock"></a>
  <a href="docs/screenshots/tally-phone-light.png"><img src="docs/screenshots/tally-phone-light.png" width="32%" alt="Tally on a phone: today's spending and its records"></a>
  <a href="docs/screenshots/travel-phone-dark.png"><img src="docs/screenshots/travel-phone-dark.png" width="32%" alt="Travel day on a phone in the dark theme: the next stop and bookings with confirmation codes"></a>
</p>

Sample data. Desktop at 1440×900; phone at iPhone 13 size (390×844).

## What you get

| Surface | Role |
|---|---|
| **Workbench** | Your daily home on the existing Todo route — personal tasks, reminders and linked trips, with quick task capture on phone and desktop |
| **Calendar** | Desktop week grid; phone day agenda and task/reminder sheet with drafts and Back-to-close |
| **Projects / Planner** | Personal and team boards, phone status columns, card links and [Ask Agent on personal cards](docs/planner-bridge-v1.md) |
| **Teamwork** | Private notes on-device + light invite so you can assign from Planner |
| **Tally** | Today’s spend and recent records; optional quick entry/insights, More tools, expense editor drafts |
| **Mail** | Open inbox rows → message reader → add to Today; collapsed digest, explicit batch selection, booking/PDF import |
| **Travel** | Itinerary, bookings and private trip expenses; phone opens Travel day by default unless a view was already chosen |
| **Agent** | Original ghost assistant for tasks, reminders, projects and expenses (online AI needs an LLM key) |

The phone dock keeps **Home (工作台) / Calendar / Tally / More**, including its swipe-to-switch interaction. The desktop rail starts with Workbench, followed by the existing tools. Personal projects remain available alongside optional team boards, and collaboration stays under More. Existing task, calendar, expense and trip links keep their routes and data.

**Sign-in flow:** Menu → Sign in with Google for cloud sync, Gmail, and calendar, or Continue as guest for device-local use. The welcome page and account dialog offer the same two choices. Outlook and WeChat cannot start a new sign-in; existing account data and linked mailboxes are retained.

Guest mode works locally with `localStorage`; mail, cloud sync, and workspace invites need a signed-in session.

## Your personal home

Open the **Customize workbench** sliders beside Search to name your space, set your display name, show/hide home sections and change their order with the up/down buttons. Tasks always remain available. Choose up to four common tool links; the phone dock retains Calendar and Tally and supports the existing swipe gesture.

The default home shows the next timed arrangement today, the original task list, common tools, today's personal spending and an active-trip summary. Desktop groups task progress, the next arrangement, one task to focus on and spending/common links in a compact widget grid above the original task list, using the existing fonts and theme colors. It reads the existing stores without loading an inbox or map. Google users sync home settings with their account; Guest settings stay on-device. Settings also enter JSON backup/export, and failed device saves retain the open form for retry. Back closes the editor and keeps its draft until the page is left; switching accounts clears the draft.

## Phone overview and calendar

Phone Workbench defaults to a compact today/next-arrangement summary. Expand the overview to see the original task, reminder, personal-project and private-spending tiles; the choice is saved with your home preferences. Tap today’s tasks to return the original list to today; the other tiles open their existing tools. The same home preferences control optional tiles, with the existing fonts, theme colors, ghost and sliding dock retained.

In phone Calendar, tap the month label to open a month picker, choose any date or use its month arrows, and continue in the original day agenda. Search and All/Tasks/Reminders stay visible on phone; desktop keeps its existing filter disclosure. Task details, completion targets, draft capture and Back-to-close keep their normal behavior.

## Capture, choose and focus

Workbench's **Today / Inbox / Top 3** switches reuse the same task records. Inbox captures a thought, task or URL without requiring a date or category. Arrange it for today, tomorrow, another date or an undated task when ready. Existing undated tasks remain ordinary tasks. Task details now include **Priority**, an optional source URL and **Today Top 3**; choose up to three unfinished tasks for the local day and change their order explicitly. **Filter** groups source, status, date range, category, priority and saved views; a saved Today view follows the current day rather than yesterday's date.

**Toolbox** (`tools.html`) is in the desktop rail and the phone dock’s **More** destination. It groups **Notes**, **Focus**, **Task templates**, workspace pages, data management and account/appearance controls. **Notes** (`notes.html`) also has a desktop rail entry. **Weekly review** shares Calendar’s week navigation at `calendar.html?view=review`. Older review bookmarks redirect there. Contextual note editors remain available on linked records. Focus stays directly available on the homepage card, and templates are also inside task creation. Phone keeps only the New task action above the dock. Focus supports 25 minutes, 50 minutes or free timing, pause/resume and reload recovery. A session belongs to its original task. Ending it can explicitly complete the task; reaching the timer limit records the session without completing the task. Background elapsed time uses timestamps, not an assumption that browser timer callbacks run every second. Sessions cap at 12 hours and the latest 200 are retained. Weekly review uses recorded completion timestamps and focus time, including intervals crossing midnight; legacy completed tasks without a recorded completion time are not assigned a guessed date.

Notes are private plain-text records with tags, a source URL and links to tasks, project cards or trips. Related items show notes linking back to them. A saved note can create a task while keeping its relationship. Search finds notes and external bookmarks. The editor preserves account-scoped drafts and asks which version to use if the saved note changed. Explicitly select up to five saved notes to include in Agent context; **Ask Agent** opens a draft prompt without sending it. Configured online Agent responses can cite supplied records using verified internal links. Model output cannot supply arbitrary source URLs, and an AI summary does not save or change records by itself.

**Customize workbench** also accepts external websites, groups, tags and a local text/emoji icon. Save work, life or travel layouts and switch back to the original default. Desktop widget order and the wider card are configurable; phone keeps ordinary controls and the existing dock. Website URLs must use HTTP(S) without embedded credentials.

Tally's optional **Budgets & bills**, also available from More, sets category amounts for each month in the ledger's base currency. Monthly/yearly recurring bills retain their original day across shorter months. A due bill must be **confirmed** or **skipped**; it never creates an expense silently. Confirmations keep an occurrence identity to prevent duplicate entry, including after export/import. Editing, pausing or deleting a bill keeps previously confirmed expenses. Normal expense capture still accepts an amount alone.

History automatically saves complete prior task, note and personal-trip records when they change or are deleted. Preview a version and restore only that item; unrelated records stay intact and the replaced version remains available. A changed record after preview requires a new preview. History keeps up to 200 versions within 150 KiB; records over 40 KiB are skipped with a notice. Notes are limited to 100 records within 180,000 UTF-8 bytes. Restore checks these limits before writing. History is an additional recovery aid alongside JSON/CSV exports and server database backups.

Saved views, focus, notes and history participate in the existing account snapshot sync, Guest isolation and portable JSON backup. Imports retain this device's existing IDs; imported categories are also remapped in saved views. Restoring a backup pauses an imported active timer, while a current device timer stays active. Imports exceeding bounded collections are rejected before writing instead of silently discarding existing records. Online providers, physical-device background execution and push delivery still require their existing production configuration and device checks.

## Interaction surfaces and commands

Today uses one view bar, with individually clearable chips for non-default filters. All status and All dates are separate choices; Today explicitly resets to today. Filter opens an anchored desktop popover or a phone bottom sheet, keeping the task list in place. Toolbox opens a dedicated page. A temporary menu hands off to its editor with one Back action. Mobile sheets have a common handle: only its explicit region accepts drag-to-close, a cancelled drag snaps back, and closing follows the existing draft/history path. Nested dialogs, keyboard viewport changes, account isolation and explicit close buttons remain supported.

Top 3 and deliberate widget/section moves use short position transitions without delaying saves. Background sync and ordinary filtering stay quiet, and reduced motion keeps instantaneous updates with keyboard focus intact. Inline feedback distinguishes successful device saves, errors and informational sync state; it retains drafts and the existing Undo behavior.

The same workspace search now groups **Pages / Records / Actions**, with account-scoped recent identifiers. Actions open the existing task, Inbox, expense, focus, note or filter entry surface; they do not create records automatically. Cross-page commands wait for the correct account and page controller to be ready. Arrow keys, Enter, IME composition, Escape and Ctrl/⌘ K work in the original search surface.

## Reliability

- **Cloud sync:** offline edits stay on-device; when local and cloud diverge, Account shows **Keep local** / **Use cloud** (nothing overwrites until you choose).
- **Account data:** signed-in users can **Download my data** or **Delete account** from Account (removes cloud snapshot + mail tokens, then signs out).
- **Mail:** refresh keeps messages, digest and selection visible while loading or failed. Mailbox caches stay separate and clear when the user changes or signs out. The reader shows a preview with a Gmail original link; relevant messages offer booking import. PDF import and mailbox management live in More. Unavailable AI summaries use a quiet notice inside the collapsed digest.
- **Alerts:** set `ALERT_WEBHOOK_URL` to receive a POST JSON ping on server 500s / unhandled errors.
- **Smoke:** `npm test` covers today task → calendar-visible due date → mail-shaped `todo_add`, plus account delete/export helpers.
- **Browser interactions:** `npm run test:ui` checks desktop and phone controls, modal focus, Mail selection/retry/account isolation and duplicate task prevention. Set `CHROMIUM_PATH` if Chromium is installed outside `/usr/bin/chromium`.

All pages share a compact title, workspace search, notifications and page tools. Workspace search opens the matching task, dated reminder, expense month/editor, project board/card or trip. Linked reminders/cards appear once, and missing targets leave the page usable. Calendar filters, Tally month/view and editor drafts use session preferences scoped to the current Google account or Guest. On phone, Travel offers Travel day / Itinerary / Map views.

## Install as PWA

- **Chrome / Edge (desktop):** open the app → browser menu → **Install dayfly** (or the install icon in the address bar).
- **Safari (iPhone/iPad):** Share → **Add to Home Screen**.
- **Android Chrome:** menu → **Install app** / **Add to Home screen**.

Start URL is `/todo.html` (Workbench), with its existing phone layout. Account → install tip appears when you are not already in standalone mode.

## Run locally

```sh
cp .env.example .env   # fill OAuth / keys as needed
npm start
```

Open `http://localhost:3000/` or `http://localhost:3000/todo.html`.

Requires **Node 22+** (uses built-in `node:sqlite` for local/dev data when Supabase is unset).

## Self-hosting with Docker

The image runs the same server as `npm start` on Node 22, as a non-root user, with its SQLite database in a Docker volume.

```sh
cp .env.example .env    # then replace or delete every placeholder value
docker compose up -d --build
docker compose ps       # STATUS shows "healthy" once /api/health answers
```

Open `http://localhost:3000/`. Compose passes `.env` to the container. A placeholder left in place counts as configured, so delete the `SUPABASE_*`, `GROQ_API_KEY` and OAuth lines you do not use; guest mode needs none of them. Keep `MAIL_TOKEN_ENCRYPTION_KEY` (and `APP_SESSION_SECRET`, if you set it) the same across restarts: they seal mailbox tokens and sign sessions.

- **Data:** the database is `/data/dayfly.sqlite` in the `dayfly_data` volume. It survives rebuilds and `docker compose down`, but not `down -v`. `docker-compose.yml` fixes `PORT` and `DAILY_SPACE_DB_PATH` inside the container, so values meant for `npm start` in `.env` cannot move the database out of the volume. To use a host directory instead, make it writable by UID 1000 (the image's `node` user).
- **Port and HTTPS:** change the host side of `ports`, for example to `"127.0.0.1:8080:3000"` behind a reverse proxy. With HTTPS, set `MAIL_OAUTH_BASE_URL` to the public origin; it is used for OAuth callbacks and also marks the session cookie `Secure`.
- **Backups:** `docker compose exec dayfly npm run db:backup -- /data/backup-2026-11-20.sqlite`, then `docker compose cp dayfly:/data/backup-2026-11-20.sqlite .` to copy it off the volume. See [Database backup and recovery](#database-backup-and-recovery).
- **Updates:** `git pull`, then `docker compose up -d --build`.
- Run one container per database: SQLite and the reminder scheduler support a single instance.

## Persistent workspaces (Supabase)

dayfly keeps `localStorage` as a fast offline cache and stores signed-in users’ snapshots in Supabase Postgres.

1. Create a Supabase project.
2. Run `supabase/migrations/001_user_snapshots.sql`, then `supabase/migrations/005_snapshot_revisions.sql` in the SQL Editor. For an existing project, apply `005` **before** deploying the revision-aware server. It preserves existing snapshots and grants the atomic write function only to `service_role`.
3. Set on Render (and locally):

```sh
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_SERVICE_ROLE_KEY=your_service_role_key
```

Never expose the service role key in the browser. Without Supabase, the server falls back to SQLite.

Personal snapshot writes require `baseRevision` (0 for first creation); GET and successful PUT return the current `revision`. A stale write returns HTTP 409 with `code: SNAPSHOT_CONFLICT`, and the app keeps local edits until you choose **Keep this device** or **Use cloud**. Missing revisions return HTTP 428 so old cached clients cannot silently overwrite new data; refresh those clients. SQLite schema upgrades run automatically at startup. Supabase needs the SQL migration above.

Supabase deployments now require `supabase/migrations/009_bridge_state.sql` for Bridge trust, thread grants, execution receipts and guarded project publication. Follow the [Bridge cutover guide](docs/planner-bridge-v1.md#bridge-storage-and-upgrade) before replacing the old disk. Do not serve both versions during the switch. With Supabase enabled, an outage cannot restore a stale local grant. Other features still use SQLite, including shared workspaces and shared trips, so keep the persistent disk and backups.

## Environment

Copy `.env.example` → `.env`. Important variables:

| Variable | Purpose |
|---|---|
| `MAIL_OAUTH_BASE_URL` | Public origin for OAuth callbacks (`http://localhost:3000` locally; `https://….onrender.com` in prod) |
| `GOOGLE_OAUTH_*` | Google login + Gmail mail OAuth |
| `MICROSOFT_OAUTH_*` | Optional legacy linked-mailbox OAuth; not a new sign-in provider |
| `MAIL_TOKEN_ENCRYPTION_KEY` | Encrypt mail tokens at rest (`openssl rand -base64 32`) |
| `GROQ_API_KEY` or `OPENAI_API_KEY` | Todo Agent + Mail inbox AI digest |
| `SUPABASE_*` | Cloud user snapshots |
| `CAPACITOR_SERVER_URL` | Native shell loads this HTTPS origin |

Sign-in with Google requests identity, mail, and calendar together. Returning users only pick an account unless mailbox or calendar access is missing.

### Useful API routes

- Auth: `/api/auth/me`, Google start + callback; old Outlook/WeChat start endpoints return HTTP 410
- Calendar: `/api/calendar/events` (Google calendar, plus previously linked accounts)
- Sync: `/api/user/snapshot`, `/api/user/export`, `DELETE /api/user/account`
- Mail: `/api/mail/accounts`, `…/messages`, `…/digest`, OAuth start/callbacks
- Agent: `/api/agent`, `/api/agent/status`
- Teamwork boards / notifications: under `/api/workspaces`, `/api/me/tasks`, `/api/notifications`

## Mobile (Capacitor)

| Mode | How | What you get |
|---|---|---|
| **Remote shell** | set `CAPACITOR_SERVER_URL` to your HTTPS origin | Full app: OAuth, sync, mail, agent |
| **Bundled `www/`** | leave `CAPACITOR_SERVER_URL` unset | UI smoke only — APIs/OAuth need the live URL |

```sh
npm run cap:prepare
export CAPACITOR_SERVER_URL=https://your-app.onrender.com
npm run cap:sync
npm run cap:android   # or cap:ios
```

## iOS Home Screen widget

The native Capacitor app includes a small/medium Today widget. It shares a read-only task snapshot through an App Group, shows the last update time, and opens Today when tapped. Safari alone cannot install this WidgetKit extension. See [iOS widget setup and device checks](ios/WIDGET.md) for App Group signing, refresh limits, simulator build commands and the manual macOS build workflow. Native compilation and device behavior require Xcode and an iPhone; they are not validated by the Linux web tests.

## Task details and batch actions

Open a task on phone or use its **Task details** button on desktop to save notes and a checklist. Drafts survive Back/reload and are scoped to the current account or Guest. Checklist progress appears quietly in the task row; completing the main task does not automatically check its subtasks. Repeating tasks copy the note and create a fresh, unchecked checklist. Mail tasks link to the original Gmail thread when added with this version; older mail tasks return to Mail. Linked calendar and project tasks return to their source.

Use **Select** above the task list to select individual tasks or the visible list. **Complete**, **Tomorrow**, or the disclosed **Date & category** controls apply only to the selection. Batch changes have Undo, including any next occurrences created by completing repeat tasks. Assigned/shared tasks continue to use their existing collaboration controls.

## Templates, import and travel expenses

Today’s **Templates** shortcut offers a focused day, weekly review and travel checklist. Choose a start date to create fresh tasks; checklist items start unchecked and template task dates remain relative to that date. Batch-select tasks and use **Date & category → Save as template** to keep their notes, checklists, category names, times and relative dates. Custom templates can be edited/deleted, template applications and deletions have Undo, and template editor drafts remain scoped to the current identity. Templates are included in the existing Google personal snapshot sync; Guest keeps them local.

**Import & backup** is available beside Today’s selection controls, in Tally More and in the account dialog. Download a device JSON backup, or choose a dayfly JSON backup (including the existing account-export format), task CSV or expense CSV. Files are read locally, limited to 1 MB, and previewed before **Merge import**. Existing IDs retain this device’s version; new project cards/columns and trip stops/bookings merge inside their existing parent. Re-importing an unchanged CSV does not add duplicate records, while identical distinct CSV rows remain separate. Task categories with the same name are reused. Preview becomes invalid if this device’s affected data changes before import. Validation failures leave data untouched; failed local storage writes roll back applied sections.

Supported JSON sections are Todo, Calendar, Projects, Tally, personal Travel and templates. Account credentials, mailbox connections, shared-trip mappings/permissions, theme and retired Teamwork drafts are excluded from portable backups/import. Importing while signed in uses the existing personal sync and conflict handling; Guest never uploads data. Keep a device backup before transferring data. Shared Tally participant IDs remain local ledger identities, not cloud trip membership.

CSV uses UTF-8, an optional BOM, a header row, standard quoted values and ISO `YYYY-MM-DD` dates. Task columns: `id` (optional), `text`, `dueDate`, `dueTime`, `completed`, `category`, `notes`. Expense columns: `id` (optional), `date`, `amount`, `currency`, `fxRate`, `category`, `note`, `scope`, `paidById`, `splitAmongIds` (IDs separated by `|`), `tripId`, `tripName`. Chinese task/expense/date/category/note column names are also recognized. Foreign amounts require a valid exchange rate to the current base currency. Shared expense CSV needs existing participant IDs; use a JSON backup for a complete shared ledger. Imports into a nonempty ledger require matching base currencies. Tally CSV exports now include IDs, split and trip fields; spreadsheet formula-like text is escaped and a `_format` column lets dayfly restore the original text on re-import.

Travel’s **Trip expenses** disclosure shows all linked expenses in your own Tally ledger, a selected-day total, category totals, saved-rate currency conversion and an optional trip budget. **Add trip expense** opens Tally with the trip and selected day prefilled, and record links open the matching expense month/editor. The expense Trip selector can relink/unlink an entry; deleted trips retain their saved label and existing expenses. A personal trip promoted to a shared trip still includes its previously linked expenses through the existing mapping. Budget amounts retain their currency and are not reinterpreted when the ledger base currency changes. Other trip members cannot read your ledger. Shared expense splits continue to be handled by Tally’s local ledger, independently of trip collaboration.

## Task attachments

Signed-in users can add photos and files to a task in task details (**＋ Add file**). Images show a thumbnail; PDFs and images open in the browser, and other files download. Up to 20 files per task, 10 MB each (large photos are resized before upload) and 200 MB per account; `ATTACHMENT_MAX_MB` and `ATTACHMENT_QUOTA_MB` change the limits.

- **Storage:** with `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` set, files go to a private Supabase Storage bucket, `task-attachments`, which the server creates on first use. Supabase's free plan includes 1 GB of file storage. Without Supabase, files are kept beside the SQLite file (`ATTACHMENTS_DIR` overrides), which suits local and Docker use; a host that wipes its disk loses them.
- **Privacy:** files are stored under a hash of the account, never the email, and are served only to that signed-in account. Anything other than images and PDFs is sent as a download, so an uploaded page can never run inside dayfly.
- **Removal:** the task keeps only a small reference that syncs with the rest of your data. Removing a file from a task (or deleting the task) frees its storage a few days later, once no task, note or history entry mentions it, so Undo and record history keep working.
- Guests cannot attach files, and data exports contain the references but not the files themselves.

## Reminders and background push

The **Reminders** disclosure below Todo, or beside Calendar's reminder control, shows the actual device status. Google users can opt in to Web Push. Reminders are stored in SQLite and sent by the running server every 15 seconds, independent of an open browser page. Timed tasks/reminders use their time; untimed dated tasks use 19:00 in the device's time zone. Completing/deleting a task removes its pending job after account sync. A linked calendar reminder appears once and stops notifying when its task is completed.

Notification actions offer **10 minutes later** and **Tomorrow** (09:00 in the recorded time zone), without opening the page. Task details offer the same postponement controls. Postponement changes the next alert rather than the task deadline. Actions on removed/rescheduled reminders expire. Jobs retain their delivered/postponed state across normal reloads and server restarts; transient delivery failures retry up to three times and dead device subscriptions are removed. Sign-out or account deletion revokes that account's background reminders and subscriptions; other devices will need to opt in again.

To enable production Web Push:

1. Generate a key pair with `npx web-push generate-vapid-keys --json` in a private terminal. Set `VAPID_PUBLIC_KEY`, **`VAPID_PRIVATE_KEY`**, and `VAPID_SUBJECT` (your real `mailto:` contact or HTTPS support page) in secure deployment environment settings. Keep the key pair stable across deployments. Never commit the private key.
2. Use HTTPS and keep the schedule durable and the server awake; this scheduler supports one Node service instance. Either run an always-on service with a persistent `DAILY_SPACE_DB_PATH`, or, on a free plan that sleeps and wipes its disk (Render free):
   - **Survive wipes:** set `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` and run `supabase/migrations/007_reminder_backups.sql` once in the Supabase SQL Editor. Subscriptions and schedules are mirrored there and restored when the server starts, before any reminder request is answered, so browsers keep their push keys.
   - **Stay awake:** when push reminders are configured on Render, the server requests its own public address (`RENDER_EXTERNAL_URL`, set by Render) every 10 minutes, so the free plan does not put it to sleep and the 15-second scheduler keeps sending on time. One always-on service uses about 720–744 of the free plan's 750 monthly hours. Other hosts can set `KEEP_AWAKE_URL`; `KEEP_AWAKE=off` turns it off.
   - **Backup wake-up:** set `REMINDER_TICK_SECRET` on the server (the Render Blueprint generates one), then add the repository secrets `DAYFLY_URL` and `REMINDER_TICK_SECRET` (same value) under GitHub **Settings → Secrets and variables → Actions**. `.github/workflows/reminder-tick.yml` then calls `POST /api/reminders/tick` on a schedule. GitHub often delays free scheduled runs by hours, so treat this only as a backup to staying awake. Any other scheduler that can send that request with `Authorization: Bearer <secret>` works too.
3. Sign in with Google, wait for account sync, then open **Reminders → Enable reminders** on each device and grant notification permission. On iPhone/iPad, Web Push requires iOS/iPadOS 16.4+ and adding the site to the Home Screen.
4. Test a future timed task, close the page, and confirm delivery and both postponement actions on the actual device. Automated checks exercise scheduling, encryption, ownership, cancellation and service worker actions, but do not send real provider pushes or validate physical OS delivery.

Guest reminder data stays local and is never uploaded to the push API. Guest and unconfigured-server fallbacks alert only while a page is running; the UI states this limit. Browser permissions, OS notification settings, connectivity and hosting uptime still govern delivery. Offline edits must finish account and reminder sync before closing the page; the UI reports a failed schedule update. Local notification postponement reopens the page to save locally. Notification action buttons vary by browser; use task details when unavailable.

**Native app (Capacitor):** the app schedules up to 60 upcoming reminders on the phone itself with `@capacitor/local-notifications`, so they fire on time with the app closed and need neither Web Push nor a running server. The schedule refreshes whenever tasks or reminders change. Run `npm run cap:sync` after updating so the native project picks up the plugin.

Pending reminders/device subscriptions use SQLite (mirrored to Supabase when configured, see step 2). Include them in the existing SQLite backup/recovery process. Only the configured public VAPID key is exposed to the client; private credentials and action capabilities are never cached as API responses.

## Import an itinerary from Codex

With the ghostly MCP connector enabled, ask Codex to call `propose_travel_plan` with a stable `request_id`, `name`, `destination` and 1–31 consecutive `days`. Each day has a local `date` (YYYY-MM-DD) and `stops` (up to 120 total). Supply a title, optional HH:MM time and short note, and lat/lng only as a verified pair. Free days can have no stops. For example, ask “Send a three-day trip to Penang to ghostly as a Travel draft.”

Open Travel in the same cloud account. The proposal itself changes no trips. Check each day and confirm in Travel. An exact date range and matching destination identify a personal trip to extend. Repeated stop names on the same day are skipped if times match or one is missing. Overlapping or ambiguous matches and mapped shared trips require review outside this import. New trips include a departure task. Undo removes only the additions. Subsequent edits to those items or new links can block removal. Drafts and receipts are available for 30 days from their last action. Reuse the request ID when retrying. An intentionally new proposal after dismissal or undo needs a fresh ID.

## Connect an AI assistant (MCP)

Claude, ChatGPT and other assistants that speak the [Model Context Protocol](https://modelcontextprotocol.io) can read and change your tasks, Tally expenses and calendar reminders. Sign in, open **Toolbox → Data management → Connect an AI assistant (MCP)** and choose **Create key**. The key is shown once. Copy the connector link after its MCP check succeeds.

- **Claude Code:** `claude mcp add --transport http dayfly https://<your-host>/api/mcp --header "Authorization: Bearer <key>"`
- **Apps that take only a URL** (Claude or ChatGPT custom connectors): `https://<your-host>/api/mcp/k/<key>`. That address contains the key, so treat it like a password.

Tools: `list_tasks`, `add_task`, `complete_task`, `update_task`, `list_expenses`, `add_expense`, `list_events`, `add_reminder`, `propose_day_plan` and `propose_travel_plan`. "Today" uses the time zone recorded when the key was created. The endpoint is stateless Streamable HTTP (POST, JSON answers, protocol versions 2025-06-18, 2025-03-26 and 2024-11-05) and needs `APP_SESSION_SECRET`.

The server stores the active key identifier separately from the workspace. **Replace key** and **Turn off** take effect when the server saves the change. Reading cloud tasks works during a device sync conflict. Supabase deployments must apply `supabase/migrations/008_mcp_keys.sql` before upgrading. SQLite upgrades automatically. The migration preserves previously synced keys. Set `MCP_PUBLIC_URL` to override the advertised origin. Browser requests from other origins are refused, and failed or excessive requests are rate limited. Changes are written into the account snapshot, so a device with unsynced edits may ask which version to keep, exactly as with Tally quick add.

For retryable MCP writes, supply a UUID in `params._meta["ghostly/requestId"]`. Reuse it only for retries of that operation. Within the same account, key and project scope the server rejects repeats for 24 hours. Without an explicit ID it also detects matching tool arguments for 60 seconds. Use distinct explicit IDs for intentional identical writes. Day and travel proposals retain their own `request_id` rules.

The server saves a private digest with the same snapshot revision as the change. A duplicate response means the caller should check the original result. The server refuses new writes when it cannot verify the receipts or when all 2,048 slots per account are still occupied. Keep the server secret and snapshot storage stable across restarts.

## Deploy (Render)

1. Connect the GitHub repo; use `npm start` (or your existing Render Blueprint).
2. The existing `render.yaml` uses Render's free plan with ephemeral filesystem storage. For production SQLite data, choose a service plan supporting a persistent disk in Render settings, mount it at `/var/data`, and set `DAILY_SPACE_DB_PATH=/var/data/daily-space.sqlite`. This requires a paid plan; the repository does not activate or purchase it. Before changing paths, back up the existing database and restore it onto the persistent disk. Otherwise the new path starts an empty database. Run only one service instance against this SQLite database; horizontal scaling needs a shared database architecture.
3. Set `MAIL_OAUTH_BASE_URL` to the Render HTTPS URL.
4. Set the Google OAuth redirect URIs in the Google console.
5. Set `GROQ_API_KEY` for Agent + Mail digests.
6. Optional: `ALERT_WEBHOOK_URL` for critical error pings.

## Phone task interaction

Today also has **Selected day / Next 7 days** on desktop and phone. Next 7 days includes today through six days ahead, sorted by date and time. Explicit date/search navigation returns to the selected-day scope. Phone task rows can swipe left for Tomorrow/Delete/Close and right to complete with Undo; checkboxes, details and batch actions remain available. Vertical movement and cancellation do not change tasks.

Task capture suggests local Chinese/English dates and times (for example `明天下午三点取快递` or `tomorrow 3pm Collect parcel`). Click **Apply** to extract them, then edit the resulting date/time or save normally. Text is never silently rewritten on submission. No AI key or network is needed for these suggestions.

A status row below each page header distinguishes device saves, pending/offline changes, syncing and cloud failures. Failed cloud saves keep local edits and offer Retry; conflicts still use the account dialog's existing version choices. Guest does not upload data.

Travel's itinerary now has **Edit trip** and **Add a place**, with search available without switching to Map. Stop actions edit names, notes and days or move a stop up/down. Date shortening cannot discard later stops/bookings. Shared stop ordering uses one revision-checked transaction. Existing/new personal trips create one departure task with a Travel label, and the save message links to that task.

**Travel day** brings together the selected date, next-stop Google Maps navigation, bookings/confirmation numbers, private ledger spend and optional budget. Marking a stop visited has Undo and is a personal session preference, not a shared member update. The selected view/day is scoped to the current identity. Place search still needs a network connection; cached itinerary text remains available offline. This feature does not add offline map tiles or guarantee notification delivery.

The bottom dock supports tapping or dragging horizontally to select a page; release switches once, and dragging to More opens the Toolbox page. The selection capsule follows the finger and slides to its resting position. Vertical scrolling and cancelled gestures leave the current page intact; reduced motion keeps gestures but removes the transition.

The phone Today page has one New task action above the tab bar. Tap a task's text to edit details, or its checkbox to complete it. New and edit share a bottom sheet with date shortcuts and folded time/category/repeat settings. After adding, the sheet stays open for the next entry; editing saves and closes it. Closing or returning preserves a device-local draft, scoped to the signed-in account (or guest); drafts are not cloud snapshots. Delete is in task details and offers Undo. The completed tab and scroll position are remembered for the tab session. The editor follows `visualViewport`, hides navigation while open, and blocks submissions during IME composition.

## Database backup and recovery

Use the same database path as the running server. The backup command reads process environment variables, not `.env`; export `DAILY_SPACE_DB_PATH` explicitly when it is customized. Its default is `server/data/daily-space.sqlite`.

```sh
# Create the destination directory outside the public checkout and restrict access.
mkdir -p /var/data/backups
chmod 700 /var/data/backups
DAILY_SPACE_DB_PATH=/var/data/daily-space.sqlite npm run db:backup -- /var/data/backups/daily-space-2026-10-10.sqlite
```

Use a unique filename for each backup. The command makes a consistent SQLite copy (including committed WAL transactions), verifies `PRAGMA integrity_check`, uses file mode 0600, and refuses to overwrite an existing file. A backup contains private account data; keep it off public file hosting and copy it to protected storage outside the service disk. Schedule the command with your deployment platform's job mechanism and test recovery periodically. This command does not back up Supabase or browser-only `localStorage` data; use Supabase backups and account data export for those separately.

To recover, stop the service, preserve the current database and its `-wal`/`-shm` companions, and copy the verified backup to a **new database filename** on the persistent disk. Set `DAILY_SPACE_DB_PATH` to that new file and restart; do not restore over an active database or reuse its old WAL files. Verify health, signed-in workspace/trip data, and `/api/user/snapshot` before resuming writes.

## HTTP access and Agent limits

Only the client files listed in `server/public-assets.js` are served publicly; Capacitor uses the same list. Add new public client assets there. Configuration, database, source server, tests, and dependency files are not public resources.

Both Agent routes share per-process limits: 20 requests per user (or guest connection IP) per minute, 60 per connection IP, 100 total per minute, and 4 simultaneous calls. Responses exceeding a limit use HTTP 429 and `Retry-After`. Guest Agent usage remains available. Limits use the actual socket address; spoofed `X-Forwarded-For` headers do not bypass them. Behind a reverse proxy, clients may share the proxy IP budget. Multi-instance deployments need a shared limiter and explicit trusted-proxy configuration before relying on per-user/IP quotas.

## Development (lint, tests, CI)

```sh
npm ci
npm run lint       # ESLint: errors fail, warnings are advisory
npm test           # unit and API tests (node:test)
npm run test:e2e   # HTTP critical-path smoke against a local server
CHROMIUM_PATH=/path/to/chromium npm run test:ui
```

`npm run test:ui` runs Chromium interaction tests for stable task rows, editing focus, modal keyboard navigation, touch targets, narrow layouts, and reduced motion. Install Chromium separately; `playwright-core` is a locked development dependency and does not download a browser. The default executable is `/usr/bin/chromium`; set `CHROMIUM_PATH` to override it. In an isolated container where Chromium's sandbox is unavailable, run `CHROMIUM_NO_SANDBOX=1 npm run test:ui`. The suite starts its own server and temporary SQLite database; it does not require OAuth/AI keys. Phone checks emulate viewport and touch input in Chromium, not physical iOS/Android keyboards.

**Lint.** `eslint.config.js` applies ESLint's recommended rules. Rules that catch real bugs, such as `no-undef`, `no-dupe-keys`, `no-unreachable`, `no-redeclare` and `valid-typeof`, are errors; unused variables, empty blocks and redundant assignments are warnings. Client scripts share state through `window.*`; if code needs a new bare global, declare it in the config's `globals` instead of an inline comment.

**CI.** [`.github/workflows/test.yml`](.github/workflows/test.yml) runs on every pull request, on pushes to `main` and on demand: `npm ci`, lint, `npm test`, then the UI suite with the Chromium build that matches the locked `playwright-core` version. A newer push cancels the superseded run. The iOS widget build stays a separate, manual workflow.

## Legacy note

Stock-watchlist API routes and the scheduler are **removed** from the product server. Unused SQLite stock tables may still exist in the local DB file; they are inert.
