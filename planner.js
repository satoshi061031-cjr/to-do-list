(function () {
  const STORAGE_PLANNER = "planner-app-v1";
  const STORAGE_TODO_APP = "todo-app-v2";

  function uiLocale() {
    return window.DailySpaceI18n?.localeTag() || "en-US";
  }

  /** @type {{ id: string; name: string }[]} */
  let planners = [];
  /** @type {string} */
  let selectedPlannerId = "";
  /** @type {Record<string, { columns: PlannerColumn[]; entries: PlannerEntry[] }>} */
  let boards = {};
  let plannerPrivacy = {};
  // Preserve explicit local-only restrictions when normalizing and re-saving old snapshots.
  function privacyOf(row) {
    return {
      ...(row?.localOnly ? { localOnly:true } : {}),
      ...(row?.private ? { private:true } : {}),
      ...(['private','local-only'].includes(row?.visibility) ? { visibility:row.visibility } : {}),
    };
  }
  function localOnly(row) { return row?.localOnly || row?.private || ["local-only","private"].includes(row?.visibility); }
  function preserveColumnPrivacy(entry) {
    if (!isTeamMode() && plannerColumns.some(c => c.id === entry.columnId && localOnly(c))) entry.localOnly = true;
  }

  /** @typedef {{ id: string; title: string; emoji: string; status?: "planned"|"progress"|"done"|"hold"; systemKey?: string }} PlannerColumn */
  /** @typedef {{ id: string; columnId: string; title: string; note: string; completed: boolean; tags: string[]; expanded: boolean; assigneeUserId?: string|null; dueDate?: string|null }} PlannerEntry */

  /** @type {PlannerColumn[]} */
  let plannerColumns = [];
  /** @type {PlannerEntry[]} */
  let plannerEntries = [];

  /** @type {"personal"|"team"} */
  let boardMode = "personal";
  let onlyMine = false;
  const teamRequested = () => {
    const params = new URLSearchParams(location.search);
    if (params.get('mode') === 'personal') return false;
    return params.get('mode') === 'team' || params.has('teamBoard') || params.has('invite');
  };
  function setProjectMode(team) {
    const url = new URL(location.href);
    if (team) url.searchParams.set('mode','team');
    else {
      for (const key of ['mode','teamBoard','workspace','card']) url.searchParams.delete(key);
      if (url.searchParams.has('invite')) url.searchParams.set('mode','personal');
    }
    if (url.href !== location.href) history.pushState(null,'',url);
    applyProjectMode();
  }
  function applyProjectMode() {
    const team = teamRequested();
    if (!team) document.getElementById('team-people')?.close();
    if (!team && isTeamMode()) selectPlanner(selectedPlannerId);
    if (team && !isTeamMode() && teamBoards.length) {
      let preferred;
      try { preferred = sessionStorage.getItem(teamBoardKey()); } catch (_) {}
      selectTeamBoard(teamBoards.find(board => board.id === preferred)?.id || teamBoards[0].id);
    }
    renderPlanner();
    if (team) window.dispatchEvent(new Event('dayfly-team-open'));
  }
  function teamBoardKey() { return 'dayfly-team-board:' + plannerOwner() + ':' + selectedWorkspaceId; }
  function renderModeControls() {
    const team = teamRequested() || isTeamMode();
    document.getElementById('personal-controls').hidden = team;
    document.getElementById('team-controls').hidden = !team;
    const unavailable = team && !isTeamMode();
    plannerBoardScrollEl.hidden = unavailable;
    document.querySelector('.planner-toolbar').hidden = unavailable;
    plannerStatusStripEl.hidden = !isMobileSidebar() || !plannerColumns.length || unavailable;
    // Phone tools live outside the toolbar, so mirror the same board visibility.
    plannerSearchField.hidden = unavailable;
    plannerClearDoneBtn.hidden = unavailable || !plannerEntries.some(entry => entry.completed);
    syncBoardPicker(team, unavailable);
    progress.hidden = unavailable || !plannerEntries.length;
    for (const btn of document.querySelectorAll('[data-project-mode]')) btn.setAttribute('aria-pressed', String((btn.dataset.projectMode === 'team') === team));
    const assigned = document.getElementById('assigned-to-me');
    assigned.textContent = t('Assigned to me','指派给我')+' ('+(isTeamMode() ? plannerEntries.filter(e => e.assigneeUserId === sessionUserId && !e.completed).length : 0)+')';
    assigned.setAttribute('aria-pressed',String(onlyMine));
    const avatars = document.getElementById('team-avatars');
    avatars.replaceChildren(...teamMembers.slice(0,5).map(m => {
      const avatar = document.createElement('span'); avatar.textContent = Array.from(m.label || m.userId || '?')[0]; avatar.title = m.label || ''; return avatar;
    }));
  }

  /** @type {string} */
  let selectedTeamBoardId = "";
  /** @type {{ id: string; name: string; workspaceId: string }[]} */
  let teamBoards = [];
  /** @type {{ userId: string; label: string; role: string }[]} */
  let teamMembers = [];
  let teamStatusMessage = "";
  let sessionUserId = "";
  /** @type {string} */
  let selectedWorkspaceId = "";
  /** @type {string} */
  let selectedWorkspaceName = "";
  /** @type {string} */
  let selectedWorkspaceRole = "";
  let canManageTeamBoards = false;
  let plannerIdentity = plannerOwner();
  let identityGeneration = 0;
  let boardGeneration = 0;
  let cancelCardDrag;
  let boardReadGeneration = 0;
  let listGeneration = 0;
  const teamRequests = new Set();
  let personalReady = true;

  function plannerOwner() {
    if (window.DailySpaceView?.owner) return window.DailySpaceView.owner();
    try { return JSON.parse(localStorage.getItem("daily-space-auth-v1") || "null")?.email || "guest"; }
    catch (_) { return "guest"; }
  }

  function teamContext(board = false, list = false) {
    return { owner: plannerOwner(), identity: identityGeneration,
      board: board ? selectedTeamBoardId : null, view: board ? boardGeneration : null,
      list: list ? listGeneration : null };
  }

  function currentTeamContext(context) {
    return context.owner === plannerOwner() && context.identity === identityGeneration &&
      (context.view === null || (context.view === boardGeneration && isTeamMode() && context.board === selectedTeamBoardId)) &&
      (context.list === null || context.list === listGeneration) &&
      (context.read === undefined || context.read === boardReadGeneration) &&
      (context.selection === undefined || context.selection === boardGeneration) &&
      (context.workspace === undefined || context.workspace === selectedWorkspaceId);
  }

  function staleTeamRequest() {
    return Object.assign(new Error("Obsolete board request"), { code: "PLANNER_STALE" });
  }

  function invalidateTeamView(all = false) {
    cancelCardDrag?.();
    boardGeneration++; boardReadGeneration++;
    if (all) { identityGeneration++; listGeneration++; }
    teamRequests.forEach(request => {
      // An edit already submitted to its captured board may finish there after
      // navigation. Only reads are canceled on view changes; callbacks still
      // require the original view, and identity changes abort every request.
      if (all || (request.method === "GET" && (request.context.view !== null || request.context.selection !== undefined))) request.controller.abort();
    });
  }

  function reportTeamError(error, fallback, context) {
    if (error?.code === "PLANNER_STALE" || (context && !currentTeamContext(context))) return;
    setTeamStatus(error.message || fallback, true);
  }


  const STORAGE_SELECTED_WORKSPACE = "daily-space-selected-workspace-v1";
  const sidebarEl = document.getElementById("sidebar");
  const sidebarTrigger = document.getElementById("sidebar-trigger");
  const sidebarBackdrop = document.getElementById("sidebar-backdrop");
  const plannerWorkspaceListEl = document.getElementById("planner-workspace-list");
  const plannerTeamBoardListEl = document.getElementById("planner-team-board-list");
  const plannerTeamHintEl = document.getElementById("planner-team-hint");
  const plannerTeamBoardActionsEl = document.getElementById("planner-team-board-actions");
  const plannerNewTeamBoardBtn = document.getElementById("planner-new-team-board");
  const toggleNewPlannerBtn = document.getElementById("toggle-new-planner");
  const newPlannerPanel = document.getElementById("new-planner-panel");
  const newPlannerNameInput = document.getElementById("new-planner-name");
  const savePlannerBtn = document.getElementById("save-planner");
  const plannerBoardScrollEl = document.querySelector(".planner-board-scroll");
  const plannerBoardEl = document.getElementById("planner-board");
  const plannerBoardEmptyEl = document.getElementById("planner-board-empty");
  const plannerBoardEmptyTitleEl = document.getElementById("planner-board-empty-title");
  const plannerBoardEmptyCopyEl = document.getElementById("planner-board-empty-copy");
  const plannerEmptyAddColumnBtn = null;
  const plannerMonthTitleEl = document.getElementById("planner-month-title");
  const plannerModeBadgeEl = document.getElementById("planner-mode-badge");
  const plannerCrumbBoardEl = document.getElementById("planner-crumb-board");
  const plannerMetaLineEl = document.getElementById("planner-meta-line");
  const boardPicker = document.querySelector(".planner-board-picker");
  const boardToggle = document.getElementById("planner-board-toggle");
  const heading = document.querySelector(".planner-heading-row h1");
  heading.dataset.i18nIgnore = "";
  const progress = document.createElement('span');
  progress.className = 'planner-progress';
  progress.hidden = true;
  heading.after(progress);
  const plannerFilterBtn = document.getElementById("planner-filter-btn");
  const plannerShareBtn = document.getElementById("planner-share-btn");
  const plannerAddColumnBtn = document.getElementById("planner-add-column");
  const plannerClearDoneBtn = document.getElementById("planner-clear-done");
  const plannerSearchInput = document.getElementById("planner-search");
  const plannerStatusStripEl = document.getElementById("planner-status-strip");
  const plannerTools = document.getElementById("planner-tools");
  const plannerSearchField = plannerSearchInput.closest("label");
  const plannerToolbarActions = document.querySelector(".planner-toolbar-actions");
  let plannerSearchQuery = "";
  let selectedColumnId = "";

  function isZhLocale() {
    return window.DailySpaceI18n?.locale?.() === "zh";
  }

  /** Dialog text never passes through the DOM translator, so pick it here. */
  function t(en, zh) {
    return window.DailySpaceI18n?.t(en, zh) || (isZhLocale() ? zh : en);
  }
  const plannerTeamStatusEl = document.createElement("p");
  plannerTeamStatusEl.className = "planner-team-status";
  plannerTeamStatusEl.hidden = true;
  if (plannerMetaLineEl && plannerMetaLineEl.parentElement) {
    plannerMetaLineEl.parentElement.appendChild(plannerTeamStatusEl);
  }
  let dealingColumnId = "";
  let columnDealAnimation = null;

  function id() {
    return crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random();
  }

  const COLUMN_STATUSES = ["planned", "progress", "done", "hold"];
  const COLUMN_STATUS_TITLES = {
    planned: { en: "Planned", zh: "计划" },
    progress: { en: "In Progress", zh: "进行中" },
    done: { en: "Done", zh: "已完成" },
    hold: { en: "On Hold", zh: "搁置" },
  };
  const FIXED_COLUMN_SPECS = [
    { status: "planned", emoji: "○" },
    { status: "progress", emoji: "◎" },
    { status: "done", emoji: "✓" },
    { status: "hold", emoji: "◌" },
  ];

  function columnStatusTitle(status) {
    const spec = COLUMN_STATUS_TITLES[status] || COLUMN_STATUS_TITLES.planned;
    return isZhLocale() ? spec.zh : spec.en;
  }

  function columnDisplayTitle(col) {
    return col.systemKey ? columnStatusTitle(columnStatusKey(col)) : col.title;
  }

  function ensureSelectedColumn() {
    if (plannerColumns.some((col) => col.id === selectedColumnId)) return;
    const planned = plannerColumns.find((col) => columnStatusKey(col) === "planned");
    selectedColumnId = (planned || plannerColumns[0] || {}).id || "";
  }

  function renderStatusStrip() {
    if (!plannerStatusStripEl) return;
    if (!isMobileSidebar() || !plannerColumns.length) {
      plannerStatusStripEl.innerHTML = "";
      return;
    }
    ensureSelectedColumn();
    plannerStatusStripEl.innerHTML = "";
    plannerColumns.forEach((col) => {
      const count = plannerEntries.filter((entry) => entry.columnId === col.id && entryMatchesSearch(entry)).length;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "planner-status-chip" + (col.id === selectedColumnId ? " is-selected" : "");
      btn.dataset.columnId = col.id;
      btn.setAttribute("aria-pressed", col.id === selectedColumnId ? "true" : "false");
      const label = document.createElement("span");
      label.className = "planner-status-chip-label";
      label.textContent = columnDisplayTitle(col);
      const countEl = document.createElement("span");
      countEl.className = "planner-status-chip-count";
      countEl.textContent = String(count);
      btn.append(label, countEl);
      btn.addEventListener("click", () => {
        if (selectedColumnId === col.id) return;
        selectedColumnId = col.id;
        renderPlanner();
      });
      plannerStatusStripEl.appendChild(btn);
    });
    const selected = plannerStatusStripEl.querySelector(".is-selected");
    if (selected && typeof selected.scrollIntoView === "function") {
      selected.scrollIntoView({ inline: "center", block: "nearest", behavior: "instant" });
    }
  }

  function inferColumnStatus(title) {
    const t = String(title || "").trim().toLowerCase();
    if (!t) return "";
    if (/(in progress|progress|doing|进行)/.test(t)) return "progress";
    if (/(on hold|hold|搁置|暂停)/.test(t)) return "hold";
    if (/(^done$|\bdone\b|已完成|^完成$)/.test(t)) return "done";
    if (/(planned|to do|to-do|todo|计划|待办)/.test(t)) return "planned";
    return "";
  }

  function normalizeColumnStatus(col) {
    const raw = String(col?.status || col?.systemKey || "").toLowerCase();
    if (COLUMN_STATUSES.includes(raw)) return raw;
    return inferColumnStatus(col?.title) || "planned";
  }

  function defaultKanbanColumns() {
    return FIXED_COLUMN_SPECS.map((spec) => ({
      id: id(),
      status: spec.status,
      systemKey: spec.status,
      title: columnStatusTitle(spec.status),
      emoji: spec.emoji,
    }));
  }

  function takeColumnForStatus(status, pool) {
    const index = pool.findIndex((col) => normalizeColumnStatus(col) === status);
    if (index < 0) return null;
    return pool.splice(index, 1)[0];
  }

  function ensureFixedKanbanColumns() {
    if (isTeamMode()) return false;
    const pool = plannerColumns.slice();
    const next = FIXED_COLUMN_SPECS.map((spec) => {
      const existing = takeColumnForStatus(spec.status, pool);
      if (existing) {
        existing.status = spec.status;
        existing.systemKey = spec.status;
        existing.title = columnStatusTitle(spec.status);
        if (!existing.emoji) existing.emoji = spec.emoji;
        return existing;
      }
      return {
        id: id(),
        status: spec.status,
        systemKey: spec.status,
        title: columnStatusTitle(spec.status),
        emoji: spec.emoji,
      };
    });
    const plannedId = next[0].id;
    let changed = next.length !== plannerColumns.length || pool.length > 0;
    pool.forEach((col) => {
      plannerEntries.forEach((entry) => {
        if (entry.columnId === col.id) {
          preserveColumnPrivacy(entry);
          entry.columnId = plannedId;
        }
      });
    });
    next.forEach((col, index) => {
      const prev = plannerColumns[index];
      if (
        !prev ||
        prev.id !== col.id ||
        prev.status !== col.status ||
        prev.systemKey !== col.systemKey ||
        prev.title !== col.title
      ) {
        changed = true;
      }
    });
    plannerColumns = next;
    return changed;
  }

  function entryMatchesSearch(entry) {
    if (isTeamMode() && onlyMine && (entry.completed || entry.assigneeUserId !== sessionUserId)) return false;
    const q = plannerSearchQuery.trim().toLowerCase();
    if (!q) return true;
    const hay = [entry.title, entry.note, ...(entry.tags || [])].join(" ").toLowerCase();
    return hay.includes(q);
  }

  function seedKanbanIfEmpty() {
    if (isTeamMode()) return false;
    return ensureFixedKanbanColumns();
  }

  function todayIso() {
    const n = new Date();
    const y = n.getFullYear();
    const m = String(n.getMonth() + 1).padStart(2, "0");
    const d = String(n.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function addDaysIso(iso, days) {
    const [y, mo, da] = iso.split("-").map(Number);
    const dt = new Date(y, mo - 1, da);
    dt.setDate(dt.getDate() + days);
    const yy = dt.getFullYear();
    const mm = String(dt.getMonth() + 1).padStart(2, "0");
    const dd = String(dt.getDate()).padStart(2, "0");
    return `${yy}-${mm}-${dd}`;
  }

  function columnTitleById(columnId) {
    const col = plannerColumns.find((c) => c.id === columnId);
    return col ? col.title : "Column";
  }

  function columnStatusKey(col) {
    return normalizeColumnStatus(col);
  }

  function findDoneColumn() {
    return plannerColumns.find((col) => columnStatusKey(col) === "done") || null;
  }

  function findPlannedColumn() {
    return plannerColumns.find((col) => columnStatusKey(col) === "planned") || null;
  }

  function initialsFromLabel(label) {
    const parts = String(label || "")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (!parts.length) return "?";
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }

  function avatarTone(seed) {
    const tones = [
      "color-mix(in srgb, var(--secondary) 75%, var(--primary))",
      "color-mix(in srgb, var(--tertiary) 55%, var(--secondary))",
      "color-mix(in srgb, var(--success) 55%, var(--secondary))",
      "color-mix(in srgb, var(--danger) 40%, var(--secondary))",
      "color-mix(in srgb, var(--accent) 70%, var(--primary))",
    ];
    let hash = 0;
    String(seed || "").split("").forEach((ch) => {
      hash = (hash + ch.charCodeAt(0) * 17) % tones.length;
    });
    return tones[hash];
  }

  function entryAvatarLabels(entry) {
    if (isTeamMode()) {
      const member = teamMembers.find((item) => item.userId === entry.assigneeUserId);
      if (member?.label) return [member.label];
      if (entry.assigneeUserId) return [entry.assigneeUserId];
      return [];
    }
    // Personal boards have no assignees; tags are shown as labelled chips instead
    // of initials so a card never shows a fake "person" made from its own title.
    return [];
  }

  function entryTagLabels(entry) {
    return (Array.isArray(entry.tags) ? entry.tags : []).map((t) => String(t).replace(/^#/, "").trim()).filter(Boolean);
  }

  function boardAssigneeLabels() {
    const labels = [];
    const seen = new Set();
    plannerEntries.forEach((entry) => {
      entryAvatarLabels(entry).forEach((label) => {
        const key = label.toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        labels.push(label);
      });
    });
    return labels;
  }

  function appendAvatarStack(container, labels, className) {
    container.innerHTML = "";
    const shown = labels.slice(0, 3);
    shown.forEach((label) => {
      const avatar = document.createElement("span");
      avatar.className = className;
      avatar.textContent = initialsFromLabel(label);
      avatar.title = label;
      avatar.style.background = avatarTone(label);
      container.appendChild(avatar);
    });
    if (labels.length > 3) {
      const more = document.createElement("span");
      more.className = `${className} is-more`;
      more.textContent = `+${labels.length - 3}`;
      container.appendChild(more);
    }
  }

  function renderAssigneeBar() {
    /* Assignees live on cards; shell header stays greeting + title only. */
  }

  function calendarHrefForDay(iso) {
    return iso ? `calendar.html#${iso}` : "calendar.html";
  }

  function sendEntryToTodoToday(entry) {
    if (!entry || !window.DailySpaceAgentData || typeof window.DailySpaceAgentData.applyActions !== "function") {
      window.location.href = "todo.html#today";
      return;
    }
    window.DailySpaceAgentData.applyActions([
      {
        type: "todo_add",
        text: String(entry.title || "Planner card").slice(0, 500),
        dueDate: entry.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(entry.dueDate) ? entry.dueDate : todayIso(),
      },
    ]);
    window.location.href = "todo.html#today";
  }

  function focusPlannerEntry(entryId) {
    const entry = plannerEntries.find((e) => e.id === entryId);
    if (!entry) return;
    if (!entry.expanded) {
      entry.expanded = true;
      if (!isTeamMode()) savePlannerState();
      renderPlanner();
    }
    queueMicrotask(() => {
      const card = plannerBoardEl?.querySelector(`[data-entry-id="${entryId}"]`);
      if (card && typeof card.scrollIntoView === "function") {
        card.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
        card.classList.add("is-due-focus");
        setTimeout(() => card.classList.remove("is-due-focus"), 1200);
      }
    });
  }

  /** @param {unknown} raw */
  function normalizePlanners(raw) {
    if (!Array.isArray(raw)) return [];
    /** @type {{ id: string; name: string }[]} */
    const out = [];
    for (const x of raw) {
      if (!x || typeof x !== "object" || typeof /** @type {any} */ (x).id !== "string") continue;
      const p = /** @type {any} */ (x);
      out.push({
        ...privacyOf(p),
        id: p.id,
        name: typeof p.name === "string" ? p.name.trim().slice(0, 48) || "Untitled" : "Untitled",
      });
    }
    return out;
  }

  /** @param {unknown} raw */
  function normalizePlannerColumns(raw) {
    if (!Array.isArray(raw)) return [];
    /** @type {PlannerColumn[]} */
    const out = [];
    for (const c of raw) {
      if (!c || typeof c !== "object" || typeof /** @type {any} */ (c).id !== "string") continue;
      const x = /** @type {any} */ (c);
      const status = normalizeColumnStatus(x);
      const systemKey = COLUMN_STATUSES.includes(String(x.systemKey || "").toLowerCase())
        ? String(x.systemKey).toLowerCase()
        : inferColumnStatus(x.title)
          ? status
          : "";
      out.push({
        ...privacyOf(x),
        id: x.id,
        status,
        systemKey,
        title: typeof x.title === "string" ? x.title.trim().slice(0, 80) || columnStatusTitle(status) : columnStatusTitle(status),
        emoji: typeof x.emoji === "string" && x.emoji.trim() ? String(x.emoji).trim().slice(0, 8) : "",
      });
    }
    return out;
  }

  /**
   * @param {unknown} raw
   * @param {string[]} columnIds
   */
  function normalizePlannerEntries(raw, columnIds) {
    if (!Array.isArray(raw)) return [];
    const set = new Set(columnIds);
    /** @type {PlannerEntry[]} */
    const out = [];
    for (const e of raw) {
      if (!e || typeof e !== "object" || typeof /** @type {any} */ (e).id !== "string") continue;
      const x = /** @type {any} */ (e);
      if (typeof x.columnId !== "string" || !set.has(x.columnId)) continue;
      const tags = Array.isArray(x.tags)
        ? x.tags
            .filter((t) => typeof t === "string")
            .map((t) => String(t).trim().slice(0, 32))
            .filter(Boolean)
            .slice(0, 16)
        : [];
      const expanded = typeof x.expanded === "boolean" ? x.expanded : false;
      out.push({
        ...privacyOf(x),
        id: x.id,
        columnId: x.columnId,
        title: typeof x.title === "string" ? x.title.slice(0, 200) : "",
        note: typeof x.note === "string" ? x.note.slice(0, 4000) : "",
        completed: !!x.completed,
        tags,
        expanded,
        assigneeUserId: typeof x.assigneeUserId === "string" ? x.assigneeUserId : null,
        dueDate: typeof x.dueDate === "string" ? x.dueDate : null,
        linkedTodoId: typeof x.linkedTodoId === "string" ? x.linkedTodoId : null,
      });
    }
    return out;
  }

  /** @param {Record<string, unknown>} boardsRaw @param {string[]} plannerIds */
  function normalizeBoards(boardsRaw, plannerIds) {
    /** @type {Record<string, { columns: PlannerColumn[]; entries: PlannerEntry[] }>} */
    const out = Object.assign(Object.create(null), privacyOf(boardsRaw));
    if (boardsRaw && typeof boardsRaw === "object") {
      for (const pid of plannerIds) {
        const b = /** @type {any} */ (boardsRaw)[pid];
        const cols = normalizePlannerColumns(b && b.columns);
        out[pid] = {
          ...privacyOf(b),
          columns: cols,
          entries: normalizePlannerEntries(b && b.entries, cols.map((c) => c.id)),
        };
      }
    }
    for (const pid of plannerIds) {
      if (!out[pid]) out[pid] = { columns: [], entries: [] };
    }
    return out;
  }

  /** @param {any} p legacy flat */
  function legacyFlatToV2(p) {
    const pid = id();
    const cols = normalizePlannerColumns(p.plannerColumns);
    const entries = normalizePlannerEntries(p.plannerEntries, cols.map((c) => c.id));
    return {
      ...privacyOf(p),
      version: 2,
      planners: [{ id: pid, name: "My planner" }],
      selectedPlannerId: pid,
      boards: { [pid]: { columns: cols, entries } },
    };
  }

  /** Copy planner data out of legacy combined `todo-app-v2` into `planner-app-v1` (v2 shape). */
  function migratePlannerFromTodoAppV2() {
    try {
      if (localStorage.getItem(STORAGE_PLANNER)) return;
      const raw = localStorage.getItem(STORAGE_TODO_APP);
      if (!raw) return;
      const p = JSON.parse(raw);
      if (!p || typeof p !== "object") return;
      const cols = normalizePlannerColumns(p.plannerColumns);
      if (cols.length === 0) {
        const entRaw = p.plannerEntries;
        if (!Array.isArray(entRaw) || entRaw.length === 0) return;
      }
      const plannerId = id();
      const entries = normalizePlannerEntries(p.plannerEntries, cols.map((c) => c.id));
      localStorage.setItem(
        STORAGE_PLANNER,
        JSON.stringify({
          ...privacyOf(p),
          version: 2,
          planners: [{ id: plannerId, name: "My planner" }],
          selectedPlannerId: plannerId,
          boards: { [plannerId]: { columns: cols, entries } },
        })
      );
      delete p.plannerColumns;
      delete p.plannerEntries;
      delete p.appView;
      localStorage.setItem(STORAGE_TODO_APP, JSON.stringify(p));
    } catch (_) {
      /* ignore */
    }
  }

  function ensureDefaultV2() {
    const pid = id();
    const columns = defaultKanbanColumns();
    planners = [{ id: pid, name: "My board" }];
    selectedPlannerId = pid;
    boards = { [pid]: { columns, entries: [] } };
    plannerColumns = boards[pid].columns;
    plannerEntries = boards[pid].entries;
  }

  function hydrateV2(p) {
    plannerPrivacy = privacyOf(p);
    planners = normalizePlanners(p.planners);
    if (planners.length === 0) {
      ensureDefaultV2();
      return;
    }
    selectedPlannerId =
      typeof p.selectedPlannerId === "string" && planners.some((x) => x.id === p.selectedPlannerId)
        ? p.selectedPlannerId
        : planners[0].id;
    boards = normalizeBoards(p.boards && typeof p.boards === "object" ? p.boards : {}, planners.map((x) => x.id));
    plannerColumns = boards[selectedPlannerId].columns;
    plannerEntries = boards[selectedPlannerId].entries;
  }

  function loadPlannerState() {
    plannerPrivacy = {};
    migratePlannerFromTodoAppV2();
    try {
      const raw = localStorage.getItem(STORAGE_PLANNER);
      if (!raw) {
        ensureDefaultV2();
        savePlannerState();
        return;
      }
      const p = JSON.parse(raw);
      if (!p || typeof p !== "object") {
        ensureDefaultV2();
        savePlannerState();
        return;
      }
      if (p.version === 2) {
        hydrateV2(p);
      } else if (Array.isArray(p.plannerColumns) || Array.isArray(p.plannerEntries)) {
        const v2 = legacyFlatToV2(p);
        localStorage.setItem(STORAGE_PLANNER, JSON.stringify(v2));
        hydrateV2(v2);
      } else {
        ensureDefaultV2();
      }
    } catch {
      ensureDefaultV2();
    }
    if (seedKanbanIfEmpty()) {
      /* filled empty board with demo columns/cards */
    }
    savePlannerState();
  }

  function isTeamMode() {
    return boardMode === "team";
  }

  function setTeamStatus(message, isError) {
    teamStatusMessage = message || "";
    plannerTeamStatusEl.hidden = !teamStatusMessage;
    plannerTeamStatusEl.textContent = teamStatusMessage;
    plannerTeamStatusEl.classList.toggle("is-error", Boolean(isError));
  }

  async function apiRequest(path, init, context = teamContext()) {
    if (!currentTeamContext(context)) throw staleTeamRequest();
    const controller = new AbortController();
    const request = { controller, context, method: String(init?.method || "GET").toUpperCase() };
    teamRequests.add(request);
    try {
      const response = await fetch(path, { ...init, signal: controller.signal });
      const payload = await response.json().catch(() => ({}));
      if (!currentTeamContext(context)) throw staleTeamRequest();
      if (!response.ok) throw new Error(payload.error || "Request failed");
      return payload;
    } catch (error) {
      if (!currentTeamContext(context) || controller.signal.aborted) throw staleTeamRequest();
      throw error;
    } finally { teamRequests.delete(request); }
  }

  function taskFromApi(task) {
    return {
      id: task.id,
      columnId: task.columnId,
      title: task.title || "",
      note: task.note || "",
      completed: Boolean(task.completed),
      tags: [],
      expanded: false,
      assigneeUserId: task.assigneeUserId || null,
      dueDate: task.dueDate || null,
    };
  }

  function applyTeamBoardPayload(board) {
    selectedTeamBoardId = board.id;
    plannerColumns = (board.columns || []).map((col) => ({
      id: col.id,
      title: col.title,
      emoji: col.emoji || "",
      status: normalizeColumnStatus(col),
    }));
    plannerEntries = (board.tasks || []).map(taskFromApi);
  }

  function restorePersonalBoard() {
    boardMode = "personal";
    selectedTeamBoardId = "";
    selectedColumnId = "";
    plannerColumns = personalReady ? boards[selectedPlannerId]?.columns || [] : [];
    plannerEntries = personalReady ? boards[selectedPlannerId]?.entries || [] : [];
  }

  function clearSharedPlanner() {
    const wasTeam = isTeamMode();
    if (wasTeam) {
      invalidateTeamView();
      restorePersonalBoard();
    }
    selectedWorkspaceId = ""; selectedWorkspaceName = ""; selectedWorkspaceRole = "";
    sessionUserId = ""; canManageTeamBoards = false; teamBoards = []; teamMembers = [];
    setTeamStatus("");
    renderPlannerSidebar();
    if (wasTeam) renderPlanner();
  }

  async function loadTeamMembers(workspaceId, context) {
    const payload = await apiRequest(`/api/workspaces/${encodeURIComponent(workspaceId)}/members`, undefined, context);
    teamMembers = (payload.members || [])
      .filter((m) => m.status === "active")
      .map((m) => ({ userId: m.userId, label: m.label || m.userId, role: m.role }));
  }

  async function reloadSelectedTeamBoard(context = teamContext(true)) {
    if (!context.board || !currentTeamContext(context)) return false;
    teamRequests.forEach(request => { if (request.context.read !== undefined) request.controller.abort(); });
    const readContext = { ...context, read: ++boardReadGeneration };
    const payload = await apiRequest(`/api/boards/${encodeURIComponent(context.board)}`, undefined, readContext);
    if (!currentTeamContext(readContext)) throw staleTeamRequest();
    if (payload.board?.id !== context.board) throw new Error("Failed to open team board.");
    applyTeamBoardPayload(payload.board);
    return true;
  }

  const teamParams = new URLSearchParams(location.search);
  let linkedBoard = teamParams.get('teamBoard');
  async function loadTeamBoards() {
    teamRequests.forEach(request => { if (request.context.list !== null && request.method === "GET") request.controller.abort(); });
    listGeneration++;
    const context = teamContext(false, true);
    try {
      const me = await apiRequest("/api/auth/me", undefined, context);
      const account = String(me.user?.email || me.user?.userId || "").trim().toLowerCase();
      if (!me.user || context.owner === "guest" || account !== String(context.owner).toLowerCase()) {
        clearSharedPlanner();
        sessionUserId = "";
        selectedWorkspaceId = "";
        selectedWorkspaceName = "";
        selectedWorkspaceRole = "";
        canManageTeamBoards = false;
        teamBoards = [];
        teamMembers = [];
        if (plannerTeamHintEl) {
          plannerTeamHintEl.hidden = false;
          plannerTeamHintEl.textContent =
            "Sign in and create a workspace in Teamwork to open shared boards.";
        }
        return;
      }
      sessionUserId = String(me.user.userId || me.user.email || "").trim().toLowerCase();
      const workspacesPayload = await apiRequest("/api/workspaces", undefined, context);
      const workspaces = Array.isArray(workspacesPayload.workspaces) ? workspacesPayload.workspaces : [];
      if (!workspaces.length) {
        clearSharedPlanner();
        teamBoards = [];
        selectedWorkspaceId = "";
        selectedWorkspaceName = "";
        selectedWorkspaceRole = "";
        canManageTeamBoards = false;
        if (plannerTeamHintEl) {
          plannerTeamHintEl.hidden = false;
          plannerTeamHintEl.textContent = "Create a workspace in Teamwork to unlock shared boards.";
        }
        return;
      }
      let workspaceId = "";
      try {
        workspaceId = String(localStorage.getItem(STORAGE_SELECTED_WORKSPACE) || "").trim();
      } catch (_) {
        workspaceId = "";
      }
      if (linkedBoard) workspaceId = teamParams.get('workspace');
      const activeWorkspace = workspaces.find((w) => w.id === workspaceId) || workspaces[0];
      workspaceId = activeWorkspace.id;
      if (isTeamMode() && selectedWorkspaceId && selectedWorkspaceId !== workspaceId) {
        invalidateTeamView(); restorePersonalBoard(); renderPlanner();
      }
      selectedWorkspaceId = workspaceId;
      selectedWorkspaceName =
        typeof activeWorkspace.name === "string" && activeWorkspace.name.trim()
          ? activeWorkspace.name.trim()
          : "Workspace";
      selectedWorkspaceRole = activeWorkspace.role || "member";
      canManageTeamBoards = Boolean(
        activeWorkspace.capabilities?.manageBoards ||
          selectedWorkspaceRole === "owner" ||
          selectedWorkspaceRole === "admin"
      );
      try {
        localStorage.setItem(STORAGE_SELECTED_WORKSPACE, workspaceId);
      } catch (_) {
        /* ignore */
      }
      const boardsPayload = await apiRequest(`/api/workspaces/${encodeURIComponent(workspaceId)}/boards`, undefined, context);
      let boardsList = Array.isArray(boardsPayload.boards) ? boardsPayload.boards : [];
      if (!boardsList.length && canManageTeamBoards && !linkedBoard) {
        const created = await apiRequest(`/api/workspaces/${encodeURIComponent(workspaceId)}/boards`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: "Team board" }),
        }, context);
        boardsList = [created.board];
      }
      teamBoards = boardsList.map((b) => ({
        id: b.id,
        name: b.name,
        workspaceId: b.workspaceId || workspaceId,
      }));
      await loadTeamMembers(workspaceId, context);
      if (isTeamMode() && !teamBoards.some(board => board.id === selectedTeamBoardId)) {
        invalidateTeamView(); restorePersonalBoard(); renderPlanner();
      }
      if (plannerTeamHintEl) {
        if (teamBoards.length) {
          plannerTeamHintEl.hidden = true;
        } else {
          plannerTeamHintEl.hidden = false;
          plannerTeamHintEl.textContent = canManageTeamBoards
            ? "No team boards yet. Create one below."
            : "No team boards yet. Ask an owner or admin to create one.";
        }
      }
      setTeamStatus("");
      if (linkedBoard) {
        const id = linkedBoard; linkedBoard = null;
        if (teamBoards.some(board => board.id === id)) {
          await selectTeamBoard(id);
          if (selectedTeamBoardId === id) {
            const card = plannerBoardEl?.querySelector('[data-entry-id="' + CSS.escape(teamParams.get('card') || '') + '"]');
            if (card) window.DailySpaceSearch?.highlight(card);
          }
        }
      }
      return true;
    } catch (error) {
      if (!currentTeamContext(context) || error?.code === "PLANNER_STALE") return false;
      teamBoards = [];
      reportTeamError(error, "Failed to load team boards.", context);
      return false;
    }
  }

  async function selectTeamBoard(boardId) {
    if (!teamBoards.some(board => board.id === boardId)) return;
    invalidateTeamView();
    boardMode = "team";
    selectedTeamBoardId = boardId;
    try { sessionStorage.setItem(teamBoardKey(),boardId); } catch (_) {}
    selectedColumnId = "";
    plannerColumns = []; plannerEntries = [];
    const context = teamContext(true);
    setTeamStatus("Loading board…");
    renderPlannerSidebar(); renderPlanner();
    try {
      if (!await reloadSelectedTeamBoard(context) || !currentTeamContext(context)) return;
      setTeamStatus("");
      renderPlannerSidebar(); renderPlanner(); closeSidebar();
    } catch (error) { reportTeamError(error, "Failed to open team board.", context); }
  }

  function selectPersonalPlanner(pid) { selectPlanner(pid); }

  function savePlannerState() {
    if (!personalReady) return;
    if (!isTeamMode() && selectedPlannerId && boards[selectedPlannerId]) {
      boards[selectedPlannerId] = { ...privacyOf(boards[selectedPlannerId]), columns: plannerColumns, entries: plannerEntries };
    }
    localStorage.setItem(
      STORAGE_PLANNER,
      JSON.stringify({
        ...plannerPrivacy,
        version: 2,
        planners,
        selectedPlannerId,
        boards,
      })
    );
  }

  function patchToApi(patch) {
    /** @type {Record<string, unknown>} */
    const body = {};
    if (patch.title !== undefined) body.title = patch.title;
    if (patch.note !== undefined) body.note = patch.note;
    if (patch.completed !== undefined) body.completed = patch.completed;
    if (patch.columnId !== undefined) body.columnId = patch.columnId;
    if (patch.assigneeUserId !== undefined) body.assigneeUserId = patch.assigneeUserId;
    if (patch.dueDate !== undefined) body.dueDate = patch.dueDate;
    return body;
  }

  function syncTeamTask(entryId, patch) {
    const context = teamContext(true);
    apiRequest(`/api/tasks/${encodeURIComponent(entryId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patchToApi(patch)),
    }, context).catch(async (error) => {
      if (!currentTeamContext(context) || error?.code === "PLANNER_STALE") return;
      reportTeamError(error, "Failed to update task.", context);
      try {
        if (await reloadSelectedTeamBoard(context) && currentTeamContext(context)) renderPlanner();
      } catch (_) { /* The original failure is already shown for this board. */ }
    });
  }

  function isMobileSidebar() {
    return window.matchMedia("(max-width: 819px)").matches;
  }

  function openSidebar() {
    if (!isMobileSidebar()) return;
    sidebarEl.classList.add("is-open");
    sidebarBackdrop.hidden = false;
    sidebarBackdrop.classList.add("is-visible");
    document.body.classList.add("sidebar-drawer-open");
    sidebarTrigger.setAttribute("aria-expanded", "true");
  }

  function closeSidebar() {
    sidebarEl.classList.remove("is-open");
    sidebarBackdrop.hidden = true;
    sidebarBackdrop.classList.remove("is-visible");
    document.body.classList.remove("sidebar-drawer-open");
    sidebarTrigger.setAttribute("aria-expanded", "false");
  }

  function toggleSidebar() {
    if (!isMobileSidebar()) return;
    if (sidebarEl.classList.contains("is-open")) closeSidebar();
    else openSidebar();
  }

  function closeNewPlannerPanel() {
    newPlannerPanel.hidden = true;
    toggleNewPlannerBtn.setAttribute("aria-expanded", "false");
    newPlannerNameInput.value = "";
  }

  function parseTagsInput(raw) {
    return raw
      .split(/[,，;；]/)
      .map((s) => s.trim())
      .filter(Boolean)
      .map((t) => (t.startsWith("#") ? t.slice(0, 33) : "#" + t.slice(0, 32)))
      .slice(0, 16);
  }

  function patchPlannerEntry(entryId, patch) {
    const e = plannerEntries.find((x) => x.id === entryId);
    if (!e) return;
    Object.assign(e, patch);
    if (isTeamMode()) {
      syncTeamTask(entryId, patch);
      return;
    }
    savePlannerState();
  }

  function movePlannerEntry(entryId, columnId) {
    if (!plannerColumns.some((c) => c.id === columnId)) return;
    const e = plannerEntries.find((x) => x.id === entryId);
    if (!e || e.columnId === columnId) return;
    preserveColumnPrivacy(e);
    e.columnId = columnId;
    if (isMobileSidebar()) selectedColumnId = columnId;
    /** @type {{ columnId: string; completed?: boolean }} */
    const patch = { columnId };
    const doneCol = findDoneColumn();
    if (doneCol) {
      const doneNow = columnId === doneCol.id;
      if (e.completed !== doneNow) {
        e.completed = doneNow;
        patch.completed = doneNow;
      }
    }
    if (isTeamMode()) {
      syncTeamTask(entryId, patch);
      renderPlanner();
      return;
    }
    savePlannerState();
    renderPlanner();
  }

  function updatePlannerColumn(columnId, partial) {
    const c = plannerColumns.find((x) => x.id === columnId);
    if (!c) return;
    Object.assign(c, partial);
    if (isTeamMode()) {
      const context = teamContext(true);
      apiRequest(`/api/boards/${encodeURIComponent(context.board)}/columns/${encodeURIComponent(columnId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(partial),
      }, context).catch(error => reportTeamError(error, "Failed to update column.", context));
      return;
    }
    savePlannerState();
  }

  function addPlannerColumn() {
    if (isTeamMode()) return;
    if (ensureFixedKanbanColumns()) {
      savePlannerState();
      renderPlannerSidebar();
      renderPlanner();
    }
  }

  function removePlannerColumn() {
    /* Fixed Planned / In Progress / Done / On Hold columns cannot be removed. */
  }

  function addPlannerEntry(columnId) {
    if (!isTeamMode() && !personalReady) return;
    if (!plannerColumns.some((c) => c.id === columnId)) return;
    if (isTeamMode()) {
      const context = teamContext(true);
      apiRequest(`/api/boards/${encodeURIComponent(context.board)}/tasks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          columnId,
          title: "New card",
          note: "",
          assigneeUserId: sessionUserId || null,
        }),
      }, context)
        .then(async () => {
          if (!currentTeamContext(context) || !await reloadSelectedTeamBoard(context)) return;
          renderPlannerSidebar(); renderPlanner();
        })
        .catch(error => reportTeamError(error, "Failed to add card.", context));
      return;
    }
    plannerEntries.unshift({
      id: id(),
      columnId,
      title: "",
      note: "",
      completed: false,
      tags: [],
      expanded: true,
      assigneeUserId: null,
      dueDate: null,
    });
    savePlannerState();
    renderPlannerSidebar();
    renderPlanner();
  }

  function removePlannerEntry(entryId) {
    if (isTeamMode()) {
      const context = teamContext(true);
      apiRequest(`/api/tasks/${encodeURIComponent(entryId)}`, { method: "DELETE" }, context)
        .then(async () => {
          if (!currentTeamContext(context) || !await reloadSelectedTeamBoard(context)) return;
          renderPlannerSidebar(); renderPlanner();
        })
        .catch(error => reportTeamError(error, "Failed to delete card.", context));
      return;
    }
    plannerEntries = plannerEntries.filter((e) => e.id !== entryId);
    savePlannerState();
    renderPlannerSidebar();
    renderPlanner();
  }

  function togglePlannerEntry(entryId) {
    const e = plannerEntries.find((x) => x.id === entryId);
    if (!e) return;
    e.completed = !e.completed;
    /** @type {{ completed: boolean; columnId?: string }} */
    const patch = { completed: e.completed };
    const doneCol = findDoneColumn();
    let target = null;
    if (e.completed) target = doneCol;
    else if (doneCol && e.columnId === doneCol.id) target = findPlannedColumn();
    if (target && e.columnId !== target.id) {
      preserveColumnPrivacy(e);
      e.columnId = target.id;
      patch.columnId = target.id;
    }
    if (isTeamMode()) {
      syncTeamTask(entryId, patch);
      renderPlannerSidebar();
      renderPlanner();
      return;
    }
    savePlannerState();
    if (window.DailySpaceTasks && typeof window.DailySpaceTasks.syncLinkedWork === "function") {
      window.DailySpaceTasks.syncLinkedWork({ from: "planner", silent: true });
    }
    renderPlannerSidebar();
    renderPlanner();
  }

  function clearPlannerCompleted() {
    if (isTeamMode()) {
      const context = teamContext(true);
      const done = plannerEntries.filter((e) => e.completed);
      Promise.all(
        done.map((entry) =>
          apiRequest(`/api/tasks/${encodeURIComponent(entry.id)}`, { method: "DELETE" }, context)
        )
      )
        .then(async () => {
          if (!currentTeamContext(context) || !await reloadSelectedTeamBoard(context)) return;
          renderPlannerSidebar(); renderPlanner();
        })
        .catch(error => reportTeamError(error, "Failed to clear completed.", context));
      return;
    }
    plannerEntries = plannerEntries.filter((e) => !e.completed);
    savePlannerState();
    renderPlannerSidebar();
    renderPlanner();
  }

  function selectPlanner(pid) {
    if (!personalReady || !boards[pid]) return;
    const switchingFromTeam = boardMode === "team";
    boardMode = "personal";
    selectedTeamBoardId = "";
    setTeamStatus("");
    if (pid === selectedPlannerId && !switchingFromTeam) {
      if (isMobileSidebar()) closeSidebar();
      return;
    }
    invalidateTeamView();
    if (!boards[pid]) return;
    selectedPlannerId = pid;
    plannerColumns = boards[pid].columns;
    plannerEntries = boards[pid].entries;
    savePlannerState();
    renderPlannerSidebar();
    renderPlanner();
    if (isMobileSidebar()) closeSidebar();
  }

  function addPlannerWorkspace(name) {
    if (!personalReady) return;
    const trimmed = name.trim();
    if (!trimmed) return;
    invalidateTeamView();
    if (isTeamMode()) restorePersonalBoard();
    boards[selectedPlannerId] = { ...privacyOf(boards[selectedPlannerId]), columns: plannerColumns, entries: plannerEntries };
    const pid = id();
    planners.push({ id: pid, name: trimmed.slice(0, 48) });
    boards[pid] = { columns: defaultKanbanColumns(), entries: [] };
    selectedPlannerId = pid;
    plannerColumns = boards[pid].columns;
    plannerEntries = boards[pid].entries;
    savePlannerState();
    renderPlannerSidebar();
    renderPlanner();
    closeNewPlannerPanel();
    if (isMobileSidebar()) closeSidebar();
  }

  function removePlannerWorkspace(plannerId, evt) {
    evt.stopPropagation();
    if (!personalReady) return;
    if (planners.length <= 1) return;
    const target = planners.find((p) => p.id === plannerId);
    const name = target ? target.name : t("planner", "计划板");
    if (!window.confirm(t(`Delete planner “${name}”?`, `删除计划板“${name}”？`))) return;
    if (!isTeamMode()) boards[selectedPlannerId] = { ...privacyOf(boards[selectedPlannerId]), columns: plannerColumns, entries: plannerEntries };
    planners = planners.filter((p) => p.id !== plannerId);
    delete boards[plannerId];
    if (selectedPlannerId === plannerId) {
      selectedPlannerId = planners[0].id;
      if (!isTeamMode()) {
        plannerColumns = boards[selectedPlannerId].columns;
        plannerEntries = boards[selectedPlannerId].entries;
      }
    }
    savePlannerState();
    renderPlannerSidebar();
    renderPlanner();
  }

  function entryIsExpanded(entry) {
    return entry.expanded === true;
  }

  function guardPlannerNode(node, context) {
    ["click", "change", "blur", "keydown", "dragstart", "drop"].forEach(type => node.addEventListener(type, event => {
      if (currentTeamContext(context)) return;
      event.preventDefault(); event.stopImmediatePropagation();
    }, true));
  }

  // Only the personal board persists ordering. Shared boards keep the order
  // supplied by the server and use the existing column/completion patch.
  function placeCard(entry, columnId, beforeId) {
    if (!isTeamMode() && beforeId !== undefined) {
      const from = plannerEntries.indexOf(entry);
      if (from < 0) return;
      const others = plannerEntries.filter(item => item !== entry);
      const to = beforeId === null ? others.findLastIndex(item => item.columnId === columnId) + 1
        : others.findIndex(item => item.id === beforeId && item.columnId === columnId);
      if (to < 0) return;
      plannerEntries.splice(from, 1);
      plannerEntries.splice(to, 0, entry);
      if (columnId === entry.columnId) {
        savePlannerState();
        renderPlanner();
        return;
      }
    }
    movePlannerEntry(entry.id, columnId);
  }

  function beginCardDrag(start, card, entry, context) {
    if (start.target.closest('.planner-ask') || cancelCardDrag || !start.isPrimary || start.button !== 0 || !card.classList.contains('is-collapsed') ||
        (start.pointerType !== 'mouse' && !start.target.closest('.planner-card-grip')) ||
        !currentTeamContext(context) || !card.isConnected) return;
    const id = start.pointerId, origin = card.parentElement, next = card.nextElementSibling;
    const bounds = card.getBoundingClientRect();
    const listeners = new AbortController();
    const options = { capture: true, signal: listeners.signal };
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const itemOrder = isTeamMode() ? new Map(plannerEntries.map((item, i) => [item.id, i])) : null;
    const valid = () => currentTeamContext(context) && card.isConnected && plannerEntries.includes(entry) &&
      document.documentElement.dataset.workspaceLocked !== 'true' && document.documentElement.dataset.workspaceReady !== 'false';
    let paper, target, frame;
    let x = start.clientX, y = start.clientY, lastX = x, tilt = 0;
    cancelCardDrag = () => finish(false);
    window.addEventListener('pointermove', move, options);
    window.addEventListener('pointerup', event => {
      if (event.pointerId !== id) return;
      if (paper && valid()) { x = event.clientX; y = event.clientY; position(); }
      finish(Boolean(target));
    }, options);
    window.addEventListener('pointercancel', event => { if (event.pointerId === id) finish(false); }, options);
    plannerBoardEl.addEventListener('lostpointercapture', event => {
      if (event.pointerId === id && event.target === plannerBoardEl) finish(false);
    }, options);
    window.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish(false); }
    }, options);
    for (const type of ['blur', 'pagehide', 'resize']) window.addEventListener(type, cancelCardDrag, { signal: listeners.signal });
    document.addEventListener('visibilitychange', cancelCardDrag, options);

    function move(event) {
      if (event.pointerId !== id) return;
      x = event.clientX; y = event.clientY;
      if (paper || Math.hypot(x - start.clientX, y - start.clientY) < 6) return;
      if (!valid()) { finish(false); return; }
      // Capture on a stable ancestor. The actual card changes lanes and
      // becomes an empty slot, while hidden editor fields stay out of the copy.
      plannerBoardEl.setPointerCapture(id);
      paper = document.createElement('div');
      paper.className = 'planner-card is-collapsed planner-paper';
      paper.inert = true;
      paper.setAttribute('aria-hidden', 'true');
      for (const node of card.querySelectorAll('.planner-card-grip, .planner-card-face, .planner-card-foot')) {
        paper.appendChild(node.cloneNode(true));
      }
      paper.style.width = bounds.width + 'px';
      paper.style.transformOrigin = (start.clientX - bounds.left) + 'px ' + (start.clientY - bounds.top) + 'px';
      document.body.appendChild(paper);
      card.classList.add('is-drag-slot');
      plannerBoardEl.classList.add('is-dragging');
      tick();
    }
    function slot(list, before) {
      const old = card.parentElement;
      if (list === old && (before === card || before === card.nextElementSibling)) return;
      const motion = window.DailySpaceLayoutMotion;
      const previous = motion?.capture(old), incoming = old !== list && motion?.capture(list);
      list.insertBefore(card, before);
      motion?.play(previous);
      if (incoming) motion?.play(incoming);
    }
    function position() {
      const lean = Math.max(-0.85, Math.min(0.85, (x - lastX) * 0.045 - 0.18));
      tilt += (lean - tilt) * 0.21;
      lastX = x;
      paper.style.transform = 'translate3d(' + (bounds.left + x - start.clientX) + 'px,' +
        (bounds.top + y - start.clientY) + 'px,0)' + (reduced.matches ? '' : ' rotate(' + tilt + 'deg) scale(1.007)');
      const hit = document.elementFromPoint(x, y)?.closest('.planner-column, .planner-status-chip');
      if (hit !== target) {
        target?.classList.remove('is-drop-target');
        target = hit;
        target?.classList.add('is-drop-target');
      }
      const list = target?.querySelector('.planner-cards');
      if (!list) return;
      const rect = list.getBoundingClientRect();
      if (list.scrollHeight > list.clientHeight) {
        if (y > rect.bottom - 25) list.scrollTop += 6;
        else if (y < rect.top + 25) list.scrollTop -= 6;
      }
      // Ignore animated transforms when finding the insertion point.
      const before = [...list.children].find(node => {
        if (!node.dataset.entryId || !node.offsetHeight) return false;
        if (isTeamMode()) return itemOrder.get(node.dataset.entryId) >= itemOrder.get(entry.id);
        return y < rect.top - list.scrollTop + node.offsetTop + node.offsetHeight / 2;
      });
      slot(list, before || null);
    }
    function tick() {
      if (!valid()) { finish(false); return; }
      // The phone strip and wide team boards can both exceed the viewport.
      const strip = isMobileSidebar() ? plannerStatusStripEl : plannerBoardScrollEl;
      if (strip.scrollWidth > strip.clientWidth) {
        const rect = strip.getBoundingClientRect();
        if (y >= rect.top && y <= rect.bottom) {
          if (x > rect.right - 24) strip.scrollLeft += 5;
          else if (x < rect.left + 24) strip.scrollLeft -= 5;
        }
      }
      position();
      frame = requestAnimationFrame(tick);
    }
    function finish(commit) {
      listeners.abort();
      cancelCardDrag = null;
      cancelAnimationFrame(frame);
      if (!paper) return;
      if (plannerBoardEl.hasPointerCapture(id)) plannerBoardEl.releasePointerCapture(id);
      const last = paper.getBoundingClientRect();
      paper.remove();
      plannerBoardEl.classList.remove('is-dragging');
      target?.classList.remove('is-drop-target');
      card.classList.remove('is-drag-slot');
      if (!valid()) return;
      const changed = card.parentElement !== origin || card.nextElementSibling !== next;
      if (!commit) slot(origin, next);
      else if (changed || target.dataset.columnId !== entry.columnId) {
        const before = changed && target.classList.contains('planner-column') ? card.nextElementSibling?.dataset.entryId || null : undefined;
        placeCard(entry, target.dataset.columnId, before);
      }
      const landed = plannerBoardEl.querySelector('[data-entry-id="' + CSS.escape(entry.id) + '"]');
      if (landed && !reduced.matches && landed.getClientRects().length) {
        const end = landed.getBoundingClientRect();
        landed.animate([{ transform: 'translate(' + (last.left - end.left) + 'px,' + (last.top - end.top) + 'px)' },
          { transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.24,.68,.24,1)' });
      }
    }
  }

  function buildPlannerCardEl(entry) {
    const context = { ...teamContext(), selection: boardGeneration };
    const expanded = entryIsExpanded(entry);
    const card = document.createElement("article");
    card.className =
      "planner-card" +
      (entry.completed ? " is-done" : "") +
      (expanded ? "" : " is-collapsed") +
      (entryMatchesSearch(entry) ? "" : " is-filtered-out");
    card.dataset.entryId = entry.id;
    if (!isTeamMode() && (localOnly(entry) || plannerColumns.some(col => col.id === entry.columnId && localOnly(col)))) {
      card.dataset.localOnly = 'true';
    }
    card.dataset.motionKey = entry.id;
    guardPlannerNode(card, context);
    card.addEventListener('pointerdown', event => beginCardDrag(event, card, entry, context));
    card.addEventListener("click", (ev) => {
      if (!card.classList.contains('is-collapsed')) return;
      if (ev.target.closest("a, button, input, textarea, select, label")) return;
      setExpanded(true);
    });

    const top = document.createElement("div");
    top.className = "planner-card-top";

    const check = document.createElement("input");
    check.type = "checkbox";
    check.className = "planner-card-check";
    check.checked = entry.completed;
    check.setAttribute("aria-label", entry.completed ? "Mark as not done" : "Mark as done");
    check.addEventListener("change", () => togglePlannerEntry(entry.id));

    const titleWrap = document.createElement("div");
    titleWrap.className = "planner-card-title-wrap";

    const titleInp = document.createElement("input");
    titleInp.type = "text";
    titleInp.className = "planner-card-title";
    titleInp.value = entry.title;
    titleInp.placeholder = "Title";
    titleInp.maxLength = 200;
    titleInp.addEventListener("change", () => {
      patchPlannerEntry(entry.id, { title: titleInp.value.slice(0, 200) });
      faceTitle.textContent = entry.title || 'Untitled';
      face.setAttribute('aria-label', entry.title || 'Untitled');
    });

    titleWrap.appendChild(titleInp);

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "planner-card-toggle";
    toggle.setAttribute("aria-label", expanded ? "Collapse card" : "Expand card");
    toggle.setAttribute("aria-expanded", expanded ? "true" : "false");
    toggle.innerHTML = '<span class="planner-card-toggle-icon" aria-hidden="true"></span>';
    toggle.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      setExpanded(card.classList.contains('is-collapsed'));
    });

    const del = document.createElement("button");
    del.type = "button";
    del.className = "planner-card-delete";
    del.textContent = "×";
    del.setAttribute("aria-label", "Remove card");
    del.addEventListener("click", (ev) => {
      ev.stopPropagation();
      removePlannerEntry(entry.id);
    });

    const checkTarget = document.createElement("label");
    checkTarget.className = "planner-card-check-target";
    checkTarget.appendChild(check);
    top.append(checkTarget, titleWrap, toggle, del);

    const face = document.createElement("div");
    face.className = "planner-card-face";
    face.tabIndex = 0; face.setAttribute('role', 'button'); face.setAttribute('aria-label', entry.title || 'Untitled'); face.setAttribute('aria-expanded', 'false');
    face.addEventListener('keydown', event => { if (['Enter', ' '].includes(event.key)) { event.preventDefault(); setExpanded(true); } });
    const faceTitle = document.createElement("h3");
    faceTitle.className = "planner-card-face-title";
    faceTitle.textContent = entry.title || "Untitled";
    face.appendChild(faceTitle);
    const notePreview = (entry.note || "").trim();
    if (notePreview) {
      const preview = document.createElement("p");
      preview.className = "planner-card-preview";
      preview.textContent = notePreview;
      face.appendChild(preview);
    }
    const date = document.createElement('time');
    date.className = 'planner-card-date';
    function updateDate() {
      const value = new Date(entry.dueDate + 'T12:00:00');
      date.hidden = !Number.isFinite(value.getTime());
      if (date.hidden) return;
      date.dateTime = entry.dueDate;
      date.textContent = value.toLocaleDateString(uiLocale(), { month: 'short', day: 'numeric' });
    }
    updateDate();
    face.appendChild(date);

    const foot = document.createElement("div");
    foot.className = "planner-card-foot";
    const avatars = document.createElement("div");
    avatars.className = "planner-card-avatars";
    appendAvatarStack(avatars, entryAvatarLabels(entry).slice(0, 3), "planner-card-avatar");
    if (avatars.childElementCount) foot.appendChild(avatars);
    if (!isTeamMode()) {
      const tags = entryTagLabels(entry);
      if (tags.length) {
        const chips = document.createElement("div");
        chips.className = "planner-card-tag-chips";
        tags.slice(0, 3).forEach((tag) => {
          const chip = document.createElement("span");
          chip.className = "planner-card-tag-chip";
          chip.textContent = `#${tag}`;
          chips.appendChild(chip);
        });
        if (tags.length > 3) {
          const more = document.createElement("span");
          more.className = "planner-card-tag-chip is-more";
          more.textContent = `+${tags.length - 3}`;
          chips.appendChild(more);
        }
        foot.appendChild(chips);
      }
    }
    foot.hidden = !foot.childElementCount;

    const drawer = document.createElement("div");
    drawer.className = "planner-card-drawer";
    drawer.inert = !expanded;
    function populateDrawer() {
      if (drawer.firstElementChild) return;
      const drawerInner = document.createElement("div");
      drawerInner.className = "planner-card-drawer-inner";

      if (plannerColumns.length > 1) {
        const moveLabel = document.createElement("label");
        moveLabel.className = "planner-card-move-label";
        moveLabel.textContent = "Column";
        const moveSelect = document.createElement("select");
        moveSelect.className = "planner-card-move";
        moveSelect.setAttribute("aria-label", "Move to column");
        plannerColumns.forEach((col) => {
          const opt = document.createElement("option");
          opt.value = col.id;
          opt.textContent = columnDisplayTitle(col);
          if (col.id === entry.columnId) opt.selected = true;
          moveSelect.appendChild(opt);
        });
        moveSelect.addEventListener("change", () => {
          movePlannerEntry(entry.id, moveSelect.value);
        });
        moveLabel.appendChild(moveSelect);
        drawerInner.appendChild(moveLabel);
      }

      const noteTa = document.createElement("textarea");
      noteTa.className = "planner-card-note";
      noteTa.value = entry.note;
      noteTa.placeholder = "Notes…";
      noteTa.rows = 3;
      noteTa.addEventListener("change", () => {
        patchPlannerEntry(entry.id, { note: noteTa.value.slice(0, 4000) });
      });

      const tagsInp = document.createElement("input");
      tagsInp.type = "text";
      tagsInp.className = "planner-card-tags";
      tagsInp.value = entry.tags
        .map((t) => (t.startsWith("#") ? t : "#" + t))
        .join(", ");
      tagsInp.placeholder = "Tags: #work, ideas";
      tagsInp.addEventListener("change", () => {
        patchPlannerEntry(entry.id, { tags: parseTagsInput(tagsInp.value) });
      });

      drawerInner.append(noteTa);
      if (isTeamMode()) {
        const assignee = document.createElement("select");
        assignee.className = "planner-card-assignee";
        assignee.setAttribute("aria-label", "Assignee");
        const emptyOpt = document.createElement("option");
        emptyOpt.value = "";
        emptyOpt.textContent = "Unassigned";
        assignee.appendChild(emptyOpt);
        teamMembers.forEach((member) => {
          const opt = document.createElement("option");
          opt.value = member.userId;
          opt.textContent = member.label;
          if (entry.assigneeUserId === member.userId) opt.selected = true;
          assignee.appendChild(opt);
        });
        assignee.addEventListener("change", () => {
          patchPlannerEntry(entry.id, { assigneeUserId: assignee.value || null });
        });
        drawerInner.append(assignee);
      } else {
        drawerInner.append(tagsInp);
      }

      const dueRow = document.createElement("div");
      dueRow.className = "planner-card-due-row";
      const due = document.createElement("input");
      due.type = "date";
      due.className = "planner-card-due";
      due.setAttribute("aria-label", "Due date");
      due.value = entry.dueDate || "";
      due.addEventListener("change", () => {
        patchPlannerEntry(entry.id, { dueDate: due.value || null });
        updateDate();
      });
      dueRow.appendChild(due);
      if (entry.dueDate) {
        const openCal = document.createElement("a");
        openCal.className = "planner-card-open-cal";
        openCal.href = calendarHrefForDay(entry.dueDate);
        openCal.textContent = "Calendar";
        dueRow.appendChild(openCal);
        const toTodo = document.createElement("button");
        toTodo.type = "button";
        toTodo.className = "planner-card-to-todo";
        toTodo.textContent = "To Todo";
        toTodo.addEventListener("click", () => sendEntryToTodoToday(entry));
        dueRow.appendChild(toTodo);
      }
      drawerInner.appendChild(dueRow);
      drawer.appendChild(drawerInner);
    }

    const grip = document.createElement('button');
    grip.type = 'button';
    grip.className = 'planner-card-grip';
    grip.title = t('Drag to move, or choose a column', '拖动卡片，或点击选择分栏');
    grip.setAttribute('aria-label', t('Move card', '移动卡片'));
    grip.addEventListener('click', () => {
      setExpanded(true);
      drawer.querySelector('.planner-card-move')?.focus();
    });
    if (!isTeamMode()) {
      grip.setAttribute('aria-keyshortcuts', 'Alt+ArrowUp Alt+ArrowDown');
      grip.addEventListener('keydown', event => {
        if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        const items = plannerEntries.filter(item => item.columnId === entry.columnId && entryMatchesSearch(item));
        const i = items.indexOf(entry), down = event.key === 'ArrowDown';
        if (!items[i + (down ? 1 : -1)]) return;
        placeCard(entry, entry.columnId, items[down ? i + 2 : i - 1]?.id || null);
        plannerBoardEl.querySelector('[data-entry-id="' + CSS.escape(entry.id) + '"] .planner-card-grip')?.focus();
      });
    }
    if (expanded) populateDrawer();
    card.append(grip, face, foot, top, drawer);
    function setExpanded(next) {
      if (!card.isConnected || !currentTeamContext(context)) return;
      const layout = window.DailySpaceLayoutMotion;
      const surfaceFrom = layout?.captureSurface(card);
      const paintedOpacity = layout?.captureOpacity([face, top, drawer, foot]);
      const titleSnapshot = layout?.captureTitle(next ? faceTitle : titleInp);
      layout?.cancel(card);
      const fading = next ? [face] : [top, drawer];
      const oldBounds = card.getBoundingClientRect();
      const oldPosition = card.style.position;
      const frozen = fading.map(node => ({ node, css: node.style.cssText, inert: node.inert, rect: node.getBoundingClientRect() }));
      const positions = layout?.capture(card.parentElement);
      patchPlannerEntry(entry.id, { expanded: next });
      if (next) populateDrawer();
      card.classList.toggle('is-collapsed', !next); drawer.inert = !next;
      face.setAttribute('aria-expanded', String(next));
      toggle.setAttribute('aria-expanded', String(next)); toggle.setAttribute('aria-label', next ? 'Collapse card' : 'Expand card');
      card.style.position = 'relative';
      for (const item of frozen) {
        Object.assign(item.node.style, { position: 'absolute', left: `${item.rect.left - oldBounds.left - card.clientLeft}px`, top: `${item.rect.top - oldBounds.top - card.clientTop}px`, width: `${item.rect.width}px`, height: `${item.rect.height}px`, display: item.node === drawer ? 'grid' : 'flex', gridTemplateRows: '1fr', pointerEvents: 'none' });
        item.node.inert = true;
      }
      const fades = [];
      const clean = () => { fades.forEach(animation => animation.cancel()); frozen.forEach(item => { item.node.style.cssText = item.css; item.node.inert = item.node === drawer ? !next : item.inert; }); card.style.position = oldPosition; };
      // The same card, fields and column survive; a focused control never
      // vanishes with an unrelated board rebuild or loses unfinished input.
      (next ? toggle : face).focus({ preventScroll: true });
      const timing = layout?.surfaceTiming('card', !next);
      const surface = layout?.morphSurface(card, { from: surfaceFrom, returning: !next, incoming: true, kind: 'card', keepFill: !next, contents: next ? [top, drawer, foot] : [face, foot], onFinish: clean });
      if (surface) for (const item of frozen) fades.push(item.node.animate([{ opacity: paintedOpacity?.get(item.node) ?? 1 }, { opacity: 0 }], { duration: timing.duration * .3, easing: 'ease-out', fill: 'both' }));
      if (!surface) clean();
      layout?.play(positions, timing);
      layout?.carryTitle(titleSnapshot, next ? titleInp : faceTitle, { container: card, returning: !next, ...timing });
    }
    return card;
  }

  function renamePlanner(plannerId, rawName) {
    const p = planners.find((x) => x.id === plannerId);
    if (!p) return;
    const name = rawName.trim().slice(0, 48) || "Untitled";
    if (p.name === name) return;
    p.name = name;
    savePlannerState();
    renderPlannerSidebar();
    renderPlanner();
  }

  function countEntriesForPlanner(pid) {
    const b = boards[pid];
    return b ? b.entries.length : 0;
  }

  function renderPlannerSidebar() {
    toggleNewPlannerBtn.disabled = !personalReady;
    plannerWorkspaceListEl.innerHTML = "";
    planners.forEach((pl) => {
      const li = document.createElement("li");
      li.className = "category-item";

      const row = document.createElement("div");
      row.className =
        "category-btn planner-sidebar-row" +
        (boardMode === "personal" && pl.id === selectedPlannerId ? " is-active" : "");
      row.setAttribute("role", "button");
      guardPlannerNode(row, { ...teamContext(), selection: boardGeneration });
      row.tabIndex = 0;
      row.setAttribute("aria-label", `Planner ${pl.name}`);
      row.setAttribute(
        "aria-pressed",
        boardMode === "personal" && pl.id === selectedPlannerId ? "true" : "false"
      );

      const nameInput = document.createElement("input");
      nameInput.type = "text";
      nameInput.className = "planner-name-input";
      nameInput.value = pl.name;
      nameInput.maxLength = 48;
      nameInput.setAttribute("aria-label", "Planner name");
      nameInput.addEventListener("click", (e) => e.stopPropagation());
      nameInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          nameInput.blur();
        }
      });
      const commitPlannerName = () => {
        const cur = planners.find((x) => x.id === pl.id);
        if (!cur) return;
        const v = nameInput.value.trim().slice(0, 48) || "Untitled";
        if (v !== cur.name) renamePlanner(pl.id, v);
        else nameInput.value = cur.name;
      };
      nameInput.addEventListener("change", commitPlannerName);
      nameInput.addEventListener("blur", commitPlannerName);

      const badge = document.createElement("span");
      badge.className = "category-badge";
      badge.textContent = String(countEntriesForPlanner(pl.id));

      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "category-remove";
      rm.textContent = "×";
      rm.setAttribute("aria-label", `Delete planner ${pl.name}`);
      rm.disabled = planners.length <= 1;
      rm.addEventListener("click", (evt) => removePlannerWorkspace(pl.id, evt));

      row.append(nameInput, badge, rm);
      row.addEventListener("click", (e) => {
        if (e.target.closest(".category-remove")) return;
        if (e.target.closest(".planner-name-input")) return;
        chooseBoard(() => selectPersonalPlanner(pl.id));
      });
      row.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          if (e.target !== row) return;
          e.preventDefault();
          chooseBoard(() => selectPersonalPlanner(pl.id));
        }
      });

      li.appendChild(row);
      plannerWorkspaceListEl.appendChild(li);
    });

    if (plannerTeamBoardListEl) {
      plannerTeamBoardListEl.innerHTML = "";
      teamBoards.forEach((board) => {
        const li = document.createElement("li");
        li.className = "category-item";
        const row = document.createElement("div");
        row.className =
          "category-btn planner-sidebar-row" +
          (boardMode === "team" && board.id === selectedTeamBoardId ? " is-active" : "");
        row.setAttribute("role", "button");
        guardPlannerNode(row, { ...teamContext(), selection: boardGeneration });
        row.tabIndex = 0;
        row.setAttribute("aria-label", `Team board ${board.name}`);
        row.setAttribute(
          "aria-pressed",
          boardMode === "team" && board.id === selectedTeamBoardId ? "true" : "false"
        );
        const label = document.createElement("span");
        label.className = "planner-team-board-label";
        label.textContent = board.name;
        row.appendChild(label);
        if (canManageTeamBoards && teamBoards.length > 1) {
          const rm = document.createElement("button");
          rm.type = "button";
          rm.className = "category-remove";
          rm.textContent = "×";
          rm.setAttribute("aria-label", `Delete team board ${board.name}`);
          rm.addEventListener("click", (evt) => {
            evt.stopPropagation();
            removeTeamBoard(board.id, board.name);
          });
          row.appendChild(rm);
        }
        row.addEventListener("click", (e) => {
          if (e.target.closest(".category-remove")) return;
          chooseBoard(() => selectTeamBoard(board.id));
        });
        row.addEventListener("keydown", (e) => {
          if (e.target === row && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            chooseBoard(() => selectTeamBoard(board.id));
          }
        });
        li.appendChild(row);
        plannerTeamBoardListEl.appendChild(li);
      });
    }
    if (plannerTeamBoardActionsEl) {
      plannerTeamBoardActionsEl.hidden = !canManageTeamBoards || !selectedWorkspaceId;
    }
  }

  async function removeTeamBoard(boardId, boardName) {
    if (!canManageTeamBoards) return;
    const label = boardName || t("Board", "看板");
    if (!window.confirm(t(`Delete team board “${label}”?`, `删除团队看板“${label}”？`))) return;
    const context = { ...teamContext(), selection: boardGeneration, workspace: selectedWorkspaceId };
    try {
      await apiRequest(`/api/boards/${encodeURIComponent(boardId)}`, { method: "DELETE" }, context);
      if (!currentTeamContext(context)) return;
      if (selectedTeamBoardId === boardId) {
        invalidateTeamView(); restorePersonalBoard();
      }
      const selection = boardGeneration;
      if (!await loadTeamBoards() || context.owner !== plannerOwner() || context.identity !== identityGeneration || selection !== boardGeneration) return;
      if (!selectedTeamBoardId && teamBoards[0]) {
        await selectTeamBoard(teamBoards[0].id);
      } else {
        renderPlannerSidebar();
        renderPlanner();
      }
      setTeamStatus("");
    } catch (error) { reportTeamError(error, "Failed to delete board.", context); }
  }

  async function createTeamBoard() {
    if (!canManageTeamBoards || !selectedWorkspaceId) return;
    const fallback = t("Team board", "团队看板");
    const name = window.prompt(t("Team board name", "团队看板名称"), fallback);
    if (name == null) return;
    const trimmed = String(name).trim().slice(0, 80) || fallback;
    const context = { ...teamContext(), selection: boardGeneration, workspace: selectedWorkspaceId };
    try {
      const created = await apiRequest(`/api/workspaces/${encodeURIComponent(context.workspace)}/boards`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed }),
      }, context);
      if (!currentTeamContext(context) || !await loadTeamBoards() || !currentTeamContext(context)) return;
      if (created.board?.id) await selectTeamBoard(created.board.id);
      else {
        renderPlannerSidebar();
        renderPlanner();
      }
    } catch (error) { reportTeamError(error, "Failed to create board.", context); }
  }

  function buildPlannerColumnEl(col) {
    const context = { ...teamContext(), selection: boardGeneration };
    const colEl = document.createElement("section");
    colEl.className = "planner-column";
    if (col.id === dealingColumnId) colEl.classList.add("is-dealing");
    colEl.dataset.columnId = col.id;
    guardPlannerNode(colEl, context);

    const head = document.createElement("header");
    head.className = "planner-column-head";

    const status = document.createElement("span");
    status.className = "planner-column-status";
    status.dataset.status = columnStatusKey(col);
    status.setAttribute("aria-hidden", "true");

    const emojiInp = document.createElement("input");
    emojiInp.type = "text";
    emojiInp.className = "planner-column-emoji";
    emojiInp.value = col.emoji;
    emojiInp.maxLength = 8;
    emojiInp.placeholder = "·";
    emojiInp.setAttribute("aria-label", "Column icon");
    emojiInp.title = "Column icon";
    emojiInp.addEventListener("change", () => {
      updatePlannerColumn(col.id, { emoji: emojiInp.value.trim().slice(0, 8) || "" });
    });

    const titleInp = document.createElement("input");
    titleInp.type = "text";
    titleInp.className = "planner-column-title-input";
    titleInp.value = columnDisplayTitle(col);
    titleInp.readOnly = true;
    titleInp.setAttribute("aria-label", "Column title");
    titleInp.maxLength = 80;

    const count = document.createElement('span');
    count.className = 'planner-column-count';
    count.textContent = String(plannerEntries.filter(item => item.columnId === col.id && entryMatchesSearch(item)).length);
    head.append(status, emojiInp, titleInp, count);

    const cardsWrap = document.createElement("div");
    cardsWrap.className = "planner-cards";
    plannerEntries
      .filter((e) => e.columnId === col.id)
      .forEach((entry) => {
        cardsWrap.appendChild(buildPlannerCardEl(entry));
      });

    const addEntryBtn = document.createElement("button");
    addEntryBtn.type = "button";
    addEntryBtn.className = "planner-add-card";
    addEntryBtn.textContent = t("+ Add card", "+ 添加卡片");
    addEntryBtn.setAttribute('aria-label', t('Add card', '添加卡片'));
    addEntryBtn.addEventListener("click", () => addPlannerEntry(col.id));

    colEl.append(head, addEntryBtn, cardsWrap);
    return colEl;
  }

  function prefersReducedMotion() {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function playColumnDealAnimation(columnEl, sourceEl) {
    if (columnDealAnimation) {
      columnDealAnimation.cancel();
      columnDealAnimation = null;
    }

    sourceEl.classList.add("is-dealing-source");

    const columnRect = columnEl.getBoundingClientRect();
    const sourceRect = sourceEl.getBoundingClientRect();
    const startX = sourceRect.left + sourceRect.width / 2 - (columnRect.left + columnRect.width / 2);
    const startY = sourceRect.top + sourceRect.height / 2 - (columnRect.top + columnRect.height / 2);

    columnDealAnimation = columnEl.animate(
      [
        {
          transform: `translate3d(${startX}px, ${startY}px, 0) rotate(-24deg) scale(0.42)`,
          opacity: 0.15,
          boxShadow: "0 2px 8px rgba(0, 0, 0, 0.12)",
        },
        {
          transform: `translate3d(${startX * 0.42}px, ${startY * 0.18 - 18}px, 0) rotate(-14deg) scale(0.74)`,
          opacity: 0.72,
          boxShadow: "0 10px 22px rgba(0, 0, 0, 0.16)",
          offset: 0.48,
        },
        {
          transform: "translate3d(-5px, 4px, 0) rotate(3deg) scale(1.03)",
          opacity: 1,
          boxShadow: "0 16px 30px rgba(0, 0, 0, 0.2)",
          offset: 0.84,
        },
        {
          transform: "translate3d(0, 0, 0) rotate(0deg) scale(1)",
          opacity: 1,
          boxShadow: "0 8px 18px rgba(0, 0, 0, 0.12)",
        },
      ],
      {
        duration: 620,
        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        fill: "forwards",
      }
    );

    const finishDeal = () => {
      const anim = columnDealAnimation;
      columnDealAnimation = null;
      if (anim) {
        anim.onfinish = null;
        anim.oncancel = null;
        anim.cancel();
      }
      sourceEl.classList.remove("is-dealing-source");
      columnEl.classList.remove("is-dealing");
      dealingColumnId = "";
      columnEl.scrollIntoView({ behavior: "smooth", inline: "end", block: "nearest" });
    };

    columnDealAnimation.onfinish = finishDeal;
    columnDealAnimation.oncancel = finishDeal;
  }

  function queueColumnDealAnimation(columnId) {
    if (prefersReducedMotion()) {
      dealingColumnId = "";
      return;
    }

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const columnEl = plannerBoardEl.querySelector(`.planner-column[data-column-id="${columnId}"]`);
        if (!(columnEl instanceof HTMLElement)) {
          dealingColumnId = "";
          return;
        }
        dealingColumnId = "";
        columnEl.classList.remove("is-dealing");
      });
    });
  }

  const projectScope = () => {
      const owner = plannerOwner();
      if (!personalReady || isTeamMode() || teamRequested() || !selectedPlannerId ||
          localOnly(plannerPrivacy) || localOnly(boards) || localOnly(boards[selectedPlannerId]) ||
          planners.some(p => p.id === selectedPlannerId && localOnly(p)) ||
          !owner || owner === 'guest' || owner !== plannerIdentity ||
          window.DayflyWorkspace?.local || window.DayflyWorkspace?.departing ||
          !window.DailySpaceWorkbenchPreferences?.ready()) return null;
      return { owner, board: selectedPlannerId, generation: identityGeneration };
    };
  const cardAgent = window.mountPlannerAgent({
    boardEl:plannerBoardEl,t,scope:projectScope,
    // Confirm against the persisted card, including edits made in another tab.
    title: id => {
      const entry = plannerEntries.find(item => item.id === id);
      try {
        const data = JSON.parse(localStorage.getItem(STORAGE_PLANNER));
        const saved = window.DailySpaceAgentSources.plannerCardTitle(data, selectedPlannerId, id);
        if (entry && saved === entry.title) return saved;
      } catch (_) { /* Do not send an unverified title. */ }
      return null;
    },
  });

  const collab=window.mountProjectCollaboration({
    scope:projectScope, t, openAgent:card=>cardAgent.open(card),
    add(title) {
      if(!personalReady || isTeamMode() || teamRequested() || !title.trim()) return;
      if (!plannerColumns.length) plannerColumns=defaultKanbanColumns();
      const column=findPlannedColumn()||plannerColumns[0];
      plannerEntries.unshift({id:id(),title:title.trim(),columnId:column.id,note:'',tags:[],completed:false});
      savePlannerState();renderPlannerSidebar();renderPlanner();
    },
    complete:togglePlannerEntry
  });

  function renderPlanner() {
    cancelCardDrag?.();
    renderModeControls();
    window.DailySpaceLayoutMotion?.cancel(plannerBoardEl);
    const boardName = (() => {
      if (isTeamMode()) {
        const board = teamBoards.find((item) => item.id === selectedTeamBoardId);
        return board ? board.name : "Team board";
      }
      const pl = planners.find((x) => x.id === selectedPlannerId);
      return pl ? pl.name : "Planner";
    })();

    if (plannerModeBadgeEl) {
      if (isTeamMode()) {
        plannerModeBadgeEl.textContent = selectedWorkspaceName || "Team";
      } else {
        plannerModeBadgeEl.textContent = "Personal";
      }
    }
    if (plannerCrumbBoardEl) plannerCrumbBoardEl.textContent = boardName;
    if (plannerMonthTitleEl) plannerMonthTitleEl.textContent = boardName;

    const now = new Date();
    const monthLine = now.toLocaleDateString(uiLocale(), { month: "long", year: "numeric" });
    const total = plannerEntries.length;
    const done = plannerEntries.filter((e) => e.completed).length;
    const ratio = done + ' / ' + total;
    progress.textContent = !total ? '' : t(ratio + ' done', isMobileSidebar() ? ratio + ' 已完成' : '已完成 ' + ratio);
    if (plannerMetaLineEl) {
      if (plannerColumns.length === 0) {
        plannerMetaLineEl.textContent = isTeamMode()
          ? `${monthLine} · Shared board · add a column, then cards with assignees.`
          : `${monthLine} · Add a column, then put cards inside it.`;
      } else if (total === 0) {
        plannerMetaLineEl.textContent = isTeamMode()
          ? `${monthLine} · Shared board · add cards and assign people.`
          : `${monthLine} · Add cards under each column.`;
      } else {
        plannerMetaLineEl.textContent = `${monthLine} · ${done} completed · ${total - done} open`;
      }
    }
    renderAssigneeBar();

    const isEmpty = plannerColumns.length === 0;
    if (plannerBoardEmptyEl instanceof HTMLElement) {
      plannerBoardEmptyEl.hidden = !isEmpty;
    }
    if (isEmpty) {
      if (plannerBoardEmptyTitleEl) {
        plannerBoardEmptyTitleEl.textContent = isTeamMode() ? "No shared columns yet" : "No columns yet";
      }
      if (plannerBoardEmptyCopyEl) {
        plannerBoardEmptyCopyEl.textContent = isTeamMode()
          ? "Ask the agent to set up a shared board, or create columns in Teamwork."
          : "Ask the ghostly agent to set up Planned, In Progress, Done, and On Hold.";
      }
    }

    plannerBoardEl.innerHTML = "";
    ensureSelectedColumn();
    renderStatusStrip();
    collab.sync({enabled:personalReady && !isTeamMode() && !teamRequested(),board:selectedPlannerId,
      entries:plannerEntries.filter(entryMatchesSearch),columns:plannerColumns});
    if (isEmpty) { cardAgent.sync(); return; }
    plannerColumns.forEach((col) => {
      const colEl = buildPlannerColumnEl(col);
      if (isMobileSidebar() && col.id === selectedColumnId) {
        colEl.classList.add("is-phone-active");
      }
      plannerBoardEl.appendChild(colEl);
    });
    cardAgent.sync();
  }

  sidebarTrigger.addEventListener("click", () => toggleSidebar());
  sidebarBackdrop.addEventListener("click", () => closeSidebar());
  // Keep the original guarded board rows, rename inputs and delete actions.
  // Only the visible board list moves into the phone disclosure.
  function syncBoardPicker(team, unavailable) {
    const list = team ? plannerTeamBoardListEl : plannerWorkspaceListEl;
    const current = boardPicker.querySelector("ul");
    const phone = isMobileSidebar();
    if (current && (!phone || current !== list)) {
      boardPicker.open = false;
      boardPicker.after(current);
    }
    boardPicker.hidden = !phone || unavailable;
    if (unavailable) boardPicker.open = false;
    if (phone && current !== list) {
      list.before(boardPicker);
      boardPicker.append(list);
      boardToggle.append(progress);
    } else if (!phone && current) {
      heading.after(progress);
    }
  }

  function chooseBoard(select) {
    if (boardPicker.open) {
      boardPicker.open = false;
      boardToggle.focus({ preventScroll: true });
    }
    select();
  }

  function labelPlannerTools() {
    heading.textContent = isMobileSidebar() ? "PROJECTS" : t("Projects", "项目");
    heading.setAttribute("aria-label", t("Projects", "项目"));
    plannerSearchInput.placeholder = t("Search this board…", "搜索此看板…");
    plannerTools.querySelector("summary").setAttribute("aria-label", isMobileSidebar()
      ? t("Search cards", "搜索卡片") : t("More options", "更多选项"));
    toggleNewPlannerBtn.querySelector(".planner-new-short").textContent = t("+ New board", "+ 新建空间");
  }

  function syncPlannerTools() {
    const phone = isMobileSidebar();
    const menu = plannerTools.querySelector(".workspace-menu-panel");
    const modes = document.querySelector(".workspace-modes");
    const actions = document.querySelector(".planner-heading-actions");
    const globalSearch = actions.querySelector("[data-workspace-search]");
    if (phone) {
      actions.before(modes);
      if (globalSearch) menu.append(globalSearch);
    } else {
      document.querySelector(".project-command-bar").prepend(modes);
      if (globalSearch) actions.prepend(globalSearch);
    }
    (phone ? menu : plannerToolbarActions).prepend(plannerSearchField, plannerClearDoneBtn);
    labelPlannerTools();
    plannerTools.open = false;
  }
  // Shared header controls are installed by theme.js on DOMContentLoaded.
  document.addEventListener("DOMContentLoaded", syncPlannerTools);
  document.getElementById("planner-manage").addEventListener("click", event => {
    plannerTools.open = false;
    document.querySelector('[data-project-mode][aria-pressed=true]')?.focus();
    if (!boardPicker.hidden) {
      event.stopPropagation();
      boardPicker.open = true;
    }
  });
  plannerClearDoneBtn.addEventListener("click", () => {
    plannerTools.open = false;
    clearPlannerCompleted();
  });
  if (plannerSearchInput) {
    plannerSearchInput.addEventListener("input", () => {
      plannerSearchQuery = plannerSearchInput.value || "";
      renderPlanner();
    });
  }

  toggleNewPlannerBtn.addEventListener("click", () => {
    const open = newPlannerPanel.hidden;
    if (open) {
      newPlannerPanel.hidden = false;
      toggleNewPlannerBtn.setAttribute("aria-expanded", "true");
      newPlannerNameInput.focus();
    } else {
      closeNewPlannerPanel();
    }
  });

  savePlannerBtn.addEventListener("click", () => {
    addPlannerWorkspace(newPlannerNameInput.value);
  });

  newPlannerNameInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      addPlannerWorkspace(newPlannerNameInput.value);
    }
  });

  window.addEventListener("resize", () => {
    if (!isMobileSidebar()) closeSidebar();
  });

  function clearPersonalPlannerMemory() {
    personalReady = false;
    planners = []; boards = {}; plannerPrivacy = {}; selectedPlannerId = "";
    if (!isTeamMode()) { plannerColumns = []; plannerEntries = []; selectedColumnId = ""; }
    closeNewPlannerPanel();
    plannerSearchQuery = ""; plannerSearchInput.value = "";
  }

  function reloadPersonalPlanner() {
    const shared = isTeamMode() ? { columns: plannerColumns, entries: plannerEntries } : null;
    personalReady = true;
    loadPlannerState();
    if (shared) { plannerColumns = shared.columns; plannerEntries = shared.entries; }
    renderPlannerSidebar(); renderPlanner();
  }

  window.addEventListener("daily-space-agent-data-updated", (event) => {
    const domains = Array.isArray(event.detail?.domains) ? event.detail.domains : [];
    if (!domains.includes("planner")) return;
    if (!personalReady && event.detail?.source !== "cloud-sync") return;
    // Cloud-sync emits only after the current identity's workspace is materialized.
    reloadPersonalPlanner();
  });
  window.addEventListener("daily-space-user-sync-updated", event => {
    const detail = event.detail || {};
    if (detail.workspaceReady === true && detail.workspaceOwner === plannerOwner()) {
      if (!personalReady) reloadPersonalPlanner();
      else {
        collab.sync({enabled:!isTeamMode() && !teamRequested(),board:selectedPlannerId,
          entries:plannerEntries.filter(entryMatchesSearch),columns:plannerColumns});
        cardAgent.sync();
      }
    } else if (detail.workspaceReady === false && personalReady) {
      clearPersonalPlannerMemory(); renderPlannerSidebar(); renderPlanner();
    }
  });

  window.addEventListener("daily-space-locale-changed", () => {
    labelPlannerTools();
    if (personalReady && !isTeamMode() && ensureFixedKanbanColumns()) savePlannerState();
    renderPlannerSidebar();
    renderPlanner();
  });

  if (typeof window.matchMedia === "function") {
    window.matchMedia("(max-width: 819px)").addEventListener("change", () => {
      syncPlannerTools();
      renderPlanner();
    });
  }

  function refreshPlannerIdentity() {
    const nextOwner = plannerOwner();
    invalidateTeamView(true);
    const changed = plannerIdentity !== nextOwner;
    plannerIdentity = nextOwner;
    if (changed) clearPersonalPlannerMemory();
    const wasTeam = isTeamMode();
    clearSharedPlanner();
    if (!wasTeam) renderPlanner();
    const context = teamContext();
    loadTeamBoards().then(loaded => {
      if (loaded && currentTeamContext(context)) renderPlannerSidebar();
    });
  }
  window.addEventListener("daily-space-auth-updated", refreshPlannerIdentity);
  window.addEventListener("storage", event => {
    if (event.key === "daily-space-auth-v1" || event.key === null) refreshPlannerIdentity();
  });

  if (plannerNewTeamBoardBtn) {
    plannerNewTeamBoardBtn.addEventListener("click", () => {
      createTeamBoard();
    });
  }

  try {
    const previousOwner = localStorage.getItem("daily-space-last-user-v1");
    if (previousOwner && previousOwner !== plannerOwner()) personalReady = false;
  } catch (_) { /* The confirmed workspace event will still refresh personal data. */ }
  if (personalReady) loadPlannerState();
  renderPlannerSidebar(); renderPlanner();
  const searchTarget = window.DailySpaceSearch?.target();
  if (searchTarget?.focus === "card") {
    const board = boards[searchTarget.board];
    const entry = board?.entries?.find(item => item.id === searchTarget.id);
    if (entry) {
      selectPlanner(searchTarget.board);
      selectedColumnId = entry.columnId;
      plannerSearchQuery = ""; plannerSearchInput.value = "";
      patchPlannerEntry(entry.id, { expanded: true });
      renderPlanner();
      requestAnimationFrame(() => window.DailySpaceSearch.highlight(plannerBoardEl.querySelector(`[data-entry-id="${CSS.escape(entry.id)}"]`)));
    } else window.DailySpaceSearch.missing();
  }
  for (const button of document.querySelectorAll('[data-project-mode]')) button.addEventListener('click', () => setProjectMode(button.dataset.projectMode === 'team'));
  window.addEventListener('popstate',applyProjectMode);
  window.addEventListener('dayfly-workspace-selected',async () => {
    onlyMine = false;
    await loadTeamBoards(); renderPlannerSidebar(); applyProjectMode();
  });
  const people = document.getElementById('team-people');
  document.getElementById('team-people-open').onclick = () => people.showModal();
  document.getElementById('assigned-to-me').onclick = () => { onlyMine = !onlyMine; renderPlanner(); };
  window.addEventListener('daily-space-auth-updated',() => { if (people.open) people.close(); onlyMine=false; });
  applyProjectMode();
  loadTeamBoards().then(loaded => { if (loaded) { renderPlannerSidebar(); applyProjectMode(); } });
})();
