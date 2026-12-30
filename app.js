(function () {
  const STORAGE_APP = "todo-app-v2";
  const STORAGE_LEGACY = "todo-list-v1";
  const STORAGE_CALENDAR = "calendar-app-v1";
  const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
  const TIME_24H = /^([01]\d|2[0-3]):[0-5]\d$/;
  const DAILY_LOOP_LIST_LIMIT = 5;
  const DAILY_LOOP_REMINDER_LIMIT = 4;

  function normalizeTime(value) {
    if (typeof value !== "string") return null;
    const raw = value.trim();
    if (!raw) return null;
    if (TIME_24H.test(raw)) return raw;
    const withSec = raw.match(/^([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/);
    if (withSec) {
      return `${String(Number(withSec[1])).padStart(2, "0")}:${withSec[2]}`;
    }
    const ampm = raw.match(/^(\d{1,2})(?::([0-5]\d))?\s*(a\.?m\.?|p\.?m\.?)$/i);
    if (ampm) {
      let hour = Number(ampm[1]);
      const minute = ampm[2] || "00";
      const isPm = /^p/i.test(ampm[3]);
      if (!Number.isFinite(hour) || hour < 1 || hour > 12) return null;
      if (hour === 12) hour = isPm ? 12 : 0;
      else if (isPm) hour += 12;
      return `${String(hour).padStart(2, "0")}:${minute}`;
    }
    return null;
  }

  function normalizeRepeat(value) {
    return window.DailySpaceTaskFields.normalizeRepeat(value);
  }

  function padIsoPart(value) {
    return String(value).padStart(2, "0");
  }

  /** @typedef {{ id: string; name: string }} Category */

  function uiLocale() {
    return window.DailySpaceI18n?.localeTag() || "en-US";
  }

  /** @type {{ id: string; text: string; completed: boolean; dueDate: string | null; dueTime: string | null; categoryId: string | null; repeat?: string | null }[]} */
  let todos = [];

  /** @type {Category[]} */
  let categories = [];

  /** `"__all__"` or a category id */
  /** @type {string} */
  let selectedCategoryKey = "__all__";

  /** @type {string | null} ISO YYYY-MM-DD — main calendar day filter */
  let viewDueDateFilter = null;

  /** @type {string | null} ISO — full-screen “tasks due this day” view */
  let dueDayPageDate = null;

  const form = document.getElementById("add-form");
  const input = document.getElementById("todo-input");
  const deadlineInput = document.getElementById("todo-deadline");
  const deadlinePicker = document.querySelector(".deadline-picker");
  const deadlineTrigger = document.getElementById("deadline-trigger");
  const deadlineDisplay = document.getElementById("deadline-display");
  const deadlineClear = document.getElementById("deadline-clear");
  const calendarPanel = document.getElementById("calendar-panel");
  const calPrev = document.getElementById("cal-prev");
  const calNext = document.getElementById("cal-next");
  const calendarTitle = document.getElementById("calendar-title");
  const calendarGrid = document.getElementById("calendar-grid");
  const listEl = document.getElementById("todo-list");
  const emptyEl = document.getElementById("empty-state");
  const countEl = document.getElementById("count-text");
  const clearBtn = document.getElementById("clear-completed");
  const filterBtns = document.querySelectorAll(".filter-btn");
  const sourceBtns = document.querySelectorAll(".todo-source-btn");
  const statusFiltersEl = document.getElementById("todo-status-filters");
  const assignedHintEl = document.getElementById("todo-assigned-hint");

  const sidebarEl = document.getElementById("sidebar");
  const sidebarTrigger = document.getElementById("sidebar-trigger");
  const sidebarBackdrop = document.getElementById("sidebar-backdrop");
  const categoryListEl = document.getElementById("category-list");
  const toggleAddCatBtn = document.getElementById("toggle-add-category");
  const addCatPanel = document.getElementById("add-category-panel");
  const newCatInput = document.getElementById("new-category-name");
  const saveCatBtn = document.getElementById("save-category");

  const appClockHour = document.getElementById("app-clock-hour");
  const appClockMinute = document.getElementById("app-clock-minute");
  const appClockSecond = document.getElementById("app-clock-second");
  const appClockDigital = document.getElementById("app-clock-digital");
  const appClockDate = document.getElementById("app-clock-date");
  const dueDayFilterBar = document.getElementById("due-day-filter-bar");
  const dueDayFilterLabel = document.getElementById("due-day-filter-label");
  const dueDayFilterClear = document.getElementById("due-day-filter-clear");

  const dueDayPageRoot = document.getElementById("due-day-page");
  const dueDayPageBackdrop = document.getElementById("due-day-page-backdrop");
  const dueDayPageCloseBtn = document.getElementById("due-day-page-close");
  const dueDayPageTitle = document.getElementById("due-day-page-title");
  const dueDayPageSub = document.getElementById("due-day-page-sub");
  const dueDayPageList = document.getElementById("due-day-page-list");
  const dueDayPageEmpty = document.getElementById("due-day-page-empty");
  const welcomeScreen = document.getElementById("welcome-screen");
  const welcomeEnterBtn = document.getElementById("welcome-enter");

  const dailyLoopEl = document.getElementById("daily-loop");
  const dailyLoopProgress = document.getElementById("daily-loop-progress");
  const dailyLoopProgressFill = document.getElementById("daily-loop-progress-fill");
  const dailyLoopPillDue = document.getElementById("daily-loop-pill-due");
  const dailyLoopPillOverdue = document.getElementById("daily-loop-pill-overdue");
  const dailyLoopPillAssigned = document.getElementById("daily-loop-pill-assigned");
  const dailyLoopDueCount = document.getElementById("daily-loop-due-count");
  const dailyLoopOverdueCount = document.getElementById("daily-loop-overdue-count");
  const dailyLoopAssignedCount = document.getElementById("daily-loop-assigned-count");
  const dailyLoopList = document.getElementById("daily-loop-list");
  const dailyLoopEmpty = document.getElementById("daily-loop-empty");
  const dailyLoopReminders = document.getElementById("daily-loop-reminders");
  const dailyLoopRemindersList = document.getElementById("daily-loop-reminders-list");
  const dailyLoopTravel = document.getElementById("daily-loop-travel");
  const dailyLoopTravelList = document.getElementById("daily-loop-travel-list");
  const eveningReviewEl = document.getElementById("evening-review");
  const desktopReviewWidth = window.matchMedia("(min-width: 820px)");
  const eveningReviewTitle = document.getElementById("evening-review-title");
  const eveningReviewSummary = document.getElementById("evening-review-summary");
  const eveningReviewStats = document.getElementById("evening-review-stats");
  const eveningReviewMail = document.getElementById("evening-review-mail");
  const eveningReviewTally = document.getElementById("evening-review-tally");
  const eveningReviewTravel = document.getElementById("evening-review-travel");
  const eveningReviewFocusBtn = document.getElementById("evening-review-focus");
  const eveningReviewCloseBtn = document.getElementById("evening-review-close");
  const eveningReviewCalLink = document.getElementById("evening-review-cal");
  const eveningReviewAlertsBtn = document.getElementById("evening-review-alerts");
  const EVENING_CLOSED_KEY = "daily-space-evening-closed-v1";

  /** @type {"all" | "active" | "completed" | "today"} */
  let filter = document.body.classList.contains("todo-mobile") ? "active" : "today";
  let taskRange = "day";
  let planningMode = "tasks";
  let planningPriority = "all";
  let lastTaskSaveError = "";

  /** @type {"personal" | "assigned"} */
  let todoSource = "personal";
  let viewOwner = window.DailySpaceView?.owner() || "guest";
  let viewReady = false;
  let cancelViewScrollRestore = () => {};
  let pendingTodoLocationSync = false;

  function viewScrollContainer() {
    const main = document.querySelector(".main-area");
    return !isMobileTodoPage() && main && /^(auto|scroll)$/.test(getComputedStyle(main).overflowY)
      ? main : document.scrollingElement;
  }

  function readingScroll() {
    return isMobileTodoPage() && window.DailySpaceMobileTodo?.readingScroll
      ? window.DailySpaceMobileTodo.readingScroll() : viewScrollContainer()?.scrollTop || 0;
  }

  function rememberTodoView({ scroll, owner = viewOwner } = {}) {
    if (!viewReady) return;
    const value = {
      filter, range: taskRange, day: viewDueDateFilter, dayIsToday: viewDueDateFilter === todayIso(),
      source: todoSource, category: selectedCategoryKey, planningMode, planningPriority,
      ...(Number.isFinite(scroll) ? { scroll: Math.max(0, scroll) } : {}),
    };
    if (owner === window.DailySpaceView?.owner()) {
      window.DailySpaceView.write("todo", value);
      return;
    }
    // Auth events arrive after the auth key changes. Save the departing reader
    // under its original identity before reading the new owner's preferences.
    try {
      const key = `daily-space-view:${owner}:todo`;
      const previous = JSON.parse(sessionStorage.getItem(key) || "null") || {};
      sessionStorage.setItem(key, JSON.stringify({ ...previous, ...value }));
    } catch (_) { /* Reading remains available without session storage. */ }
  }

  function savedTodoView() {
    const saved = window.DailySpaceView?.read("todo") || {};
    if (["filter", "range", "day", "scroll"].some(key => Object.hasOwn(saved, key))) return saved;
    try {
      // One-time compatibility with the former phone-only session preferences.
      const legacy = JSON.parse(sessionStorage.getItem(`daily-space-phone-view-v1:${viewOwner}`) || "null");
      return legacy && typeof legacy === "object" ? legacy : null;
    } catch (_) { return null; }
  }

  function applyTodoView(saved) {
    filter = isMobileTodoPage() ? "active" : "today";
    taskRange = "day";
    planningMode = ["inbox", "top", "matrix"].includes(saved?.planningMode) ? saved.planningMode : "tasks";
    planningPriority = ["low", "normal", "high"].includes(saved?.planningPriority) ? saved.planningPriority : "all";
    todoSource = "personal";
    resetViewDayFilter();
    if (saved) {
      if (["all", "active", "completed", "today"].includes(saved.filter)) {
        filter = isMobileTodoPage() && saved.filter !== "completed" ? "active" : saved.filter;
      }
      taskRange = saved.range === "week" ? "week" : "day";
      if (saved.day === null && !isMobileTodoPage()) viewDueDateFilter = null;
      else if (ISO_DATE.test(saved.day || "")) viewDueDateFilter = saved.dayIsToday ? todayIso() : saved.day;
      if (["assigned","related"].includes(saved.source)) todoSource = saved.source;
      if (saved.category === "__all__" || categoryExists(saved.category)) selectedCategoryKey = saved.category;
    }
    if (taskRange === "week" && filter === "today") filter = "active";
    if (deadlineInput) {
      deadlineInput.value = taskRange === "week" ? todayIso() : viewDueDateFilter || todayIso();
      refreshDeadlineChrome();
    }
  }

  function restoreTodoScroll(saved) {
    cancelViewScrollRestore();
    if (!Number.isFinite(saved?.scroll) || saved.scroll < 0 || new URLSearchParams(location.search).has("focus")) return;
    const restoringOwner = viewOwner;
    let observer, timeout, stopped = false, ready = false;
    const inputEvents = ["pointerdown", "touchstart", "wheel", "keydown"];
    function stop() {
      stopped = true;
      observer?.disconnect();
      clearTimeout(timeout);
      inputEvents.forEach(type => window.removeEventListener(type, stop, true));
      window.removeEventListener("pagehide", stop);
    }
    function restore() {
      if (stopped || !ready) return;
      if (viewOwner !== restoringOwner || window.DailySpaceView?.owner() !== restoringOwner) { stop(); return; }
      const container = viewScrollContainer();
      if (!container) return;
      container.scrollTop = saved.scroll;
      if (Math.abs(container.scrollTop - saved.scroll) <= 1) stop();
    }
    cancelViewScrollRestore = stop;
    inputEvents.forEach(type => window.addEventListener(type, stop, { capture: true, passive: true }));
    window.addEventListener("pagehide", stop);
    timeout = setTimeout(stop, 4000);
    if (typeof ResizeObserver === "function") {
      observer = new ResizeObserver(restore);
      const main = document.querySelector(".main-area");
      new Set([main, ...(main?.children || []), listEl]).forEach(node => { if (node) observer.observe(node); });
    }
    function afterLayout() {
      Promise.resolve(document.fonts?.ready).then(() => {
        if (stopped) return;
        requestAnimationFrame(() => requestAnimationFrame(() => { ready = true; restore(); }));
      });
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", afterLayout, { once: true });
    else afterLayout();
  }

  /**
   * @typedef {{
   *   id: string;
   *   text: string;
   *   completed: boolean;
   *   dueDate: string | null;
   *   dueTime?: string | null;
   *   categoryId: string | null;
   *   boardName?: string;
   *   workspaceName?: string;
   *   source?: "assigned";
   * }} AssignedTodo
   */
  /** @type {AssignedTodo[]} */
  let assignedTasks = [];
  let assignedLoading = false;
  let assignedError = "";

  function bootstrap(options) {
    const persist = !(options && options.persist === false);
    migratePlannerFromTodoAppV2();
    if (window.DailySpaceTasks && typeof window.DailySpaceTasks.syncLinkedWork === "function") {
      window.DailySpaceTasks.syncLinkedWork({ silent: true });
    }
    const state = loadState();
    todos = state.todos;
    categories = state.categories;
    selectedCategoryKey = state.selectedCategoryKey;
    if (!categoryExists(selectedCategoryKey) && selectedCategoryKey !== "__all__") {
      selectedCategoryKey = "__all__";
    }
    // Agent-data listeners call bootstrap to reload — never saveAll there or we loop:
    // saveAll → daily-space-agent-data-updated → bootstrap → saveAll → …
    if (persist) saveAll();
  }

  function categoryExists(cid) {
    return categories.some((c) => c.id === cid);
  }

  function loadState() {
    try {
      const rawApp = localStorage.getItem(STORAGE_APP);
      if (rawApp) {
        const p = JSON.parse(rawApp);
        if (p && Array.isArray(p.todos)) {
          const cats = normalizeCategories(p.categories);
          const migratedTodos = normalizeTodosFromStore(p.todos);
          let sel =
            typeof p.selectedCategoryKey === "string" ? p.selectedCategoryKey : "__all__";
          if (sel !== "__all__" && !cats.some((c) => c.id === sel)) sel = "__all__";
          return {
            todos: migratedTodos,
            categories: cats,
            selectedCategoryKey: sel,
          };
        }
      }

      const rawLegacy = localStorage.getItem(STORAGE_LEGACY);
      if (!rawLegacy) {
        return {
          todos: [],
          categories: [],
          selectedCategoryKey: "__all__",
        };
      }
      const parsed = JSON.parse(rawLegacy);
      if (!Array.isArray(parsed)) {
        return {
          todos: [],
          categories: [],
          selectedCategoryKey: "__all__",
        };
      }
      const migrated = parsed.filter(isLegacyTodoLike).map(legacyTodoToNew);
      return {
        todos: migrated,
        categories: [],
        selectedCategoryKey: "__all__",
      };
    } catch {
      return {
        todos: [],
        categories: [],
        selectedCategoryKey: "__all__",
      };
    }
  }

  /** @param {any} t */
  function isLegacyTodoLike(t) {
    return t && typeof t.id === "string" && typeof t.text === "string" && typeof t.completed === "boolean";
  }

  /** @param {any} t */
  function legacyTodoToNew(t) {
    let dueDate = null;
    if (typeof t.dueDate === "string" && ISO_DATE.test(t.dueDate)) dueDate = t.dueDate;
    let dueTime = normalizeTime(t.dueTime);
    let categoryId = null;
    if (typeof t.categoryId === "string" || t.categoryId === null)
      categoryId = t.categoryId;
    const sourceMailId =
      typeof t.sourceMailId === "string" && t.sourceMailId.trim() ? t.sourceMailId.trim().slice(0, 120) : null;
    return { ...window.DailySpaceTaskFields?.fields(t), id: t.id, text: t.text, completed: t.completed, dueDate, dueTime, categoryId, sourceMailId, repeat: normalizeRepeat(t.repeat) };
  }

  /** @param {Array | undefined | null} list */
  function normalizeCategories(list) {
    if (!Array.isArray(list)) return [];
    return list.filter((c) => c && typeof c.id === "string" && typeof c.name === "string").map((c) => ({
      id: c.id.trim() ? c.id : id(),
      name: String(c.name).trim().slice(0, 48) || "Untitled",
    }));
  }

  /** @param {any[]} raw */
  function normalizeTodosFromStore(raw) {
    return raw
      .filter(
        (t) =>
          t &&
          typeof t.id === "string" &&
          typeof t.text === "string" &&
          typeof t.completed === "boolean"
      )
      .map(legacyTodoToNew);
  }

  function saveAll({ completedId } = {}) {
    const payload = {
      todos,
      categories,
      selectedCategoryKey,
    };
    const beforeRaw = localStorage.getItem(STORAGE_APP);
    const afterRaw = JSON.stringify(payload);
    localStorage.setItem(STORAGE_APP, afterRaw);
    if (localStorage.getItem(STORAGE_APP) !== afterRaw) throw new Error("Tasks could not be saved on this device.");
    window.DailySpaceHistory?.capture(STORAGE_APP, beforeRaw, afterRaw);
    if (localStorage.getItem(STORAGE_LEGACY)) {
      localStorage.removeItem(STORAGE_LEGACY);
    }
    if (window.DailySpaceTasks && typeof window.DailySpaceTasks.syncLinkedWork === "function") {
      window.DailySpaceTasks.syncLinkedWork({ from: "todo", silent: true });
      const next = loadState();
      todos = next.todos;
      categories = next.categories;
    }
    window.dispatchEvent(
      new CustomEvent("daily-space-agent-data-updated", { detail: { domains: ["todo"], completedId } })
    );
  }

  function id() {
    return crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random();
  }

  const STORAGE_PLANNER_KEY = "planner-app-v1";

  /** @param {unknown} raw */
  function normalizePlannerColumnsForMigrate(raw) {
    if (!Array.isArray(raw)) return [];
    /** @type {{ id: string; title: string; emoji: string }[]} */
    const out = [];
    for (const c of raw) {
      if (!c || typeof c !== "object" || typeof /** @type {any} */ (c).id !== "string") continue;
      const x = /** @type {any} */ (c);
      out.push({
        id: x.id,
        title: typeof x.title === "string" ? x.title.trim().slice(0, 80) || "Untitled" : "Untitled",
        emoji: typeof x.emoji === "string" && x.emoji.trim() ? String(x.emoji).trim().slice(0, 8) : "",
      });
    }
    return out;
  }

  /**
   * @param {unknown} raw
   * @param {string[]} columnIds
   */
  function normalizePlannerEntriesForMigrate(raw, columnIds) {
    if (!Array.isArray(raw)) return [];
    const set = new Set(columnIds);
    /** @type {{ id: string; columnId: string; title: string; note: string; completed: boolean; tags: string[] }[]} */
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
      out.push({
        id: x.id,
        columnId: x.columnId,
        title: typeof x.title === "string" ? x.title.slice(0, 200) : "",
        note: typeof x.note === "string" ? x.note.slice(0, 4000) : "",
        completed: !!x.completed,
        tags,
      });
    }
    return out;
  }

  /** Move planner data from legacy combined `todo-app-v2` into `planner-app-v1`. */
  function migratePlannerFromTodoAppV2() {
    try {
      if (localStorage.getItem(STORAGE_PLANNER_KEY)) return;
      const raw = localStorage.getItem(STORAGE_APP);
      if (!raw) return;
      const p = JSON.parse(raw);
      if (!p || typeof p !== "object") return;
      const cols = normalizePlannerColumnsForMigrate(p.plannerColumns);
      if (cols.length === 0) {
        const entRaw = p.plannerEntries;
        if (!Array.isArray(entRaw) || entRaw.length === 0) return;
      }
      const entries = normalizePlannerEntriesForMigrate(p.plannerEntries, cols.map((c) => c.id));
      const plannerId = id();
      localStorage.setItem(
        STORAGE_PLANNER_KEY,
        JSON.stringify({
          version: 2,
          planners: [{ id: plannerId, name: "My planner" }],
          selectedPlannerId: plannerId,
          boards: { [plannerId]: { columns: cols, entries } },
        })
      );
      delete p.plannerColumns;
      delete p.plannerEntries;
      delete p.appView;
      localStorage.setItem(STORAGE_APP, JSON.stringify(p));
    } catch (_) {
      /* ignore */
    }
  }

  function todayIso() {
    const n = new Date();
    const y = n.getFullYear();
    const m = String(n.getMonth() + 1).padStart(2, "0");
    const d = String(n.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function isOverdue(dueDate, completed) {
    if (!dueDate || completed) return false;
    return dueDate < todayIso();
  }

  /** @param {string} iso */
  function formatDueDate(iso) {
    const [y, mo, da] = iso.split("-").map(Number);
    const dt = new Date(y, mo - 1, da);
    return dt.toLocaleDateString(uiLocale(), {
      year: "numeric",
      month: "long",
      day: "numeric",
    });
  }

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  /** Short, relative due label shared by desktop and phone rows: Today, Tomorrow, Yesterday, 3 days overdue, Nov 20. */
  function relativeDueLabel(iso, completed) {
    const t = (en, zh) => window.DailySpaceI18n?.t(en, zh) || en;
    const [y, mo, da] = iso.split("-").map(Number);
    const due = new Date(y, mo - 1, da);
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const days = Math.round((due - today) / 86400000);
    if (days === 0) return t("Today", "今天");
    if (days === 1) return t("Tomorrow", "明天");
    if (days === -1) return completed ? t("Yesterday", "昨天") : t("Overdue yesterday", "昨天逾期");
    if (days < -1 && !completed) return t(`${-days} days overdue`, `逾期 ${-days} 天`);
    const options = due.getFullYear() === today.getFullYear() ? { month: "short", day: "numeric" } : { year: "numeric", month: "short", day: "numeric" };
    return due.toLocaleDateString(uiLocale(), options);
  }

  function toIsoYmd(y, mo, d) {
    return `${y}-${pad2(mo)}-${pad2(d)}`;
  }

  function mondayIndex(d) {
    return (d.getDay() + 6) % 7;
  }

  let calYear = new Date().getFullYear();
  let calMonth = new Date().getMonth() + 1;

  function tickAtmosphereClock() {
    const now = new Date();
    const hours = now.getHours() % 12;
    const minutes = now.getMinutes();
    const seconds = now.getSeconds();
    const ms = now.getMilliseconds();
    const secondDeg = seconds * 6 + ms * 0.006;
    const minuteDeg = minutes * 6 + seconds * 0.1;
    const hourDeg = hours * 30 + minutes * 0.5;

    if (appClockHour) appClockHour.style.transform = `translateX(-50%) rotate(${hourDeg}deg)`;
    if (appClockMinute) appClockMinute.style.transform = `translateX(-50%) rotate(${minuteDeg}deg)`;
    if (appClockSecond) appClockSecond.style.transform = `translateX(-50%) rotate(${secondDeg}deg)`;

    if (appClockDigital) {
      appClockDigital.dateTime = now.toISOString();
      appClockDigital.textContent = now.toLocaleTimeString(uiLocale(), {
        hour: "numeric",
        minute: "2-digit",
        second: "2-digit",
      });
    }
    if (appClockDate) {
      appClockDate.textContent = now.toLocaleDateString(uiLocale(), {
        weekday: "long",
        month: "long",
        day: "numeric",
      });
    }
  }

  function refreshDeadlineChrome() {
    const v = deadlineInput.value.trim();
    if (v && ISO_DATE.test(v)) {
      deadlineDisplay.textContent = v === todayIso() ? "Today" : formatDueDate(v);
      deadlineDisplay.classList.remove("is-placeholder");
      deadlineClear.hidden = false;
    } else {
      deadlineDisplay.textContent = "Pick a date…";
      deadlineDisplay.classList.add("is-placeholder");
      deadlineClear.hidden = true;
    }
  }

  function resetDeadlineToToday() {
    deadlineInput.value = todayIso();
    refreshDeadlineChrome();
  }

  function closeCalendar() {
    calendarPanel.hidden = true;
    deadlineTrigger.setAttribute("aria-expanded", "false");
  }

  function openCalendar() {
    const v = deadlineInput.value.trim();
    if (ISO_DATE.test(v)) {
      const [y, mo] = v.split("-").map(Number);
      calYear = y;
      calMonth = mo;
    } else {
      const n = new Date();
      calYear = n.getFullYear();
      calMonth = n.getMonth() + 1;
    }
    renderCalendar();
    calendarPanel.hidden = false;
    deadlineTrigger.setAttribute("aria-expanded", "true");
  }

  function renderCalendar() {
    calendarTitle.textContent = new Date(calYear, calMonth - 1, 1).toLocaleDateString(uiLocale(), {
      year: "numeric",
      month: "long",
    });

    const first = new Date(calYear, calMonth - 1, 1);
    const pad = mondayIndex(first);
    const daysInMonth = new Date(calYear, calMonth, 0).getDate();
    const selected = deadlineInput.value.trim();
    const today = todayIso();

    calendarGrid.innerHTML = "";

    for (let i = 0; i < pad; i++) {
      const hole = document.createElement("div");
      hole.className = "app-cal-pad";
      hole.setAttribute("aria-hidden", "true");
      calendarGrid.appendChild(hole);
    }

    for (let day = 1; day <= daysInMonth; day++) {
      const iso = toIsoYmd(calYear, calMonth, day);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "app-cal-cell";
      btn.textContent = String(day);
      btn.setAttribute("aria-label", formatDueDate(iso));

      if (iso === today) btn.classList.add("is-today");
      if (iso === selected) btn.classList.add("is-selected");

      btn.addEventListener("click", () => {
        deadlineInput.value = iso;
        refreshDeadlineChrome();
        closeCalendar();
      });
      calendarGrid.appendChild(btn);
    }
  }

  function shiftMonth(delta) {
    calMonth += delta;
    if (calMonth > 12) {
      calMonth = 1;
      calYear += 1;
    } else if (calMonth < 1) {
      calMonth = 12;
      calYear -= 1;
    }
    renderCalendar();
  }

  deadlineTrigger.addEventListener("click", (e) => {
    e.stopPropagation();
    if (calendarPanel.hidden) openCalendar();
    else closeCalendar();
  });

  deadlineClear.addEventListener("click", (e) => {
    e.stopPropagation();
    deadlineInput.value = "";
    refreshDeadlineChrome();
    closeCalendar();
  });

  calPrev.addEventListener("click", (e) => {
    e.stopPropagation();
    shiftMonth(-1);
  });

  calNext.addEventListener("click", (e) => {
    e.stopPropagation();
    shiftMonth(1);
  });

  document.addEventListener("mousedown", (e) => {
    if (calendarPanel.hidden) return;
    if (deadlinePicker && !deadlinePicker.contains(/** @type {Node} */ (e.target))) {
      closeCalendar();
    }
  });

  resetDeadlineToToday();

  tickAtmosphereClock();
  setInterval(tickAtmosphereClock, 1000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) tickAtmosphereClock();
  });
  window.addEventListener("daily-space-locale-changed", () => {
    tickAtmosphereClock();
  });

  function todoMatchesCategory(t) {
    if (selectedCategoryKey === "__all__") return true;
    return t.categoryId === selectedCategoryKey;
  }

  function countInCategory(cid) {
    if (cid === "__all__") return todos.length;
    return todos.filter((t) => t.categoryId === cid).length;
  }

  function categoryLabelById(cid) {
    const c = categories.find((x) => x.id === cid);
    return c ? c.name : "Uncategorized";
  }

  function setSelectedCategory(next) {
    if (!refreshLatestTasks()) return;
    cancelViewScrollRestore();
    selectedCategoryKey = next;
    if (next === "__all__") resetViewDayFilter();
    saveAll();
    renderCategorySidebar();
    render();
    if (canUseSidebarDrawer()) closeSidebar();
  }

  function removeCategory(catId, e) {
    e.stopPropagation();
    if (!refreshLatestTasks()) return;
    const index = categories.findIndex((c) => c.id === catId);
    if (index === -1) return;
    const removed = categories[index];
    const detached = todos.filter((t) => t.categoryId === catId).map((t) => t.id);
    const wasSelected = selectedCategoryKey === catId;
    todos = todos.map((t) => (t.categoryId === catId ? { ...t, categoryId: null } : t));
    categories = categories.filter((c) => c.id !== catId);
    if (wasSelected) {
      selectedCategoryKey = "__all__";
      resetViewDayFilter();
    }
    saveAll();
    renderCategorySidebar();
    render();
    offerUndo("Category deleted", () => {
      if (!categories.some(category => category.id === removed.id)) categories.splice(Math.min(index, categories.length), 0, removed);
      const reattach = new Set(detached);
      todos = todos.map((t) => (reattach.has(t.id) ? { ...t, categoryId: catId } : t));
      if (wasSelected) selectedCategoryKey = catId;
    });
  }

  function renderCategorySidebar() {
    categoryListEl.innerHTML = "";

    const allLi = document.createElement("li");
    allLi.className = "category-item";
    const allBtn = document.createElement("button");
    allBtn.type = "button";
    allBtn.className = "category-btn" + (selectedCategoryKey === "__all__" ? " is-active" : "");
    allBtn.dataset.categoryKey = "__all__";

    const allText = document.createElement("span");
    allText.className = "category-name-text";
    allText.textContent = "All tasks";

    const allBadge = document.createElement("span");
    allBadge.className = "category-badge";
    allBadge.textContent = String(countInCategory("__all__"));

    allBtn.append(allText, allBadge);
    allBtn.addEventListener("click", () => setSelectedCategory("__all__"));
    allLi.appendChild(allBtn);
    categoryListEl.appendChild(allLi);

    categories.forEach((cat) => {
      const li = document.createElement("li");
      li.className = "category-item";

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "category-btn" + (selectedCategoryKey === cat.id ? " is-active" : "");
      btn.dataset.categoryKey = cat.id;

      const nameSpan = document.createElement("span");
      nameSpan.className = "category-name-text";
      nameSpan.textContent = cat.name;

      const badge = document.createElement("span");
      badge.className = "category-badge";
      badge.textContent = String(countInCategory(cat.id));

      const del = document.createElement("button");
      del.type = "button";
      del.className = "category-remove";
      del.textContent = "×";
      del.setAttribute("aria-label", `Delete category ${cat.name}`);
      del.addEventListener("click", (evt) => removeCategory(cat.id, evt));

      btn.append(nameSpan, badge, del);
      btn.addEventListener("click", () => setSelectedCategory(cat.id));
      li.appendChild(btn);
      categoryListEl.appendChild(li);
    });
  }

  function isMobileSidebar() {
    return window.matchMedia("(max-width: 819px)").matches;
  }

  function isTodoBento() {
    return (
      document.body.classList.contains("todo-bento") ||
      document.body.classList.contains("todo-mobile")
    );
  }

  function isMobileTodoPage() {
    return document.body.classList.contains("todo-mobile");
  }

  function resetViewDayFilter() {
    viewDueDateFilter = isMobileTodoPage() ? todayIso() : null;
  }

  function publishViewDay() {
    document.dispatchEvent(
      new CustomEvent("dailyspace:view-day", {
        detail: { iso: viewDueDateFilter || todayIso() },
      })
    );
  }

  function canUseSidebarDrawer() {
    return isMobileSidebar() || isTodoBento();
  }

  function syncSidebarExpanded(open) {
    const expanded = open ? "true" : "false";
    sidebarTrigger.setAttribute("aria-expanded", expanded);
    const menuBtn = document.getElementById("bento-menu-toggle") || document.getElementById("bento-cat-toggle");
    if (menuBtn) menuBtn.setAttribute("aria-expanded", expanded);
  }

  function openSidebar() {
    if (window.DailySpaceBentoRail) {
      window.DailySpaceBentoRail.setSidebarOpen(true);
      return;
    }
    if (!canUseSidebarDrawer()) return;
    sidebarEl.classList.add("is-open");
    sidebarBackdrop.hidden = false;
    sidebarBackdrop.classList.add("is-visible");
    document.body.classList.add("sidebar-drawer-open");
    syncSidebarExpanded(true);
  }

  function closeSidebar() {
    if (window.DailySpaceBentoRail) {
      window.DailySpaceBentoRail.setSidebarOpen(false);
      return;
    }
    sidebarEl.classList.remove("is-open");
    sidebarBackdrop.hidden = true;
    sidebarBackdrop.classList.remove("is-visible");
    document.body.classList.remove("sidebar-drawer-open");
    syncSidebarExpanded(false);
  }

  function toggleSidebar() {
    if (window.DailySpaceBentoRail) {
      window.DailySpaceBentoRail.toggleSidebar();
      return;
    }
    if (!canUseSidebarDrawer()) return;
    if (sidebarEl.classList.contains("is-open")) closeSidebar();
    else openSidebar();
  }

  sidebarTrigger.addEventListener("click", () => toggleSidebar());
  sidebarBackdrop.addEventListener("click", () => closeSidebar());
  const bentoMenuToggle = document.getElementById("bento-menu-toggle") || document.getElementById("bento-cat-toggle");
  if (bentoMenuToggle && !bentoMenuToggle.dataset.railWired) {
    bentoMenuToggle.addEventListener("click", () => toggleSidebar());
  }

  function closeAddCategoryPanel() {
    addCatPanel.hidden = true;
    toggleAddCatBtn.setAttribute("aria-expanded", "false");
    newCatInput.value = "";
  }

  toggleAddCatBtn.addEventListener("click", () => {
    const open = addCatPanel.hidden;
    if (open) {
      addCatPanel.hidden = false;
      toggleAddCatBtn.setAttribute("aria-expanded", "true");
      newCatInput.focus();
    } else {
      closeAddCategoryPanel();
    }
  });

  function addCategoryNamed(name) {
    if (!refreshLatestTasks()) return;
    const trimmed = name.trim();
    if (!trimmed) return;
    const cat = { id: id(), name: trimmed.slice(0, 48) };
    categories.push(cat);
    selectedCategoryKey = cat.id;
    saveAll();
    renderCategorySidebar();
    render();
    closeAddCategoryPanel();
    closeSidebar();
  }

  saveCatBtn.addEventListener("click", () => {
    addCategoryNamed(newCatInput.value);
  });

  newCatInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      addCategoryNamed(newCatInput.value);
    }
  });

  function todoMatchesSelectedDay(t) {
    if (!viewDueDateFilter) return true;
    if (t.dueDate === viewDueDateFilter || (t.plannedDate && t.plannedDate === viewDueDateFilter)) return true;
    if (
      isMobileTodoPage() &&
      viewDueDateFilter === todayIso() &&
      filter !== "completed" &&
      (!t.dueDate || isOverdue(t.dueDate, t.completed))
    ) {
      return true;
    }
    return false;
  }

  function dueDayFilterApplies() {
    if (taskRange === "week") return false;
    if (!viewDueDateFilter) return false;
    return true;
  }

  function visibleTodosPipeline() {
    let list = todos.filter(todoMatchesCategory);
    if (planningMode === "inbox") return list.filter(task => task.inbox && !task.completed && (planningPriority === "all" || task.priority === planningPriority));
    // The matrix sorts every unfinished, organised task by importance and urgency itself.
    if (planningMode === "matrix") return list.filter(task => !task.inbox && !task.completed);
    if (planningMode === "top") return list.filter(task => !task.completed && task.todayPinDate === todayIso() && (planningPriority === "all" || task.priority === planningPriority)).sort((a,b) => a.todayPinOrder - b.todayPinOrder);
    list = list.filter(task => !task.inbox);
    if (taskRange === "week") {
      const end = new Date(`${todayIso()}T12:00:00`); end.setDate(end.getDate() + 6);
      const last = `${end.getFullYear()}-${String(end.getMonth()+1).padStart(2,"0")}-${String(end.getDate()).padStart(2,"0")}`;
      list = list.filter(todo => [todo.dueDate,todo.plannedDate].some(date => date >= todayIso() && date <= last));
      list.sort((a,b) => `${a.dueDate} ${a.dueTime || "99:99"}`.localeCompare(`${b.dueDate} ${b.dueTime || "99:99"}`));
    }
    if (dueDayFilterApplies()) list = list.filter(todoMatchesSelectedDay);
    if (filter === "today") {
      const today = todayIso();
      list = list.filter((t) => t.dueDate === today || t.plannedDate === today);
      list.sort((a, b) => Number(a.completed) - Number(b.completed));
    } else if (filter === "active") {
      list = list.filter((t) => !t.completed);
    } else if (filter === "completed") {
      list = list.filter((t) => t.completed);
    }
    if (planningPriority !== "all") list = list.filter(task => (task.priority || "normal") === planningPriority);
    const rank = { high: 0, normal: 1, low: 2 };
    return taskRange === "week" ? list : list.sort((a,b) => (rank[a.priority || "normal"] - rank[b.priority || "normal"]));
  }

  function todosInCategoryAndDayScope() {
    if (planningMode !== "tasks") return visibleTodosPipeline();
    if (taskRange === "week") return visibleTodosPipeline();
    let list = todos.filter(task => !task.inbox && todoMatchesCategory(task) && (planningPriority === "all" || (task.priority || "normal") === planningPriority));
    if (dueDayFilterApplies()) list = list.filter(todoMatchesSelectedDay);
    return list;
  }

  function syncDueDayFilterBar() {
    if (!dueDayFilterBar) return;
    if (!dueDayFilterApplies() || isMobileTodoPage()) {
      dueDayFilterBar.hidden = true;
      return;
    }
    dueDayFilterBar.hidden = false;
    if (dueDayFilterLabel) {
      dueDayFilterLabel.textContent = `Tasks due ${formatDueDate(viewDueDateFilter)}`;
    }
  }

  async function apiRequest(path, init) {
    const response = await fetch(path, init);
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "Request failed");
    return payload;
  }

  function mapAssignedTask(task) {
    return {
      id: String(task.id),
      text: String(task.title || "").trim() || "Untitled",
      completed: Boolean(task.completed),
      dueDate: task.dueDate || null,
      categoryId: null,
      boardId: task.boardId, workspaceId: task.workspaceId,
      boardName: task.boardName || "Team board",
      workspaceName: task.workspaceName || "Workspace",
      source: /** @type {const} */ ("assigned"),
    };
  }

  let assignedRequest = 0;
  async function loadAssignedTasks() {
    const ticket = ++assignedRequest, who = viewOwner;
    const current = () => ticket === assignedRequest && who === viewOwner && who === window.DailySpaceView?.owner();
    assignedLoading = true;
    assignedError = "";
    render();
    try {
      const me = await apiRequest("/api/auth/me");
      if (!current()) return;
      if (!me.user || String(me.user.email || me.user.userId || "").toLowerCase() !== String(who).toLowerCase()) {
        assignedTasks = [];
        assignedError = "Sign in to see tasks assigned to you.";
        return;
      }
      const payload = await apiRequest("/api/me/tasks");
      if (!current()) return;
      assignedTasks = (payload.tasks || []).map(mapAssignedTask);
    } catch (error) {
      if (!current()) return;
      assignedTasks = [];
      assignedError = error instanceof Error ? error.message : "Failed to load assigned tasks.";
    } finally {
      if (current()) { assignedLoading = false; render(); }
    }
  }

  function syncSourceChrome() {
    const isAssigned = todoSource !== "personal";
    document.body.classList.toggle("todo-source-assigned", isAssigned);
    if (form) form.hidden = isAssigned;
    if (statusFiltersEl) statusFiltersEl.hidden = isAssigned;
    if (assignedHintEl) assignedHintEl.hidden = todoSource !== "assigned";
    if (dailyLoopEl) dailyLoopEl.hidden = isAssigned;
    if (eveningReviewEl) eveningReviewEl.hidden = isAssigned;
    if (clearBtn && isAssigned) clearBtn.hidden = true;
    if (dueDayFilterBar && isAssigned) dueDayFilterBar.hidden = true;
    sourceBtns.forEach((btn) => {
      const active = btn.dataset.todoSource === todoSource;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });
    const sourceSwitch = document.querySelector(".todo-source-switch");
    if (sourceSwitch && isMobileTodoPage()) {
      sourceSwitch.hidden = true;
    }
  }

  function setTodoSource(next) {
    if (!["personal","assigned","related"].includes(next)) return;
    cancelViewScrollRestore();
    if (todoSource === next) {
      if (next !== "personal") loadAssignedTasks();
      syncTodoHash();
      return;
    }
    todoSource = next;
    syncSourceChrome();
    if (todoSource !== "personal") {
      closeDueDayPage();
      loadAssignedTasks();
      syncTodoHash();
      return;
    }
    render();
    syncTodoHash();
  }

  async function completeAssignedTask(taskId) {
    const target = assignedTasks.find((t) => t.id === taskId);
    if (!target || target.completed) return;
    target.completed = true;
    render();
    try {
      await apiRequest(`/api/tasks/${encodeURIComponent(taskId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ completed: true }),
      });
      assignedTasks = assignedTasks.filter((t) => t.id !== taskId);
      render();
    } catch (error) {
      target.completed = false;
      assignedError = error instanceof Error ? error.message : "Failed to complete task.";
      render();
    }
  }

  /**
   * @param {{ id: string; text: string; completed: boolean; dueDate: string | null; dueTime?: string | null; categoryId: string | null; boardName?: string; workspaceName?: string; source?: string }} todo
   * @param {{ showCategoryPill: boolean; showDueBadge: boolean; showBoardMeta?: boolean; allowDelete?: boolean; allowReorder?: boolean; onToggle?: (id: string) => void }} opts
   */
  function createTodoListItemEl(todo, opts) {
    const onToggle = opts.onToggle || toggle;
    const allowDelete = opts.allowDelete !== false;
    const allowReorder = Boolean(opts.allowReorder);
    const li = document.createElement("li");
    li.className = "todo-item" + (todo.completed ? " completed" : "");
    li.dataset.id = todo.id;
    if (allowReorder) {
      li.draggable = false;
      li.classList.add("is-reorderable");
    }

    if (allowReorder) {
      const handle = document.createElement("button");
      handle.type = "button";
      handle.className = "todo-block-handle";
      handle.setAttribute("aria-label", "Drag to reorder");
      handle.textContent = "⋮⋮";
      handle.addEventListener("pointerdown", () => {
        li.draggable = true;
      });
      handle.addEventListener("pointerup", () => {
        li.draggable = false;
      });
      handle.addEventListener("click", (e) => e.preventDefault());
      // Keyboard reordering: arrow keys move the task one visible row up or down.
      handle.setAttribute("aria-keyshortcuts", "ArrowUp ArrowDown");
      handle.title = "Drag, or use the arrow keys, to reorder";
      handle.addEventListener("keydown", (e) => {
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
        e.preventDefault();
        moveTodoBy(todo.id, e.key === "ArrowUp" ? -1 : 1, { focusHandle: true });
      });
      li.appendChild(handle);
    }

    const check = document.createElement("input");
    check.type = "checkbox";
    check.className = "todo-check";
    check.checked = todo.completed;
    check.setAttribute("aria-label", todo.completed ? "Mark as active" : "Mark as done");
    check.addEventListener("change", () => onToggle(todo.id));

    const main = document.createElement("div");
    main.className = "todo-main";

    const label = document.createElement("span");
    label.className = "todo-label";
    label.textContent = todo.text;
    if (allowDelete && todoSource === "personal" && !isMobileTodoPage()) {
      label.contentEditable = "true";
      label.spellcheck = false;
      label.setAttribute("role", "textbox");
      label.setAttribute("aria-label", "Edit task");
      let draft = todo.text;
      label.addEventListener("focus", () => {
        draft = label.textContent || "";
        li.classList.add("is-editing");
      });
      label.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          label.blur();
        } else if (e.key === "Escape") {
          e.preventDefault();
          label.textContent = draft;
          label.blur();
        }
      });
      label.addEventListener("blur", () => {
        li.classList.remove("is-editing");
        const next = String(label.textContent || "").trim().slice(0, 500);
        if (!next) {
          label.textContent = draft;
          return;
        }
        if (next !== todo.text) renameTodo(todo.id, next);
        else render();
      });
    }

    if (isMobileTodoPage() && todoSource === "personal") {
      main.classList.add("is-task-action");
      main.setAttribute("role", "button");
      main.tabIndex = 0;
      main.setAttribute("aria-label", `${window.DailySpaceI18n?.t("Edit task", "编辑任务") || "Edit task"}: ${todo.text}`);
      const edit = () => window.DailySpaceMobileTodo?.openEdit(todo.id);
      main.addEventListener("click", edit);
      main.addEventListener("keydown", event => {
        if (event.target === main && !event.isComposing && (event.key === "Enter" || event.key === " ")) {
          event.preventDefault(); edit();
        }
      });
    }

    main.appendChild(label);
    if (todo.priority === "high" || todo.todayPinDate === todayIso()) {
      const badge = document.createElement("span"); badge.className = "task-planning-badge"; badge.dataset.i18nIgnore = "";
      badge.textContent = todo.todayPinDate === todayIso() ? (window.DailySpaceI18n?.t("Today Top 3", "今日重点") || "Today Top 3") : (window.DailySpaceI18n?.t("Important", "重要") || "Important");
      main.append(badge);
    }
    if (todo.sourceTripId) {
      const tag = document.createElement("span");
      tag.className = "todo-travel-tag";
      tag.dataset.i18nIgnore = "";
      tag.textContent = "Travel";
      main.appendChild(tag);
    }
    if (todo.notes || todo.subtasks?.length) {
      const detail = document.createElement("span"); detail.className = "task-detail-meta";
      detail.textContent = [todo.notes ? (window.DailySpaceI18n?.t("Note", "备注") || "Note") : "",
        todo.subtasks?.length ? `${todo.subtasks.filter(item => item.completed).length}/${todo.subtasks.length}` : ""].filter(Boolean).join(" · ");
      main.append(detail);
    }


    if (opts.showBoardMeta && (todo.boardName || todo.workspaceName)) {
      const meta = document.createElement("span");
      meta.className = "todo-board-meta";
      meta.textContent = [todo.workspaceName, todo.boardName].filter(Boolean).join(" · ");
      main.appendChild(meta);
    }

    if (opts.showCategoryPill && todo.categoryId && categoryExists(todo.categoryId)) {
      const pill = document.createElement("span");
      pill.className = "todo-category-pill";
      pill.textContent = categoryLabelById(todo.categoryId);
      main.appendChild(pill);
    }

    if (opts.showDueBadge && (!opts.todayDate || todo.dueTime) && (todo.dueDate || todo.dueTime)) {
      const dueEl = document.createElement("span");
      dueEl.className = "todo-due";
      const overdue = todo.dueDate ? isOverdue(todo.dueDate, todo.completed) : false;
      if (overdue) dueEl.classList.add("is-overdue");
      dueEl.dataset.i18nIgnore = "";
      dueEl.title = todo.dueDate ? formatDueDate(todo.dueDate) : "";
      const displayDate = todo.dueDate ? relativeDueLabel(todo.dueDate, todo.completed) : (window.DailySpaceI18n?.t("Due", "截止") || "Due");
      dueEl.textContent = opts.todayDate ? todo.dueTime : todo.dueTime ? `${displayDate} · ${todo.dueTime}` : displayDate;
      main.appendChild(dueEl);
    }

    (todo.tags || []).slice(0, 4).forEach((tagName) => {
      const tag = document.createElement("span");
      tag.className = "todo-tag";
      tag.dataset.i18nIgnore = "";
      tag.textContent = `#${tagName}`;
      main.appendChild(tag);
    });

    if (Array.isArray(todo.attachments) && todo.attachments.length) {
      const files = document.createElement("span");
      files.className = "todo-attachments";
      const count = todo.attachments.length;
      files.innerHTML = '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false"><path d="M10.5 4.5 5.8 9.2a1.4 1.4 0 0 0 2 2l5-5a2.8 2.8 0 0 0-4-4l-5.2 5.2a4.2 4.2 0 0 0 6 6L13 9" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      files.append(document.createTextNode(String(count)));
      const label = window.DailySpaceI18n?.locale?.() === "zh" ? `${count} 个附件` : `${count} attachment${count === 1 ? "" : "s"}`;
      files.setAttribute("aria-label", label);
      files.title = label;
      main.appendChild(files);
    }

    {
      // One compact metadata line on phone and desktop: priority, category, due, travel, notes, tags.
      const metadata = [...main.querySelectorAll(":scope > :is(.task-planning-badge, .todo-category-pill, .todo-due, .todo-travel-tag, .task-detail-meta, .todo-board-meta, .todo-tag, .todo-attachments)")];
      if (metadata.length) {
        const meta = document.createElement("span");
        meta.className = isMobileTodoPage() ? "m-task-meta todo-meta-line" : "todo-meta-line";
        meta.append(...metadata);
        main.appendChild(meta);
      }
    }

    if (todoSource === "personal" && !todo.completed && !document.body.classList.contains("todo-bento")) {
      const repeat = document.createElement("select");
      repeat.className = "todo-repeat";
      repeat.setAttribute("aria-label", "Repeat");
      [
        ["", "Once"],
        ["daily", "Daily"],
        ["weekdays", "Weekdays"],
        ["weekly", "Weekly"],
        ["monthly", "Monthly"],
        ["yearly", "Yearly"],
      ].forEach(([value, label]) => {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = label;
        repeat.appendChild(option);
      });
      repeat.value = todo.repeat || "";
      repeat.addEventListener("change", (event) => {
        event.stopPropagation();
        setTodoRepeat(todo.id, repeat.value);
      });
      repeat.addEventListener("click", (event) => event.stopPropagation());
      main.appendChild(repeat);
    } else if (todo.repeat) {
      const label = window.DailySpaceTaskFields.describeRepeat(todo);
      if (label) {
        const badge = document.createElement("span");
        badge.className = "todo-repeat-badge";
        badge.dataset.i18nIgnore = "";
        badge.textContent = window.DailySpaceI18n?.t(label.en, label.zh) || label.en;
        // Sits on the compact metadata line with the due date and category.
        (main.querySelector(".todo-meta-line") || main).appendChild(badge);
      }
    }

    const checkTarget = document.createElement("label");
    checkTarget.className = "todo-check-target";
    checkTarget.appendChild(check);
    li.append(checkTarget, main);

    if (allowDelete && todoSource === "personal" && !isMobileTodoPage()) {
      const details = document.createElement("button"); details.type = "button"; details.className = "task-details-open";
      details.textContent = "···"; details.setAttribute("aria-label", window.DailySpaceI18n?.t("Task details", "任务详情") || "Task details");
      details.addEventListener("click", () => window.DailySpaceTaskDetails?.open(todo.id)); li.append(details);
    }
    if (allowDelete) {
      const del = document.createElement("button");
      del.type = "button";
      del.className = "todo-delete";
      del.setAttribute("aria-label", "Delete task");
      del.textContent = "×";
      del.addEventListener("click", () => remove(todo.id));
      li.appendChild(del);
    }

    if (allowReorder) {
      li.addEventListener("dragstart", (e) => {
        li.classList.add("is-dragging");
        e.dataTransfer?.setData("text/plain", todo.id);
        if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
      });
      li.addEventListener("dragend", () => {
        li.classList.remove("is-dragging");
        li.draggable = false;
        listEl.querySelectorAll(".todo-item.is-drop-target").forEach((el) => {
          el.classList.remove("is-drop-target");
        });
      });
      li.addEventListener("dragover", (e) => {
        e.preventDefault();
        li.classList.add("is-drop-target");
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
      });
      li.addEventListener("dragleave", () => {
        li.classList.remove("is-drop-target");
      });
      li.addEventListener("drop", (e) => {
        e.preventDefault();
        li.classList.remove("is-drop-target");
        const dragId = e.dataTransfer?.getData("text/plain") || "";
        if (dragId) reorderTodo(dragId, todo.id);
      });
    }

    return li;
  }

  function openDueDayPage(iso) {
    dueDayPageDate = iso;
    dueDayPageRoot.hidden = false;
    document.body.classList.add("due-day-page-open");
    render();
    queueMicrotask(() => dueDayPageCloseBtn.focus());
  }

  function closeDueDayPage() {
    dueDayPageDate = null;
    dueDayPageRoot.hidden = true;
    document.body.classList.remove("due-day-page-open");
    render();
  }

  function renderDueDayPage() {
    if (!dueDayPageDate) return;
    dueDayPageTitle.textContent = `Tasks due ${formatDueDate(dueDayPageDate)}`;
    const list = todos.filter((t) => t.dueDate === dueDayPageDate);
    renderTodoRows(dueDayPageList, list, todo => ({
      showCategoryPill: !!(todo.categoryId && categoryExists(todo.categoryId)),
      showDueBadge: false,
    }));
    const empty = list.length === 0;
    dueDayPageEmpty.hidden = !empty;
    dueDayPageList.hidden = empty;
    dueDayPageEmpty.textContent = `No tasks due on ${formatDueDate(dueDayPageDate)}.`;
    dueDayPageSub.textContent = empty ? "" : `${list.length} ${list.length === 1 ? "task" : "tasks"}`;
  }

  const relatedList = document.createElement("ul");
  relatedList.className = "related-task-list"; relatedList.hidden = true;
  listEl.after(relatedList);
  function renderRelated() {
    const t = (en,zh) => window.DailySpaceI18n?.t(en,zh) || en;
    listEl.hidden = true; if (matrixEl) matrixEl.hidden = true;
    clearBtn.hidden = true;
    const personal = todos.filter(task => !task.completed && !task.inbox);
    const rows = [...personal,...assignedTasks.filter(task => !task.completed)].sort((a,b) =>
      (a.plannedDate || a.dueDate || '9999').localeCompare(b.plannedDate || b.dueDate || '9999') || a.text.localeCompare(b.text));
    relatedList.replaceChildren(...rows.map(task => {
      const row = document.createElement('li'), link = document.createElement('a'), meta = document.createElement('small');
      const team = task.source === 'assigned';
      link.textContent = task.text;
      link.href = team ? 'planner.html?' + new URLSearchParams({teamBoard:task.boardId,workspace:task.workspaceId,card:task.id})
        : location.pathname + '?focus=todo&id=' + encodeURIComponent(task.id);
      meta.textContent = [task.plannedDate || task.dueDate || t('Unscheduled','未定日期'),team ? task.boardName : t('Personal','个人')].join(' · ');
      row.append(link,meta); return row;
    }));
    const todayCount = rows.filter(task => task.plannedDate === todayIso() || task.dueDate === todayIso()).length;
    countEl.textContent = t(todayCount + ' today', '今天 ' + todayCount + ' 项') + ' · ' + t(rows.length + ' open', rows.length + ' 项未完成');
    emptyEl.textContent = assignedLoading ? t('Loading assignments…','正在读取团队任务…') : assignedError || (rows.length ? '' : t('No open tasks','暂无未完成任务'));
    emptyEl.classList.toggle('is-visible',Boolean(emptyEl.textContent));
  }

  function renderAssigned() {
    syncDueDayFilterBar();
    clearBtn.hidden = true;

    if (assignedLoading) {
      renderTodoRows(listEl, [], () => ({}));
      countEl.textContent = "Loading…";
      emptyEl.classList.add("is-visible");
      emptyEl.textContent = "Loading assigned tasks…";
      return;
    }

    if (assignedError) {
      renderTodoRows(listEl, [], () => ({}));
      countEl.textContent = "Assigned";
      emptyEl.classList.add("is-visible");
      emptyEl.textContent = assignedError;
      return;
    }

    const visible = assignedTasks.filter((t) => !t.completed);
    renderTodoRows(listEl, visible, todo => ({
      showCategoryPill: false,
      showDueBadge: !!todo.dueDate,
      showBoardMeta: true,
      allowDelete: false,
      onToggle: completeAssignedTask,
    }));

    const left = visible.length;
    countEl.textContent =
      left === 0 ? "All caught up" : `${left} ${left === 1 ? "task" : "tasks"} left`;

    const showEmpty = left === 0;
    emptyEl.classList.toggle("is-visible", showEmpty);
    if (showEmpty) {
      emptyEl.textContent =
        "No open assignments. Assign cards to yourself in Planner → Team boards.";
    }
  }

  function readTodayReminders() {
    const today = todayIso();
    try {
      const raw = localStorage.getItem(STORAGE_CALENDAR);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.reminders)) return [];
      return parsed.reminders
        .filter(
          (r) =>
            r &&
            typeof r === "object" &&
            typeof r.date === "string" &&
            r.date === today &&
            typeof r.text === "string" &&
            r.text.trim()
        )
        .map((r) => ({
          id: String(r.id || `${r.date}-${r.text}`),
          text: String(r.text).trim().slice(0, 200),
          startTime: typeof r.startTime === "string" ? r.startTime : null,
          endTime: typeof r.endTime === "string" ? r.endTime : null,
        }))
        .sort((a, b) =>
          (a.startTime || a.endTime || "99:99").localeCompare(b.startTime || b.endTime || "99:99")
        );
    } catch (_) {
      return [];
    }
  }

  function formatReminderTime(reminder) {
    if (reminder.startTime && reminder.endTime) return `${reminder.startTime}–${reminder.endTime}`;
    if (reminder.startTime) return reminder.startTime;
    if (reminder.endTime) return reminder.endTime;
    return "";
  }

  function syncTodoHash() {
    if (document.body.classList.contains("conversation-home")) return;
    // A temporary surface owns its own history entry. Changing that entry's
    // fragment would turn closing it into a second navigation action.
    const sheet = history.state?.workspaceSheet;
    if (sheet?.transient && sheet.owner === window.DailySpaceView?.owner()) { pendingTodoLocationSync = true; return; }
    pendingTodoLocationSync = false;
    let hash = "";
    if (todoSource !== "personal") hash = "#" + todoSource;
    else if (filter === "today" || (isMobileTodoPage() && filter !== "completed")) hash = "#today";
    const next = `${window.location.pathname}${window.location.search}${hash}`;
    const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (current !== next) {
      window.history.replaceState(window.history.state || {}, "", next);
    }
  }

  function focusTodayList(opts) {
    cancelViewScrollRestore();
    taskRange = "day";
    resetViewDayFilter();
    const seed = opts && typeof opts.seed === "string" ? opts.seed.trim() : "";
    if (todoSource !== "personal") setTodoSource("personal");
    if (isMobileTodoPage()) {
      resetViewDayFilter();
      setFilter("active");
      publishViewDay();
      if (deadlineInput) {
        deadlineInput.value = todayIso();
        refreshDeadlineChrome();
      }
    } else {
      setFilter("today");
    }
    if (opts && opts.focus === false) return;
    queueMicrotask(() => {
      const mobile = isMobileTodoPage();
      const agentPage = document.body.classList.contains("todo-agent-page") && !mobile;
      const target = mobile
        ? listEl || input
        : agentPage
          ? document.getElementById("todo-agent-host") || dailyLoopEl || statusFiltersEl || listEl
          : dailyLoopEl || statusFiltersEl || listEl;
      if (target && typeof target.scrollIntoView === "function") {
        target.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
      if (!mobile && window.DailySpaceAgentUi && typeof window.DailySpaceAgentUi.focusComposer === "function") {
        window.DailySpaceAgentUi.focusComposer(seed);
        return;
      }
      if (input && todoSource === "personal") {
        if (seed) input.value = seed;
        if (!mobile || seed) input.focus();
      }
    });
  }

  function openOverdueFocus() {
    if (todoSource !== "personal") setTodoSource("personal");
    setFilter("active");
    queueMicrotask(() => {
      if (dailyLoopEl && typeof dailyLoopEl.scrollIntoView === "function") {
        dailyLoopEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    });
  }

  function renderDailyLoop() {
    if (!dailyLoopEl) return;
    if (todoSource !== "personal") {
      dailyLoopEl.hidden = true;
      return;
    }
    dailyLoopEl.hidden = false;

    const today = todayIso();
    const dueToday = todos.filter((t) => t.dueDate === today);
    const dueTodayOpen = dueToday
      .filter((t) => !t.completed)
      .sort((a, b) => (a.dueTime || "99:99").localeCompare(b.dueTime || "99:99"));
    const dueTodayDone = dueToday.filter((t) => t.completed).length;
    const overdueOpen = todos.filter((t) => isOverdue(t.dueDate, t.completed));
    const assignedDueToday = assignedTasks.filter(
      (t) => !t.completed && t.dueDate === today
    );

    if (dailyLoopProgress) {
      dailyLoopProgress.textContent = `Done today ${dueTodayDone} / ${dueToday.length}`;
    }
    if (dailyLoopProgressFill) {
      const pct = dueToday.length ? Math.round((dueTodayDone / dueToday.length) * 100) : 0;
      dailyLoopProgressFill.style.width = `${pct}%`;
    }

    if (dailyLoopDueCount) dailyLoopDueCount.textContent = String(dueTodayOpen.length);
    if (dailyLoopOverdueCount) dailyLoopOverdueCount.textContent = String(overdueOpen.length);
    if (dailyLoopAssignedCount) dailyLoopAssignedCount.textContent = String(assignedDueToday.length);

    if (dailyLoopPillDue) {
      dailyLoopPillDue.classList.toggle("is-empty", dueTodayOpen.length === 0);
      dailyLoopPillDue.classList.toggle("is-active", filter === "today");
    }
    if (dailyLoopPillOverdue) {
      dailyLoopPillOverdue.classList.toggle("is-empty", overdueOpen.length === 0);
      dailyLoopPillOverdue.classList.toggle("has-alert", overdueOpen.length > 0);
    }
    if (dailyLoopPillAssigned) {
      dailyLoopPillAssigned.classList.toggle("is-empty", assignedDueToday.length === 0);
    }

    if (dailyLoopList) {
      dailyLoopList.innerHTML = "";
      dueTodayOpen.slice(0, DAILY_LOOP_LIST_LIMIT).forEach((todo) => {
        dailyLoopList.appendChild(
          createTodoListItemEl(todo, {
            showCategoryPill: !!(todo.categoryId && categoryExists(todo.categoryId)),
            showDueBadge: Boolean(todo.dueTime),
          })
        );
      });
    }

    const showEmpty = dueTodayOpen.length === 0;
    if (dailyLoopEmpty) {
      dailyLoopEmpty.hidden = !showEmpty;
      if (overdueOpen.length > 0) {
        dailyLoopEmpty.textContent =
          overdueOpen.length === 1 ? "1 overdue" : `${overdueOpen.length} overdue`;
      } else if (dueToday.length > 0) {
        dailyLoopEmpty.textContent = "All caught up.";
      } else {
        dailyLoopEmpty.textContent = "Nothing due today — type a task below.";
      }
    }
    if (dailyLoopList) dailyLoopList.hidden = showEmpty;

    if (dailyLoopList && dueTodayOpen.length > DAILY_LOOP_LIST_LIMIT) {
      const more = document.createElement("button");
      more.type = "button";
      more.className = "daily-loop-more";
      more.textContent = `+${dueTodayOpen.length - DAILY_LOOP_LIST_LIMIT} more in Today`;
      more.addEventListener("click", () => focusTodayList());
      dailyLoopList.appendChild(more);
      dailyLoopList.hidden = false;
    }

    const reminders = readTodayReminders();
    if (dailyLoopReminders && dailyLoopRemindersList) {
      dailyLoopRemindersList.innerHTML = "";
      if (reminders.length === 0) {
        dailyLoopReminders.hidden = true;
      } else {
        dailyLoopReminders.hidden = false;
        reminders.slice(0, DAILY_LOOP_REMINDER_LIMIT).forEach((reminder) => {
          const li = document.createElement("li");
          li.className = "daily-loop-reminder-item";
          const time = formatReminderTime(reminder);
          li.textContent = time ? `${time} · ${reminder.text}` : reminder.text;
          dailyLoopRemindersList.appendChild(li);
        });
        if (reminders.length > DAILY_LOOP_REMINDER_LIMIT) {
          const more = document.createElement("li");
          more.className = "daily-loop-reminder-item is-more";
          more.textContent = `+${reminders.length - DAILY_LOOP_REMINDER_LIMIT} more`;
          dailyLoopRemindersList.appendChild(more);
        }
      }
    }

    const tripsToday =
      window.DailySpaceLoop && typeof window.DailySpaceLoop.readTodayTrips === "function"
        ? window.DailySpaceLoop.readTodayTrips()
        : [];
    if (dailyLoopTravel && dailyLoopTravelList) {
      dailyLoopTravelList.innerHTML = "";
      if (!tripsToday.length) {
        dailyLoopTravel.hidden = true;
      } else {
        dailyLoopTravel.hidden = false;
        tripsToday.slice(0, 3).forEach((trip) => {
          const li = document.createElement("li");
          li.className = "daily-loop-reminder-item";
          li.textContent = trip.destination ? `${trip.name} · ${trip.destination}` : trip.name;
          dailyLoopTravelList.appendChild(li);
        });
      }
    }

    renderEveningReview({
      dueTodayDone,
      dueTodayTotal: dueToday.length,
      dueTodayOpen: dueTodayOpen.length,
      overdueOpen: overdueOpen.length,
      remindersCount: reminders.length,
      tripsToday,
    });
  }

  function eveningClosedToday() {
    try {
      return localStorage.getItem(EVENING_CLOSED_KEY) === todayIso();
    } catch (_) {
      return false;
    }
  }

  function markEveningClosed() {
    try {
      localStorage.setItem(EVENING_CLOSED_KEY, todayIso());
    } catch (_) {
      /* ignore */
    }
    renderDailyLoop();
  }

  function renderEveningReview(stats) {
    if (!eveningReviewEl) return;
    if (isMobileTodoPage() || todoSource === "assigned") {
      eveningReviewEl.hidden = true;
      return;
    }
    const evening =
      window.DailySpaceLoop && typeof window.DailySpaceLoop.isEveningHour === "function"
        ? window.DailySpaceLoop.isEveningHour()
        : new Date().getHours() >= 17;
    // Keep daytime first viewport calm — review only appears in the evening.
    if (!evening) {
      eveningReviewEl.hidden = true;
      eveningReviewEl.classList.add("is-quiet");
      return;
    }
    eveningReviewEl.hidden = false;
    eveningReviewEl.classList.remove("is-quiet");

    const desktopOverview = desktopReviewWidth.matches && !document.body.classList.contains("has-mobile-dock");
    const remaining = stats.dueTodayOpen + stats.overdueOpen;
    const cleared = stats.dueTodayTotal > 0 && remaining === 0;
    const closed = eveningClosedToday();
    const agentPage = document.body.classList.contains("todo-agent-page");
    eveningReviewEl.classList.toggle("is-closed", closed);

    if (eveningReviewTitle) {
      if (closed) eveningReviewTitle.textContent = "Day closed.";
      else if (cleared) eveningReviewTitle.textContent = "Today looks clear.";
      else eveningReviewTitle.textContent = "How did today go?";
    }
    if (eveningReviewSummary) {
      if (closed) {
        eveningReviewSummary.textContent = "Nice work — see you tomorrow. Open the agent anytime if something comes up.";
      } else if (cleared) {
        eveningReviewSummary.textContent = "Due today is done and nothing is overdue. Mark the day closed when you’re ready.";
      } else if (remaining > 0 && desktopOverview) {
        eveningReviewSummary.textContent = "Choose what to finish tonight and what to leave for tomorrow.";
      } else if (remaining > 0) {
        const bits = [];
        if (stats.dueTodayOpen > 0) bits.push(`${stats.dueTodayOpen} due left`);
        if (stats.overdueOpen > 0) bits.push(`${stats.overdueOpen} overdue`);
        if (stats.remindersCount > 0) bits.push(`${stats.remindersCount} reminders`);
        eveningReviewSummary.textContent = `${bits.join(" · ")}. Ask the agent to finish, or clear what you can.`;
      } else {
        eveningReviewSummary.textContent =
          "No due-today tasks yet — type one above, ask the agent, or mark the day closed.";
      }
    }

    if (eveningReviewStats) {
      eveningReviewStats.innerHTML = "";
      const chips = desktopOverview ? [] : [
        { label: "Due left", value: stats.dueTodayOpen },
        { label: "Overdue", value: stats.overdueOpen },
        { label: "Done today", value: Math.max(0, stats.dueTodayTotal - stats.dueTodayOpen) },
      ];
      if (!desktopOverview || stats.remindersCount > 0) chips.push({ label: "Reminders", value: stats.remindersCount });
      chips.forEach((chip) => {
        const li = document.createElement("li");
        li.className = "evening-review-stat";
        li.innerHTML = `<span class="evening-review-stat-value">${chip.value}</span><span class="evening-review-stat-label">${chip.label}</span>`;
        eveningReviewStats.appendChild(li);
      });
      eveningReviewStats.hidden = closed || chips.length === 0;
    }

    if (eveningReviewMail) {
      const mail =
        window.DailySpaceLoop && typeof window.DailySpaceLoop.readCachedMailDigest === "function"
          ? window.DailySpaceLoop.readCachedMailDigest()
          : null;
      if (!closed && mail && mail.digest) {
        eveningReviewMail.hidden = false;
        eveningReviewMail.textContent = `Mail · ${mail.digest}`;
      } else {
        eveningReviewMail.hidden = true;
        eveningReviewMail.textContent = "";
      }
      if (
        !closed &&
        evening &&
        window.DailySpaceLoop &&
        typeof window.DailySpaceLoop.refreshMailDigestCache === "function" &&
        !eveningReviewMail.dataset.mailRefreshStarted
      ) {
        eveningReviewMail.dataset.mailRefreshStarted = "1";
        window.DailySpaceLoop.refreshMailDigestCache().then((next) => {
          if (!next || !next.digest || eveningClosedToday()) return;
          eveningReviewMail.hidden = false;
          eveningReviewMail.textContent = `Mail · ${next.digest}`;
        });
      }
    }

    if (eveningReviewTally) {
      const spend =
        !desktopOverview && window.DailySpaceLoop && typeof window.DailySpaceLoop.readTodaySpend === "function"
          ? window.DailySpaceLoop.readTodaySpend()
          : null;
      if (!closed && spend && spend.count > 0) {
        const symbol = spend.currency || "¥";
        const amount = Number(spend.amount);
        const formatted = Number.isFinite(amount)
          ? amount.toLocaleString(undefined, { maximumFractionDigits: 2 })
          : "0";
        eveningReviewTally.hidden = false;
        eveningReviewTally.textContent = `Tally · ${symbol}${formatted} today`;
      } else {
        eveningReviewTally.hidden = true;
        eveningReviewTally.textContent = "";
      }
    }

    if (eveningReviewTravel) {
      const trips = Array.isArray(stats.tripsToday) ? stats.tripsToday : [];
      if (!closed && trips.length) {
        eveningReviewTravel.hidden = false;
        eveningReviewTravel.textContent =
          trips.length === 1
            ? `Travel · ${trips[0].name} is on today.`
            : `Travel · ${trips.length} trips overlap today.`;
      } else {
        eveningReviewTravel.hidden = true;
        eveningReviewTravel.textContent = "";
      }
    }

    if (eveningReviewFocusBtn) {
      if (closed) {
        eveningReviewFocusBtn.hidden = true;
      } else if (remaining > 0) {
        eveningReviewFocusBtn.hidden = false;
        eveningReviewFocusBtn.textContent = agentPage ? "Ask agent to finish" : "Focus remaining";
      } else if (!cleared) {
        eveningReviewFocusBtn.hidden = false;
        eveningReviewFocusBtn.textContent = agentPage ? "Ask agent" : "Add a task for today";
      } else {
        eveningReviewFocusBtn.hidden = true;
      }
    }

    if (eveningReviewCloseBtn) {
      eveningReviewCloseBtn.hidden = closed || remaining > 0;
      eveningReviewCloseBtn.disabled = false;
      eveningReviewCloseBtn.textContent = "Mark day closed";
    }

    if (eveningReviewCalLink instanceof HTMLElement) {
      eveningReviewCalLink.hidden = closed || stats.remindersCount <= 0;
    }

    if (eveningReviewAlertsBtn && window.DailySpaceLoop) {
      const perm = window.DailySpaceLoop.notificationPermission();
      if (closed || perm === "unsupported") {
        eveningReviewAlertsBtn.hidden = true;
      } else if (perm === "granted") {
        eveningReviewAlertsBtn.hidden = false;
        eveningReviewAlertsBtn.textContent = "Reminder alerts on";
        eveningReviewAlertsBtn.disabled = true;
      } else if (perm === "denied") {
        eveningReviewAlertsBtn.hidden = false;
        eveningReviewAlertsBtn.textContent = "Alerts blocked in browser";
        eveningReviewAlertsBtn.disabled = true;
      } else {
        eveningReviewAlertsBtn.hidden = false;
        eveningReviewAlertsBtn.textContent = "Enable reminder alerts";
        eveningReviewAlertsBtn.disabled = false;
      }
    }
  }

  async function refreshAssignedForLoop() {
    if (todoSource !== "personal") return;
    const who = viewOwner, ticket = ++assignedRequest;
    try {
      const me = await apiRequest("/api/auth/me");
      if (who !== viewOwner || ticket !== assignedRequest) return;
      if (!me.user || String(me.user.email || me.user.userId || "").toLowerCase() !== String(who).toLowerCase()) {
        assignedTasks = [];
        return;
      }
      const payload = await apiRequest("/api/me/tasks");
      if (who !== viewOwner || ticket !== assignedRequest) return;
      assignedTasks = (payload.tasks || []).map(mapAssignedTask);
    } catch (_) {
      /* keep existing assignedTasks for hub counts */
    } finally {
      if (todoSource === "personal") renderDailyLoop();
    }
  }

  /** Eisenhower matrix: important = marked important or in today's Top 3; urgent = overdue or due by tomorrow. */
  const MATRIX_QUADRANTS = [
    { key: "do", en: "Do now", zh: "马上做", hintEn: "Important · urgent", hintZh: "重要 · 紧急" },
    { key: "plan", en: "Schedule", zh: "计划做", hintEn: "Important · not urgent", hintZh: "重要 · 不紧急" },
    { key: "soon", en: "Handle soon", zh: "尽快处理", hintEn: "Urgent · less important", hintZh: "紧急 · 不重要" },
    { key: "later", en: "Later", zh: "以后再说", hintEn: "Neither", hintZh: "不重要 · 不紧急" },
  ];
  function matrixQuadrant(task) {
    const tomorrow = new Date(`${todayIso()}T12:00:00`); tomorrow.setDate(tomorrow.getDate() + 1);
    const soon = `${tomorrow.getFullYear()}-${padIsoPart(tomorrow.getMonth() + 1)}-${padIsoPart(tomorrow.getDate())}`;
    const urgent = Boolean(task.dueDate) && task.dueDate <= soon;
    const important = task.priority === "high" || task.todayPinDate === todayIso();
    return important ? (urgent ? "do" : "plan") : (urgent ? "soon" : "later");
  }
  let matrixEl = null;
  function ensureMatrix() {
    if (matrixEl) return matrixEl;
    matrixEl = document.createElement("section");
    matrixEl.className = "todo-matrix"; matrixEl.hidden = true; matrixEl.dataset.i18nIgnore = "";
    for (const quadrant of MATRIX_QUADRANTS) {
      const section = document.createElement("section");
      section.className = "todo-matrix-quadrant"; section.dataset.quadrant = quadrant.key;
      const head = document.createElement("header"); head.className = "todo-matrix-head";
      const title = document.createElement("h3"); const hint = document.createElement("span"); hint.className = "todo-matrix-hint";
      const count = document.createElement("span"); count.className = "todo-matrix-count";
      head.append(title, hint, count);
      const list = document.createElement("ul"); list.className = "todo-list todo-matrix-list";
      const empty = document.createElement("p"); empty.className = "todo-matrix-empty";
      section.setAttribute("aria-labelledby", `todo-matrix-${quadrant.key}`); title.id = `todo-matrix-${quadrant.key}`;
      section.append(head, list, empty); matrixEl.append(section);
    }
    listEl.after(matrixEl);
    return matrixEl;
  }
  function renderMatrix(rows, completedId, removedId) {
    const root = ensureMatrix(), tr = (en, zh) => window.DailySpaceI18n?.t(en, zh) || en;
    root.hidden = false; listEl.hidden = true;
    root.setAttribute("aria-label", tr("Priority matrix", "四象限"));
    for (const quadrant of MATRIX_QUADRANTS) {
      const section = root.querySelector(`[data-quadrant="${quadrant.key}"]`);
      const items = rows.filter(task => matrixQuadrant(task) === quadrant.key)
        .sort((a, b) => `${a.dueDate || "9999"} ${a.dueTime || "99:99"}`.localeCompare(`${b.dueDate || "9999"} ${b.dueTime || "99:99"}`));
      section.querySelector("h3").textContent = tr(quadrant.en, quadrant.zh);
      section.querySelector(".todo-matrix-hint").textContent = tr(quadrant.hintEn, quadrant.hintZh);
      section.querySelector(".todo-matrix-count").textContent = String(items.length);
      const empty = section.querySelector(".todo-matrix-empty");
      empty.hidden = items.length > 0; empty.textContent = tr("Nothing here", "这里没有任务");
      renderTodoRows(section.querySelector("ul"), items, todo => ({
        showCategoryPill: !!todo.categoryId && categoryExists(todo.categoryId),
        showDueBadge: !!todo.dueDate,
        allowReorder: false,
        // Phone rows delete by swipe in the list; the matrix keeps them uncluttered.
        allowDelete: !isMobileTodoPage(),
      }), completedId, removedId);
    }
  }

  function renderTodoRows(target, rows, options, completedId, removedId, appendBatch = false) {
    window.DailySpaceTaskList.render(target, rows, {
      appendBatch,
      signature: todo => JSON.stringify({
        todo, options: options(todo), source: todoSource, locale: uiLocale(), day: todayIso(), planningMode,
        category: categoryLabelById(todo.categoryId),
      }),
      create: todo => createTodoListItemEl(todo, options(todo)),
      completedId,
      removedId,
      fallbackFocus: isMobileTodoPage() ? document.getElementById("m-add-task") : input,
    });
  }

  // Only split the initial, top-of-list personal phone view. A new render
  // supersedes the entire queue. Never defer deep links or scroll restoration.
  let batchFrame = 0, bootBatch = false, resumeBatch = false;
  function cancelBatch() {
    if (batchFrame > 0) cancelAnimationFrame(batchFrame);
    batchFrame = 0;
  }
  function renderPersonalRows(rows, options, completedId, removedId) {
    // The covered dashboard has a header and 60px+ rows. Leave several
    // extra rows ready for an immediate scroll, even on taller phones.
    const first = !bootBatch ? 0 : window.DayflyArrival
      ? Math.max(12, Math.ceil(innerHeight / 60))
      : Math.max(12, Math.ceil(innerHeight / 44) + 1);
    if (!bootBatch || planningMode !== "tasks" || rows.length <= first || !planningReady()) {
      renderTodoRows(listEl, rows, options, completedId, removedId);
      return;
    }
    renderTodoRows(listEl, rows.slice(0, first), options);
    const owner = viewOwner;
    let offset = first;
    function append() {
      batchFrame = 0;
      if (owner !== viewOwner || !listEl.isConnected) return;
      if (!planningReady()) { resumeBatch = true; return; }
      if (document.querySelector(".phone-swipe-window") || document.documentElement.dataset.pageSwiping) {
        batchFrame = requestAnimationFrame(append);
        return;
      }
      const deadline = performance.now() + 4;
      const end = Math.min(offset + 12, rows.length);
      do {
        renderTodoRows(listEl, rows.slice(offset, offset + 3), options, null, null, true);
        offset += 3;
      } while (offset < end && performance.now() < deadline);
      if (offset < rows.length) batchFrame = requestAnimationFrame(append);
    }
    // A cached parser can yield frames before the rest of the page has booted.
    const start = () => {
      if (batchFrame !== -1) return;
      batchFrame = requestAnimationFrame(() => { batchFrame = requestAnimationFrame(append); });
    };
    batchFrame = -1;
    if (document.readyState === "loading") window.addEventListener("DOMContentLoaded", start, {once:true});
    else start();
  }
  function flushBatch() {
    if ((batchFrame || resumeBatch) && planningReady()) render();
  }
  // Selection and keyboard actions must see the complete list, even on the
  // first frame. Keep normal scrolling and touch drags free of synchronous work.
  if (isMobileTodoPage()) {
    document.addEventListener("click", event => {
      if (event.target.closest?.("#task-select-mode")) flushBatch();
    }, true);
    document.addEventListener("keydown", flushBatch, true);
    window.addEventListener("pageshow", event => { if (event.persisted) flushBatch(); });
    window.addEventListener("daily-space-user-sync-updated", () => {
      if (resumeBatch) flushBatch();
    });
  }

  function render({ completedId, removedId } = {}) {
    cancelBatch();
    resumeBatch = false;
    rememberTodoView();
    filterBtns.forEach((btn) => {
      const isActive = btn.dataset.filter === filter;
      btn.classList.toggle("is-active", isActive);
      btn.setAttribute("aria-selected", isActive ? "true" : "false");
    });
    syncSourceChrome();
    relatedList.hidden = todoSource !== "related";
    if (relatedList.hidden) relatedList.replaceChildren();
    if (todoSource !== "personal") {
      if (todoSource === "related") renderRelated(); else { listEl.hidden = false; renderAssigned(); }
      renderDailyLoop();
      window.dispatchEvent(new CustomEvent("daily-space-todo-view-updated"));
      return;
    }

    const visible = visibleTodosPipeline();
    syncDueDayFilterBar();
    if (planningMode === "matrix") renderMatrix(visible, completedId, removedId);
    else {
      if (matrixEl) matrixEl.hidden = true;
      listEl.hidden = false;
      renderPersonalRows(visible, todo => ({
        showCategoryPill: selectedCategoryKey === "__all__" && !!todo.categoryId && categoryExists(todo.categoryId),
        showDueBadge: !!todo.dueDate,
        todayDate: planningMode === "tasks" && taskRange === "day" && todo.dueDate === todayIso() && (filter === "today" || viewDueDateFilter === todayIso()),
        allowReorder: todoSource === "personal",
      }), completedId, removedId);
    }

    const inScopeBase = todosInCategoryAndDayScope();
    const inScope =
      filter === "today"
        ? inScopeBase.filter((t) => t.dueDate === todayIso())
        : inScopeBase;
    const activeCountScoped = inScope.filter((t) => !t.completed).length;
    countEl.textContent =
      activeCountScoped === 0
        ? "All caught up"
        : `${activeCountScoped} ${activeCountScoped === 1 ? "task" : "tasks"} left`;

    const hasCompletedScoped = inScope.some((t) => t.completed);
    clearBtn.hidden = !hasCompletedScoped;

    // With zero tasks the Daily Loop strip above already explains how to add the
    // first one, so don't repeat the same guidance under the list.
    const loopCoversEmpty =
      document.body.classList.contains("todo-agent-page") &&
      !isMobileTodoPage() &&
      todos.length === 0;
    const showEmpty = visible.length === 0 && !loopCoversEmpty;
    emptyEl.classList.toggle("is-visible", showEmpty);
    if (showEmpty) {
      if (planningMode !== "tasks") {
        emptyEl.textContent = planningMode === "matrix" ? (window.DailySpaceI18n?.t("No unfinished tasks. Mark tasks important or give them dates to sort them here.", "没有未完成的任务。把任务标为重要或设置日期，就会出现在这里。") || "No unfinished tasks.") : planningMode === "inbox" ? (window.DailySpaceI18n?.t("Your inbox is clear. Capture an idea or link above.", "收集箱已清空，可在上方记录想法或链接。") || "Your inbox is clear.") : (window.DailySpaceI18n?.t("Choose up to three priorities from task details.", "在任务详情中选出今天最重要的三件事。") || "Choose up to three priorities from task details.");
      } else
      if (viewDueDateFilter && (isMobileTodoPage() || selectedCategoryKey !== "__all__")) {
        if (filter === "completed") {
          emptyEl.textContent = "No completed tasks.";
        } else {
          const onDay = todos.filter((t) => todoMatchesCategory(t) && t.dueDate === viewDueDateFilter);
          emptyEl.textContent =
            onDay.length === 0
              ? `No tasks due on ${formatDueDate(viewDueDateFilter)}.`
              : `No tasks match this view for ${formatDueDate(viewDueDateFilter)}.`;
        }
      } else {
        const scopedTodos = todos.filter(todoMatchesCategory);
        if (scopedTodos.length === 0 && selectedCategoryKey !== "__all__") {
          emptyEl.textContent = categories.find((c) => c.id === selectedCategoryKey)
            ? `No tasks in "${categoryLabelById(selectedCategoryKey)}" yet.`
            : "Nothing in this category.";
        } else if (todos.length === 0) {
          emptyEl.textContent = "Type a task above, or ask the agent — works even offline.";
        } else if (filter === "today") {
          const overdueOpen = todos.filter((t) => isOverdue(t.dueDate, t.completed));
          emptyEl.textContent =
            overdueOpen.length > 0
              ? `${overdueOpen.length} overdue still open.`
              : "Nothing due today.";
        } else if (filter === "active") {
          emptyEl.textContent = "Nothing active.";
        } else if (filter === "completed") {
          emptyEl.textContent = "No completed tasks.";
        } else {
          emptyEl.textContent = "Nothing to show.";
        }
      }
    }

    if (dueDayPageDate) renderDueDayPage();
    renderDailyLoop();
    window.dispatchEvent(new CustomEvent("daily-space-todo-view-updated"));
  }

  function add(text, dueDate, categoryIdOverride, dueTime = null, skipRefresh = false, extras = null) {
    if (!skipRefresh && !refreshLatestTasks()) return null;
    const trimmed = text.trim();
    if (!trimmed) return null;
    let categoryId = null;
    if (typeof categoryIdOverride === "string" && categoryExists(categoryIdOverride)) {
      categoryId = categoryIdOverride;
    } else if (selectedCategoryKey === "__all__" || !categoryExists(selectedCategoryKey)) {
      categoryId = null;
    } else {
      categoryId = selectedCategoryKey;
    }

    const item = {
      ...window.DailySpaceTaskFields.fields({ createdAt: Date.now() }),
      id: id(),
      text: trimmed,
      completed: false,
      dueDate: dueDate && ISO_DATE.test(dueDate) ? dueDate : null,
      dueTime: normalizeTime(dueTime),
      categoryId,
      repeat: null,
    };
    // Applied quick-add suggestions: repeat rule, tags, priority and a category by name.
    if (extras && typeof extras === "object") {
      const fields = window.DailySpaceTaskFields;
      const rule = fields.fields({ ...extras, repeat: undefined });
      item.repeat = fields.normalizeRepeat(extras.repeat);
      if (item.repeat) Object.assign(item, { repeatEvery: rule.repeatEvery, repeatDays: rule.repeatDays });
      if (Array.isArray(extras.tags)) item.tags = fields.normalizeTags(extras.tags);
      if (extras.priority === "high" || extras.priority === "low") item.priority = extras.priority;
      const category = typeof extras.categoryName === "string" && categories.find((entry) => entry.name.toLocaleLowerCase() === extras.categoryName.toLocaleLowerCase());
      if (category) item.categoryId = category.id;
    }
    todos.unshift(item);
    saveAll();
    if (item.dueTime && window.DailySpaceTasks && typeof window.DailySpaceTasks.pushExternalEvent === "function") {
      window.DailySpaceTasks.pushExternalEvent(item).then((event) => {
        if (!event || !event.id) return;
        if (!refreshLatestTasks()) return;
        const current = todos.find(task => task.id === item.id); if (!current) return;
        current.externalEventId = event.id;
        saveAll();
      });
    }
    renderCategorySidebar();
    render();
    return item;
  }

  function findTodoForAgent(todoId, matchText) {
    if (todoId) {
      const byId = todos.find((t) => t.id === todoId);
      if (byId) return byId;
    }
    const needle = String(matchText || "").trim().toLowerCase();
    if (!needle) return null;
    const exact = todos.find((t) => t.text.trim().toLowerCase() === needle);
    if (exact) return exact;
    const partial = todos.find((t) => t.text.toLowerCase().includes(needle));
    return partial || null;
  }

  function ensureCategoryByName(name) {
    const trimmed = String(name || "").trim().slice(0, 48);
    if (!trimmed) return null;
    const existing = categories.find((c) => c.name.toLowerCase() === trimmed.toLowerCase());
    if (existing) return existing;
    const cat = { id: id(), name: trimmed };
    categories.push(cat);
    return cat;
  }

  function applyAgentActions(actions) {
    if (!refreshLatestTasks()) return [];
    const applied = [];
    if (!Array.isArray(actions)) return applied;
    for (const action of actions) {
      if (!action || typeof action !== "object") continue;
      const type = String(action.type || "");
      try {
        if (type === "add") {
          let categoryId = null;
          if (action.categoryName) {
            const cat = ensureCategoryByName(action.categoryName);
            categoryId = cat ? cat.id : null;
          }
          const item = add(String(action.text || ""), action.dueDate || null, categoryId, null, true);
          if (item) {
            if (action.repeat) {
              item.repeat = normalizeRepeat(action.repeat);
              saveAll();
            }
            applied.push({ type, id: item.id, text: item.text });
          }
          continue;
        }
        if (type === "add_category") {
          const cat = ensureCategoryByName(action.name);
          if (cat) applied.push({ type, id: cat.id, name: cat.name });
          continue;
        }
        const target = findTodoForAgent(action.todoId, action.matchText);
        if (!target) {
          applied.push({ type, ok: false, error: "Todo not found" });
          continue;
        }
        if (type === "complete") {
          if (!target.completed) {
            target.completed = true;
            target.completedAt = Date.now();
            spawnRepeatFrom(target);
            applied.push({ type, id: target.id, text: target.text });
          } else {
            applied.push({ type, id: target.id, text: target.text, skipped: true });
          }
          continue;
        }
        if (type === "uncomplete") {
          if (target.completed) {
            target.completed = false;
            target.completedAt = null;
            applied.push({ type, id: target.id, text: target.text });
          } else {
            applied.push({ type, id: target.id, text: target.text, skipped: true });
          }
          continue;
        }
        if (type === "delete") {
          todos = todos.filter((t) => t.id !== target.id);
          applied.push({ type, id: target.id, text: target.text });
          continue;
        }
        if (type === "update") {
          if (typeof action.text === "string" && action.text.trim()) {
            target.text = action.text.trim().slice(0, 500);
          }
          if (Object.prototype.hasOwnProperty.call(action, "dueDate")) {
            const due = action.dueDate;
            target.dueDate = typeof due === "string" && ISO_DATE.test(due) ? due : null;
          }
          if (Object.prototype.hasOwnProperty.call(action, "dueTime")) {
            target.dueTime = normalizeTime(action.dueTime);
          }
          if (typeof action.categoryName === "string" && action.categoryName.trim()) {
            const cat = ensureCategoryByName(action.categoryName);
            target.categoryId = cat ? cat.id : target.categoryId;
          }
          if (Object.prototype.hasOwnProperty.call(action, "repeat")) {
            target.repeat = normalizeRepeat(action.repeat);
          }
          applied.push({ type, id: target.id, text: target.text });
        }
      } catch (_) {
        applied.push({ type, ok: false, error: "Action failed" });
      }
    }
    saveAll();
    renderCategorySidebar();
    render();
    return applied;
  }

  function getAgentSnapshot() {
    return {
      todos: todos.map((t) => ({
        id: t.id,
        text: t.text,
        completed: t.completed,
        dueDate: t.dueDate,
        dueTime: t.dueTime || null,
        categoryId: t.categoryId,
        sourceMailId: t.sourceMailId || null,
        repeat: t.repeat || null,
      })),
      categories: categories.map((c) => ({ id: c.id, name: c.name })),
      selectedCategoryKey,
      today: new Date().toISOString().slice(0, 10),
    };
  }

  function saveMobileTask(draft, taskId) {
    lastTaskSaveError = "";
    if (!refreshLatestTasks()) { lastTaskSaveError = "locked"; return null; }
    let task = taskId ? todos.find(item => item.id === taskId) : null;
    if (taskId && !task) { lastTaskSaveError = "missing"; return null; }
    const merged = window.DailySpaceTaskFields.mergeDraft(task, draft);
    if (merged.conflicts.length) { lastTaskSaveError = "conflict"; return null; }
    const text = merged.patch.text ?? task?.text;
    if (!text) { lastTaskSaveError = "invalid"; return null; }
    const before = structuredClone(todos);
    if (!task) { task = { ...window.DailySpaceTaskFields.fields({ createdAt: Date.now() }), id: id(), completed: false }; todos.unshift(task); }
    if ((Object.hasOwn(merged.patch, "dueDate") && task.dueDate !== merged.patch.dueDate) || (Object.hasOwn(merged.patch, "dueTime") && task.dueTime !== merged.patch.dueTime)) task.remindAt = null;
    if (Object.hasOwn(merged.patch, "categoryId") && !categoryExists(merged.patch.categoryId)) merged.patch.categoryId = null;
    Object.assign(task, merged.patch);
    try { saveAll(); } catch (_) { todos = before; lastTaskSaveError = "storage"; render(); return null; }
    renderCategorySidebar(); render();
    return { ...task };
  }

  window.DailySpaceTodo = {
    getSnapshot: getAgentSnapshot,
    applyActions: applyAgentActions,
  };

  function setTodoRepeat(todoId, value) {
    if (!refreshLatestTasks()) return;
    const item = todos.find((todo) => todo.id === todoId);
    if (!item) return;
    item.repeat = normalizeRepeat(value);
    saveAll();
    render();
  }

  function spawnRepeatFrom(item) {
    const repeat = normalizeRepeat(item.repeat);
    if (!repeat) return;
    // Weekdays, every N, chosen days, an end date and "from completion" all live in one shared rule.
    const nextDue = window.DailySpaceTaskFields.nextOccurrenceDate(item, { today: todayIso(), completedOn: todayIso() });
    if (!nextDue) return; // the series has ended
    todos.unshift({
      ...window.DailySpaceTaskFields?.recurrence(item),
      id: id(),
      text: item.text,
      completed: false,
      dueDate: nextDue,
      dueTime: item.dueTime || null,
      categoryId: item.categoryId || null,
      sourceMailId: null,
      repeat,
    });
  }

  function toggle(todoId) {
    if (!refreshLatestTasks()) return;
    const t = todos.find((x) => x.id === todoId);
    if (!t) return;
    const completing = !t.completed;
    t.completed = completing;
    t.completedAt = completing ? Date.now() : null;
    if (completing) spawnRepeatFrom(t);
    saveAll({ completedId: completing ? todoId : null });
    renderCategorySidebar();
    render({ completedId: completing ? todoId : null });
  }

  function renameTodo(todoId, text) {
    if (!refreshLatestTasks()) return;
    const t = todos.find((x) => x.id === todoId);
    if (!t) return;
    const next = String(text || "").trim().slice(0, 500);
    if (!next || next === t.text) return;
    t.text = next;
    saveAll();
    renderCategorySidebar();
    render();
  }

  /** Move a task past its visible neighbour, with the shared position motion. */
  function moveTodoBy(todoId, step, { focusHandle = false } = {}) {
    const rows = [...listEl.querySelectorAll(":scope > .todo-item.is-reorderable:not(.is-leaving)")];
    const index = rows.findIndex((row) => row.dataset.id === todoId);
    const neighbour = rows[index + step];
    if (index < 0 || !neighbour) return;
    const move = () => reorderTodo(todoId, neighbour.dataset.id);
    if (window.DailySpaceLayoutMotion) window.DailySpaceLayoutMotion.run(listEl, move); else move();
    if (focusHandle) listEl.querySelector(`.todo-item[data-id="${CSS.escape(todoId)}"] .todo-block-handle`)?.focus({ preventScroll: false });
  }

  /**
   * Touch reordering: long-press a task, then drag it up or down. Horizontal
   * swipes (task-actions.js) still work because a long press needs a still finger.
   */
  function setupTouchReorder() {
    const HOLD_MS = 420, SLOP = 8;
    let pending = null, drag = null, swallowClick = false;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const blocked = (target) => target.closest("button, input, select, textarea, a, [contenteditable='true'], .todo-check-target, .task-batch-check, .task-swipe-actions");
    function clear() {
      clearTimeout(pending?.timer);
      pending = null;
      if (!drag) return;
      drag.row.classList.remove("is-reordering");
      drag.row.style.removeProperty("transform");
      drag.target?.classList.remove("is-drop-target"); drag.target?.removeAttribute("data-drop-side");
      document.body.classList.remove("task-reordering");
      drag = null;
    }
    listEl.addEventListener("touchstart", (event) => {
      if (event.touches.length !== 1 || document.body.classList.contains("task-selecting")) return clear();
      const row = event.target.closest(".todo-item.is-reorderable");
      if (!row || row.inert || blocked(event.target) || row.querySelector(".todo-label[contenteditable='true']:focus")) return;
      const touch = event.touches[0];
      clearTimeout(pending?.timer);
      pending = { row, x: touch.clientX, y: touch.clientY, timer: setTimeout(() => {
        if (!pending || row.dataset.swipe) return;
        drag = { row, startY: pending.y, target: null };
        pending = null;
        row.classList.add("is-reordering");
        document.body.classList.add("task-reordering");
        navigator.vibrate?.(8);
      }, HOLD_MS) };
    }, { passive: true });
    document.addEventListener("touchmove", (event) => {
      const touch = event.touches[0];
      if (pending && touch && Math.hypot(touch.clientX - pending.x, touch.clientY - pending.y) > SLOP) { clearTimeout(pending.timer); pending = null; }
      if (!drag || !touch) return;
      event.preventDefault(); // the page must not scroll while a task is lifted
      const dy = touch.clientY - drag.startY;
      drag.row.style.transform = `translateY(${dy}px)${reduced.matches ? "" : " scale(1.02)"}`;
      drag.row.style.visibility = "hidden";
      const under = document.elementFromPoint(touch.clientX, touch.clientY)?.closest(".todo-item.is-reorderable");
      drag.row.style.removeProperty("visibility");
      const target = under && under !== drag.row && listEl.contains(under) ? under : null;
      if (target !== drag.target) {
        drag.target?.classList.remove("is-drop-target"); drag.target?.removeAttribute("data-drop-side");
        // Moving down lands after the target, moving up lands before it.
        if (target) { target.classList.add("is-drop-target"); target.dataset.dropSide = drag.row.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING ? "after" : "before"; }
        drag.target = target;
      }
    }, { passive: false });
    const end = () => {
      if (drag) {
        swallowClick = true; setTimeout(() => { swallowClick = false; }, 400);
        const { row, target } = drag;
        clear();
        if (target) {
          const move = () => reorderTodo(row.dataset.id, target.dataset.id);
          if (window.DailySpaceLayoutMotion) window.DailySpaceLayoutMotion.run(listEl, move); else move();
        }
      } else clear();
    };
    document.addEventListener("touchend", end);
    document.addEventListener("touchcancel", () => { swallowClick = Boolean(drag); clear(); });
    listEl.addEventListener("contextmenu", (event) => { if (drag || pending) event.preventDefault(); });
    listEl.addEventListener("click", (event) => { if (swallowClick) { event.preventDefault(); event.stopPropagation(); swallowClick = false; } }, true);
  }

  function reorderTodo(dragId, dropId) {
    if (!refreshLatestTasks()) return;
    if (!dragId || !dropId || dragId === dropId) return;
    const from = todos.findIndex((t) => t.id === dragId);
    const to = todos.findIndex((t) => t.id === dropId);
    if (from < 0 || to < 0) return;
    const [item] = todos.splice(from, 1);
    todos.splice(to, 0, item);
    saveAll();
    render();
  }

  function offerUndo(message, restore) {
    if (!window.DailySpaceUndo) return;
    window.DailySpaceUndo.offer(message, () => {
      if (!refreshLatestTasks()) return;
      restore();
      saveAll();
      renderCategorySidebar();
      render();
    });
  }

  function remove(todoId) {
    if (!refreshLatestTasks()) return;
    const index = todos.findIndex((x) => x.id === todoId);
    if (index === -1) return;
    const removed = todos[index];
    todos = todos.filter((x) => x.id !== todoId);
    saveAll();
    renderCategorySidebar();
    render({ removedId: todoId });
    offerUndo("Task deleted", () => {
      if (!todos.some(task => task.id === removed.id)) todos.splice(Math.min(index, todos.length), 0, removed);
    });
  }

  /** Remove completed tasks in the current sidebar category scope. */
  function clearCompletedInScope() {
    if (!refreshLatestTasks()) return;
    const drop = new Set(todosInCategoryAndDayScope().filter((t) => t.completed).map((t) => t.id));
    if (!drop.size) return;
    const restore = todos
      .map((todo, index) => ({ todo, index }))
      .filter((entry) => drop.has(entry.todo.id));
    todos = todos.filter((t) => !drop.has(t.id));
    saveAll();
    renderCategorySidebar();
    render();
    offerUndo("Completed tasks cleared", () => {
      restore.forEach((entry) => {
        if (!todos.some(task => task.id === entry.todo.id)) todos.splice(Math.min(entry.index, todos.length), 0, entry.todo);
      });
    });
  }

  function setFilter(next) {
    if (next !== "all" && next !== "active" && next !== "completed" && next !== "today") return;
    cancelViewScrollRestore();
    filter = next;
    render();
    syncTodoHash();
  }

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (!calendarPanel.hidden) {
      closeCalendar();
      deadlineTrigger.focus();
      return;
    }
    if (!dueDayPageRoot.hidden) {
      closeDueDayPage();
      return;
    }
    if (viewDueDateFilter && (!isMobileTodoPage() || viewDueDateFilter !== todayIso())) {
      resetViewDayFilter();
      publishViewDay();
      if (isMobileTodoPage() && deadlineInput) {
        deadlineInput.value = todayIso();
        refreshDeadlineChrome();
      }
      render();
      return;
    }
    if (canUseSidebarDrawer() && sidebarEl.classList.contains("is-open")) closeSidebar();
  });

  if (eveningReviewEl && !isMobileTodoPage()) {
    desktopReviewWidth.addEventListener("change", () => requestAnimationFrame(() => {
      if (planningReady()) renderDailyLoop();
    }));
  }

  window.addEventListener("resize", () => {
    if (!isMobileSidebar() && !isTodoBento()) closeSidebar();
  });

  window.addEventListener("daily-space-agent-data-updated", (event) => {
    const domains = Array.isArray(event.detail?.domains) ? event.detail.domains : [];
    // bootstrap's own save emits this event before the initial view exists.
    // Keep its data reload, but don't build a second, unfiltered phone list.
    if (!domains.includes("todo")) return;
    bootstrap({ persist: false });
    if (!viewReady && isMobileTodoPage()) return;
    renderCategorySidebar();
    render({ completedId: event.detail?.completedId });
  });

  window.addEventListener("storage", event => {
    if (![STORAGE_APP, "planner-app-v1", "calendar-app-v1", "travel-book-v1"].includes(event.key) || !planningReady()) return;
    const selected = selectedCategoryKey;
    bootstrap({ persist: false });
    selectedCategoryKey = selected === "__all__" || categoryExists(selected) ? selected : "__all__";
    renderCategorySidebar(); render();
  });

  window.addEventListener("daily-space-locale-changed", () => {
    tickAtmosphereClock();
    renderCalendar();
    renderCategorySidebar();
    render();
  });

  window.addEventListener("daily-space-auth-updated", () => {
    const nextOwner = window.DailySpaceView?.owner() || "guest";
    if (nextOwner !== viewOwner) {
      rememberTodoView({ scroll: readingScroll(), owner: viewOwner });
      cancelViewScrollRestore();
      assignedRequest++; assignedTasks = []; assignedError = "";
      viewOwner = nextOwner;
      const saved = savedTodoView();
      selectedCategoryKey = "__all__";
      applyTodoView(saved);
      renderCategorySidebar();
      render();
      publishViewDay();
      syncTodoHash();
      restoreTodoScroll(saved || { scroll: 0 });
    }
    if (todoSource !== "personal") loadAssignedTasks();
    else refreshAssignedForLoop();
  });

  window.addEventListener("pagehide", () => {
    if ((window.DailySpaceView?.owner() || "guest") === viewOwner) rememberTodoView({ scroll: readingScroll() });
  });

  bootstrap();
  resetDeadlineToToday();
  const restoringView = new URLSearchParams(location.search).has("focus") ? null : savedTodoView();
  applyTodoView(restoringView);
  renderCategorySidebar();
  viewReady = true;
  bootBatch = isMobileTodoPage() && !restoringView?.scroll && (!location.search || location.search === "?view=tasks") &&
    (!location.hash || location.hash === "#today");
  if (!bootBatch || restoringView) render();
  refreshAssignedForLoop();
  if (window.DailySpaceLoop && typeof window.DailySpaceLoop.refreshMailDigestCache === "function") {
    window.DailySpaceLoop.refreshMailDigestCache();
  }

  if (["#assigned","#related"].includes(window.location.hash)) {
    setTodoSource(window.location.hash.slice(1));
  } else if (!restoringView && (window.location.hash === "#today" || !window.location.hash)) {
    focusTodayList({ focus: false });
  }
  bootBatch = false;
  if (restoringView) {
    if (todoSource !== "personal" && window.location.hash !== "#" + todoSource) loadAssignedTasks();
    publishViewDay();
    syncTodoHash();
    if (restoringView.scroll !== 0 || !isMobileTodoPage()) restoreTodoScroll(restoringView);
  }

  window.addEventListener("daily-space-open-assigned", () => {
    setTodoSource("assigned");
  });

  window.addEventListener("hashchange", () => {
    if (window.DailySpaceMobileTodo?.isChangingHistory()) return;
    if (window.DailySpaceDialogHistory?.isChangingHistory?.()) return;
    if (["#assigned","#related"].includes(window.location.hash)) {
      setTodoSource(window.location.hash.slice(1));
      return;
    }
    if (window.location.hash === "#today" || window.location.hash === "") {
      focusTodayList();
    }
  });
  window.addEventListener("popstate", () => {
    if (pendingTodoLocationSync && !history.state?.workspaceSheet?.transient) queueMicrotask(() => syncTodoHash());
  });

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (todoSource !== "personal") return;
    if (slashMenu && !slashMenu.hidden) {
      runSlashSelection();
      return;
    }
    const raw = input.value;
    if (raw.trim().startsWith("/")) {
      openSlashMenu(raw.slice(1));
      return;
    }
    const due = deadlineInput.value.trim() || todayIso();
    let extras;
    try { extras = input.dataset.quickExtras ? JSON.parse(input.dataset.quickExtras) : null; } catch (_) { extras = null; }
    delete input.dataset.quickExtras;
    add(input.value, due, undefined, document.getElementById("quick-task-time")?.value, false, extras);
    if (document.getElementById("quick-task-time")) document.getElementById("quick-task-time").value = "";
    input.value = "";
    resetDeadlineToToday();
    closeCalendar();
    closeSlashMenu();
    input.focus();
  });

  const slashMenu = document.getElementById("todo-slash-menu");
  const commandPalette = document.getElementById("todo-command-palette");
  const commandBackdrop = document.getElementById("todo-command-backdrop");
  const commandInput = document.getElementById("todo-command-input");
  const commandList = document.getElementById("todo-command-list");
  const commandEmpty = document.getElementById("todo-command-empty");
  const useGlobalSearch = Boolean(window.DailySpaceSearch);
  let slashIndex = 0;
  let commandIndex = 0;

  const SLASH_COMMANDS = [
    {
      id: "due-today",
      label: "Due today",
      hint: "Add a task due today",
      aliases: ["due", "today", "task"],
      run() {
        deadlineInput.value = todayIso();
        syncDeadlineUi();
        input.value = "";
        input.focus();
      },
    },
    {
      id: "filter-today",
      label: "Show today",
      hint: "Filter the list to due today",
      aliases: ["filter", "today"],
      run() {
        focusTodayList();
      },
    },
    {
      id: "filter-active",
      label: "Show active",
      hint: "Hide completed tasks",
      aliases: ["active", "open"],
      run() {
        setFilter("active");
      },
    },
    {
      id: "assigned",
      label: "Assigned to me",
      hint: "Open shared assignments",
      aliases: ["assigned", "team"],
      run() {
        setTodoSource("assigned");
      },
    },
    {
      id: "calendar",
      label: "Open Calendar",
      hint: "Jump to calendar",
      aliases: ["calendar", "cal"],
      run() {
        window.location.href = "calendar.html";
      },
    },
    {
      id: "planner",
      label: "Open Planner",
      hint: "Jump to planner boards",
      aliases: ["planner", "board"],
      run() {
        window.location.href = "planner.html";
      },
    },
    {
      id: "mail",
      label: "Open Mail",
      hint: "Jump to mail digest",
      aliases: ["mail", "inbox"],
      run() {
        window.location.href = "mail.html";
      },
    },
    {
      id: "tally",
      label: "Open Tally",
      hint: "Jump to expenses",
      aliases: ["tally", "money"],
      run() {
        window.location.href = "tally.html";
      },
    },
  ];

  const JUMP_COMMANDS = [
    { id: "today", label: "Today", hint: "g t", aliases: ["today", "todo"], run: () => focusTodayList() },
    { id: "todo", label: "Todo", hint: "All personal tasks", aliases: ["todo", "tasks"], run: () => setFilter("all") },
    { id: "assigned-jump", label: "Assigned", hint: "Shared tasks", aliases: ["assigned"], run: () => setTodoSource("assigned") },
    { id: "planner-jump", label: "Planner", hint: "g p", aliases: ["planner"], run: () => { window.location.href = "planner.html"; } },
    { id: "calendar-jump", label: "Calendar", hint: "g c", aliases: ["calendar"], run: () => { window.location.href = "calendar.html"; } },
    { id: "tally-jump", label: "Tally book", hint: "g a", aliases: ["tally"], run: () => { window.location.href = "tally.html"; } },
    { id: "teamwork-jump", label: "Teamwork", hint: "g w", aliases: ["teamwork", "team"], run: () => { window.location.href = "planner.html?mode=team"; } },
    { id: "travel-jump", label: "Travel", hint: "g v", aliases: ["travel", "trip"], run: () => { window.location.href = "travel.html"; } },
    { id: "mail-jump", label: "Mail", hint: "g m", aliases: ["mail"], run: () => { window.location.href = "mail.html"; } },
  ];

  function filterCommands(list, query) {
    const q = String(query || "").trim().toLowerCase();
    if (!q) return list.slice();
    return list.filter((item) => {
      const hay = [item.label, item.hint, ...(item.aliases || [])].join(" ").toLowerCase();
      return hay.includes(q);
    });
  }

  function closeSlashMenu() {
    if (!slashMenu) return;
    slashMenu.hidden = true;
    slashMenu.innerHTML = "";
    slashIndex = 0;
    input?.removeAttribute("aria-activedescendant");
  }

  function openSlashMenu(query) {
    if (!slashMenu) return;
    const items = filterCommands(SLASH_COMMANDS, query);
    slashMenu.innerHTML = "";
    if (!items.length) {
      slashMenu.hidden = true;
      return;
    }
    slashIndex = Math.min(slashIndex, items.length - 1);
    items.forEach((item, index) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "slash-menu-item" + (index === slashIndex ? " is-active" : "");
      btn.id = `slash-item-${item.id}`;
      btn.setAttribute("role", "option");
      btn.setAttribute("aria-selected", index === slashIndex ? "true" : "false");
      btn.innerHTML = `<span class="slash-menu-label">${item.label}</span><span class="slash-menu-hint">${item.hint}</span>`;
      btn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        runCommand(item);
        closeSlashMenu();
        input.value = "";
      });
      slashMenu.appendChild(btn);
    });
    slashMenu.hidden = false;
    const active = slashMenu.querySelector(".slash-menu-item.is-active");
    if (active) input.setAttribute("aria-activedescendant", active.id);
  }

  function runCommand(item) {
    if (!item || typeof item.run !== "function") return;
    item.run();
  }

  function runSlashSelection() {
    if (!slashMenu || slashMenu.hidden) return;
    const items = Array.from(slashMenu.querySelectorAll(".slash-menu-item"));
    const active = items[slashIndex] || items[0];
    if (!active) return;
    active.dispatchEvent(new Event("mousedown"));
  }

  function syncDeadlineUi() {
    refreshDeadlineChrome();
  }

  function closeCommandPalette() {
    if (!commandPalette) return;
    commandPalette.hidden = true;
    if (commandInput) commandInput.value = "";
    if (commandList) commandList.innerHTML = "";
    commandIndex = 0;
  }

  function renderCommandPalette(query) {
    if (!commandList || !commandEmpty) return;
    const items = filterCommands(JUMP_COMMANDS, query);
    commandList.innerHTML = "";
    commandEmpty.hidden = items.length > 0;
    commandIndex = Math.min(commandIndex, Math.max(0, items.length - 1));
    items.forEach((item, index) => {
      const li = document.createElement("li");
      li.className = "command-palette-item" + (index === commandIndex ? " is-active" : "");
      li.setAttribute("role", "option");
      li.innerHTML = `<span class="command-palette-label">${item.label}</span><span class="command-palette-hint">${item.hint}</span>`;
      li.addEventListener("mousedown", (e) => {
        e.preventDefault();
        closeCommandPalette();
        runCommand(item);
      });
      commandList.appendChild(li);
    });
  }

  function openCommandPalette() {
    if (!commandPalette) return;
    closeSlashMenu();
    closeCalendar();
    commandPalette.hidden = false;
    commandIndex = 0;
    renderCommandPalette("");
    queueMicrotask(() => commandInput?.focus());
  }

  function runCommandSelection() {
    if (!commandList) return;
    const items = Array.from(commandList.querySelectorAll(".command-palette-item"));
    const active = items[commandIndex] || items[0];
    if (!active) return;
    active.dispatchEvent(new Event("mousedown"));
  }

  input.addEventListener("input", () => {
    const value = input.value;
    if (value.startsWith("/")) {
      openSlashMenu(value.slice(1));
    } else {
      closeSlashMenu();
    }
  });

  input.addEventListener("keydown", (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (slashMenu && !slashMenu.hidden) {
      const count = slashMenu.querySelectorAll(".slash-menu-item").length;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        slashIndex = (slashIndex + 1) % Math.max(count, 1);
        openSlashMenu(input.value.slice(1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        slashIndex = (slashIndex - 1 + Math.max(count, 1)) % Math.max(count, 1);
        openSlashMenu(input.value.slice(1));
      } else if (e.key === "Escape") {
        e.preventDefault();
        closeSlashMenu();
        if (input.value.startsWith("/")) input.value = "";
      } else if (e.key === "Enter") {
        e.preventDefault();
        runSlashSelection();
      }
    }
  });

  if (!useGlobalSearch && commandInput) {
    commandInput.addEventListener("input", () => {
      commandIndex = 0;
      renderCommandPalette(commandInput.value);
    });
    commandInput.addEventListener("keydown", (e) => {
      const count = commandList?.querySelectorAll(".command-palette-item").length || 0;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        commandIndex = (commandIndex + 1) % Math.max(count, 1);
        renderCommandPalette(commandInput.value);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        commandIndex = (commandIndex - 1 + Math.max(count, 1)) % Math.max(count, 1);
        renderCommandPalette(commandInput.value);
      } else if (e.key === "Enter") {
        e.preventDefault();
        runCommandSelection();
      } else if (e.key === "Escape") {
        e.preventDefault();
        closeCommandPalette();
        input.focus();
      }
    });
  }

  if (!useGlobalSearch && commandBackdrop) {
    commandBackdrop.addEventListener("click", () => closeCommandPalette());
  }

  document.addEventListener("keydown", (e) => {
    if (useGlobalSearch) return;
    const meta = e.metaKey || e.ctrlKey;
    if (meta && String(e.key).toLowerCase() === "k") {
      e.preventDefault();
      if (commandPalette && !commandPalette.hidden) closeCommandPalette();
      else openCommandPalette();
      return;
    }
    if (e.key === "Escape" && commandPalette && !commandPalette.hidden) {
      e.preventDefault();
      closeCommandPalette();
    }
  });

  window.addEventListener("daily-space-shortcut", (event) => {
    const action = event.detail && event.detail.action;
    if (action === "new-task") {
      if (isMobileTodoPage()) { window.DailySpaceMobileTodo?.openNew(); return; }
      if (commandPalette && !commandPalette.hidden) closeCommandPalette();
      input?.focus();
      return;
    }
    if (action === "focus-today") {
      focusTodayList();
    }
  });

  clearBtn.addEventListener("click", clearCompletedInScope);

  filterBtns.forEach((btn) => {
    btn.addEventListener("click", () => { planningMode = "tasks"; setFilter(/** @type {any} */ (btn.dataset.filter)); });
  });

  sourceBtns.forEach((btn) => {
    btn.addEventListener("click", () =>
      setTodoSource(/** @type {"personal" | "assigned"} */ (btn.dataset.todoSource))
    );
  });

  if (eveningReviewFocusBtn) {
    eveningReviewFocusBtn.addEventListener("click", () => {
      const label = String(eveningReviewFocusBtn.textContent || "");
      const finish = /finish|收尾/i.test(label);
      const seed = finish
        ? "Help me close today — what's left, and what should I finish or defer?"
        : "";
      if (isMobileTodoPage() && window.DailySpaceAgentUi && typeof window.DailySpaceAgentUi.setOpen === "function") {
        window.DailySpaceAgentUi.setOpen(true);
        if (typeof window.DailySpaceAgentUi.focusComposer === "function") {
          window.DailySpaceAgentUi.focusComposer(seed);
        }
        return;
      }
      focusTodayList({ seed });
    });
  }
  if (eveningReviewCloseBtn) {
    eveningReviewCloseBtn.addEventListener("click", () => markEveningClosed());
  }
  if (eveningReviewAlertsBtn) {
    eveningReviewAlertsBtn.addEventListener("click", async () => {
      if (!window.DailySpaceLoop) return;
      const perm = await window.DailySpaceLoop.requestNotificationPermission();
      if (perm === "granted") {
        window.DailySpaceLoop.tickReminderNotifications();
      }
      renderDailyLoop();
    });
  }
  if (dailyLoopPillDue) {
    dailyLoopPillDue.addEventListener("click", () => focusTodayList());
  }
  if (dailyLoopPillOverdue) {
    dailyLoopPillOverdue.addEventListener("click", () => {
      if (Number(dailyLoopOverdueCount?.textContent || 0) <= 0) return;
      openOverdueFocus();
    });
  }
  if (dailyLoopPillAssigned) {
    dailyLoopPillAssigned.addEventListener("click", () => setTodoSource("assigned"));
  }

  if (dueDayFilterClear) {
    dueDayFilterClear.addEventListener("click", () => {
      resetViewDayFilter();
      closeDueDayPage();
      publishViewDay();
      render();
    });
  }

  if (dueDayPageCloseBtn) dueDayPageCloseBtn.addEventListener("click", () => closeDueDayPage());
  if (dueDayPageBackdrop) dueDayPageBackdrop.addEventListener("click", () => closeDueDayPage());

  if (welcomeEnterBtn && welcomeScreen) {
    welcomeEnterBtn.addEventListener("click", () => {
      document.body.classList.remove("welcome-active");
      welcomeScreen.hidden = true;
      input.focus();
    });
  }

  function selectDueDay(iso) {
    planningMode = "tasks";
    cancelViewScrollRestore();
    taskRange = "day";
    const day = iso && ISO_DATE.test(iso) ? iso : todayIso();
    if (isMobileTodoPage()) {
      viewDueDateFilter = day;
      if (deadlineInput) {
        deadlineInput.value = day;
        refreshDeadlineChrome();
      }
      if (filter === "today") setFilter("active");
      else render();
      publishViewDay();
      return;
    }
    if (!iso || iso === todayIso()) {
      viewDueDateFilter = null;
      render();
      return;
    }
    viewDueDateFilter = iso;
    if (filter === "today") {
      setFilter("active");
      return;
    }
    render();
  }

  function focusTask(id) {
    cancelViewScrollRestore();
    taskRange = "day";
    const task = todos.find(item => item.id === id);
    if (!task) return false;
    planningMode = task.inbox && !task.completed ? "inbox" : "tasks";
    setTodoSource("personal");
    selectedCategoryKey = "__all__";
    renderCategorySidebar();
    viewDueDateFilter = task.dueDate || null;
    setFilter(task.completed ? "completed" : "active");
    publishViewDay();
    render();
    if (isMobileTodoPage()) window.DailySpaceMobileTodo?.openEdit(id,
      !(history.state?.mobileTaskSheet && history.state.taskId === id));
    else {
      const node = listEl.querySelector(`[data-id="${CSS.escape(id)}"]`);
      window.DailySpaceSearch.highlight(node);
      node?.querySelector(".todo-label")?.focus({ preventScroll: true });
    }
    return true;
  }
  const focusSearchTask = () => {
    const target = window.DailySpaceSearch?.target();
    if (target?.focus === "todo" && !focusTask(target.id)) window.DailySpaceSearch.missing();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => requestAnimationFrame(focusSearchTask), { once: true });
  else requestAnimationFrame(focusSearchTask);

  function planningReady() {
    return window.DailySpaceWorkbenchPreferences?.ready() !== false && document.documentElement.dataset.workspaceLocked !== "true" && document.documentElement.dataset.workspaceReady !== "false" && (window.DailySpaceView?.owner() || "guest") === viewOwner;
  }
  function refreshLatestTasks() {
    if (!planningReady()) return false;
    const state = loadState(); todos = state.todos; categories = state.categories;
    if (selectedCategoryKey !== "__all__" && !categoryExists(selectedCategoryKey)) selectedCategoryKey = "__all__";
    return true;
  }
  function planningChange(change) {
    if (!refreshLatestTasks()) return false;
    const before = structuredClone(todos);
    try {
      const result = change();
      if (!result) return false;
      saveAll(); renderCategorySidebar(); render();
      return result;
    } catch (_) { todos = before; render(); return false; }
  }
  function setPlanningView(value = {}) {
    if (!planningReady()) return false;
    cancelViewScrollRestore();
    planningMode = ["inbox", "top", "matrix"].includes(value.mode) ? value.mode : "tasks";
    planningPriority = ["low", "normal", "high"].includes(value.priority) ? value.priority : "all";
    const previousSource = todoSource;
    todoSource = ["assigned","related"].includes(value.source) ? value.source : "personal";
    if (todoSource !== "personal") planningMode = "tasks";
    if (Object.hasOwn(value, "categoryId")) selectedCategoryKey = categoryExists(value.categoryId) ? value.categoryId : "__all__";
    if (Object.hasOwn(value, "day")) viewDueDateFilter = window.DailySpaceTaskFields.validDate(value.day);
    taskRange = value.range === "week" ? "week" : "day";
    if (["all", "active", "completed", "today"].includes(value.filter)) filter = value.filter;
    if (planningMode !== "tasks") filter = "active";
    renderCategorySidebar(); publishViewDay(); render();
    syncTodoHash();
    if (todoSource !== "personal" && previousSource !== todoSource) loadAssignedTasks();
    return true;
  }
  function captureTask(text, options = {}) {
    const value = String(text || "").trim().slice(0, 500);
    if (!value) return null;
    return planningChange(() => {
      const sourceUrl = window.DailySpaceTaskFields.sourceUrl(options.sourceUrl || value);
      const task = { ...window.DailySpaceTaskFields.fields({ inbox: true, createdAt: Date.now(), sourceUrl }), id: id(), text: value, completed: false, dueDate: null, dueTime: null, categoryId: null, repeat: null };
      todos.unshift(task);
      return { ...task };
    });
  }
  function pinTask(todoId, pin = true) {
    return planningChange(() => {
      const task = todos.find(item => item.id === todoId);
      if (!task || task.completed) return false;
      const pinned = todos.filter(item => !item.completed && item.todayPinDate === todayIso() && item.id !== todoId).sort((a,b) => a.todayPinOrder - b.todayPinOrder);
      if (pin && pinned.length >= 3) return false;
      task.todayPinDate = pin ? todayIso() : null; task.todayPinOrder = pin ? pinned.length : 0;
      if (pin) task.inbox = false;
      pinned.forEach((item,index) => { item.todayPinOrder = index; });
      return true;
    });
  }
  function movePinnedTask(todoId, delta) {
    return planningChange(() => {
      const pinned = todos.filter(item => !item.completed && item.todayPinDate === todayIso()).sort((a,b) => a.todayPinOrder - b.todayPinOrder);
      const from = pinned.findIndex(item => item.id === todoId), to = from + (delta < 0 ? -1 : 1);
      if (from < 0 || to < 0 || to >= pinned.length) return false;
      [pinned[from], pinned[to]] = [pinned[to], pinned[from]];
      pinned.forEach((item,index) => { item.todayPinOrder = index; }); return true;
    });
  }

  setupTouchReorder();

  window.DailySpaceTodo = {
    getTasks: () => structuredClone(todos),
    showToday() { planningMode = "tasks"; planningPriority = "all"; selectedCategoryKey = "__all__"; renderCategorySidebar(); focusTodayList({ focus: false }); },
    getCategories: () => categories.map(category => ({ ...category })),
    getView: () => ({ filter, day: viewDueDateFilter || todayIso(), source: todoSource, range: taskRange, categoryId: selectedCategoryKey === "__all__" ? null : selectedCategoryKey }),
    getPlanningView: () => ({ mode: planningMode, priority: planningPriority, filter, day: viewDueDateFilter, range: taskRange, categoryId: selectedCategoryKey === "__all__" ? null : selectedCategoryKey, source: todoSource }),
    syncViewLocation() { if (planningReady()) syncTodoHash(); },
    setPlanningView,
    applySavedView: setPlanningView,
    captureTask,
    pinTask,
    movePinnedTask,
    setPriority(todoId, priority) { return planningChange(() => { const task = todos.find(item => item.id === todoId); if (!task || !["low", "normal", "high"].includes(priority)) return false; task.priority = priority; return true; }); },
    triageTask(todoId, day = null) { return planningChange(() => { const task = todos.find(item => item.id === todoId); if (!task || (day && !window.DailySpaceTaskFields.validDate(day))) return false; task.inbox = false; task.dueDate = day || null; task.remindAt = null; return true; }); },
    getVisibleTasks: () => structuredClone(visibleTodosPipeline()),
    setRange(value) {
      cancelViewScrollRestore();
      taskRange = value === "week" ? "week" : "day";
      if (filter === "today") setFilter("active"); else render();
    },
    saveTask: saveMobileTask,
    getSaveError: () => lastTaskSaveError,
    removeTask: remove,
    createTasks(drafts) {
      if (!refreshLatestTasks()) return [];
      const created = drafts.filter(draft => String(draft.text || "").trim()).map(draft => {
        const category = draft.categoryName ? ensureCategoryByName(draft.categoryName) : null;
        return { ...window.DailySpaceTaskFields.fields({ ...draft, createdAt: Date.now() }), id: id(), text: String(draft.text).trim().slice(0, 500), completed: false,
          dueDate: ISO_DATE.test(draft.dueDate || "") ? draft.dueDate : null, dueTime: normalizeTime(draft.dueTime),
          categoryId: category?.id || null, repeat: null, notes: String(draft.notes || "").slice(0, 10000),
          subtasks: window.DailySpaceTaskFields.fields(draft).subtasks, remindAt: null };
      });
      selectedCategoryKey = "__all__";
      todos.unshift(...created); saveAll(); renderCategorySidebar(); render();
      const ids = new Set(created.map(task => task.id));
      offerUndo(window.DailySpaceI18n?.t("Template applied", "已应用模板") || "Template applied", () => { todos = todos.filter(task => !ids.has(task.id)); });
      return created;
    },
    batchTasks(ids, action, value) {
      if (!refreshLatestTasks()) return;
      const selected = new Set(ids);
      const before = structuredClone(todos.filter(task => selected.has(task.id)));
      const completing = action === "complete" ? before.filter(task => !task.completed) : [];
      const oldIds = new Set(todos.map(task => task.id));
      for (const task of [...todos]) {
        if (!selected.has(task.id)) continue;
        if (action === "complete" && !task.completed) { task.completed = true; task.completedAt = Date.now(); spawnRepeatFrom(task); }
        if (action === "date" && ISO_DATE.test(value || "")) { task.dueDate = value; task.inbox = false; task.remindAt = null; }
        if (action === "category" && (value === null || categoryExists(value))) task.categoryId = value;
      }
      const spawned = new Set(todos.filter(task => !oldIds.has(task.id)).map(task => task.id));
      const completedId = selected.size === 1 && completing.length === 1 ? completing[0].id : null;
      saveAll({ completedId }); renderCategorySidebar(); render({ completedId });
      offerUndo(window.DailySpaceI18n?.t("Tasks updated", "已更新任务") || "Tasks updated", () => {
        todos = todos.filter(task => !spawned.has(task.id));
        before.forEach(original => {
          const task = todos.find(item => item.id === original.id); if (!task) return;
          if (action === "complete") { task.completed = original.completed; task.completedAt = original.completedAt; }
          if (action === "date") { task.dueDate = original.dueDate; task.inbox = original.inbox; task.remindAt = original.remindAt; }
          if (action === "category") task.categoryId = original.categoryId;
        });
      });
    },
    selectDueDay,
    setFilter,
    openDueDayPage,
    focusTask,
  };
})();
