(function () {
  const STORAGE_TODO_APP = "todo-app-v2";
  const STORAGE_CALENDAR = "calendar-app-v1";
  const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
  const TIME_24H = /^([01]\d|2[0-3]):[0-5]\d$/;
  const deleteIcon = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7"/></svg>';

  function uiLocale() {
    return window.DailySpaceI18n?.localeTag() || "en-US";
  }

  function isZhLocale() {
    return window.DailySpaceI18n?.locale?.() === "zh" || String(uiLocale()).toLowerCase().startsWith("zh");
  }

  function t(en, zh) {
    return isZhLocale() ? zh : en;
  }

  function formatClockTime(value) {
    const normalized = normalizeTime(value);
    if (!normalized) return String(value || "").trim();
    const [hourPart, minutePart] = normalized.split(":");
    const h = Number(hourPart);
    const m = Number(minutePart);
    if (isZhLocale()) {
      return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
    }
    const suffix = h >= 12 ? "PM" : "AM";
    const hour12 = ((h + 11) % 12) + 1;
    return m ? `${hour12}:${String(m).padStart(2, "0")} ${suffix}` : `${hour12} ${suffix}`;
  }

  function formatWeekHourLabel(hour) {
    const h = ((Number(hour) % 24) + 24) % 24;
    return formatClockTime(`${String(h).padStart(2, "0")}:00`);
  }

  /** @type {{ id: string; text: string; completed: boolean; dueDate: string | null; categoryId: string | null }[]} */
  let todos = [];
  /** @type {{ id: string; name: string }[]} */
  let categories = [];
  /** @type {Record<string, any>} */
  let todoStore = {};

  /** @type {{ id: string; date: string; text: string; startTime: string | null; endTime: string | null; priority: "high" | "medium" | "low"; linkedTodoId?: string | null; externalEventId?: string | null }[]} */
  let reminders = [];
  /** @type {{ id: string; title: string; date: string; startTime: string | null; endTime: string | null; source: string; htmlLink?: string }[]} */
  let googleEvents = [];
  let selectedDate = todayIso();
  let calYear = new Date().getFullYear();
  let calMonth = new Date().getMonth() + 1;
  /** @type {Date} Monday of the visible week (local noon). */
  let weekStart = new Date();
  const reviewHost = document.getElementById('calendar-review');
  const reviewStatus = document.getElementById('review-status');
  const isReview = () => new URLSearchParams(location.search).get('view') === 'review';
  let reviewVersion = '';
  function reviewNode(tag, text = '', cls = '') {
    const el = document.createElement(tag);
    el.textContent = text; el.className = cls; return el;
  }
  function renderReview() {
    const show = isReview(), Core = window.DailySpaceFocusCore, Tasks = window.DailySpacePageTasks;
    reviewHost.hidden = !show;
    reviewHost.setAttribute('aria-label', t('Weekly review','每周复盘'));
    document.body.classList.toggle('is-calendar-review', show);
    if (!show || !window.DailySpaceWorkbenchPreferences.ready()) {
      reviewVersion = ''; reviewHost.replaceChildren(); reviewStatus.hidden = true; return;
    }
    const range = Core.weekBounds(weekStart);
    const version = JSON.stringify([window.DailySpaceView.owner(), range.start, todayIso(), uiLocale(),
      localStorage.getItem(Core.KEY), localStorage.getItem(STORAGE_TODO_APP)]);
    if (version === reviewVersion) return;
    reviewStatus.hidden = true;
    reviewHost.replaceChildren();
    const host = reviewHost, node = reviewNode;
    const report = error => { reviewStatus.hidden = false; reviewStatus.textContent = error.message; };
    try {
      const data = Core.review(Tasks.getTasks(), JSON.parse(localStorage.getItem(Core.KEY) || 'null'), range);
      const metrics = node('dl', '', 'review-metrics');
      for (const [key, label, value] of [['completed', range.start === Core.weekBounds().start ? t('Completed this week', '本周完成') : t('Completed in selected week', '该周完成'), data.completedTasks.length], ['focus', t('Recorded focus', '已记录专注'), t(`${Math.round(data.focusMs / 60000)} min`, `${Math.round(data.focusMs / 60000)} 分钟`)], ['overdue', t('Still overdue', '仍然逾期'), data.overdueTasks.length], ['inbox', t('Inbox now', '当前待整理'), data.inboxCount]]) {
        const wrap = node('div'), valueEl = node('dd', String(value)); valueEl.dataset.reviewMetric = key; wrap.append(node('dt', label), valueEl); metrics.append(wrap);
      }
      host.append(metrics); const columns = node('div', '', 'review-columns'); host.append(columns);
      for (const [key, title, tasks, empty] of [['completed', t('Completed', '已完成'), data.completedTasks.sort((a,b) => b.completedAt-a.completedAt), t('No recorded completions this week.', '本周还没有已记录的完成事项。')], ['overdue', t('Arrange unfinished tasks', '安排未完成任务'), data.overdueTasks.sort((a,b) => a.dueDate.localeCompare(b.dueDate)), t('No unfinished overdue tasks.', '没有尚未完成的逾期任务。')]]) {
        const block = node('section', '', 'cal-review-section'), list = node('ul', '', 'review-list'); list.dataset.reviewList = key; block.append(node('h2', title), list); columns.append(block);
        for (const task of tasks) {
          const row = node('li'), link = node('a', task.text); link.href = `${window.matchMedia('(max-width: 819px)').matches ? 'todo-m.html' : 'todo.html'}?focus=todo&id=${encodeURIComponent(task.id)}`; row.append(link);
          if (key === 'overdue') row.append(Tasks.reviewControls(task, report, renderReview));
          list.append(row);
        }
        if (!tasks.length) list.append(node('li', empty, 'review-empty'));
      }
      host.append(node('p', t('Completion and focus use recorded dates. Older tasks without a completion date are excluded. Overdue work and Inbox show their current state.', '完成与专注按实际记录日期统计；没有完成日期的旧任务不计入。逾期任务与待整理数量显示当前状态。'), 'review-help'));

      reviewVersion = version;
    } catch (error) { report(error); }
  }
  const modes = document.querySelector('.cal-mode-switch');
  const viewButtons = modes.querySelectorAll('[data-calendar-view]');
  for (const button of viewButtons) {
    button.addEventListener('click', () => {
      const url = new URL(location.href);
      if (button.dataset.calendarView === 'review') url.searchParams.set('view', 'review');
      else if (isPhoneCalendar() && button.dataset.calendarView === 'grid') url.searchParams.set('view', 'grid');
      else {
        url.searchParams.delete('view');
        // The phone timeline never overwrites the user's desktop grid preference.
        if (!isPhoneCalendar()) window.DailySpaceView.write('calendar', { weekGrid: button.dataset.calendarView === 'grid' });
      }
      if (url.href !== location.href) history.pushState(history.state, '', url);
      render();
    });
  }
  window.addEventListener('popstate', () => render());
  for (const event of ['daily-space-user-sync-updated', 'daily-space-auth-updated', 'daily-space-focus-updated']) {
    window.addEventListener(event, renderReview);
  }
  window.addEventListener('storage', event => { if (event.key === window.DailySpaceFocusCore.KEY || event.key === null) renderReview(); });


  /** Comfortable default window; the grid widens when reminders fall outside it. */
  const HOUR_BASE_START = 8;
  const HOUR_BASE_END = 20;
  const DAYS_IN_WEEK = 7;

  const sidebarEl = document.getElementById("sidebar");
  const sidebarTrigger = document.getElementById("sidebar-trigger");
  const sidebarBackdrop = document.getElementById("sidebar-backdrop");
  const calendarTitleEl = document.getElementById("calendar-title");
  const calendarMetaEl = document.getElementById("calendar-meta");
  const calendarRangeLabel = document.getElementById("calendar-range-label");
  const calendarAddEventBtn = document.getElementById("calendar-add-event");
  const calSearchInput = document.getElementById("cal-search-input");
  const calSearchForm = document.getElementById("cal-search-form");
  const prevBtn = document.getElementById("calendar-prev");
  const nextBtn = document.getElementById("calendar-next");
  const todayBtn = document.getElementById("calendar-today");
  /** @type {"all" | "tasks" | "reminders"} */
  let calFilter = "all";
  let calSearchQuery = "";
  const selectedDayTitleEl = document.getElementById("selected-day-title");
  const selectedDayMetaEl = document.getElementById("selected-day-meta");
  const reminderForm = document.getElementById("reminder-form");
  const reminderInput = document.getElementById("reminder-input");
  const reminderStartInput = document.getElementById("reminder-start-time");
  const reminderEndInput = document.getElementById("reminder-end-time");
  const reminderPriorityInput = document.getElementById("reminder-priority");
  const reminderListEl = document.getElementById("reminder-list");
  const taskListEl = document.getElementById("task-list");
  const taskEmptyEl = document.getElementById("task-empty");
  const dayTaskForm = document.getElementById("day-task-form");
  const dayTaskInput = document.getElementById("day-task-input");
  const calendarOpenTodo = document.getElementById("calendar-open-todo");
  const calendarAlertsBtn = document.getElementById("calendar-alerts-btn");
  const weekAlldayEl = document.getElementById("week-allday");
  const weekHeadEl = document.getElementById("week-head");
  const weekHoursEl = document.getElementById("week-hours");
  const weekColsEl = document.getElementById("week-cols");
  const calUpcoming = document.getElementById("cal-upcoming");
  const calUpcomingText = document.getElementById("cal-upcoming-text");
  const calUpcomingTime = document.getElementById("cal-upcoming-time");
  const calDayBlocks = {
    tasks: document.querySelector(".cal-day-block:has(#day-task-form)"),
    reminders: document.querySelector(".cal-day-block:has(#reminder-form)"),
  };

  function id() {
    return typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID()
      : String(Date.now()) + Math.random();
  }

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function toIsoYmd(y, mo, d) {
    return `${y}-${pad2(mo)}-${pad2(d)}`;
  }

  function dateToIso(date) {
    return toIsoYmd(date.getFullYear(), date.getMonth() + 1, date.getDate());
  }

  function parseIso(iso) {
    const [y, mo, d] = iso.split("-").map(Number);
    return new Date(y, mo - 1, d);
  }

  function todayIso() {
    return dateToIso(new Date());
  }

  function mondayIndex(date) {
    return (date.getDay() + 6) % 7;
  }

  function startOfWeek(date) {
    const d = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12, 0, 0, 0);
    d.setDate(d.getDate() - mondayIndex(d));
    return d;
  }

  function weekDays() {
    return Array.from({ length: DAYS_IN_WEEK }, (_, i) => {
      const d = new Date(weekStart);
      d.setDate(weekStart.getDate() + i);
      return d;
    });
  }

  function weekEndIso() {
    const end = new Date(weekStart);
    end.setDate(weekStart.getDate() + (DAYS_IN_WEEK - 1));
    return dateToIso(end);
  }

  function isWeekend(date) {
    return mondayIndex(date) >= 5;
  }

  /**
   * Hour window wide enough to show every timed reminder in the visible week,
   * so an early-morning or late-night reminder is never silently dropped.
   * @param {string} startIso
   * @param {string} endIso
   */
  function weekHourWindow(startIso, endIso) {
    let start = HOUR_BASE_START;
    let end = HOUR_BASE_END;
    reminders.forEach((reminder) => {
      if (!reminder || !reminder.startTime) return;
      if (!isoInRange(reminder.date, startIso, endIso)) return;
      const startMin = minutesFromMidnight(reminder.startTime);
      if (Number.isFinite(startMin)) start = Math.min(start, Math.floor(startMin / 60));
      const endMin = reminder.endTime ? minutesFromMidnight(reminder.endTime) : startMin + 60;
      if (Number.isFinite(endMin)) end = Math.max(end, Math.ceil(endMin / 60));
    });
    todos.forEach((todo) => {
      if (!todo || todo.completed) return;
      if (todo.plannedDate) todo = { ...todo, dueDate: todo.plannedDate, dueTime: todo.plannedTime };
      if (!todo.dueTime || !todo.dueDate) return;
      if (!isoInRange(todo.dueDate, startIso, endIso)) return;
      const startMin = minutesFromMidnight(todo.dueTime);
      if (Number.isFinite(startMin)) {
        start = Math.min(start, Math.floor(startMin / 60));
        end = Math.max(end, Math.ceil((startMin + (todo.estimateMinutes || 60)) / 60));
      }
    });
    googleEvents.forEach((event) => {
      if (!event || !event.startTime || !event.date) return;
      if (!isoInRange(event.date, startIso, endIso)) return;
      const startMin = minutesFromMidnight(event.startTime);
      if (Number.isFinite(startMin)) {
        start = Math.min(start, Math.floor(startMin / 60));
        const endMin = event.endTime ? minutesFromMidnight(event.endTime) : startMin + 60;
        if (Number.isFinite(endMin)) end = Math.max(end, Math.ceil(endMin / 60));
      }
    });
    return { start: Math.max(0, start), end: Math.min(24, Math.max(end, start + 1)) };
  }

  function isoInRange(iso, startIso, endIso) {
    return iso >= startIso && iso <= endIso;
  }

  function minutesFromMidnight(time) {
    const [h, m] = time.split(":").map(Number);
    return h * 60 + m;
  }

  function eventTone(index) {
    const tones = ["a", "b", "c"];
    return tones[index % tones.length];
  }

  function formatWeekTitle() {
    const days = weekDays();
    const start = days[0];
    const end = days[days.length - 1];
    const sameMonth = start.getMonth() === end.getMonth();
    const monthYear = start.toLocaleDateString(uiLocale(), { month: "long", year: "numeric" });
    const weekNo = Math.ceil(
      ((start.getTime() - new Date(start.getFullYear(), 0, 1).getTime()) / 86400000 +
        mondayIndex(new Date(start.getFullYear(), 0, 1)) +
        1) /
        7
    );
    if (sameMonth) return `${monthYear} / W${weekNo}`;
    const startLabel = start.toLocaleDateString(uiLocale(), { month: "short", day: "numeric" });
    const endLabel = end.toLocaleDateString(uiLocale(), {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
    return `${startLabel} – ${endLabel}`;
  }

  function isPhoneCalendar() {
    return typeof window.matchMedia === "function" && window.matchMedia("(max-width: 819px)").matches;
  }

  function formatWeekRangeLabel() {
    if (isPhoneCalendar() && !isReview()) {
      const [year, month] = selectedDate.split("-").map(Number);
      if (window.matchMedia("(max-width: 360px)").matches && !isZhLocale()) return new Date(year, month - 1, 1).toLocaleDateString(uiLocale(), {month:"short",year:"numeric"});
      return formatMonthTitle(year, month);
    }
    const days = weekDays();
    const start = days[0];
    const end = days[days.length - 1];
    const opts = { month: "short", day: "numeric" };
    return `${start.toLocaleDateString(uiLocale(), opts)} – ${end.toLocaleDateString(uiLocale(), opts)}`;
  }

  function stayUpToDateTitle() { return t("Calendar", "日历"); }

  function setCalFilter(next) {
    calFilter = next === "tasks" || next === "reminders" ? next : "all";
    document.querySelectorAll(".cal-search-chip").forEach((chip) => {
      const active = chip.getAttribute("data-cal-filter") === calFilter;
      chip.classList.toggle("is-active", active);
    });
    if (calDayBlocks.tasks instanceof HTMLElement) {
      calDayBlocks.tasks.hidden = calFilter === "reminders";
    }
    if (calDayBlocks.reminders instanceof HTMLElement) {
      calDayBlocks.reminders.hidden = calFilter === "tasks";
    }
    render();
  }

  function matchesSearch(text) {
    const q = calSearchQuery.trim().toLowerCase();
    if (!q) return true;
    return String(text || "")
      .toLowerCase()
      .includes(q);
  }

  function formatDueDate(iso) {
    const [y, mo, da] = iso.split("-").map(Number);
    const dt = new Date(y, mo - 1, da);
    return dt.toLocaleDateString(uiLocale(), {
      year: "numeric",
      month: "long",
      day: "numeric",
    });
  }

  function formatMonthTitle(year, month) {
    return new Date(year, month - 1, 1).toLocaleDateString(uiLocale(), {
      month: "long",
      year: "numeric",
    });
  }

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

  function formatTimeRange(startTime, endTime) {
    const start = startTime ? formatClockTime(startTime) : "";
    const end = endTime ? formatClockTime(endTime) : "";
    if (start && end) return `${start}–${end}`;
    if (start) return t(`Starts ${start}`, `${start} 开始`);
    if (end) return t(`Due ${end}`, `${end} 截止`);
    return "";
  }

  function normalizePriority(value) {
    return value === "high" || value === "low" ? value : "medium";
  }

  function formatPriorityLabel(priority) {
    if (priority === "high") return t("High priority", "高优先级");
    if (priority === "low") return t("Low priority", "低优先级");
    return t("Medium priority", "中优先级");
  }

  /** @param {unknown} raw */
  function normalizeCategories(raw) {
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((c) => c && typeof c === "object" && typeof /** @type {any} */ (c).id === "string")
      .map((c) => {
        const x = /** @type {any} */ (c);
        return {
          id: x.id,
          name: typeof x.name === "string" ? x.name.trim().slice(0, 48) || "Untitled" : "Untitled",
        };
      });
  }

  /** @param {unknown} raw */
  function normalizeTodos(raw) {
    if (!Array.isArray(raw)) return [];
    return raw
      .filter(
        (t) =>
          t &&
          typeof t === "object" &&
          typeof /** @type {any} */ (t).id === "string" &&
          typeof /** @type {any} */ (t).text === "string" &&
          typeof /** @type {any} */ (t).completed === "boolean"
      )
      .map((t) => {
        const x = /** @type {any} */ (t);
        return {
          ...window.DailySpaceTaskFields?.fields(x),
          id: x.id,
          text: x.text.slice(0, 500),
          completed: x.completed,
          dueDate: typeof x.dueDate === "string" && ISO_DATE.test(x.dueDate) ? x.dueDate : null,
          dueTime: normalizeTime(x.dueTime),
          categoryId: typeof x.categoryId === "string" ? x.categoryId : null,
          repeat: window.DailySpaceTaskFields?.normalizeRepeat(x.repeat) || null,
          sourceReminderId: typeof x.sourceReminderId === "string" ? x.sourceReminderId : null,
          sourcePlannerId: typeof x.sourcePlannerId === "string" ? x.sourcePlannerId : null,
          externalEventId: typeof x.externalEventId === "string" ? x.externalEventId : null,
        };
      });
  }

  /** @param {unknown} raw */
  function normalizeReminders(raw) {
    if (!Array.isArray(raw)) return [];
    return raw
      .filter(
        (r) =>
          r &&
          typeof r === "object" &&
          typeof /** @type {any} */ (r).id === "string" &&
          typeof /** @type {any} */ (r).date === "string" &&
          ISO_DATE.test(/** @type {any} */ (r).date) &&
          typeof /** @type {any} */ (r).text === "string"
      )
      .map((r) => {
        const x = /** @type {any} */ (r);
        return {
          id: x.id,
          remindAt: Number.isFinite(x.remindAt) ? x.remindAt : null,
          date: x.date,
          text: x.text.trim().slice(0, 200),
          startTime: normalizeTime(x.startTime),
          endTime: normalizeTime(x.endTime),
          priority: normalizePriority(x.priority),
          linkedTodoId: typeof x.linkedTodoId === "string" ? x.linkedTodoId : null,
          externalEventId: typeof x.externalEventId === "string" ? x.externalEventId : null,
        };
      })
      .filter((r) => r.text);
  }

  function loadTodoState() {
    try {
      const raw = localStorage.getItem(STORAGE_TODO_APP);
      const parsed = raw ? JSON.parse(raw) : {};
      todoStore = parsed && typeof parsed === "object" ? parsed : {};
      todos = normalizeTodos(todoStore.todos);
      categories = normalizeCategories(todoStore.categories);
    } catch (_) {
      todoStore = {};
      todos = [];
      categories = [];
    }
  }

  function saveTodoState() {
    const payload = {
      ...todoStore,
      todos,
      categories,
      selectedCategoryKey:
        typeof todoStore.selectedCategoryKey === "string" ? todoStore.selectedCategoryKey : "__all__",
    };
    delete payload.illustrationsByCategory;
    delete payload.illustrationData;
    todoStore = payload;
    const beforeRaw = localStorage.getItem(STORAGE_TODO_APP);
    const afterRaw = JSON.stringify(payload);
    localStorage.setItem(STORAGE_TODO_APP, afterRaw);
    window.DailySpaceHistory?.capture(STORAGE_TODO_APP, beforeRaw, afterRaw);
    window.dispatchEvent(
      new CustomEvent("daily-space-agent-data-updated", { detail: { domains: ["todo"] } })
    );
  }

  function loadCalendarState() {
    try {
      const raw = localStorage.getItem(STORAGE_CALENDAR);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return;
      reminders = normalizeReminders(/** @type {any} */ (parsed).reminders);
      // Keep month aligned to last selected day for navigation persistence,
      // Selected day may be overridden by URL hash in focusTodayOnOpen().
      if (
        typeof /** @type {any} */ (parsed).selectedDate === "string" &&
        ISO_DATE.test(/** @type {any} */ (parsed).selectedDate)
      ) {
        selectedDate = /** @type {any} */ (parsed).selectedDate;
      }
      const selected = parseIso(selectedDate);
      calYear = selected.getFullYear();
      calMonth = selected.getMonth() + 1;
    } catch (_) {
      reminders = [];
    }
  }

  function focusTodayOnOpen() {
    const raw = String(window.location.hash || "").replace(/^#/, "");
    let iso = "";
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) iso = raw;
    else if (raw.startsWith("day=")) iso = raw.slice(4);
    if (iso && ISO_DATE.test(iso)) {
      selectedDate = iso;
    } else if (raw === "today") {
      selectedDate = todayIso();
    }
    const selected = parseIso(selectedDate);
    calYear = selected.getFullYear();
    calMonth = selected.getMonth() + 1;
    saveCalendarState();
  }

  function saveCalendarState() {
    if (!workspaceWritable()) return;
    const beforeRaw = localStorage.getItem(STORAGE_CALENDAR);
    const afterRaw = JSON.stringify({ version: 1, selectedDate, reminders });
    localStorage.setItem(STORAGE_CALENDAR, afterRaw);
    window.DailySpaceHistory?.capture(STORAGE_CALENDAR, beforeRaw, afterRaw);
    window.dispatchEvent(
      new CustomEvent("daily-space-agent-data-updated", { detail: { domains: ["calendar"] } })
    );
  }

  function categoryExists(categoryId) {
    return categories.some((cat) => cat.id === categoryId);
  }

  function categoryLabelById(categoryId) {
    const c = categories.find((cat) => cat.id === categoryId);
    return c ? c.name : "Uncategorized";
  }

  function taskCoveredByReminder(todo) {
    return Boolean(todo.sourceReminderId && reminders.some(reminder => reminder.id === todo.sourceReminderId && reminder.date === todo.dueDate));
  }
  function taskCoveredBySchedule(todo) {
    return (todo.sourceReminderId && reminders.some(reminder => reminder.id === todo.sourceReminderId && reminder.date === todo.dueDate)) ||
      (todo.externalEventId && googleEvents.some(event => event.id === todo.externalEventId && event.date === todo.dueDate));
  }
  function tasksOnDate(iso, covered) {
    return todos.flatMap(task => {
      if (task.plannedDate === iso) return [{ ...task, dueTime: task.plannedTime, text: t('Plan · ', '计划 · ') + task.text }];
      if (task.dueDate !== iso || covered(task)) return [];
      return [task.plannedDate ? { ...task, dueTime: null, text: t('Due · ', '截止 · ') + task.text + (task.dueTime ? ' · ' + task.dueTime : '') } : task];
    });
  }
  function todosDueOn(iso) {
    return tasksOnDate(iso, taskCoveredBySchedule);
  }

  function remindersForDate(iso) {
    return reminders
      .filter((reminder) => reminder.date === iso)
      .sort((a, b) =>
        (a.startTime || a.endTime || "99:99").localeCompare(b.startTime || b.endTime || "99:99")
      );
  }

  function selectDate(iso) {
    selectedDate = iso;
    const dt = parseIso(iso);
    calYear = dt.getFullYear();
    calMonth = dt.getMonth() + 1;
    weekStart = startOfWeek(dt);
    if (!isReview()) saveCalendarState();
    render();
  }

  function shiftWeek(delta) {
    const next = new Date(weekStart);
    next.setDate(weekStart.getDate() + delta * 7);
    weekStart = startOfWeek(next);
    const days = weekDays();
    const selected = parseIso(selectedDate);
    const inWeek = days.some((d) => dateToIso(d) === selectedDate);
    if (!inWeek) {
      selectedDate = dateToIso(days[0]);
      calYear = days[0].getFullYear();
      calMonth = days[0].getMonth() + 1;
      if (!isReview()) saveCalendarState();
    }
    render();
  }

  const weekPanels = () => [document.getElementById("week-head"), document.getElementById("week-grid")].filter(Boolean);

  /** A short slide in the direction of travel, so a week or day change does not hard-cut. */
  function slideIn(direction, nodes) {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const css = getComputedStyle(document.documentElement);
    const ms = parseFloat(css.getPropertyValue("--motion-base")) || 180;
    const easing = css.getPropertyValue("--ease-out").trim() || "cubic-bezier(0.22, 1, 0.36, 1)";
    nodes.forEach((node) => node?.animate?.([
      { transform: `translateX(${direction * 24}px)`, opacity: 0.35 },
      { transform: "translateX(0)", opacity: 1 },
    ], { duration: ms, easing }));
  }

  function shiftDay(delta) {
    const next = parseIso(selectedDate);
    next.setDate(next.getDate() + delta);
    selectDate(dateToIso(next));
  }

  /**
   * Phone: swipe the week strip to change week, or the day agenda to change day.
   * Vertical scrolling is untouched; only a clearly horizontal swipe navigates.
   */
  function setupSwipeNavigation() {
    const phone = matchMedia("(max-width: 819px)");
    const composer = document.getElementById("cal-composer");
    const bind = (el, onSwipe) => {
      if (!el) return;
      let start = null;
      el.addEventListener("touchstart", (event) => {
        // The time grid pans across seven days. Only the compact week strip pages by swipe.
        if (el === weekHeadEl && document.body.classList.contains('cal-grid')) { start = null; return; }
        if (!phone.matches || event.touches.length !== 1 || event.target.closest("input, textarea, select, [contenteditable='true'], .task-swipe-actions")) { start = null; return; }
        start = { x: event.touches[0].clientX, y: event.touches[0].clientY, t: Date.now() };
      }, { passive: true });
      el.addEventListener("touchend", (event) => {
        const touch = event.changedTouches[0];
        if (!start || !touch) return;
        const dx = touch.clientX - start.x, dy = touch.clientY - start.y, quick = Date.now() - start.t < 700;
        start = null;
        if (quick && Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy) * 1.8) onSwipe(dx < 0 ? 1 : -1);
      }, { passive: true });
      el.addEventListener("touchcancel", () => { start = null; }, { passive: true });
    };
    bind(weekHeadEl, (direction) => { shiftWeek(direction); slideIn(direction, weekPanels()); });
    bind(composer, (direction) => { shiftDay(direction); slideIn(direction, [composer]); });
  }

  function goToday() {
    selectDate(todayIso());
  }

  function addReminder(text, startTime, endTime, priority) {
    const trimmed = text.trim();
    if (!trimmed) return;
    const start = normalizeTime(startTime);
    const end = normalizeTime(endTime);
    if (start && end && end < start) {
      // Anchored to the field instead of a blocking alert.
      reminderEndInput.setCustomValidity(
        t("End time should be later than start time.", "结束时间需要晚于开始时间。")
      );
      reminderEndInput.reportValidity();
      reminderEndInput.focus();
      return;
    }
    reminders.unshift({
      id: id(),
      date: selectedDate,
      text: trimmed.slice(0, 200),
      startTime: start,
      endTime: end,
      priority: normalizePriority(priority),
      linkedTodoId: null,
      externalEventId: null,
    });
    saveCalendarState();
    if (window.DailySpaceTasks && typeof window.DailySpaceTasks.syncLinkedWork === "function") {
      window.DailySpaceTasks.syncLinkedWork({ from: "calendar", silent: true });
    }
    const created = reminders[0];
    if (window.DailySpaceTasks && typeof window.DailySpaceTasks.pushExternalEvent === "function") {
      window.DailySpaceTasks.pushExternalEvent({
        text: created.text,
        date: created.date,
        startTime: created.startTime,
        endTime: created.endTime,
      }).then((event) => {
        if (!event || !event.id) return;
        created.externalEventId = event.id;
        saveCalendarState();
      });
    }
    reminderInput.value = "";
    reminderStartInput.value = "";
    reminderEndInput.value = "";
    if (reminderPriorityInput instanceof HTMLSelectElement) reminderPriorityInput.value = "medium";
    render();
  }

  function removeReminder(reminderId) {
    const index = reminders.findIndex((reminder) => reminder.id === reminderId);
    if (index === -1) return;
    const removed = reminders[index];
    reminders = reminders.filter((reminder) => reminder.id !== reminderId);
    saveCalendarState();
    render();
    window.DailySpaceUndo?.offer("Reminder deleted", () => {
      reminders.splice(Math.min(index, reminders.length), 0, removed);
      saveCalendarState();
      render();
    });
  }

  function toggleTask(todoId) {
    const todo = todos.find((t) => t.id === todoId);
    if (!todo) return;
    const completing = !todo.completed;
    todo.completed = completing;
    todo.completedAt = completing ? Date.now() : null;
    const nextDue = completing ? window.DailySpaceTaskFields.nextOccurrenceDate(todo, { today: todayIso(), completedOn: todayIso() }) : null;
    if (nextDue) {
      todos.unshift({
        ...todo,
        ...window.DailySpaceTaskFields?.recurrence(todo),
        sourceMailId: null,
        sourceMailUrl: null,
        sourceTripId: null,
        sourceTripName: null,
        sourceTripDate: null,
        id: id(),
        completed: false,
        dueDate: nextDue,
        sourceReminderId: null,
        sourcePlannerId: null,
        externalEventId: null,
      });
    }
    saveTodoState();
    if (window.DailySpaceTasks && typeof window.DailySpaceTasks.syncLinkedWork === "function") {
      window.DailySpaceTasks.syncLinkedWork({ from: "todo", silent: true });
    }
    render();
  }

  function removeTask(todoId) {
    const removed = todos.find(task => task.id === todoId);
    if (!removed) return;
    todos = todos.filter((t) => t.id !== todoId);
    saveTodoState();
    render();
    window.DailySpaceUndo?.offer(t("Task deleted", "已删除任务"), () => {
      loadTodoState();
      if (!todos.some(task => task.id === todoId)) todos.push(removed);
      saveTodoState(); render();
    });
  }

  /* ---------- Time-blocking: drag tasks and reminders onto the week grid ---------- */
  const ALLDAY_CHIP_LIMIT = 3;
  const SNAP_MINUTES = 15;
  let dragClickPending = false;

  /** The click that ends a drag must not also open or delete the item. */
  function consumeDragClick() {
    if (!dragClickPending) return false;
    dragClickPending = false;
    return true;
  }

  function minutesToTime(total) {
    const value = Math.max(0, Math.min(24 * 60 - 1, Math.round(total)));
    return `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
  }

  function workspaceWritable() {
    const root = document.documentElement.dataset;
    return window.DailySpaceWorkbenchPreferences?.ready() !== false && root.workspaceLocked !== "true" && root.workspaceReady !== "false";
  }

  /** Move a task or reminder to a day and start time; offers Undo. */
  function moveScheduleItem(kind, itemId, iso, startMin) {
    if (!workspaceWritable() || !ISO_DATE.test(iso || "")) return false;
    const time = minutesToTime(startMin);
    if (kind === "task") {
      loadTodoState();
      const task = todos.find((item) => item.id === itemId);
      if (!task || task.completed) return false;
      if (task.plannedDate === iso && task.plannedTime === time) return false;
      const before = { plannedDate: task.plannedDate, plannedTime: task.plannedTime };
      Object.assign(task, { plannedDate: iso, plannedTime: time });
      saveTodoState();
      window.DailySpaceTasks?.syncLinkedWork({ from: "todo", silent: true });
      loadTodoState();
      render();
      window.DailySpaceUndo?.offer(t(`Moved to ${formatClockTime(time)}`, `已移到 ${formatClockTime(time)}`), () => {
        loadTodoState();
        const current = todos.find((item) => item.id === itemId);
        if (!workspaceWritable() || current?.plannedDate !== iso || current.plannedTime !== time) return;
        Object.assign(current, before);
        saveTodoState();
        window.DailySpaceTasks?.syncLinkedWork({ from: "todo", silent: true });
        loadTodoState();
        render();
      });
      return true;
    }
    const reminder = reminders.find((item) => item.id === itemId);
    if (!reminder || !reminder.startTime) return false;
    const oldStart = minutesFromMidnight(reminder.startTime);
    const length = reminder.endTime ? minutesFromMidnight(reminder.endTime) - oldStart : 0;
    const endTime = reminder.endTime && length > 0 ? minutesToTime(Math.min(startMin + length, 24 * 60 - 1)) : reminder.endTime;
    if (reminder.date === iso && reminder.startTime === time) return false;
    const before = { date: reminder.date, startTime: reminder.startTime, endTime: reminder.endTime };
    Object.assign(reminder, { date: iso, startTime: time, endTime });
    saveCalendarState();
    window.DailySpaceTasks?.syncLinkedWork({ from: "calendar", silent: true });
    render();
    window.DailySpaceUndo?.offer(t(`Moved to ${formatClockTime(time)}`, `已移到 ${formatClockTime(time)}`), () => {
      const current = reminders.find((item) => item.id === itemId);
      if (!current) return;
      Object.assign(current, before);
      saveCalendarState();
      window.DailySpaceTasks?.syncLinkedWork({ from: "calendar", silent: true });
      render();
    });
    return true;
  }

  function shiftIso(iso, days) {
    const date = parseIso(iso);
    date.setDate(date.getDate() + days);
    return dateToIso(date);
  }

  /**
   * Pointer drag (mouse or pen; touch keeps scrolling the grid) with a snapped
   * preview, plus Alt+arrow keys: Up/Down move by 15 minutes, Left/Right by a day.
   */
  function attachScheduleDrag(element, item) {
    const { rangeStart, rangeEnd, rangeSpan } = item.range;
    const duration = Math.max(SNAP_MINUTES, Math.min(item.duration || 60, rangeSpan));
    element.classList.add("cal-draggable");

    element.addEventListener("keydown", (event) => {
      if (!event.altKey || !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) return;
      event.preventDefault();
      const base = item.startMin == null ? 9 * 60 - (event.key === "ArrowDown" ? SNAP_MINUTES : 0) : item.startMin;
      let iso = item.iso, start = base;
      if (event.key === "ArrowUp") start = Math.max(0, base - SNAP_MINUTES);
      if (event.key === "ArrowDown") start = Math.min(24 * 60 - SNAP_MINUTES, base + SNAP_MINUTES);
      if (event.key === "ArrowLeft") iso = shiftIso(item.iso, -1);
      if (event.key === "ArrowRight") iso = shiftIso(item.iso, 1);
      if (!moveScheduleItem(item.kind, item.id, iso, start)) return;
      const selector = item.kind === "task" ? `[data-task-id="${CSS.escape(item.id)}"]` : `[data-grid-reminder-id="${CSS.escape(item.id)}"]`;
      weekColsEl.querySelector(selector)?.focus();
    });

    element.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || event.pointerType === "touch" || !workspaceWritable()) return;
      const sourceRect = element.getBoundingClientRect();
      const colRect = element.parentElement.getBoundingClientRect();
      const minutesPerPixel = rangeSpan / colRect.height;
      // Keep the point you grabbed under the pointer; a chip is picked up by its top edge.
      const grabOffset = item.startMin == null ? 0 : (event.clientY - sourceRect.top) * minutesPerPixel;
      const origin = { x: event.clientX, y: event.clientY };
      let dragging = false, preview = null, target = null;
      try { element.setPointerCapture?.(event.pointerId); } catch (_) { /* pointer already released */ }

      const slotAt = (x, y) => {
        const col = [...weekColsEl.children].find((candidate) => {
          const rect = candidate.getBoundingClientRect();
          return x >= rect.left && x < rect.right;
        });
        if (!col || !col.dataset.date) return null;
        const rect = col.getBoundingClientRect();
        if (y < rect.top || y >= rect.bottom) return null;
        const raw = rangeStart + ((y - rect.top) / rect.height) * rangeSpan - grabOffset;
        const snapped = Math.round(raw / SNAP_MINUTES) * SNAP_MINUTES;
        const start = Math.max(rangeStart, Math.min(rangeEnd - Math.min(duration, rangeSpan), snapped));
        return { col, iso: col.dataset.date, start };
      };

      const move = (moveEvent) => {
        if (!dragging) {
          if (Math.hypot(moveEvent.clientX - origin.x, moveEvent.clientY - origin.y) < 5) return;
          dragging = true;
          element.classList.add("is-dragging");
          document.body.classList.add("cal-is-dragging");
          preview = document.createElement("div");
          preview.className = "cal-drop-preview";
          preview.setAttribute("aria-hidden", "true");
        }
        moveEvent.preventDefault();
        target = slotAt(moveEvent.clientX, moveEvent.clientY);
        if (!target) { preview.remove(); return; }
        if (preview.parentElement !== target.col) target.col.appendChild(preview);
        const end = Math.min(target.start + duration, rangeEnd);
        preview.style.top = `${((target.start - rangeStart) / rangeSpan) * 100}%`;
        preview.style.height = `${((end - target.start) / rangeSpan) * 100}%`;
        preview.textContent = formatTimeRange(minutesToTime(target.start), minutesToTime(end));
      };

      const finish = (endEvent) => {
        element.removeEventListener("pointermove", move);
        element.removeEventListener("pointerup", finish);
        element.removeEventListener("pointercancel", finish);
        if (!dragging) return;
        // The browser fires that click in the same task as pointerup; later clicks are real.
        dragClickPending = true;
        setTimeout(() => { dragClickPending = false; }, 0);
        preview?.remove();
        element.classList.remove("is-dragging");
        document.body.classList.remove("cal-is-dragging");
        if (endEvent.type === "pointerup" && target) moveScheduleItem(item.kind, item.id, target.iso, target.start);
      };

      element.addEventListener("pointermove", move);
      element.addEventListener("pointerup", finish);
      element.addEventListener("pointercancel", finish);
    });
  }

  function markSpan(block, start, end) {
    block.dataset.spanStart = String(start);
    block.dataset.spanEnd = String(Math.max(end, start + 20));
  }

  /** Overlapping items in a day share its width side by side instead of covering each other. */
  function layoutColumnLanes(col) {
    // At 88px per hour, the minimum 44px hit area occupies half an hour.
    const blocks = [...col.querySelectorAll(":scope > .cal-event")]
      .map((el) => ({ el, start: Number(el.dataset.spanStart), end: Math.max(Number(el.dataset.spanEnd), Number(el.dataset.spanStart) + 30) }))
      .filter((item) => Number.isFinite(item.start) && Number.isFinite(item.end))
      .sort((a, b) => a.start - b.start || b.end - a.end);
    let maxLanes = 1;
    let cluster = [], clusterEnd = -1;
    const flush = () => {
      const laneEnds = [];
      cluster.forEach((item) => {
        let lane = laneEnds.findIndex((end) => end <= item.start);
        if (lane === -1) { lane = laneEnds.length; laneEnds.push(0); }
        laneEnds[lane] = item.end;
        item.lane = lane;
      });
      const lanes = laneEnds.length;
      maxLanes = Math.max(maxLanes, lanes);
      cluster.forEach((item) => {
        if (lanes === 1) { item.el.style.removeProperty("width"); item.el.style.removeProperty("left"); item.el.style.removeProperty("right"); return; }
        item.el.style.left = `calc(0.25rem + (100% - 0.5rem) * ${item.lane} / ${lanes})`;
        item.el.style.width = `calc((100% - 0.5rem) / ${lanes} - 2px)`;
        item.el.style.right = "auto";
      });
      cluster = [];
    };
    blocks.forEach((item) => {
      if (cluster.length && item.start >= clusterEnd) flush();
      cluster.push(item);
      clusterEnd = Math.max(clusterEnd, item.end);
    });
    if (cluster.length) flush();
    return maxLanes;
  }

  function renderWeekGrid() {
    if (!weekHeadEl || !weekAlldayEl || !weekHoursEl || !weekColsEl) return;

    const days = weekDays();
    const today = todayIso();
    const startIso = dateToIso(days[0]);
    const endIso = weekEndIso();

    if (calendarTitleEl) calendarTitleEl.textContent = stayUpToDateTitle();
    if (calendarRangeLabel) calendarRangeLabel.textContent = formatWeekRangeLabel();
    const dueThisWeek = todos.filter(
      (todo) =>
        ((todo.plannedDate && isoInRange(todo.plannedDate, startIso, endIso)) || (todo.dueDate && isoInRange(todo.dueDate, startIso, endIso) && !taskCoveredBySchedule(todo))) &&
        matchesSearch(todo.text) &&
        calFilter !== "reminders"
    ).length;
    const remindersThisWeek = reminders.filter(
      (reminder) =>
        isoInRange(reminder.date, startIso, endIso) &&
        matchesSearch(reminder.text) &&
        calFilter !== "tasks"
    ).length;
    const googleThisWeek = googleEvents.filter(
      (event) => isoInRange(event.date, startIso, endIso) && matchesSearch(event.title) && calFilter !== "tasks"
    ).length;
    if (calendarMetaEl) {
      const q = calSearchQuery.trim();
      const googleBit = googleThisWeek
        ? ` · ${googleThisWeek} ${googleThisWeek === 1 ? "Google event" : "Google events"}`
        : "";
      calendarMetaEl.textContent = q
        ? `Filtered · ${dueThisWeek} ${dueThisWeek === 1 ? "task" : "tasks"} · ${remindersThisWeek} ${remindersThisWeek === 1 ? "reminder" : "reminders"}${googleBit}`
        : `${dueThisWeek} ${dueThisWeek === 1 ? "task" : "tasks"} · ${remindersThisWeek} ${remindersThisWeek === 1 ? "reminder" : "reminders"}${googleBit} this week`;
    }

    const weekGrid = document.getElementById("week-grid");
    const weekEmptyEl = document.getElementById("cal-week-empty");
    const weekIsEmpty = dueThisWeek === 0 && remindersThisWeek === 0 && googleThisWeek === 0;
    if (weekGrid) weekGrid.classList.toggle("is-empty", weekIsEmpty);
    if (weekEmptyEl) weekEmptyEl.hidden = !weekIsEmpty;

    const refocusDay = weekHeadEl.contains(document.activeElement);
    weekHeadEl.innerHTML = `<div class="cal-week-corner" aria-hidden="true"></div>`;
    days.forEach((day, index) => {
      const iso = dateToIso(day);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "cal-week-day";
      btn.dataset.date = iso;
      if (iso === today) btn.classList.add("is-today");
      if (iso === selectedDate) {
        btn.classList.add("is-selected");
        weekHeadEl.style.setProperty("--cal-index", String(index));
      }
      btn.setAttribute("aria-pressed", String(iso === selectedDate));
      if (iso === today) btn.setAttribute("aria-current", "date");
      const count = window.DailySpaceCalendar.getDateCounts(iso).total;
      btn.classList.toggle("has-items", count > 0);
      btn.setAttribute("aria-label", day.toLocaleDateString(uiLocale(), { dateStyle: "full" }) +
        (count ? t(`, ${count} scheduled`, `，${count} 项安排`) : ""));
      const wd = day.toLocaleDateString(uiLocale(), { weekday: "short" });
      if (isWeekend(day)) btn.dataset.weekend = "true";
      btn.innerHTML =
        `<span class="cal-week-day-wd">${wd}</span>` +
        `<span class="cal-week-day-num">${day.getDate()}</span>`;
      btn.addEventListener("click", () => window.DailySpaceCalendar.selectDate(iso));
      weekHeadEl.appendChild(btn);
    });
    const selectedDayBtn = weekHeadEl.querySelector(".cal-week-day.is-selected");
    if (refocusDay) selectedDayBtn?.focus({preventScroll: true});
    if (selectedDayBtn && typeof selectedDayBtn.scrollIntoView === "function") {
      selectedDayBtn.scrollIntoView({ inline: "center", block: "nearest", behavior: "instant" });
    }

    const { start: hourStart, end: hourEnd } = weekHourWindow(startIso, endIso);
    const hourCount = hourEnd - hourStart;
    let weekLanes = 1;
    weekGrid.style.setProperty("--cal-day-count", String(days.length));
    const allDayLabel = document.createElement("span");
    allDayLabel.className = "cal-allday-label";
    allDayLabel.textContent = t("All-day", "全天");
    weekAlldayEl.replaceChildren(allDayLabel);
    weekHoursEl.style.setProperty("--cal-hour-count", String(hourCount));
    weekHoursEl.innerHTML = "";
    for (let h = hourStart; h < hourEnd; h += 1) {
      const label = document.createElement("div");
      label.className = "cal-hour-label";
      label.textContent = formatWeekHourLabel(h);
      weekHoursEl.appendChild(label);
    }

    weekColsEl.style.setProperty("--cal-hour-count", String(hourCount));
    weekColsEl.style.setProperty("--cal-day-count", String(days.length));
    weekColsEl.innerHTML = "";
    const rangeStart = hourStart * 60;
    const rangeEnd = hourEnd * 60;
    const rangeSpan = rangeEnd - rangeStart;

    const shownTaskEvents = new Set();
    days.forEach((day, dayIndex) => {
      const iso = dateToIso(day);
      const col = document.createElement("div");
      col.className = "cal-col" + (iso === selectedDate ? " is-selected" : "");
      col.dataset.date = iso;
      if (isWeekend(day)) col.dataset.weekend = "true";
      col.addEventListener("click", (event) => {
        if (event.target !== col) return;
        selectDate(iso);
        if (isPhoneCalendar()) return;
        if (reminderStartInput instanceof HTMLInputElement && !reminderStartInput.value) {
          reminderStartInput.value = "09:00";
        }
        if (reminderInput) reminderInput.focus();
      });

      // A task dayfly pushed to Google stays a draggable task here, not a read-only Google link.
      const dayTasks = tasksOnDate(iso,taskCoveredByReminder).filter(
        (task) => !task.completed && matchesSearch(task.text) && calFilter !== "reminders"
      );
      dayTasks.forEach((task) => { if (task.externalEventId) shownTaskEvents.add(task.externalEventId); });
      const timedTasks = dayTasks.filter((task) => task.dueTime);
      const untimedTasks = dayTasks.filter((task) => !task.dueTime);
      const allDayCell = document.createElement("div");
      allDayCell.className = "cal-allday-cell";
      allDayCell.dataset.date = iso;
      allDayCell.setAttribute("role", "group");
      allDayCell.setAttribute("aria-label", day.toLocaleDateString(uiLocale(), { weekday: "long", month: "short", day: "numeric" }));
      weekAlldayEl.appendChild(allDayCell);
      const chipLimit = untimedTasks.length > ALLDAY_CHIP_LIMIT ? ALLDAY_CHIP_LIMIT - 1 : ALLDAY_CHIP_LIMIT;
      untimedTasks.slice(0, chipLimit).forEach((task) => {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "cal-allday";
        chip.dataset.taskId = task.id;
        chip.textContent = task.text;
        chip.title = t(`${task.text} · drag into an hour to schedule`, `${task.text} · 拖到时间格即可安排`);
        chip.setAttribute("aria-label", t(`${task.text}, unscheduled. Alt+Down to schedule at 9:00`, `${task.text}，未安排时间。Alt+下方向键安排到 9:00`));
        chip.addEventListener("click", (e) => {
          e.stopPropagation();
          if (consumeDragClick()) return;
          selectDate(iso);
        });
        attachScheduleDrag(chip, { kind: "task", id: task.id, iso, startMin: null, duration: task.estimateMinutes || 60, range: { rangeStart, rangeEnd, rangeSpan } });
        allDayCell.appendChild(chip);
      });
      if (untimedTasks.length > chipLimit) {
        const more = document.createElement("button");
        more.type = "button";
        more.className = "cal-allday cal-allday-more";
        const rest = untimedTasks.length - chipLimit;
        more.textContent = t(`+${rest} more`, `还有 ${rest} 项`);
        more.title = untimedTasks.slice(chipLimit).map((task) => task.text).join(", ");
        more.addEventListener("click", (e) => { e.stopPropagation(); selectDate(iso); });
        allDayCell.appendChild(more);
      }

      timedTasks.forEach((task) => {
        const startMin = minutesFromMidnight(task.dueTime);
        const endMin = Math.min(startMin + (task.estimateMinutes || 60), 24 * 60);
        const clampedStart = Math.max(startMin, rangeStart);
        const clampedEnd = Math.min(endMin, rangeEnd);
        if (clampedEnd <= rangeStart || clampedStart >= rangeEnd) return;
        const block = document.createElement("button");
        block.type = "button";
        block.className = "cal-event cal-event-task";
        block.dataset.taskId = task.id;
        markSpan(block, clampedStart, clampedEnd);
        if (task.priority === "high") block.dataset.priority = "high";
        block.style.top = `${((clampedStart - rangeStart) / rangeSpan) * 100}%`;
        block.style.height = `${((clampedEnd - clampedStart) / rangeSpan) * 100}%`;
        block.innerHTML = `<span class="cal-event-title"></span><span class="cal-event-time"></span>`;
        block.querySelector(".cal-event-title").textContent = task.text;
        block.querySelector(".cal-event-time").textContent = formatClockTime(task.dueTime);
        block.title = t(`${task.text} · drag to move`, `${task.text} · 拖动可改时间`);
        block.setAttribute("aria-label", t(`Task ${task.text} at ${formatClockTime(task.dueTime)}. Alt+arrow keys move it`, `任务 ${task.text}，${formatClockTime(task.dueTime)}。Alt+方向键可移动`));
        block.addEventListener("click", (e) => {
          e.stopPropagation();
          if (consumeDragClick()) return;
          selectDate(iso);
        });
        attachScheduleDrag(block, { kind: "task", id: task.id, iso, startMin, duration: task.estimateMinutes || 60, range: { rangeStart, rangeEnd, rangeSpan } });
        col.appendChild(block);
      });

      const dayReminders = remindersForDate(iso).filter(
        (r) => r.startTime && matchesSearch(r.text) && calFilter !== "tasks"
      );
      dayReminders.forEach((reminder, index) => {
        const startMin = minutesFromMidnight(reminder.startTime);
        let endMin = reminder.endTime
          ? minutesFromMidnight(reminder.endTime)
          : startMin + 60;
        if (endMin <= startMin) endMin = startMin + 30;
        const clampedStart = Math.max(startMin, rangeStart);
        const clampedEnd = Math.min(endMin, rangeEnd);
        if (clampedEnd <= rangeStart || clampedStart >= rangeEnd) return;

        const top = ((clampedStart - rangeStart) / rangeSpan) * 100;
        const height = ((clampedEnd - clampedStart) / rangeSpan) * 100;
        const block = document.createElement("button");
        block.type = "button";
        block.className = "cal-event";
        block.dataset.tone = eventTone(index + dayIndex);
        markSpan(block, clampedStart, clampedEnd);
        block.style.top = `${top}%`;
        block.style.height = `${height}%`;
        block.innerHTML =
          `<span class="cal-event-title"></span>` +
          `<span class="cal-event-time"></span>`;
        block.querySelector(".cal-event-title").textContent = reminder.text;
        block.querySelector(".cal-event-time").textContent =
          formatTimeRange(reminder.startTime, reminder.endTime) || reminder.startTime;
        block.title = isPhoneCalendar() ? t("View day", "查看当天") : t("Click to delete reminder · drag to move", "点击删除提醒 · 拖动可改时间");
        block.dataset.gridReminderId = reminder.id;
        block.addEventListener("click", (e) => {
          e.stopPropagation();
          if (consumeDragClick()) return;
          if (isPhoneCalendar()) {
            // Touch opens the day. Destructive actions stay behind the agenda's menu.
            selectDate(iso);
            taskListEl.querySelector(`[data-reminder-id="${CSS.escape(reminder.id)}"] summary`)?.focus();
            return;
          }
          removeReminder(reminder.id);
        });
        attachScheduleDrag(block, { kind: "reminder", id: reminder.id, iso, startMin, duration: endMin - startMin, range: { rangeStart, rangeEnd, rangeSpan } });
        col.appendChild(block);
      });

      const knownExternal = new Set([
        ...reminders.map((item) => item.externalEventId).filter(Boolean),
        ...shownTaskEvents,
      ]);
      googleEvents
        .filter(
          (event) =>
            event.date === iso &&
            event.startTime &&
            matchesSearch(event.title) &&
            calFilter !== "tasks" &&
            !knownExternal.has(event.id)
        )
        .forEach((event, index) => {
          const startMin = minutesFromMidnight(event.startTime);
          let endMin = event.endTime ? minutesFromMidnight(event.endTime) : startMin + 60;
          if (endMin <= startMin) endMin = startMin + 30;
          const clampedStart = Math.max(startMin, rangeStart);
          const clampedEnd = Math.min(endMin, rangeEnd);
          if (clampedEnd <= rangeStart || clampedStart >= rangeEnd) return;
          const top = ((clampedStart - rangeStart) / rangeSpan) * 100;
          const height = ((clampedEnd - clampedStart) / rangeSpan) * 100;
          const block = document.createElement("a");
          block.className = "cal-event cal-event-external";
          block.dataset.tone = eventTone(index + dayIndex + 3);
          markSpan(block, clampedStart, clampedEnd);
          block.style.top = `${top}%`;
          block.style.height = `${height}%`;
          block.href = event.htmlLink || "calendar.html";
          if (event.htmlLink) {
            block.target = "_blank";
            block.rel = "noopener noreferrer";
          }
          block.innerHTML =
            `<span class="cal-event-title"></span>` + `<span class="cal-event-time"></span>`;
          block.querySelector(".cal-event-title").textContent = event.title;
          block.querySelector(".cal-event-time").textContent =
            formatTimeRange(event.startTime, event.endTime) || event.startTime;
          block.title = event.source === "outlook" ? "Outlook calendar" : "Google Calendar";
          block.addEventListener("click", (e) => e.stopPropagation());
          col.appendChild(block);
        });

      weekLanes = Math.max(weekLanes, layoutColumnLanes(col));
      weekColsEl.appendChild(col);
    });
    weekGrid.style.setProperty("--cal-max-lanes", String(weekLanes));
  }

  function renderTodosPanel() {
    // Side Todos rail removed — selected-day tasks render in the composer.
  }

  function renderUpcoming() {
    if (!calUpcoming || !calUpcomingText || !calUpcomingTime) return;
    const startIso = dateToIso(weekStart);
    const endIso = weekEndIso();
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const today = todayIso();
    const upcoming = reminders
      .filter((r) => isoInRange(r.date, startIso, endIso) && r.startTime)
      .filter((r) => {
        if (r.date > today) return true;
        if (r.date < today) return false;
        return minutesFromMidnight(r.startTime) >= nowMin;
      })
      .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime))[0];

    if (!upcoming) {
      calUpcoming.hidden = true;
      return;
    }
    calUpcoming.hidden = false;
    calUpcomingText.textContent = upcoming.text;
    calUpcomingTime.textContent =
      (upcoming.date === today ? "Today" : formatDueDate(upcoming.date)) +
      " · " +
      (formatTimeRange(upcoming.startTime, upcoming.endTime) || upcoming.startTime);
  }

  function addTaskForSelectedDay(text) {
    const trimmed = String(text || "").trim().slice(0, 500);
    if (!trimmed) return;
    todos.unshift({
      ...window.DailySpaceTaskFields.fields({ createdAt: Date.now() }),
      id: id(),
      text: trimmed,
      completed: false,
      dueDate: selectedDate,
      categoryId: null,
    });
    saveTodoState();
    render();
  }

  // Keep keyboard order identical to the visible timeline, including linked calendar entries.
  function externalEventsOn(iso) {
    if (calFilter === "tasks") return [];
    const linked = new Set(reminders.map(item => item.externalEventId).filter(Boolean));
    for (const task of todos) {
      if (task.plannedDate === iso && task.externalEventId) linked.add(task.externalEventId);
    }
    return googleEvents.filter(event => event.date === iso && !linked.has(event.id) && matchesSearch(event.title));
  }

  function buildExternalItem(event) {
    const li = reviewNode("li", "", "calendar-list-item");
    const main = reviewNode("div", "", "calendar-item-main");
    const name = reviewNode(/^https:\/\//i.test(event.htmlLink) ? "a" : "span", event.title, "calendar-item-text");
    if (name instanceof HTMLAnchorElement) {
      name.href = event.htmlLink;
      name.target = "_blank";
      name.rel = "noopener noreferrer";
    }
    const origin = event.source === "outlook" ? "Outlook" : "Google Calendar";
    main.append(name, reviewNode("span", [formatTimeRange(event.startTime, event.endTime), origin].filter(Boolean).join(" · "), "calendar-item-sub"));
    li.append(main);
    return li;
  }

  function renderSelectedDay() {
    const date = parseIso(selectedDate);
    const dayTasks = calFilter === "reminders" ? [] : todosDueOn(selectedDate).filter(task => matchesSearch(task.text));
    const dayReminders = calFilter === "tasks" ? [] : remindersForDate(selectedDate).filter(item => matchesSearch(item.text));
    const agenda = [
      ...dayTasks.map(task => ({ node: buildTodoItem(task), time: task.dueTime, duration: task.estimateMinutes })),
      ...dayReminders.map(item => ({ node: buildReminderItem(item), time: item.startTime, end: item.endTime })),
      ...externalEventsOn(selectedDate).map(event => ({ node: buildExternalItem(event), time: event.startTime, end: event.endTime })),
    ];
    agenda.sort((a, b) => (a.time || "99:99").localeCompare(b.time || "99:99"));
    const today = selectedDate === todayIso();
    const dayLabel = date.toLocaleDateString(uiLocale(), { month: "long", day: "numeric" });
    const weekday = date.toLocaleDateString(uiLocale(), {weekday:"short"});
    selectedDayTitleEl.replaceChildren(dayLabel, reviewNode("small", " " + weekday, "cal-weekday"));
    selectedDayMetaEl.textContent = t(`${agenda.length} scheduled`, `${agenda.length} 项安排`);
    calendarOpenTodo.hidden = !today;
    const done = dayTasks.filter(task => task.completed).length;
    document.getElementById("cal-month-number").textContent = date.toLocaleDateString(uiLocale(), { month: "long" });
    document.getElementById("cal-month-year").textContent = String(date.getFullYear());
    document.getElementById("cal-day-count").textContent = selectedDayMetaEl.textContent;
    document.getElementById("cal-day-completed").textContent = t(`${done} completed`, `${done} 已完成`);

    taskListEl.replaceChildren(...agenda.map(({node, time, end, duration}) => {
      const clock = reviewNode(time ? "time" : "span", time || t("Anytime", "待安排"), "cal-clock");
      if (time) {
        clock.dateTime = time;
        const start = minutesFromMidnight(time);
        // A deadline alone doesn't imply an active work session.
        const finish = end ? minutesFromMidnight(end) : start + Number(duration || 0);
        if (finish > start && !node.classList.contains("completed")) {
          node.dataset.fromMinute = String(start);
          node.dataset.toMinute = String(Math.min(1440, finish));
        }
      }
      node.prepend(clock);
      return node;
    }));
    taskListEl.hidden = agenda.length === 0;
    taskEmptyEl.hidden = !taskListEl.hidden;
    taskEmptyEl.textContent = calSearchQuery.trim() || calFilter !== "all"
      ? t("Nothing matches on this day.", "当天没有匹配的安排。")
      : t("Nothing scheduled for this day.", "这一天还没有安排。");
    refreshCurrentEvent();
  }

  function refreshCurrentEvent() {
    if (document.hidden || isReview()) return;
    const now = new Date();
    const minute = selectedDate === dateToIso(now) ? now.getHours() * 60 + now.getMinutes() : -1;
    for (const item of taskListEl.querySelectorAll("[data-from-minute]")) {
      const remaining = Number(item.dataset.toMinute) - minute;
      const active = minute >= Number(item.dataset.fromMinute) && remaining > 0;
      let label = item.querySelector(".cal-live-label");
      if (!active) {
        label?.remove();
        item.removeAttribute("aria-current");
        continue;
      }
      if (!label) {
        label = reviewNode("small", "", "cal-live-label");
        item.querySelector(".todo-main, .calendar-item-main").prepend(label);
        item.setAttribute("aria-current", "time");
      }
      const text = t(`In progress · ${remaining} min left`, `正在进行 · 还剩 ${remaining} 分钟`);
      if (label.textContent !== text) label.textContent = text;
    }
  }
  setInterval(refreshCurrentEvent, 15000);

  function buildTodoItem(todo) {
    const li = document.createElement("li");
    li.className = "todo-item" + (todo.completed ? " completed" : "");
    li.dataset.id = todo.id;

    const check = document.createElement("input");
    check.type = "checkbox";
    check.className = "todo-check";
    check.checked = todo.completed;
    check.setAttribute("aria-label", todo.completed ? "Mark as active" : "Mark as done");
    check.addEventListener("change", () => toggleTask(todo.id));
    const checkTarget = document.createElement("label");
    checkTarget.className = "todo-check-target";
    checkTarget.append(check);

    const main = document.createElement("div");
    main.className = "todo-main calendar-task-open";
    main.tabIndex = 0;
    main.setAttribute("role", "button");
    main.setAttribute("aria-label", `${t("Task details", "任务详情")}: ${todo.text}`);
    const openDetails = () => window.DailySpaceTaskDetails?.open(todo.id);
    main.addEventListener("click", openDetails);
    main.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); openDetails(); }
    });

    const label = document.createElement("span");
    label.className = "todo-label";
    label.textContent = todo.text;
    main.appendChild(label);
    if (todo.sourceTripId) {
      const tag = document.createElement("span");
      tag.className = "todo-travel-tag";
      tag.dataset.i18nIgnore = "";
      tag.textContent = "Travel";
      main.appendChild(tag);
    }
    if (todo.dueTime && todo.estimateMinutes) {
      const time = document.createElement("span");
      time.className = "calendar-item-sub";
      time.textContent = t(`${todo.estimateMinutes} min`, `${todo.estimateMinutes} 分钟`);
      main.appendChild(time);
    }

    if (todo.categoryId && categoryExists(todo.categoryId)) {
      const pill = document.createElement("span");
      pill.className = "todo-category-pill";
      pill.textContent = categoryLabelById(todo.categoryId);
      main.appendChild(pill);
    }

    const del = document.createElement("button");
    del.type = "button";
    del.className = "todo-delete";
    del.setAttribute("aria-label", "Delete task");
    del.innerHTML = deleteIcon;
    del.addEventListener("click", () => removeTask(todo.id));

    li.append(checkTarget, main, del);
    return li;
  }

  function buildReminderItem(reminder) {
    const li = document.createElement("li");
    li.className = "calendar-list-item";
    li.dataset.reminderId = reminder.id;
    li.tabIndex = -1;
    if (reminder.startTime) {
      li.dataset.start = reminder.startTime;
      const startMin = minutesFromMidnight(reminder.startTime);
      let endMin = reminder.endTime ? minutesFromMidnight(reminder.endTime) : startMin + 60;
      if (endMin <= startMin) endMin = startMin + 30;
      li.dataset.end = reminder.endTime || "";
      li.style.setProperty("--cal-span", String(Math.min(180, Math.max(45, endMin - startMin))));
    }

    const main = document.createElement("div");
    main.className = "calendar-item-main";

    const text = document.createElement("div");
    text.className = "calendar-item-text";
    text.textContent = reminder.text;
    main.appendChild(text);

    const parts = [];
    if (reminder.endTime) parts.push(t(`Until ${reminder.endTime}`, `${reminder.endTime} 结束`));
    parts.push(formatPriorityLabel(reminder.priority));
    if (parts.length) {
      const sub = document.createElement("div");
      sub.className = "calendar-item-sub";
      sub.textContent = parts.join(" · ");
      main.appendChild(sub);
    }

    const del = document.createElement("button");
    del.type = "button";
    del.className = "calendar-item-delete";
    del.innerHTML = deleteIcon;
    del.setAttribute("aria-label", "Delete reminder");
    del.addEventListener("click", () => removeReminder(reminder.id));

    if (matchMedia("(max-width: 819px)").matches) {
      const options = document.createElement("details"), label = document.createElement("summary");
      options.className = "editorial-reminder-actions"; label.textContent = "⋯";
      label.setAttribute("aria-label", t("Reminder actions","提醒操作"));
      options.append(label,del); li.append(main,options);
    } else li.append(main, del);
    return li;
  }

  function syncCalendarAlertsButton() {
    if (!calendarAlertsBtn || !window.DailySpaceLoop) {
      if (calendarAlertsBtn) calendarAlertsBtn.hidden = true;
      return;
    }
    const perm = window.DailySpaceLoop.notificationPermission();
    if (perm === "unsupported") {
      calendarAlertsBtn.hidden = true;
      return;
    }
    calendarAlertsBtn.hidden = false;
    if (perm === "granted") {
      calendarAlertsBtn.textContent = "Reminder alerts on";
      calendarAlertsBtn.disabled = true;
      calendarAlertsBtn.title = "Browser will notify you for today’s timed reminders while ghostly is open.";
    } else if (perm === "denied") {
      calendarAlertsBtn.textContent = "Alerts blocked in browser";
      calendarAlertsBtn.disabled = true;
      calendarAlertsBtn.title = "Enable notifications for this site in browser settings, then reload.";
    } else {
      calendarAlertsBtn.textContent = "Enable reminder alerts";
      calendarAlertsBtn.disabled = false;
      calendarAlertsBtn.title = "Allow notifications so timed reminders can appear.";
    }
  }

  // Show the week and agenda once the page shell (phone layout, save status,
  // header actions) has settled, so they never appear and then move.
  let calendarRevealPending = false;
  function revealCalendar() {
    const app = document.querySelector(".calendar-app");
    if (!app || app.classList.contains("is-rendered") || calendarRevealPending) return;
    calendarRevealPending = true;
    let shown = false;
    const show = () => { if (shown) return; shown = true; app.classList.add("is-rendered"); };
    // DOMContentLoaded handlers (header actions, save status, phone layout) have all run by the next task.
    const loaded = new Promise(resolve => {
      const next = () => setTimeout(resolve, 0);
      if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", next, { once: true }); else next();
    });
    const mobile = !document.querySelector('script[src*="calendar-mobile.js"]') || window.DailySpaceCalendarMobileReady ? Promise.resolve()
      : new Promise(resolve => window.addEventListener("daily-space-calendar-mobile-ready", resolve, { once: true }));
    Promise.all([loaded, mobile]).then(show);
    setTimeout(show, 3000);
  }

  function syncScheduleLayout() {
    const phone = isPhoneCalendar();
    const grid = phone ? new URLSearchParams(location.search).get('view') === 'grid'
      : window.DailySpaceView.read('calendar').weekGrid === true;
    const selected = isReview() ? 'review' : grid ? 'grid' : 'schedule';
    const labels = { schedule: t('Schedule', '日程'), grid: t('Week grid', '周网格'), review: t('Review', '复盘') };
    document.body.classList.toggle('cal-timeline', selected === 'schedule');
    document.body.classList.toggle('cal-grid', selected === 'grid');
    modes.setAttribute('aria-label', t('Calendar view', '日历视图'));
    for (const button of viewButtons) {
      const view = button.dataset.calendarView;
      button.textContent = labels[view];
      button.setAttribute('aria-pressed', String(view === selected));
    }
  }
  matchMedia("(max-width: 819px)").addEventListener("change", () => {
    syncScheduleLayout();
    renderWeekGrid();
    renderSelectedDay();
  });

  function render() {
    syncScheduleLayout();
    window.DailySpaceView?.write("calendar", { query: calSearchQuery, filter: calFilter });
    renderReview();
    renderWeekGrid();
    renderSelectedDay();
    renderUpcoming();
    syncCalendarAlertsButton();
    window.dispatchEvent(new CustomEvent("daily-space-calendar-view-updated"));
    revealCalendar();
  }

  const editor = document.getElementById("calendar-editor-sheet");
  const editorHost = document.getElementById("calendar-editor-form");
  const editorSave = document.getElementById("calendar-editor-save");
  const editorDate = document.getElementById("calendar-editor-date");
  const reminderHome = document.createComment("Reminder form");
  const taskHome = document.createComment("Task form");
  reminderForm.before(reminderHome);
  dayTaskForm.before(taskHome);
  let editorKind = "reminder";
  const editorMotion = window.DailySpaceDialogHistory.motion(editor);
  const editorHistory = window.DailySpaceDialogHistory.create("calendar", {
    isOpen: () => !editor.hidden && !editorMotion.closing,
    restore: data => openEditor(data?.kind || "reminder", true),
    close: () => closeEditor(true),
  });
  const fitEditor = window.DailySpaceDialogHistory.fitViewport(editor);
  function restoreForms() {
    reminderHome.after(reminderForm);
    taskHome.after(dayTaskForm);
  }
  function chooseEditorKind(kind) {
    editorKind = kind === "task" ? "task" : "reminder";
    restoreForms();
    const form = editorKind === "task" ? dayTaskForm : reminderForm;
    editorHost.appendChild(form);
    editorSave.setAttribute("form", form.id);
    editorSave.textContent = editorKind === "task" ? t("Add task", "添加任务") : t("Add reminder", "添加提醒");
    document.querySelectorAll("[data-calendar-kind]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.calendarKind === editorKind)));
  }
  function saveEditorDraft() {
    if (editor.hidden || editorMotion.closing) return;
    window.DailySpaceView.write("calendar", { draft: { kind: editorKind, task: dayTaskInput.value,
      reminder: reminderInput.value, start: reminderStartInput.value, end: reminderEndInput.value,
      priority: reminderPriorityInput.value } });
  }
  function openEditor(kind = "reminder", fromHistory = false) {
    if (!fromHistory && !editorHistory.push({ kind })) return;
    const draft = window.DailySpaceView.read("calendar").draft;
    if (draft) {
      dayTaskInput.value = draft.task || "";
      reminderInput.value = draft.reminder || "";
      reminderStartInput.value = draft.start || "";
      reminderEndInput.value = draft.end || "";
      reminderPriorityInput.value = draft.priority || "medium";
    }
    chooseEditorKind(kind);
    editorDate.textContent = formatDueDate(selectedDate);
    editorMotion.open();
    document.body.classList.add("calendar-editor-open");
    fitEditor();
    (editorKind === "task" ? dayTaskInput : reminderInput).focus({ preventScroll: true });
  }
  function closeEditor(fromHistory = false, preserve = true, immediate = false) {
    if (editor.hidden || (editorMotion.closing && !immediate)) return;
    if (preserve) saveEditorDraft();
    editorMotion.close(() => {
      restoreForms();
      document.body.classList.remove("calendar-editor-open");
      // Keep history aligned with the sheet's focus isolation until its exit
      // finishes, so the next page control cannot receive input while inert.
      if (!fromHistory) editorHistory.back();
    }, immediate);
  }
  document.getElementById("calendar-capture").addEventListener("click", () => openEditor());
  document.getElementById("calendar-editor-close").addEventListener("click", () => closeEditor());
  document.getElementById("calendar-editor-backdrop").addEventListener("click", () => closeEditor());
  document.querySelectorAll("[data-calendar-kind]").forEach(button => button.addEventListener("click", () => {
    chooseEditorKind(button.dataset.calendarKind);
    (editorKind === "task" ? dayTaskInput : reminderInput).focus();
  }));
  editor.addEventListener("input", saveEditorDraft);
  editor.addEventListener("change", saveEditorDraft);
  window.addEventListener("pagehide", saveEditorDraft);
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !editor.hidden) closeEditor();
  });
  window.addEventListener("daily-space-auth-updated", () => {
    closeEditor(false, false, true);
    dayTaskInput.value = reminderInput.value = reminderStartInput.value = reminderEndInput.value = "";
  });

  function isMobileSidebar() {
    return window.matchMedia("(max-width: 819px)").matches;
  }

  function openSidebar() {
    if (!isMobileSidebar() || !sidebarEl) return;
    sidebarEl.classList.add("is-open");
    if (sidebarBackdrop) {
      sidebarBackdrop.hidden = false;
      sidebarBackdrop.classList.add("is-visible");
    }
    document.body.classList.add("sidebar-drawer-open");
    if (sidebarTrigger) sidebarTrigger.setAttribute("aria-expanded", "true");
  }

  function closeSidebar() {
    if (!sidebarEl) return;
    sidebarEl.classList.remove("is-open");
    if (sidebarBackdrop) {
      sidebarBackdrop.hidden = true;
      sidebarBackdrop.classList.remove("is-visible");
    }
    document.body.classList.remove("sidebar-drawer-open");
    if (sidebarTrigger) sidebarTrigger.setAttribute("aria-expanded", "false");
  }

  function toggleSidebar() {
    if (!isMobileSidebar() || !sidebarEl) return;
    if (sidebarEl.classList.contains("is-open")) closeSidebar();
    else openSidebar();
  }

  if (sidebarTrigger) sidebarTrigger.addEventListener("click", () => toggleSidebar());
  if (sidebarBackdrop) sidebarBackdrop.addEventListener("click", () => closeSidebar());
  if (prevBtn) prevBtn.addEventListener("click", () => { shiftWeek(-1); slideIn(-1, weekPanels()); });
  if (nextBtn) nextBtn.addEventListener("click", () => { shiftWeek(1); slideIn(1, weekPanels()); });
  setupSwipeNavigation();
  if (todayBtn) {
    todayBtn.addEventListener("click", () => {
      goToday();
    });
  }
  if (calendarAddEventBtn) {
    calendarAddEventBtn.addEventListener("click", () => {
      if (document.body.classList.contains("cal-timeline")) { openEditor(); return; }
      setCalFilter(calFilter === "tasks" ? "all" : calFilter);
      if (calDayBlocks.reminders instanceof HTMLElement) calDayBlocks.reminders.hidden = false;
      const composer = document.getElementById("cal-composer");
      if (composer && typeof composer.scrollIntoView === "function") {
        composer.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
      if (reminderInput instanceof HTMLInputElement) reminderInput.focus();
    });
  }
  document.querySelectorAll(".cal-search-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      setCalFilter(chip.getAttribute("data-cal-filter") || "all");
    });
  });
  if (calSearchForm) {
    calSearchForm.addEventListener("submit", (event) => {
      event.preventDefault();
      calSearchQuery = calSearchInput instanceof HTMLInputElement ? calSearchInput.value : "";
      render();
    });
  }
  if (calSearchInput instanceof HTMLInputElement) {
    calSearchInput.addEventListener("input", () => {
      calSearchQuery = calSearchInput.value;
      render();
    });
  }

  if (reminderEndInput) {
    reminderEndInput.addEventListener("input", () => reminderEndInput.setCustomValidity(""));
  }

  if (reminderForm) {
    reminderForm.addEventListener("submit", (e) => {
      e.preventDefault();
      if (editorMotion.closing) return;
      const before = reminders.length;
      addReminder(
        reminderInput.value,
        reminderStartInput.value,
        reminderEndInput.value,
        reminderPriorityInput instanceof HTMLSelectElement ? reminderPriorityInput.value : "medium"
      );
      if (reminders.length > before && !editor.hidden) {
        window.DailySpaceView.write("calendar", { draft: null });
        closeEditor(false, false);
      }
    });
  }

  if (dayTaskForm && dayTaskInput) {
    dayTaskForm.addEventListener("submit", (e) => {
      e.preventDefault();
      if (editorMotion.closing) return;
      addTaskForSelectedDay(dayTaskInput.value);
      dayTaskInput.value = "";
      if (!editor.hidden) {
        window.DailySpaceView.write("calendar", { draft: null });
        closeEditor(false, false);
      } else dayTaskInput.focus();
    });
  }

  if (calendarAlertsBtn) {
    calendarAlertsBtn.addEventListener("click", async () => {
      if (!window.DailySpaceLoop) return;
      const perm = await window.DailySpaceLoop.requestNotificationPermission();
      if (perm === "granted") window.DailySpaceLoop.tickReminderNotifications();
      syncCalendarAlertsButton();
    });
  }

  window.addEventListener("resize", () => {
    if (calendarRangeLabel) calendarRangeLabel.textContent = formatWeekRangeLabel();
    if (!isMobileSidebar()) closeSidebar();
  });

  window.addEventListener("storage", (e) => {
    if (e.key === STORAGE_TODO_APP) {
      loadTodoState();
      render();
    }
    if (e.key === STORAGE_CALENDAR) {
      loadCalendarState();
      weekStart = startOfWeek(parseIso(selectedDate));
      render();
    }
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) return;
    loadTodoState();
    loadCalendarState();
    weekStart = startOfWeek(parseIso(selectedDate));
    render();
  });

  window.addEventListener("daily-space-agent-data-updated", (event) => {
    const domains = Array.isArray(event.detail?.domains) ? event.detail.domains : [];
    if (!domains.includes("calendar") && !domains.includes("todo")) return;
    loadTodoState();
    loadCalendarState();
    weekStart = startOfWeek(parseIso(selectedDate));
    render();
  });

  window.addEventListener("daily-space-locale-changed", () => render());

  async function refreshExternalEvents() {
    if (!window.DailySpaceTasks || typeof window.DailySpaceTasks.fetchExternalEvents !== "function") {
      googleEvents = [];
      return;
    }
    const days = weekDays();
    const payload = await window.DailySpaceTasks.fetchExternalEvents(dateToIso(days[0]), weekEndIso());
    googleEvents = Array.isArray(payload.events) ? payload.events : [];
  }

  window.DailySpaceCalendar = {
    getView: () => ({ selectedDate, year: calYear, month: calMonth, filter: calFilter, query: calSearchQuery }),
    selectDate(iso) {
      if (!ISO_DATE.test(iso || "") || dateToIso(parseIso(iso)) !== iso ||
          document.documentElement.dataset.workspaceLocked === "true" ||
          document.documentElement.dataset.workspaceReady === "false") return false;
      selectDate(iso);
      return true;
    },
    getDateCounts(iso) {
      const tasks = calFilter === "reminders" ? 0 : todosDueOn(iso).filter(todo => matchesSearch(todo.text)).length;
      const dayReminders = calFilter === "tasks" ? 0 : remindersForDate(iso).filter(item => matchesSearch(item.text)).length;
      const events = externalEventsOn(iso).length;
      return { tasks, reminders: dayReminders, events, total: tasks + dayReminders + events };
    },
  };

  let calendarTaskSaveError = "";
  window.DailySpaceCalendarTodo = {
    getTasks: () => structuredClone(todos),
    getCategories: () => structuredClone(categories),
    getSaveError: () => calendarTaskSaveError,
    removeTask,
    saveTask(draft, taskId) {
      calendarTaskSaveError = "";
      if (window.DailySpaceWorkbenchPreferences?.ready() === false || document.documentElement.dataset.workspaceLocked === "true" || document.documentElement.dataset.workspaceReady === "false") { calendarTaskSaveError = "locked"; return null; }
      loadTodoState();
      const task = todos.find(item => item.id === taskId);
      if (!task) { calendarTaskSaveError = "missing"; return null; }
      const merged = window.DailySpaceTaskFields.mergeDraft(task, draft);
      if (merged.conflicts.length) { calendarTaskSaveError = "conflict"; return null; }
      if (!(merged.patch.text ?? task.text)) { calendarTaskSaveError = "invalid"; return null; }
      if ((Object.hasOwn(merged.patch, "dueDate") && task.dueDate !== merged.patch.dueDate) || (Object.hasOwn(merged.patch, "dueTime") && task.dueTime !== merged.patch.dueTime)) task.remindAt = null;
      if (Object.hasOwn(merged.patch, "categoryId") && !categoryExists(merged.patch.categoryId)) merged.patch.categoryId = null;
      Object.assign(task, merged.patch);
      const saved = structuredClone(task);
      try { saveTodoState(); } catch (_) { loadTodoState(); calendarTaskSaveError = "storage"; return null; }
      window.DailySpaceTasks?.syncLinkedWork({ from: "todo", silent: true });
      loadTodoState(); render();
      return saved;
    },
  };

  loadTodoState();
  loadCalendarState();
  if (window.DailySpaceTasks && typeof window.DailySpaceTasks.syncLinkedWork === "function") {
    window.DailySpaceTasks.syncLinkedWork({ silent: true });
    loadTodoState();
    loadCalendarState();
  }
  const savedView = window.DailySpaceView.read("calendar");
  calSearchQuery = typeof savedView.query === "string" ? savedView.query : "";
  calSearchInput.value = calSearchQuery;
  setCalFilter(savedView.filter || "all");
  if (calSearchQuery || calFilter !== "all") document.getElementById("calendar-search-options").open = true;
  focusTodayOnOpen();
  weekStart = startOfWeek(parseIso(selectedDate));
  render();
  refreshExternalEvents().then(() => render());
  const searchTarget = window.DailySpaceSearch?.target();
  if (searchTarget?.focus === "reminder") {
    const reminder = reminders.find(item => item.id === searchTarget.id);
    if (reminder) {
      calSearchQuery = ""; calSearchInput.value = "";
      setCalFilter("all"); selectDate(reminder.date);
      requestAnimationFrame(() => window.DailySpaceSearch.highlight(reminderListEl.querySelector(`[data-reminder-id="${CSS.escape(reminder.id)}"]`)));
    } else window.DailySpaceSearch.missing();
  }
  if (history.state?.workspaceSheet?.key === "calendar" && history.state.workspaceSheet.owner === window.DailySpaceView.owner()) openEditor(history.state.workspaceSheet.data?.kind, true);
  const refreshHeadline = () => {
    if (calendarTitleEl) calendarTitleEl.textContent = stayUpToDateTitle();
  };
  window.setTimeout(refreshHeadline, 0);
  window.addEventListener("load", refreshHeadline);
})();
