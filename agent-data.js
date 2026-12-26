(function () {
  const KEYS = {
    todo: "todo-app-v2",
    planner: "planner-app-v1",
    calendar: "calendar-app-v1",
    tally: "tally-book-v1",
    teamwork: "teamwork-page-v1",
  };
  const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
  const TIME_24H = /^([01]\d|2[0-3]):[0-5]\d$/;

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
    const shared = window.DailySpaceTaskFields?.normalizeRepeat;
    if (shared) return shared(value);
    const repeat = String(value || "").trim().toLowerCase();
    return ["daily", "weekdays", "weekly", "monthly", "yearly"].includes(repeat) ? repeat : null;
  }

  function nextRepeatDate(iso, repeat, repeatDay) {
    const shared = window.DailySpaceTaskFields?.nextRepeatDate;
    if (shared) return shared(iso, repeat, repeatDay, todayIso());
    const base = validDate(iso) ? iso : todayIso();
    const [year, month, day] = base.split("-").map(Number);
    let date;
    if (repeat === "daily") date = new Date(year, month - 1, day + 1);
    else if (repeat === "weekly") date = new Date(year, month - 1, day + 7);
    else if (repeat === "monthly") date = new Date(year, month, Math.min(day, new Date(year, month + 1, 0).getDate()));
    else return null;
    const pad = (value) => String(value).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }
  const DESTRUCTIVE = new Set([
    "todo_delete",
    "planner_delete_column",
    "planner_delete_card",
    "calendar_delete_reminder",
    "tally_delete_expense",
    "tally_set_budget",
    "teamwork_delete_member",
    "teamwork_delete_task",
  ]);
  const TEAMWORK_FIELDS = new Set([
    "kicker",
    "title",
    "copy",
    "statusLabel",
    "statusMain",
    "statusSub",
    "focusKicker",
    "focusTitle",
    "focusCopy",
    "notesKicker",
    "notesTitle",
    "notes",
    "membersKicker",
    "membersTitle",
    "tasksKicker",
    "tasksTitle",
  ]);
  const TEAMWORK_DEFAULTS = {
    kicker: "",
    title: "",
    copy: "",
    statusLabel: "",
    statusMain: "",
    statusSub: "",
    focusKicker: "",
    focusTitle: "",
    focusCopy: "",
    notesKicker: "",
    notesTitle: "",
    notes: "",
    membersKicker: "",
    membersTitle: "",
    tasksKicker: "",
    tasksTitle: "",
    members: [],
  };

  function uid() {
    return typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  function read(key, fallback) {
    try {
      const value = JSON.parse(localStorage.getItem(key) || "null");
      return value && typeof value === "object" ? value : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function write(key, value) {
    const before = localStorage.getItem(key), after = JSON.stringify(value);
    localStorage.setItem(key, after);
    window.DailySpaceHistory?.capture(key, before, after);
  }

  function has(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
  }

  function validDate(value) {
    if (typeof value !== "string" || !ISO_DATE.test(value)) return false;
    const [year, month, day] = value.split("-").map(Number);
    const date = new Date(year, month - 1, day);
    return (
      date.getFullYear() === year &&
      date.getMonth() === month - 1 &&
      date.getDate() === day
    );
  }

  function todayIso() {
    const date = new Date();
    const pad = (value) => String(value).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  function clean(value, max) {
    return typeof value === "string" ? value.trim().slice(0, max) : "";
  }

  function tallyAmount(state, amount) {
    const symbol = state.baseCurrency === "CNY" || state.currency === "CN¥" ? "¥" : clean(state.currency, 8) || "¥";
    const separator = /[a-z0-9]$/i.test(symbol) ? " " : "";
    return `${symbol}${separator}${Number(amount || 0).toFixed(2)}`;
  }

  function matchText(items, id, query, getText) {
    if (id) return items.find(item=>item?.id===id) || null;
    const needle = clean(query, 300).toLowerCase();
    if (!needle) return null;
    const exact = items.filter(item=>getText(item).trim().toLowerCase()===needle);
    return exact.length===1 ? exact[0] : null;
  }

  function ensureTodoState() {
    const state = read(KEYS.todo, {});
    if (!Array.isArray(state.todos)) state.todos = [];
    if (!Array.isArray(state.categories)) state.categories = [];
    if (typeof state.selectedCategoryKey !== "string") state.selectedCategoryKey = "__all__";
    // Cover images were removed from the product; drop any leftover blobs from storage.
    let dirty = false;
    if (Object.prototype.hasOwnProperty.call(state, "illustrationsByCategory")) {
      delete state.illustrationsByCategory;
      dirty = true;
    }
    if (Object.prototype.hasOwnProperty.call(state, "illustrationData")) {
      delete state.illustrationData;
      dirty = true;
    }
    if (dirty) write(KEYS.todo, state);
    return state;
  }

  function ensurePlannerState() {
    const state = read(KEYS.planner, {});
    if (!Array.isArray(state.planners)) state.planners = [];
    if (!state.boards || typeof state.boards !== "object") state.boards = {};
    if (!state.planners.length) {
      const plannerId = uid();
      state.planners.push({ id: plannerId, name: "My planner" });
      state.selectedPlannerId = plannerId;
      state.boards[plannerId] = { columns: [], entries: [] };
    }
    if (!state.planners.some((planner) => planner.id === state.selectedPlannerId)) {
      state.selectedPlannerId = state.planners[0].id;
    }
    state.planners.forEach((planner) => {
      const board = state.boards[planner.id];
      if (!board || typeof board !== "object") state.boards[planner.id] = { columns: [], entries: [] };
      if (!Array.isArray(state.boards[planner.id].columns)) state.boards[planner.id].columns = [];
      if (!Array.isArray(state.boards[planner.id].entries)) state.boards[planner.id].entries = [];
    });
    state.version = 2;
    return state;
  }

  function ensureCalendarState() {
    const state = read(KEYS.calendar, {});
    if (!Array.isArray(state.reminders)) state.reminders = [];
    if (!validDate(state.selectedDate)) state.selectedDate = todayIso();
    state.version = 1;
    return state;
  }

  function ensureTallyState() {
    const state = read(KEYS.tally, {});
    if (!Array.isArray(state.records)) state.records = [];
    if (!(Number(state.budget) > 0)) { state.budget = 1000; state.budgetConfigured = false; }
    state.currency = clean(state.currency, 8) || "¥";
    const symbolCodes = { "¥": "JPY", "$": "USD", "€": "EUR", "£": "GBP", "₩": "KRW", "₹": "INR", "HK$": "HKD", "S$": "SGD" };
    state.baseCurrency = /^[A-Z]{3}$/.test(clean(state.baseCurrency, 3).toUpperCase())
      ? clean(state.baseCurrency, 3).toUpperCase()
      : symbolCodes[state.currency] || (/^[A-Z]{3}$/.test(state.currency.toUpperCase()) ? state.currency.toUpperCase() : "JPY");
    if (!Array.isArray(state.people) || !state.people.length) {
      state.people = [{ id: "tally-self", name: "Me", isSelf: true }];
    }
    const self = state.people.find((person) => person?.id === state.selfPersonId)
      || state.people.find((person) => person?.isSelf)
      || state.people[0];
    state.selfPersonId = self.id;
    state.people = state.people.map((person) => ({ ...person, isSelf: person.id === self.id }));
    if (!Array.isArray(state.settlements)) state.settlements = [];
    state.version = 2;
    return state;
  }

  function ensureTeamworkState() {
    const state = read(KEYS.teamwork, JSON.parse(JSON.stringify(TEAMWORK_DEFAULTS)));
    if (!Array.isArray(state.members)) state.members = [];
    state.members.forEach((member) => {
      if (!Array.isArray(member.tasks)) member.tasks = [];
    });
    return state;
  }

  function getSnapshot() {
    const todo = ensureTodoState();
    const planner = ensurePlannerState();
    const calendar = ensureCalendarState();
    const tally = ensureTallyState();
    const teamwork = ensureTeamworkState();
    const plannerBoards = {};
    planner.planners.slice(0, 12).forEach((workspace) => {
      const board = planner.boards[workspace.id] || { columns: [], entries: [] };
      plannerBoards[workspace.id] = {
        columns: board.columns.slice(0, 30).map((column) => ({
          id: column.id,
          title: clean(column.title, 80),
          emoji: clean(column.emoji, 8),
          status: columnStatusKey(column),
          systemKey: column.systemKey || "",
        })),
        entries: board.entries.slice(0, 100).map((entry) => ({
          id: entry.id,
          columnId: entry.columnId,
          title: clean(entry.title, 200),
          note: clean(entry.note, 500),
          completed: Boolean(entry.completed),
          tags: Array.isArray(entry.tags) ? entry.tags.slice(0, 12) : [],
        })),
      };
    });
    return {
      todo: {
        categories: todo.categories.slice(0, 40).map((category) => ({
          id: category.id,
          name: clean(category.name, 48),
        })),
        todos: todo.todos.slice(0, 120).map((item) => ({
          ...window.DailySpaceTaskFields?.fields(item),
          // Bound assistant context without truncating the stored task details.
          notes: clean(item.notes, 500),
          subtasks: (window.DailySpaceTaskFields?.fields(item).subtasks || []).slice(0, 8).map(subtask => ({ ...subtask, text: clean(subtask.text, 120) })),
          id: item.id,
          text: clean(item.text, 300),
          completed: Boolean(item.completed),
          dueDate: validDate(item.dueDate) ? item.dueDate : null,
          dueTime: normalizeTime(item.dueTime),
          categoryId: typeof item.categoryId === "string" ? item.categoryId : null,
          sourceMailId: typeof item.sourceMailId === "string" ? clean(item.sourceMailId, 120) || null : null,
          repeat: normalizeRepeat(item.repeat),
        })),
      },
      planner: {
        selectedPlannerId: planner.selectedPlannerId,
        planners: planner.planners.slice(0, 12).map((workspace) => ({
          id: workspace.id,
          name: clean(workspace.name, 48),
        })),
        boards: plannerBoards,
      },
      calendar: {
        selectedDate: calendar.selectedDate,
        reminders: calendar.reminders.slice(0, 120).map((reminder) => ({
          id: reminder.id,
          date: reminder.date,
          text: clean(reminder.text, 200),
          startTime: normalizeTime(reminder.startTime),
          endTime: normalizeTime(reminder.endTime),
          priority: reminder.priority || "medium",
        })),
      },
      tally: {
        budget: Number(tally.budget),
        currency: tally.currency,
        baseCurrency: tally.baseCurrency,
        selfPersonId: tally.selfPersonId,
        people: tally.people.slice(0, 24).map((person) => ({
          id: person.id,
          name: clean(person.name, 60),
          isSelf: Boolean(person.isSelf),
        })),
        records: tally.records.slice(0, 160).map((record) => ({
          id: record.id,
          date: record.date,
          amount: Number(record.amount),
          currency: clean(record.currency, 3) || tally.baseCurrency,
          fxRate: Number(record.fxRate) > 0 ? Number(record.fxRate) : 1,
          category: clean(record.category, 40),
          note: clean(record.note, 120),
          tripId: clean(record.tripId, 160) || null,
          tripName: clean(record.tripName, 60),
          scope: record.scope === "shared" ? "shared" : "personal",
          paidById: record.paidById || tally.selfPersonId,
          splitAmongIds: Array.isArray(record.splitAmongIds)
            ? record.splitAmongIds.slice(0, 24)
            : [tally.selfPersonId],
        })),
      },
      teamwork: {
        members: teamwork.members.slice(0, 40).map((member) => ({
          id: member.id,
          name: clean(member.name, 80),
          role: clean(member.role, 80),
          tasks: Array.isArray(member.tasks) ? member.tasks.slice(0, 80).map((task) => clean(task, 300)) : [],
        })),
      },
    };
  }

  function todoCategory(state, name) {
    const categoryName = clean(name, 48);
    if (!categoryName) return null;
    let category = state.categories.find(
      (item) => clean(item.name, 48).toLowerCase() === categoryName.toLowerCase()
    );
    if (!category) {
      category = { id: uid(), name: categoryName };
      state.categories.push(category);
    }
    return category;
  }

  function plannerWorkspace(state, action) {
    const workspaceName = clean(action.workspaceName, 48).toLowerCase();
    const current=state.planners.find(item=>item.id===state.selectedPlannerId);
    if (!current || (action.workspaceId && action.workspaceId!==current.id) ||
        (workspaceName && clean(current.name,48).toLowerCase()!==workspaceName)) return null;
    return current;
  }

  function plannerColumn(board, action) {
    const title = clean(action.columnTitle, 80).toLowerCase();
    return (
      board.columns.find((item) => action.columnId && item.id === action.columnId) ||
      board.columns.find((item) => title && clean(item.title, 80).toLowerCase() === title) ||
      null
    );
  }

  /** Mirrors planner.js: persist status when present, else infer from title. */
  function inferColumnStatus(title) {
    const t = String(title || "").trim().toLowerCase();
    if (!t) return "";
    if (/(in progress|progress|doing|进行)/.test(t)) return "progress";
    if (/(on hold|hold|搁置|暂停)/.test(t)) return "hold";
    if (/(^done$|\bdone\b|已完成|^完成$)/.test(t)) return "done";
    if (/(planned|to do|to-do|todo|计划|待办)/.test(t)) return "planned";
    return "";
  }

  function columnStatusKey(column) {
    const raw = String((column && (column.status || column.systemKey)) || "").toLowerCase();
    if (raw === "planned" || raw === "progress" || raw === "done" || raw === "hold") return raw;
    return inferColumnStatus(column && column.title) || "planned";
  }

  function plannerColumnByStatus(board, status) {
    return board.columns.find((column) => columnStatusKey(column) === status) || null;
  }

  function teamworkMember(state, action) {
    const name = clean(action.memberName, 80).toLowerCase();
    return (
      state.members.find((item) => action.memberId && item.id === action.memberId) ||
      state.members.find((item) => name && clean(item.name, 80).toLowerCase() === name) ||
      null
    );
  }

  function ensureTallyPerson(state, name) {
    const raw = clean(name, 60);
    if (!raw) return null;
    if (/^(me|myself|i|我|自己)$/i.test(raw)) {
      return state.people.find((person) => person.id === state.selfPersonId) || state.people[0];
    }
    let person = state.people.find(
      (item) => clean(item.name, 60).toLowerCase() === raw.toLowerCase()
    );
    if (!person) {
      person = { id: uid(), name: raw, isSelf: false };
      state.people.push(person);
    }
    return person;
  }

  function applyActions(actions) {
    const requested = new Set((Array.isArray(actions) ? actions : []).map(a=>a?.type?.split?.('_')[0]));
    const todo = requested.has('todo') && ensureTodoState();
    const planner = requested.has('planner') && ensurePlannerState();
    const calendar = requested.has('calendar') && ensureCalendarState();
    const tally = requested.has('tally') && ensureTallyState();
    const changed = new Set();
    const applied = [];

    function success(action, label) {
      applied.push({ type: action.type, ok: true, label });
      changed.add(action.type.split("_")[0]);
    }

    function failure(action, error) {
      applied.push({ type: action.type, ok: false, error });
    }

    (Array.isArray(actions) ? actions : []).forEach((action) => {
      if (!action || typeof action.type !== "string") return;
      try {
        if (action.type === "todo_add") {
          const taskText = clean(action.text, 500);
          if (!taskText) return failure(action, "Task text is required.");
          const category = todoCategory(todo, action.categoryName);
          const dueTime = normalizeTime(action.dueTime);
          const sourceMailId = clean(action.sourceMailId, 120);
          if (sourceMailId) {
            const exists = todo.todos.some(
              (item) => item && !item.completed && clean(item.sourceMailId, 120) === sourceMailId
            );
            if (exists) return failure(action, "Already on Today from this mail.");
          }
          todo.todos.unshift({
            id: uid(),
            text: taskText,
            completed: false,
            dueDate: validDate(action.dueDate) ? action.dueDate : null,
            dueTime,
            categoryId: category ? category.id : null,
            ...window.DailySpaceTaskFields?.fields(action),
            createdAt: Date.now(),
            completedAt: null,
            sourceMailId: sourceMailId || null,
            repeat: normalizeRepeat(action.repeat),
          });
          success(action, dueTime ? `${taskText} · ${dueTime}` : taskText);
        } else if (action.type === "todo_add_category") {
          const category = todoCategory(todo, action.name);
          if (!category) return failure(action, "Category name is required.");
          success(action, category.name);
        } else if (action.type.startsWith("todo_")) {
          const item = matchText(todo.todos, action.todoId, action.matchText, (value) => value.text || "");
          if (!item) return failure(action, "Todo not found.");
          if (action.type === "todo_complete") {
            if (!item.completed) {
              const repeat = normalizeRepeat(item.repeat);
              const shared = window.DailySpaceTaskFields?.nextOccurrenceDate;
              const nextDue = !repeat ? null : shared ? shared(item, { today: todayIso(), completedOn: todayIso() }) : nextRepeatDate(item.dueDate, repeat, item.repeatDay);
              if (nextDue) {
                todo.todos.unshift({
                  ...window.DailySpaceTaskFields?.recurrence(item),
                  id: uid(),
                  text: item.text,
                  completed: false,
                  dueDate: nextDue,
                  dueTime: item.dueTime || null,
                  categoryId: item.categoryId || null,
                  sourceMailId: null,
                  repeat,
                });
              }
            }
            if (!item.completed) item.completedAt = Date.now();
            item.completed = true;
          }
          if (action.type === "todo_uncomplete") { item.completed = false; item.completedAt = null; }
          if (action.type === "todo_delete") todo.todos = todo.todos.filter((value) => value.id !== item.id);
          if (action.type === "todo_update") {
            if (clean(action.text, 500)) item.text = clean(action.text, 500);
            if (has(action, "dueDate")) item.dueDate = validDate(action.dueDate) ? action.dueDate : null;
            if (has(action, "dueTime")) item.dueTime = normalizeTime(action.dueTime);
            if (has(action, "categoryName")) {
              const category = todoCategory(todo, action.categoryName);
              item.categoryId = category ? category.id : null;
            }
            if (has(action, "repeat")) item.repeat = normalizeRepeat(action.repeat);
          }
          success(action, item.dueTime ? `${item.text} · ${item.dueTime}` : item.text);
        } else if (action.type === "planner_add_workspace") {
          const name = clean(action.name, 48);
          if (!name) return failure(action, "Planner name is required.");
          const workspace = { id: uid(), name };
          planner.planners.push(workspace);
          planner.boards[workspace.id] = { columns: [], entries: [] };
          planner.selectedPlannerId = workspace.id;
          success(action, name);
        } else if (action.type.startsWith("planner_")) {
          const workspace = plannerWorkspace(planner, action);
          if (!workspace) return failure(action, "Planner not found.");
          const board = planner.boards[workspace.id];
          if (action.type === "planner_add_column") {
            const title = clean(action.title, 80) || "New column";
            const status = inferColumnStatus(title) || "planned";
            const column = {
              id: uid(),
              title,
              emoji: clean(action.emoji, 8) || "",
              status,
              systemKey: inferColumnStatus(title) ? status : "",
            };
            board.columns.push(column);
            success(action, column.title);
            return;
          }
          let column = plannerColumn(board, action);
          if (action.type === "planner_update_column" || action.type === "planner_delete_column") {
            if (!column) return failure(action, "Planner column not found.");
            if (action.type === "planner_update_column") {
              if (clean(action.title, 80)) column.title = clean(action.title, 80);
              if (clean(action.emoji, 8)) column.emoji = clean(action.emoji, 8);
            } else {
              board.columns = board.columns.filter((item) => item.id !== column.id);
              board.entries = board.entries.filter((item) => item.columnId !== column.id);
            }
            success(action, column.title);
            return;
          }
          if (action.type === "planner_add_card") {
            if (!column) column = board.columns[0];
            if (!column) {
              column = { id: uid(), title: clean(action.columnTitle, 80) || "Tasks", emoji: "" };
              board.columns.push(column);
            }
            const card = {
              id: uid(),
              columnId: column.id,
              title: clean(action.title, 200),
              note: clean(action.note, 4000),
              completed: false,
              tags: Array.isArray(action.tags)
                ? action.tags.map((tag) => clean(tag, 32)).filter(Boolean).slice(0, 16)
                : [],
              expanded: true,
              dueDate: validDate(action.dueDate) ? action.dueDate : null,
              linkedTodoId: null,
            };
            if (!card.title) return failure(action, "Card title is required.");
            board.entries.unshift(card);
            success(action, card.title);
            return;
          }
          const card = matchText(board.entries, action.cardId, action.matchText, (value) => value.title || "");
          if (!card) return failure(action, "Planner card not found.");
          if (action.type === "planner_complete_card") {
            card.completed = true;
            const doneColumn = plannerColumnByStatus(board, "done");
            if (doneColumn) card.columnId = doneColumn.id;
          }
          if (action.type === "planner_uncomplete_card") {
            card.completed = false;
            const doneColumn = plannerColumnByStatus(board, "done");
            const plannedColumn = plannerColumnByStatus(board, "planned");
            if (doneColumn && plannedColumn && card.columnId === doneColumn.id) {
              card.columnId = plannedColumn.id;
            }
          }
          if (action.type === "planner_delete_card") {
            board.entries = board.entries.filter((item) => item.id !== card.id);
          }
          if (action.type === "planner_update_card") {
            if (clean(action.title, 200)) card.title = clean(action.title, 200);
            if (has(action, "note")) card.note = clean(action.note, 4000);
            if (Array.isArray(action.tags)) {
              card.tags = action.tags.map((tag) => clean(tag, 32)).filter(Boolean).slice(0, 16);
            }
          }
          if (action.type === "planner_move_card") {
            column = plannerColumn(board, action);
            if (!column) return failure(action, "Destination column not found.");
            card.columnId = column.id;
            const doneColumn = plannerColumnByStatus(board, "done");
            if (doneColumn) card.completed = column.id === doneColumn.id;
          }
          success(action, card.title);
        } else if (action.type.startsWith("calendar_")) {
          if (action.type === "calendar_add_reminder") {
            const reminderText = clean(action.text, 200);
            if (!reminderText || !validDate(action.date)) {
              return failure(action, "Reminder text and date are required.");
            }
            const start = normalizeTime(action.startTime);
            const end = normalizeTime(action.endTime);
            if (start && end && end < start) return failure(action, "End time must follow start time.");
            calendar.reminders.unshift({
              id: uid(),
              date: action.date,
              text: reminderText,
              startTime: start,
              endTime: end,
              priority: ["high", "low"].includes(action.priority) ? action.priority : "medium",
            });
            success(action, start ? `${start} · ${reminderText}` : reminderText);
            return;
          }
          const reminder = matchText(
            calendar.reminders,
            action.reminderId,
            action.matchText,
            (value) => value.text || ""
          );
          if (!reminder) return failure(action, "Reminder not found.");
          if (action.type === "calendar_delete_reminder") {
            calendar.reminders = calendar.reminders.filter((item) => item.id !== reminder.id);
          } else {
            if (clean(action.text, 200)) reminder.text = clean(action.text, 200);
            if (has(action, "date") && validDate(action.date)) reminder.date = action.date;
            if (has(action, "startTime")) {
              reminder.startTime = normalizeTime(action.startTime);
            }
            if (has(action, "endTime")) {
              reminder.endTime = normalizeTime(action.endTime);
            }
            if (has(action, "priority")) {
              reminder.priority = ["high", "low"].includes(action.priority) ? action.priority : "medium";
            }
            if (reminder.startTime && reminder.endTime && reminder.endTime < reminder.startTime) {
              return failure(action, "End time must follow start time.");
            }
          }
          success(
            action,
            reminder.startTime ? `${reminder.startTime} · ${reminder.text}` : reminder.text
          );
        } else if (action.type.startsWith("tally_")) {
          if (action.type === "tally_add_expense") {
            const amount = Number(action.amount);
            const category = clean(action.category, 40);
            if (!(amount > 0) || !category || !validDate(action.date)) {
              return failure(action, "Valid amount, category and date are required.");
            }
            const shared = action.scope === "shared";
            const payer = shared
              ? ensureTallyPerson(tally, action.paidByName || "Me")
              : ensureTallyPerson(tally, "Me");
            const splitPeople = shared
              ? (Array.isArray(action.splitAmongNames) ? action.splitAmongNames : ["Me"])
                  .map((name) => ensureTallyPerson(tally, name))
                  .filter(Boolean)
              : [payer];
            const currencyCode = /^[A-Z]{3}$/.test(clean(action.currency, 3).toUpperCase())
              ? clean(action.currency, 3).toUpperCase()
              : tally.baseCurrency;
            tally.records.unshift({
              id: uid(),
              date: action.date,
              amount,
              currency: currencyCode,
              fxRate: currencyCode === tally.baseCurrency ? 1 : Number(action.fxRate) > 0 ? Number(action.fxRate) : 1,
              category,
              note: clean(action.note, 120),
              scope: shared ? "shared" : "personal",
              paidById: payer.id,
              splitAmongIds: [...new Set(splitPeople.map((person) => person.id))],
            });
            success(action, `${category} ${tallyAmount(tally, amount)}`);
            return;
          }
          if (action.type === "tally_set_budget") {
            const budget = Number(action.budget);
            if (!(budget > 0)) return failure(action, "Budget must be positive.");
            tally.budget = budget;
            tally.budgetConfigured = true;
            success(action, `Budget ${tallyAmount(tally, budget)}`);
            return;
          }
          const record = matchText(tally.records, action.recordId, action.matchText,
            value=>value.category || '');
          if (!record) return failure(action, "Expense record not found.");
          if (action.type === "tally_delete_expense") {
            tally.records = tally.records.filter((item) => item.id !== record.id);
          } else {
            if (has(action, "amount") && Number(action.amount) > 0) record.amount = Number(action.amount);
            if (clean(action.category, 40)) record.category = clean(action.category, 40);
            if (has(action, "note")) record.note = clean(action.note, 120);
            if (has(action, "date") && validDate(action.date)) record.date = action.date;
          }
          success(action, `${record.category} ${tallyAmount(tally, record.amount)}`);
        } else if (action.type.startsWith("teamwork_")) {
          failure(
            action,
            "Local Teamwork drafts are retired — open Teamwork for cloud workspaces."
          );
        }
      } catch (_) {
        failure(action, "Action could not be applied.");
      }
    });

    if (changed.has("todo")) write(KEYS.todo, todo);
    if (changed.has("planner")) write(KEYS.planner, planner);
    if (changed.has("calendar")) write(KEYS.calendar, calendar);
    if (changed.has("tally")) write(KEYS.tally, tally);
    if (changed.size && window.DailySpaceTasks && typeof window.DailySpaceTasks.syncLinkedWork === "function") {
      const domain = changed.has("todo") ? "todo" : changed.has("planner") ? "planner" : "calendar";
      window.DailySpaceTasks.syncLinkedWork({ from: domain, silent: true });
    }
    if (changed.size) {
      window.dispatchEvent(
        new CustomEvent("daily-space-agent-data-updated", {
          detail: { domains: Array.from(changed), applied },
        })
      );
    }
    return applied;
  }

  function needsConfirmation(actions) {
    return (Array.isArray(actions) ? actions : []).some((action) => DESTRUCTIVE.has(action?.type));
  }

  // Resolve before prompting, against all local tasks (not a model projection).
  // Re-resolve after consent so a renamed, replaced or newly ambiguous task
  // never inherits consent for the original. Keep snapshots in this call only.
  function bindTodoDeletes(actions, requestedTitles) {
    if (!actions.some(a => a.type === "todo_delete")) return { actions, unchanged: () => true };
    const key = value => typeof value === "string" ? value.trim().toLowerCase() : "";
    function resolve() {
      const rows = read(KEYS.todo, {}).todos;
      if (!Array.isArray(rows)) return null;
      const targets = new Map();
      for (const action of actions) {
        if (action.type !== "todo_delete") continue;
        const byId = action.todoId && rows.find(row => row?.id === action.todoId);
        const titles = actions.length === 1 && requestedTitles.length ? requestedTitles :
          [action.matchText || byId?.text];
        const names = new Set(titles.map(key).filter(Boolean));
        const matches = rows.filter(row => names.has(key(row?.text)));
        const target = matches[0];
        if (matches.length !== 1 || !target.id || targets.has(target.id) ||
            rows.filter(row => row?.id === target.id).length !== 1 ||
            (action.todoId && byId !== target) ||
            (action.matchText && key(action.matchText) !== key(target.text))) return null;
        targets.set(target.id, target);
      }
      return [...targets.values()];
    }
    const targets = resolve();
    if (!targets) return null;
    const snapshot = JSON.stringify(targets);
    let index = 0;
    return {
      actions: actions.map(action => {
        if (action.type !== "todo_delete") return action;
        const target = targets[index++];
        return { type: "todo_delete", todoId: target.id, matchText: target.text };
      }),
      unchanged: () => JSON.stringify(resolve()) === snapshot,
    };
  }

  /** Dialog text never passes through the DOM translator, so pick it here. */
  function t(en, zh) {
    const i18n = typeof window !== "undefined" ? window.DailySpaceI18n : null;
    return i18n && typeof i18n.t === "function" ? i18n.t(en, zh) : en;
  }

  function confirmationText(actions) {
    const labels = {
      todo_delete: t("Delete to-do", "删除待办"),
      planner_delete_column: t("Delete planner column", "删除计划板栏目"),
      planner_delete_card: t("Delete planner card", "删除计划板卡片"),
      calendar_delete_reminder: t("Delete reminder", "删除提醒"),
      tally_delete_expense: t("Delete expense", "删除支出"),
      tally_set_budget: t("Change monthly budget", "修改月度预算"),
      teamwork_delete_member: t("Delete local draft member", "删除本地草稿成员"),
      teamwork_delete_task: t("Delete local draft task", "删除本地草稿任务"),
    };
    const risky = (Array.isArray(actions) ? actions : []).filter((action) => DESTRUCTIVE.has(action?.type));
    if (!risky.length) return "";
    const heading = t(
      `Confirm ${risky.length} sensitive change${risky.length === 1 ? "" : "s"}?`,
      `确认 ${risky.length} 项敏感改动？`
    );
    return `${heading}\n\n${risky
      .map((action) => {
        const title = action.type === "todo_delete" && action.matchText;
        return `• ${labels[action.type] || action.type.replaceAll("_", " ")}${title ? " · " + JSON.stringify(title) : ""}`;
      })
      .join("\n")}`;
  }

  window.DailySpaceAgentData = {
    getSnapshot,
    // Read only the requested stores. Unlike getSnapshot, this does not create
    // default boards, normalize unrelated records or write back to storage.
    requestContext(scope, today, allowedSources) {
      return window.DailySpaceAgentSources.select(scope, today, key => {
        if (!allowedSources.includes(key)) return null;
        if (key !== 'notes') return read(KEYS[key], null);
        const raw=read('dayfly-notes-v1',null);
        if (raw?.localOnly || raw?.visibility==='local-only') return [];
        const denied=new Set((Array.isArray(raw?.notes)?raw.notes:[]).filter(n=>n?.localOnly || n?.visibility==='local-only').map(n=>n.id));
        return (window.DailySpaceNotes?.selectedContext?.() || []).filter(n=>!denied.has(n.id));
      }, {client:true});
    },
    todaySchedule(day) {
      const rows = read(KEYS.calendar, {})?.reminders;
      if (!Array.isArray(rows)) return [];
      return rows.filter(r=>r?.date===day && typeof r.text==='string')
        .map(r=>({text:r.text,startTime:normalizeTime(r.startTime) || ''}))
        .sort((a,b)=>a.startTime.localeCompare(b.startTime));
    },
    citationContext(keys) {
      const types=new Set(keys.map(key=>key.split(':')[0]));
      const context={};
      for (const [type,key] of Object.entries({todo:'todo',card:'planner',reminder:'calendar',expense:'tally'}))
        if (types.has(type)) context[key]=read(KEYS[key],null);
      if (types.has('note')) context.notes=window.DailySpaceNotes?.selectedContext?.() || [];
      return context;
    },
    // Match against the complete local list, not the truncated AI context.
    exactTodos(title) {
      const rows = read(KEYS.todo, {}).todos;
      const needle = title.trim().toLowerCase();
      return Array.isArray(rows) ? rows.filter(item => typeof item?.text === 'string' &&
        item.text.trim().toLowerCase() === needle) : [];
    },
    applyActions,
    needsConfirmation,
    bindTodoDeletes,
    confirmationText,
    todayIso,
    normalizeRepeat,
    nextRepeatDate,
  };
})();
