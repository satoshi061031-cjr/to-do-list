---
version: alpha
name: ghostly
description: Pure Paper combines warm paper and charcoal canvases with system typography, airy open lists and the ghostly outline ghost.
colors:
  primary: "#365294"
  primary-hover: "#2c4d96"
  on-primary: "#faf9f6"
  secondary: "#8c909b"
  tertiary: "#e5c235"
  on-tertiary: "#171717"
  tertiary-deep: "#c9a91c"
  neutral: "#faf9f6"
  surface: "#f1efea"
  panel: "#ffffff"
  surface-dark: "#1b1e27"
  panel-dark: "#1b1e27"
  command-dark: "#191c24"
  neutral-dark: "#111318"
  overlay-ink: "#000000"
  horizon-dark: "#172846"
  depth-dark: "#03060d"
  primary-dark: "#8fa8ee"
  primary-hover-dark: "#b3c7ff"
  danger-dark: "#e07a6d"
  success-dark: "#a4bca1"
  text-dark: "#eceff6"
  muted-dark: "#7c8292"
  text: "#1b1e26"
  accent-soft: "#f1efea"
  danger: "#b85245"
  success: "#5a6b58"
  dock-dark: "#14171f"
typography:
  display:
    fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", sans-serif'
    fontSize: 2rem
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: -0.02em
  title:
    fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", sans-serif'
    fontSize: 1.5rem
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: -0.02em
  body-md:
    fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", sans-serif'
    fontSize: 1rem
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: 0
  task:
    fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", sans-serif'
    fontSize: 0.9375rem
    fontWeight: 430
    lineHeight: 1.45
    letterSpacing: 0
  meta:
    fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", sans-serif'
    fontSize: 0.875rem
    fontWeight: 400
    lineHeight: 1.4
    letterSpacing: 0
  action:
    fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", sans-serif'
    fontSize: 0.9375rem
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: 0
rounded:
  sm: 12px
  md: 18px
  lg: 28px
  pill: 999px
spacing:
  xs: 4px
  sm: 8px
  md: 18px
  lg: 28px
  xl: 40px
components:
  button-primary:
    backgroundColor: "{colors.text}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.pill}"
    padding: 12px
    typography: "{typography.body-md}"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
    textColor: "{colors.on-primary}"
  button-secondary:
    backgroundColor: "{colors.accent-soft}"
    textColor: "{colors.primary}"
    rounded: "{rounded.md}"
    padding: 12px
  card-glass:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.lg}"
    padding: 20px
  liquid-glass:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.lg}"
    padding: 20px
  page-shell:
    backgroundColor: "{colors.neutral}"
    textColor: "{colors.text}"
  caption:
    textColor: "{colors.secondary}"
    typography: "{typography.meta}"
  input-bubble:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.md}"
    padding: 12px
  kicker:
    textColor: "{colors.secondary}"
    typography: "{typography.meta}"
  danger-action:
    backgroundColor: "{colors.danger}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.pill}"
  success-badge:
    backgroundColor: "{colors.success}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.sm}"
  selected-navigation:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.sm}"
  editor-panel:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.text}"
    rounded: "{rounded.lg}"
  reading-surface-dark:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.text-dark}"
    rounded: "{rounded.md}"
  home-command-dark:
    backgroundColor: "{colors.command-dark}"
    textColor: "{colors.text-dark}"
  editor-panel-dark:
    backgroundColor: "{colors.panel-dark}"
    textColor: "{colors.text-dark}"
    rounded: "{rounded.lg}"
  brand-mark:
    backgroundColor: "{colors.neutral}"
    textColor: "{colors.text}"
    rounded: "{rounded.sm}"
  brand-mark-pressed:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
  brand-mark-dark:
    backgroundColor: "{colors.neutral-dark}"
    textColor: "{colors.text-dark}"
  tertiary-action-hover:
    backgroundColor: "{colors.tertiary-deep}"
    textColor: "{colors.on-tertiary}"
  dark-page:
    backgroundColor: "{colors.neutral-dark}"
    textColor: "{colors.text-dark}"
  dark-caption:
    textColor: "{colors.muted-dark}"
    typography: "{typography.meta}"
  dark-gradient-top:
    backgroundColor: "{colors.horizon-dark}"
  dark-gradient-bottom:
    backgroundColor: "{colors.depth-dark}"
  modal-overlay:
    backgroundColor: "{colors.overlay-ink}"
  button-primary-dark:
    backgroundColor: "{colors.text-dark}"
    textColor: "{colors.neutral-dark}"
    rounded: "{rounded.pill}"
    typography: "{typography.action}"
  button-primary-hover-dark:
    backgroundColor: "{colors.primary-hover-dark}"
    textColor: "{colors.neutral-dark}"
  danger-action-dark:
    textColor: "{colors.danger-dark}"
  priority-dot-dark:
    backgroundColor: "{colors.primary-dark}"
  dock-night:
    backgroundColor: "{colors.dock-dark}"
  success-badge-dark:
    textColor: "{colors.success-dark}"
---

## Brand

The product name is **ghostly**, always lowercase in both languages. Use it in welcome, browser/install titles, assistant labels, notifications and exported filenames. Use the supplied L1 matte charcoal tile with a warm paper outline for browser, PWA, iOS and watchOS icons. Preserve each export’s own padding and mask. Use the light canvas for the install manifest and match the browser bar to the active canvas. The welcome wordmark and ghosts, rail mark, Agent button, portrait and services icon use the current text color in both themes, including hover and open states. Keep SVG strokes and eyes on `currentColor` without a colored glow. The desktop home link keeps a 28px outline with a 1.5px stroke in a 44px target for both account states. Give the account a separate named button. Agent uses a 22px outline in the header and a 48px smiling portrait with 8% fill in its panel. The portrait floats gently at rest and nods while busy. Reduced motion keeps it still. The native Today widget retains its original sticker. Existing storage/event keys, database paths, native application identifiers and backup format markers remain compatible.

## CSS ownership

The front matter specifies the palette and type scale. Run `npm run tokens:sync` after editing these primitives. The unit suite checks that the generated block matches this document. The semantic roles below that block are maintained once in CSS. All 12 entry points load `tokens.css` first. It maps those values to the light and dark runtime roles, including stroke, scrim, blur, safe-area insets, motion and easing. Add global roles there. A feature stylesheet may derive a local value from a role for its own state. All type roles share one family. Display and title share heading tracking; all other roles share body tracking. The generator checks these agreements. Use `--type-{display,title,task,body,meta,action}-*` at every breakpoint. Display and title elements that opt into tight tracking use `--heading-tracking` (−0.02em for Latin, zero for Chinese). Use the palette secondary and muted-dark values for quiet captions. Use the stronger ink-secondary mix for small controls, dates and essential information.

Shared buttons, fields, selected controls, scrims and editor panels live in `components.css`. The minimum touch target is 44px. Page CSS owns layout and local states. `m-dock.css` owns phone scrolling clearance and bottom fades. Respect the opaque fallback and reduced-transparency preference when applying glass; reduced motion keeps keyboard focus and navigation intact. Keep local CSS URLs unversioned so the web shell, service worker and native bundle resolve the same files.

## Visual direction

Pure Paper uses a continuous warm paper or charcoal canvas. Use 4–6px gaps within groups and 36–44px between sections. Reserve visible strokes for functional elements such as checkboxes, chart scales, drag targets and keyboard focus. Lists have open edges and soft hover feedback. Keep the welcome ghost group, pointer tracking, reduced-motion still artwork and centered sign-in controls. Expense categories use monochrome icons.

## Personal workbench

ghostly is an AI personal workbench for daily work, life and plans. Evolve the existing todo.html and todo-m.html home routes; preserve their task IDs, capture/details controls, links and navigation gestures. Label the home navigation Workbench / 工作台, with My workbench / 我的工作台 as the default page title. Phone navigation retains the localized accessible names Home, Calendar, Tally and More. The welcome keeps the ghost and Google/Guest choices with the message “Your work, life and plans, together.” Do not restrict accounts merely because the product is personal.

Place the lowercase wordmark opposite search and the desktop Agent or phone theme action. Place the local date above the personalized greeting, next to a quiet landscape and outline ghost. Keep the illustration decorative and static under reduced motion. Workbench customization lives in the desktop rail and phone wordmark menu. Keep an explicitly configured personal title and context picker. Account and sync errors retain their own actions.

Customize workbench is an existing-style keyboard-safe sheet with name, display name, section visibility/order and up to four common tool links. Tasks remain visible. Use explicit 44px up/down controls and labelled checkbox targets; keep Save in a fixed footer and body content scrollable. Back closes before leaving and preserves unfinished changes for reopening within the page; account changes clear that draft. Hide the dock/capture while customizing and retain modal isolation and focus restoration. Reuse the existing title/body/meta/action tokens, open task rows and fine separators. Desktop summary groups follow the widget layout below; editors keep the shared sheet design.

Personal home configuration belongs to the loaded account/Guest workspace and uses the normal snapshot synchronization, export, backup and recovery paths. Existing session-only reading preferences remain separate. Failed device writes keep the settings sheet and edits visible; unloaded or locked workspaces reject changes. Legacy snapshots without home preferences receive defaults without creating a false conflict. Shared collaboration remains available in its existing tools; personal counts and layout choices are private.

## Desktop widget layout

Keep the default workbench in one centered reading column up to 798px inside the full-width desktop shell. Put the command bar above Today and Agent activity. The inline plus toggles manual task entry. More reveals task filters, selection, notifications, agenda, spending with Notes Inbox and Focus. Explicitly customized widget layouts retain the original Today card, order and widths. Use the same surface, text and primary color roles in both themes.

Show open tasks due today and overdue counts beside the task tabs with completed progress in the accessible tooltip. Custom Today layouts keep their saved order and dedicated counts. Today hides only redundant due dates. Preserve times, notes and overdue labels. The spending link follows the saved visibility preference. The evening card keeps its actions and reminder context.

The overview uses summaries from the existing stores, never a second task collection or invented chart data. Its execution card makes Start focus the primary action when available, while the title or quiet details action opens the original task. Timing remains optional; empty states invite normal task entry or Calendar. Respect the existing home section visibility choices and common links; auxiliary link order follows personal configuration. Keep active trips in their original section. Keep the desktop grid isolated from the phone widget layout and its configurable section order, including explicit todo-m.html on wide preview windows. No inbox or map fetch is added. Keep overview content keyboard accessible, clear it when the workspace is not ready, and keep both the ghost and settings reachable.

## Phone widgets and schedule layout

Keep the wordmark, local date, summary and text tabs in one column. Keep task row gestures separate from page and Dock gestures. The Focus timer appears only when active.

Phone Workbench opens on the current tasks. Use More to reveal the summary of actual open tasks and the next real timed arrangement, with a clear empty-day state. Private base-currency spending and Notes Inbox remain in the glance. An explicit overview toggle reveals extra task, reminder and personal-project shortcuts; remember this choice in the existing personal home preferences. Do not reshuffle the page whenever a count changes from zero. Keep the full tiles available and continue to respect configured section visibility. Task activation resets the original list to personal/active/today and clears category filtering without creating new tasks or opening the keyboard. Other tiles link to Calendar today, Projects and Tally. Home preferences hide the associated schedule, spending and pinned-project tiles; Tasks remains available. Respect workspace readiness, clear private counts on account transitions, keep existing section order and update counts in place. Phone tasks are open rows with regular task text, right-aligned secondary times, subtle completion rings, separate 44px completion targets, original details/drafts/Undo and swipe actions. Both view labels use the meta role, with medium weight for the active one.

On phone widths at most 360px in windows at most 640px high, reduce only secondary introduction and blank reserved space, use spacing.sm between primary regions, and shorten the compact summary while keeping 44px controls and existing type roles. Never hide an actual storage/sync error or its retry control. Keep task text and completion targets clear of the fixed New task action.

Phone Calendar keeps its compact week strip. The existing month label toggles a six-week month picker with real dated activity dots, previous/next month, keyboard navigation and a minimum 44px target for every date. Seven columns still fit 320px by extending the grid within the page’s safe margins; selected dates keep on-primary text even when browsing an adjacent month. While expanded, keep month dates above the dock using scroll margins and hide the day-capture action and duplicate week strip. Use a short month label on the narrowest English screens to prevent arrow overlap. Choosing a date updates the original week and agenda and closes the picker; Escape returns focus to the month label. Reuse the existing search input and All/Tasks/Reminders controls in a visible phone search/filter group and move the same nodes back into the desktop disclosure on wide layouts. Keep task/reminder capture, drafts, account isolation and Back-to-close intact. Use grouped cards for the agenda and personal project rows. Preserve the original ghost header position, borderless sliding dock, thumb capture actions and all safe areas.

Desktop Calendar places untimed due tasks in a dedicated All-day row aligned with the weekday columns. Timed blocks use a 3px leading stripe, left-aligned titles and tabular times. The tint mixes 11% of the stripe color into the panel. The event tones use primary, muted text and success; a high-priority task uses danger. The time grid scrolls independently. Keep drag scheduling, keyboard moves, and the selected-day agenda available.

Use lightweight month and ledger controls. Phone Tally aligns daily subtotals and transaction amounts with the chart’s right edge. Only rows beside the floating capture button reserve space for it. Keep transaction groups 24px apart. Render CNY with ¥, preserve explicit foreign-currency disambiguation and keep legacy currency values unchanged.

The phone summary links the next timed plan, personal spending and unclassified notes in one row. The task count opens Today from the tab row. The weekday toggles the detailed overview. Pending day-plan proposals follow the summary.

## Colors and depth

Use neutral for the canvas and surface for soft selections and paper cards. Hover uses ink at 4% in light mode and 4.8% in dark mode. Main actions invert ink and canvas. Accent indicates activity or importance. Danger denotes overdue work. Keep opaque alternatives to translucent panels.

The four named phone Dock icons sit on a borderless pill with 18px blur and 78% neutral or dock-dark fill. Use an opaque fallback when transparency is reduced. A single soft lens follows the finger. Limit the fade to 5.25rem plus the safe inset. The 48px round capture action sits above the Dock and clears row text.

## Typography

Use the system sans stack from the front matter throughout. Home dates use 28px on desktop and 32px on phones at 500 weight with −0.03em tracking, beside a 14–15px weekday. Task text is 15px at 430. Module labels are 11.5px at 450. Use tabular numerals for times, counts and currency.

## Layout and shapes

Desktop workspaces fill the viewport from 820px with the rail on the same background. The main area scrolls independently. Workbench uses 44px 72px 44px 56px padding, a flexible list and a 240px overview with a 48–88px gutter. Compact screens use narrower margins. Keep guest Mail centered, preserve fixed dialog geometry and wrap long titles.

Use 10px corners on open task rows and the capture bar, 12px on paper cards and 11px on the 38px rail selection. Sheets retain rounded.lg. Preserve functional keyboard, drag and drop states in both themes.

## Navigation and interactions

Task controls use one primary Today/Inbox/Top 3 view bar with a single Filter entry. Source, status, date range, category, priority and saved views live inside that filter surface; show active conditions as individually removable chips. A status of All does not silently clear an explicit date. Today explicitly returns to today. Preserve exact record deep links and the underlying original task list. Phone keeps one primary New task action above the dock; Templates is available in task creation and on the dedicated Toolbox page.

Filters use an adaptive surface: desktop uses an anchored nonmodal popover that follows the trigger and avoids viewport edges; phone uses a short modal bottom sheet without moving the task list. Account switches dismiss these surfaces. Opening an editor from a temporary menu preserves one meaningful Back action and a reachable return focus target. Phone editors share a visual handle; only the handle or an explicitly safe noninteractive region can begin a downward close gesture. Content scrolling, text selection, keyboard use, task horizontal swipes and dock navigation retain their own gestures. Cancelled drags return to rest; a completed drag follows the same close/draft/history path as the explicit close control. Explicit close controls remain available.

Workspace search is a single grouped command interface for pages, existing records and clearly labelled actions. Recent items store only bounded identifiers scoped to the current owner and validate targets before display. Command actions open existing entry or focus sheets; they never silently create data. Preserve IME composition, keyboard navigation and the existing exact record links.

Each editor has one primary commit action, quiet secondary actions and inline feedback near the action. Errors retain input and expose a useful retry path; success uses the existing success role, while informational device/cloud status remains quiet. Reuse the single shared UndoBar and existing sync status rather than adding parallel floating notifications.

New sign-in choices are Google and local Guest only. Show the same choices on the welcome page, account dialog and guest reminder. Guest continues without OAuth or cloud writes and keeps local data. Do not expose Outlook or WeChat sign-in buttons. Existing account data and linked mailboxes remain available; Mail offers new Google connections only.

Use a full-height 60px rail with 20px line icons inside named 44px controls. The current link has a soft inset. Hover and keyboard focus show its localized name. Place account, language and appearance at the foot. Phone keeps one centered fixed dock (Workbench / Calendar / Tally / More), sized to its contents even on landscape and wide windows, with theme and language inside More. The current icon sits on one moving neutral capsule. Horizontal dragging anywhere inside the dock, including its blank padding, previews a destination with the capsule following the finger; release activates the nearest control once. Native touch input works independently of pointer capture, and duplicate touch/pointer/click events must never activate twice. Vertical motion, pointer cancellation, focus loss, or releasing well outside the dock restores the current selection. Dragging to More opens the Toolbox page, which retains the selected More capsule; Back returns to the previous page. Plain clicks and keyboard activation remain native; modified link clicks open normally. Keep the dock touch-action as pan-y/pinch-zoom so vertical scrolling remains available. A valid cross-page navigation carries only its temporary capsule position to the destination for a 220ms slide, with a restrained 160ms/8px page entrance. Respect reduced motion by switching instantly while keeping the gesture. Keep all interactive targets at least 44px and preserve safe-area padding, including every Toolbox link and appearance/account control. One action cluster per page region; no overlapping corner controls.

Today phone keeps title, date and a compact remaining summary, a single Today / Inbox / Top 3 view bar, separate completion controls and task detail actions. To do / Completed status remains available inside Filter rather than occupying another persistent tab row. A compact bottom New task action stays above the dock within thumb reach. Use the shared outline ghost for the assistant. The bottom editor retains title, date shortcuts, folded category/time/repeat, saved drafts, consecutive entry, IME handling, keyboard-safe Save, and Back-to-close. Hide dock and capture while editing. Delete remains in details with Undo.

Desktop Today groups the input, date, templates, available dictation and Add in a single soft row. The plain task toggle reveals the extra controls. Keep slash commands, Filter and Select. Preserve save errors, sync actions, reminders and active trips.

Every app page uses a stable page title, quiet context and one header action cluster for workspace search, notifications and page-specific More actions. Outside phone Home, the Agent entry occupies the top trailing corner of this cluster, including Travel. Use the same 44px round monochrome button and a 22px outline ghost in the text color, changing to primary when active; reserve its space while other actions wrap on narrow screens. Keep one entry per page and do not mount it in the navigation dock or desktop rail. Its expanded state reflects the shared dialog, and closing restores the actual opening control. Agent uses one history entry: Back closes it before leaving the page, Forward reopens it with unsent text, and late replies do not take focus from the page. Agent requests and status checks belong to the opening identity and a request generation: cancel them, clear transcript/input and discard late success/error on an identity change, including a switch back to the original identity. Keep one submission busy through status discovery. Offline capture accepts explicit personal entries and task commands and always applies the same destructive-action confirmation as online execution; preserve unanswered questions for retry instead of turning them into tasks. Distinguish unconfigured, configured-but-unverified, failed and successfully-responded status; configuration presence alone must never imply model connectivity. Reuse Mail’s notification placement throughout. Keep 32px page headings and 44px action targets; do not let page-specific typography override these roles. Guest save prompts stay compact below the header. Avoid startup focus changes that scroll users away from the title. Restore account-scoped reading positions in the actual scroll container: the document on phone, the workspace content pane on desktop. Wait for asynchronously loaded content, and let user interaction or explicit search targets take precedence over restoration.

Workspace search links carry the specific task, reminder, expense, card/board or trip ID. Select its date, month, board and column before opening or highlighting it. Search results show linked reminders and project cards once through their source record; if the source no longer exists, retain the linked task. Missing targets show a quiet status while keeping search available. Keep user content as text and preserve URL encoding for IDs. Undo clears every visible bottom action bar as well as the dock.

Task details disclose notes and a checklist without filling the main list with extra controls. Show only note presence and completed/total checklist progress in the row. Phone extends its existing draft-preserving editor; desktop opens one focus-trapped details panel. Source links use quiet text. Alert postponement uses explicit 10-minute/tomorrow labels and leaves the task deadline intact.

Todo multi-selection starts with Select above the list, shows separate selection checkboxes and the visible-list select-all state, and hides completion/edit/delete controls until selection ends. Its single contained batch bar sits above the phone dock; hide New task and leave room to scroll the final row. Complete and Tomorrow remain directly available, with date/category choices disclosed. Changes have Undo, positioned above the batch bar. Guest reminder status explicitly describes the page-open requirement; background push is an opt-in Google device setting and must show unconfigured/error states.

Task templates and import/backup open in one keyboard-safe sheet with a fixed action footer, Back-to-close and account-scoped template drafts. Today keeps Select above the list and places a quiet Templates action within task creation on both layouts, with an additional entry on the Toolbox page. Import & backup stays in the account dialog and Tally More. Template choices have a visible check as well as their pressed state; New template is a secondary list action and the footer emphasizes only Add these tasks. The batch disclosure can save selected tasks as a template. Preview counts before merging; display validation errors as text and keep existing records by ID.

Expense capture leads with amount, optional category and the prefilled date. A positive valid amount alone can be saved as Other (其他 in Chinese); typed categories never require selecting a suggestion. Quick entry follows the same optional-category rule. Keep the base currency and saved foreign currencies selectable even when they are absent from the preset list. Disable inactive exchange-rate inputs so a collapsed optional control cannot block a base-currency save. Show pending exchange-rate lookup in the Save action; retain required valid conversion rates for foreign expenses. If saving fails validation, show a concise alert beside Save, expand More options when necessary, and focus the missing/invalid field. Explain missing shared participants instead of silently ignoring the submit. Notes, trip, expense type, currency, exchange rate and participants live in More options. Restore that disclosure when a draft or existing record contains notes, a linked trip, shared participants or foreign currency. Keep validation errors reachable and all existing editing controls available. Exchange-rate responses apply only to the current identity, editor, currency and date. Cancel outdated requests and protect manual rates. Clear the prior rate when its context changes; wait for a valid automatic or manual rate before saving a foreign expense. Opening and closing the task, calendar, expense and workspace tool sheets share the reversible container transition specified below when an entry is available, with small translations and fades (180ms in, 160ms out) as a fallback; keep focus isolation until the exit completes and switch instantly for reduced motion. Modal backdrops use overlay-ink at 42% in light mode and 64% in dark mode, without backdrop blur. Never brighten a dark page behind its sheet. Disclosure rows show a directional chevron alongside their text.

Tally offers List / Month as a quiet segmented control within Transactions. List keeps today’s total and monthly records; Month replaces that total strip with a seven-column local-date calendar, one daily total per cell, and monthly total/daily average below it. Use saved exchange rates and the selected personal/shared ledger and trip filter for every total. Daily average divides by the full calendar month, including zero-spend days, and labels that denominator. A subtle primary tint marks spending days, an outline marks today and the primary role marks the selected date, with pressed/current semantics and complete dates/amounts in accessible labels. Keep dates at least 44px wide even on a 320px phone; expand only the calendar to the quiet page edges when necessary. Large amounts use compact notation in cells and full values in the selected-day summary and records. Selecting a day shows its records or a day-specific empty state below the calendar; use the existing expense sheet to add to that date and preserve meaningful drafts and existing record dates. Keep calendar buttons in place through data refreshes, support arrow-key day navigation and visible focus, and persist layout/date/month/ledger per identity. Ordinary navigation restores these preferences; exact expense links select the correct record date. Keep the current dock, thumb-reachable Add expense and keyboard-safe editor.

Protect ledger history: once expenses, settlements or trip budgets exist, keep the base currency read-only and explain that individual expenses can still use other currencies. Never reinterpret saved rates or silently truncate records or settlements. Large-ledger backup and restore remain compatible within explicit file-size limits. New expenses and quick capture inherit the active trip filter unless an existing record or meaningful draft already supplies its own trip choice. New-expense Save and add another is a quiet secondary action beside the primary Save in the existing keyboard-safe footer; retain date, category, currency/rate, trip, scope and participants while clearing amount and note. Keep Enter as ordinary Save, one sheet/history entry, a concise saved status and 44px targets at 320px. Failed device saves retain the form and show a storage error.

Travel expenses use one disclosure in the itinerary, with a total, selected-day spend, optional budget and open category rows and a disclosed ledger record list. Link to the user's own ledger with an explicit privacy label; sharing a trip does not share financial data. Expense capture has an optional Trip selector. Missing trips retain an editable saved link, and expense deep links open the correct month and editor. Use saved exchange rates and the ledger's base currency for all totals. Refresh amounts and records without rebuilding the whole expense disclosure for the same trip and identity; preserve expanded records, focused inputs, unfinished budget edits and scroll position.

Travel shows a single paper preview above the itinerary for a signed-in cloud owner with an MCP draft. Separate the trip summary and daily stops on desktop and stack them on phones. Keep dates tappable at the touch-target size, mark skipped repeats in words, and name the destination trip before confirming. Use the existing hills illustration only as a quiet background. Omit it for reduced transparency. A compact receipt replaces the preview after import, with one action to undo the additions. Never plot invented coordinates.

Personal Travel trips create one linked task each on the departure date, including existing trips. Show a quiet `Travel` capsule using the metadata typography and surface roles in Todo and Calendar, without replacing the user's category. Task details link back to the specific trip. Preserve completion and personal task details when refreshing; propagate later trip name/date changes without duplicating tasks. Deleting a linked task keeps the trip and suppresses automatic recreation; deleting the trip removes its linked task. Trips in the future follow the existing task date filters.

## Motion and accessibility

Pure Paper feedback follows direct actions. Floating menus open from their trigger over 240 ms on desktop or 360 ms on phone. Reveal controls after 62% of the motion. Close native controls immediately and return the empty surface over 200 or 300 ms. A 240 ms selection indicator follows the pressed segment without moving its hit area. The phone indicator is a dot. Keep one six-second undo offer near the top, below phone actions and clear of the Dock. The displayed Tally digits settle over 345 ms while the underlying totals and accessible values are final immediately. Avoid interpolating across accounts, background refreshes or chart scrubbing. Reduced motion bypasses these effects.

When moving between primary navigation sections, content slides down into the next section in rail order and up into an earlier section. Keep the rail and phone dock stationary. Use the continuity easing over 320ms on desktop and 400ms on phone. Direct entry, reloads and reduced motion show the destination immediately. On phones, a horizontal swipe on open content previews the adjacent dock section under the finger in Workbench, Calendar, Tally, Toolbox order. The lens tracks content drag progress while the Dock stays fixed. On release, settle the two pages and lens together before navigating. The outermost page yields up to 24px and springs back. Ordinary cards and links accept swipes and retain taps. Keep 28px at both screen edges, editable controls, horizontally scrollable regions, ledger/task rows and open sheets for their existing gestures. Use the page canvas color for previews, a thin leading divider and static Toolbox and Tally shapes. Reduced motion switches sections on release without translating content.

Today offers Selected day / Next 7 days as one quiet range control. Both layouts place range and selected-date inputs inside the shared Filter surface; the header date may open the same surface; show the active date or next-seven-days scope in its summary, close after applying a choice, and let Escape/outside activation dismiss it. Keep Select on one compact control row, with To do / Completed inside Filter, with enough room for selection controls and 44px targets on narrow screens. The week range includes today through six days ahead, keeps date/time labels, and sorts chronologically; explicit date or search navigation restores the selected-day scope. Switching from Next 7 days back to Selected day restores the previously chosen date instead of resetting it to today. Persist range, selected day, status/source filters and reading position in session preferences scoped to the current identity on both phone and desktop. Restore after ordinary dock navigation and reload, while explicit task/date/search targets and user scroll take precedence. Fresh phone capture follows the selected day; the next-seven-days view defaults to today. Existing tasks and meaningful drafts keep their own explicit dates, including an undated task. Closing an empty new-task form must not create a stale date-only draft. Natural-language capture is local and optional: suggest recognized Chinese/English dates and times beside the input, apply only after explicit activation, keep the extracted date/time editable, and preserve IME composition. Never silently strip text at save time.

Phone task rows support optional horizontal swipes independently of the dock. A left swipe reveals explicit Tomorrow, Delete and Close buttons behind a translated task foreground, keeping the row height and neighboring task positions unchanged. Animate reveal/close with a small translation and honor reduced motion. A right swipe completes an open task with Undo and reuses the checkbox completion departure; immediate Undo cancels departure and restores the row. Vertical movement, multi-touch, cancellation, focus loss and an outside release cancel the action. Preserve checkboxes, details, batch selection, keyboard paths and reduced motion. Keep task quick actions monochrome and at least 44px.

Use a quiet status row below the page header for device saves, pending/offline changes, active sync and cloud failures. Reserve a stable 44px slot even before the first save, using a hidden, inert label rather than inserting new layout space on mutation. Keep Retry/Review within the same slot, allow long status text to scroll inside it, and retain readable feedback at 320px. Offer Retry after a failed sync, and open the existing account conflict choices rather than overwriting either version. Do not claim cloud success while local changes remain pending. Keep Guest sign-in prompts compact, with their existing Google and Later actions.

Account sync checks the cloud every 30 seconds while visible and when the window regains focus or a connection returns. Compare local and remote snapshots against the last acknowledged baseline; upload local-only changes, apply remote-only changes in place, and preserve both divergent versions until the user chooses in the Account dialog. Delay applying remote updates while a sheet or input is active. Include local edits made during reads and retain edits made during writes for the next save. Bound requests to 20 seconds, retry transient failures after 5/10/20/40/60 seconds, and offer immediate Retry. Distinguish sign-in expiry, timeout, service failure and capacity errors within the existing stable status slot. Expired sessions keep local data and expose Reconnect Google without signing out automatically. Account changes cancel pending requests and prevent late replies from updating the new identity. Keep conflict choices and export reachable in the existing account dialog, with 44px actions; avoid new floating controls.

Sync caches are owned by the account whose workspace is actually loaded, including failed/offline transitions. Preserve a durable Guest copy before Google sign-in and use the existing version-choice dialog for divergent Guest and cloud contents. Snapshot application must detect write failures, retain recovery data, stop acknowledgments/uploads and offer explicit retry instead of reporting success. While an earlier signed-in workspace or a partial recovery is unresolved, hide its content and capture controls behind one in-flow protection panel with Retry, Account and owned-data export. Keep modal focus isolation intact. Cross-tab auth and workspace-owner events reset page models before making the new account editable. Team Planner requests and mutations belong to the current account and selected board; ignore late replies and clear private board content immediately on account changes or signout while retaining personal boards. Bound Mail account, inbox and booking operations to 20 seconds, including response parsing, and expose Retry without discarding usable messages or selections. Cancellation and identity checks prevent late timed-out replies from changing a new mailbox, reader or dialog.

Travel exposes Edit trip and Add a place from the itinerary, including a keyboard-safe place search sheet that closes with Back. Stop controls allow renaming, notes, day changes and explicit up/down ordering; shared reordering is atomic and revision guarded. Reject date shortening that would drop later stops or bookings. The Travel day view keeps a date selector, next-stop navigation, personal visited/undo state, booking details and the selected day's private ledger total/budget. Within the same identity and trip, update the companion incrementally: retain the date selector, unchanged options/stops/bookings and focused controls, and update only expense text for ledger events. Preserve scroll, expanded disclosures, and unfinished editor input through background refreshes; clear reused content when the trip or identity changes. Keep the original trip selector reachable above the date and next stop. Put Edit trip, Add a place, New trip, Delete trip, sharing and storage inside a Trip options disclosure below the reading content, retaining the existing controls and handlers. Restore those controls to their itinerary positions when leaving Travel day. Keep all itinerary/map controls and remember explicit view/day choices per identity; activating the current Travel day tab must not reset a selected date, and account/layout changes must not persist an implicit default as a user choice. A quiet saved-trip message links to its scheduled task. Never initialize a hidden map for this view or describe personal ledger amounts and visited state as shared member data.

Use brief opacity or small translation transitions for incidental updates. For explicit opens and returns, follow the reversible container transition below; scale only the empty material frame and shared title, never live form controls. Avoid glowing hover states. Keep keyboard focus clearly visible with the text token and an outline; never remove focus feedback. Honor reduced motion (workspace blur reduces to 16px) and reduced transparency (hide the backdrop image and use opaque surfaces with no blur). Browsers without backdrop-filter receive a solid workspace and controls. Apply the same phone material and dock to the explicit phone shell on wide preview windows; desktop rails meet the full-height content pane at a quiet separator. Preserve modal focus traps, scroll locking, account-scoped drafts, and Undo. No new blocking confirmations for reversible deletions.

## Native iOS widget

The installed Capacitor app may expose a read-only WidgetKit Today widget in small and medium Home Screen families. Keep the original ghost, native system typography and monochrome progress. Small emphasizes remaining count and completed/total; medium adds up to three one-line task titles and quiet times. Native color assets map panel/panel-dark, text/text-dark and secondary/muted-dark from this file. Font sizes use display 32/600, task 16/500 and metadata 14/400; gaps use spacing.xs/sm, the ghost uses spacing.lg, and pre-iOS-17 container padding uses spacing.md. Let the OS own the widget shape and modern background treatment.

Show an open-app prompt for missing/unverified data, retain the last app update time, and avoid promising instant or background cloud refresh. Account changes clear the shared preview until the new account is ready; only task title/time previews and day counts enter the App Group. Tapping opens Today in the app; no inline completion control is presented. Website/PWA users do not gain a native widget simply by adding a home-screen shortcut.

## Implementation

Use tokens.css for shared roles, page styles for local states and pure-paper.css for final shell and Workbench rules. Preserve theme preferences, browser theme color and native safe areas.

## User-directed layout continuity

Use short position-only transitions for explicit Top 3 up/down moves and deliberate widget/section reordering. Capture existing keyed rectangles and animate to the actual new layout without delaying the underlying save. Initial loading, filter changes and background sync stay quiet. Cancel or replace a prior layout animation on a new reorder, account change, resize, scroll or active swipe. Keep layout motion separate from row-completion and swipe transforms, and skip it under reduced motion. Use the existing 180ms small-transition rule and preserve explicit up/down controls alongside any drag affordance.


## Toolbox and independent work pages

Toolbox is a first-class destination at tools.html, with a named desktop rail/sidebar entry. On phone the fourth dock item remains More and opens this full page; tapping, horizontal dragging, keyboard activation, selection lens and reduced-motion behavior use the same navigation path. Notes has its own desktop rail destination and belongs to More on phones. Weekly review opens Calendar in Review mode and selects Calendar on both navigation surfaces. Browser Back returns through page navigation and note edit/list history; an inline notebook must not acquire modal semantics, a focus trap or a sheet drag handle.

Group Toolbox cards into everyday tools (Notes, Focus, Task templates), workspace pages (Mail, Travel), data management (History & recycle bin, Import & export), and Account & appearance. On phones the workspace group also links to Projects, which owns both personal boards and team spaces. Legacy habits remain portable workspace data. Each card has a quiet icon, a clear name and a trailing navigation cue. Keep its description available on demand rather than as a permanent second line. Use the existing surface, panel, text and primary roles, spacing.md gaps, rounded.md cards and existing body/meta/action roles. Desktop uses two balanced columns; narrow layouts use one comfortable column and preserve dock/safe-area clearance. Do not expose private counts before workspace readiness. Keep one shared header action cluster and the outline ghost Agent mark.

Remove the small Tools popover from the task toolbar. Focus remains directly reachable from the homepage focus card. Task templates live with task creation, and opening the template sheet keeps a meaningful task draft and Back path. Contextual notes editors remain available on their linked records. The standalone notebook reuses the original notes store, explicit saves, account-scoped drafts, conflict handling, task relations, Agent context and recovery; changing navigation must not migrate or duplicate records. Review reads actual completion and focus dates, offers week navigation, and can explicitly move one still-unfinished task to today without changing other task fields. Saves must verify local writes and retain prior data on failure. Import/export, history and account synchronization keep their existing guarded flows.


## Reversible container continuity

The user requested the full kubai-ui-continuity return effect. Task details, standalone note editing, project card expansion, search and filter surfaces expand from their real entry bounds and return to the same entry. Animate an opaque material frame, its corners and shared title; keep live text fields and controls at normal scale. Use transform-only frame geometry, fade outgoing-only content in the first 30%, and reveal incoming-only content after 45%. Preserve static layouts, explicit saves, Back history, focus, account-scoped drafts and native keyboard activation. The standalone notebook remains an ordinary page without modal semantics or a drag handle.

Use cubic-bezier(.32,.72,0,1). Phone panels use 480ms open / 400ms return; desktop panels use 320ms / 260ms. Local card expansion and menus use 360ms / 300ms on phone and 240ms / 200ms on desktop. Keyboard command entry can retain its shorter stationary fade. Unrelated reorder actions retain the 180ms rule above. Buttons, browser Back and sheet-drag release drive the same return path. Follow a drag directly, and start its return from the released position without snapping to the resting panel first. Cancel or complete old effects on a new action, identity change, viewport change or reduced-motion change. Phone height-only keyboard changes rebase an in-flight open or return to its latest target (an editor that focuses its input on open must still play its full entrance); actual width changes finish it. Reduced motion applies the real state and focus immediately. When the original entry disappears, use the existing short fallback instead of targeting a different record.


## Concise interface copy

Keep the home and Toolbox focused on real content and explicit actions. Do not repeat explanatory subtitles, focus slogans, generic next-step descriptions or completion totals already shown in the overview. Empty focus states use a brief label and the existing New task action. Toolbox cards pair their icon and name with one visible 12.5px muted description. Appearance and Language name their current setting. Keep errors, unsaved work, overdue/time metadata and actionable sync feedback clear. Guest-only storage must still be identified, with duplicate successful-save copy suppressed while its guest banner is present. Preserve labels, localization, keyboard access, all tool destinations and existing controls.


### Notebook and weekly review

Notes follows Tally on the desktop rail. Phone opens Notes from Toolbox. Capture accepts plain text, inline hashtags and Markdown checkboxes. Untagged notes belong to Inbox; pins and custom categories are independent of the title and links. Use one, two or three readable columns according to available width, in a masonry flow. Capture grows with the text up to a scrollable limit. Pinning uses a tinted icon, task conversion and Agent context have visible labels, and category pickers open in the top layer beside the chosen card. The advanced editor retains its return animation, account-scoped drafts and conflict checks.

Calendar shares one selected week across Schedule, Week grid and Review. Keep the week strip 18–24px from the phone agenda. Preserve one reminder notification entry. Review groups completion and focus records with overdue work and Inbox. Keep Move to today, keyboard rescheduling and unscheduling available.


### Shared workspace navigation

On desktop the rail ends with Toolbox after six primary destinations. The task filter owns category management. Projects groups Personal and Team, board tabs and local search in one wrapping toolbar and keeps workspace membership and invitations within Team. The spending summary opens Tally. The note link opens Notes Inbox when unclassified notes exist. Keep configured bookmarks.

On phone Home the active focus clock sits beside the daily wordmark. On other pages an active focus session appears in the page action cluster with a timestamp-derived clock and, on wide screens, the task title. The Agent indicator marks an existing conversation for this tab and account; opening a page preserves reading focus. Clearing the conversation or changing identity clears its history.

### Device and cloud workspaces

The desktop account button and phone wordmark menu provide workspace access. The cloud label includes the active account. The selector changes which records are visible. Copying a device task, note or personal expense is a separate action with an item preview, a named destination and an explicit confirmation. Use the standard touch target, muted header text and visible keyboard focus.

Device Agent starts offline. A 44px text button beside the composer offers Groq for this page only. Explain that only the submitted message and local date go to Groq through ghostly. Do not include account credentials, records, selected notes or chat history. Disabling, leaving the page or changing accounts ends permission. Show the selected service separately from successful connection status. Cloud Agent uses the built-in Groq service when configured. Process clear personal expenses, appointments, notes, explicit task additions, receipt edits, undo and exact task completion locally before requesting a model. An undated appointment with a past time stays a draft. Send only relevant records and follow-up turns to the model. Retry an oversized request at most once with less context, never with another service. Keep model proposals separate from verified writes. MCP connections grant external clients tool access only. Use a quiet, 44px outlined trash icon button with a localized accessible name and tooltip to clear the conversation.

### Page controls and summary cards

Calendar combines three modes in one soft track. Home uses text tabs with a 600-weight selected label. The default desktop summary separates Schedule, Spending with Notes, and Focus by 38px. Each action has its own keyboard target.

From 960px, desktop Tally uses a centered canvas up to 1380px wide. In list view, totals, budget and category shares use the active ledger on the left. Records appear on the right. Keep one personal category breakdown, retaining the full personal comparison when the main column is showing a trip or shared ledger. Keep week totals, month-over-month change, trends and subscription actions available. Smaller screens keep the single-column flow.

### Projects and Notes

Align desktop project controls at 36px. On phones use a two-level header, inline modes, a board picker with progress, text lanes and a floating add button. Keep drag, keyboard and menu moves. Notes uses soft capture and paper cards with a single horizontal filter strip and reachable classification and conversion actions.

On a signed-in personal cloud board, place Ask Agent below the card content, separate from the drag handle. Keep its status beside the label. Preview the title and instruction with the authorized Mac project, existing Codex thread and requested access. Require confirmation before sending. Keep execution IDs and times in expandable details. Mark completed runs For review with the result, recorded file changes and test evidence. Leave the card in its current lane. An uncertain result calls for checking the Mac and blocks automatic resubmission. Clear the dialog on board or account changes. Keep receipts out of synced card text and shared boards.

### Home capture and Mac pairing

Phone Home has one Agent launcher. The outline ghost sits in the command bar below the greeting. The independent 48px round task button sits at the lower right above the Dock. The empty arrow stays muted. Open chat fills the visible viewport without a grab handle. Examples fill the composer without submitting. Keep focus synchronous with the tap. Both command bars use rounded.md. The plain task switch reveals scheduling, templates and voice. Personal capture and questions use the existing Agent, including its review and undo rules.

Agent activity reads the current signed-in personal board only on demand. Link available results back to their original project cards. Show no private content in a swipe preview, in the device workspace or across account changes.

Ghostly Bridge pairs in Toolbox. Home routes clear project requests or a Codex prefix to the paired Mac. Personal tasks, reminders, notes and expenses stay with the built-in Agent. Label each Mac reply and show a quiet destination hint as the user types. Keep Mac output out of the built-in conversation and model context. A Mac-approved directory allows scoped source edits and isolated Node tests. Releases require separate manual review and execution on the Mac. Show the active Mac, connection state and current conversation together. Pair through a short-lived code and a second confirmation on the phone. Never silently redirect a request to another service.

One tap on the home prompt opens a full-height conversation and focuses its composer in the same gesture. Keep the composer against the visible keyboard edge and scroll only the message history. Opening from the header or history does not request the keyboard. The existing assistant sheet hosts editable personal expenses, dated reminders and private notes. Keep pending changes separate from saved data. Across all assistant entry points, save a single unambiguous local personal expense, private note or timed reminder directly. Show the recorded value and a quiet Undo action. A correction updates the same record. Undo a correction to restore its previous value. Keep review for batches, model suggestions on Home and incomplete entries. Preserve destructive confirmations and workspace boundaries. Use Command or Control + Enter for primary task, calendar, expense and note forms, never for invitations or deletion. Leave the home placeholder neutral when returning from the sheet.
