/** Desktop summaries over the existing personal workbench stores. */
(function () {
  function boot() {
    const shell = document.querySelector('.today-shell');
    const Preferences = window.DailySpaceWorkbenchPreferences;
    const api = window.DailySpaceTodo;
    if (!shell || !Preferences || !api || document.body.classList.contains('todo-mobile')) return;
    const t = (en, zh) => window.DailySpaceI18n?.t(en, zh) || en;
    const owner = () => window.DailySpaceView.owner();
    const media = matchMedia('(min-width: 820px)');
    const compact = matchMedia('(min-width: 1100px) and (max-height: 820px)');
    const node = (tag, cls = '', text = '') => { const el = document.createElement(tag); el.className = cls; el.textContent = text; return el; };
    const root = node('section', 'workbench-desktop-overview'); root.hidden = true; root.dataset.i18nIgnore = '';
    const grid = node('div', 'workbench-overview-grid'); root.append(grid);
    const sections = shell.querySelector('.workbench-sections');
    const columns = node('div', 'hours-columns');
    sections.before(columns);
    columns.append(root, sections);
    const completion = node('span', 'task-completion-meta');
    completion.dataset.i18nIgnore = '';
    root.append(completion);
    const taskCard = node('section', 'overview-task-card');
    const taskTitle = node('h2'), taskCount = node('strong', 'overview-task-count'), taskCaption = node('span', 'overview-task-caption');
    const taskMeta = node('div', 'overview-task-meta');
    const metrics = ['done','due','overdue'].map(id => { const el = node('div'), value = node('strong'), label = node('span'); el.dataset.overviewMetric = id; el.append(value,label); taskMeta.append(el); return {value,label}; });
    const progress = node('div', 'overview-progress'), fill = node('span'); progress.append(fill); progress.setAttribute('role','progressbar'); progress.setAttribute('aria-valuemin','0'); progress.setAttribute('aria-valuemax','100');
    taskCard.append(taskTitle,taskCount,taskCaption,taskMeta,progress);
    const agendaCard = node('section', 'overview-agenda-card'), agendaTitle = node('h2'), agendaTime = node('time', 'overview-agenda-time'), agendaLink = node('a','overview-agenda-link'), agendaNote = node('p','overview-agenda-note');
    const calendarIcon = document.createElementNS('http://www.w3.org/2000/svg','svg');
    calendarIcon.setAttribute('viewBox','0 0 24 24'); calendarIcon.setAttribute('aria-hidden','true');
    calendarIcon.innerHTML = '<path d="M4 7h16v14H4z M4 11h16 M8 3v6m8-6v6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>';
    agendaCard.append(agendaTitle,agendaTime,agendaLink,agendaNote);
    const focusCard = node('section','overview-focus-card'), focusKicker = node('p','overview-focus-kicker'), focusTitle = node('h2','overview-focus-title'), focusMeta = node('p','overview-focus-meta'), focusOpen = node('button','overview-focus-open');
    focusOpen.type = 'button'; focusCard.append(focusKicker,focusTitle,focusMeta,focusOpen);
    const band = node('section','overview-detail-band'), spendLink = node('a','overview-spend-link'), spendLabel = node('span'), spendAmount = node('strong'), quickLinks = node('div','overview-quick-links');
    spendLink.href = 'tally.html'; spendLink.append(spendLabel,spendAmount); band.append(spendLink,quickLinks);
    const monthStatus = node('small'), budgetProgress = node('progress'), noteLink = node('a','overview-notes-link');
    budgetProgress.max = 100;
    spendLink.append(monthStatus, budgetProgress); band.append(noteLink);
    grid.append(taskCard,agendaCard,focusCard,band);
    const widgetNodes = {tasks:taskCard,agenda:agendaCard,focus:focusCard,detail:band};
    for (const [id,card] of Object.entries(widgetNodes)) card.dataset.overviewWidget = id;
    const tools = {planner:['Projects','项目','planner.html'],mail:['Mail','邮箱','mail.html'],tally:['Tally','记账','tally.html'],travel:['Travel','旅行','travel.html'],calendar:['Calendar','日历','calendar.html']};
    let focusId = null, renderOwner = '', linksSignature = '', queued = false;
    focusOpen.addEventListener('click', () => {
      if (!Preferences.ready() || owner() !== renderOwner) return;
      if (focusId && api.getTasks().some(task => task.id === focusId && !task.completed)) {
        window.DailySpaceTaskDetails?.open?.(focusId);
      } else document.getElementById('todo-input')?.focus();
    });
    function readOverviewStore(core) {
      try { return core.normalize(JSON.parse(localStorage.getItem(core.KEY))); }
      catch (_) { return core.normalize(null); }
    }
    const hours = window.DayflyQuietHours.attach(columns, () => renderAgenda(hours.time()));
    function renderAgenda(hm, stats, tasks) {
      if (root.hidden || !Preferences.ready() || renderOwner !== window.DailySpaceView.owner()) return;
      const { item, active } = window.DayflyQuietHours.upcoming(hm, stats, tasks);
      const label = active ? t('In progress','正在进行') : t('Next today','接下来');
      agendaTitle.textContent = label;
      agendaTime.hidden = !item;
      agendaTime.textContent = item ? item.time + (item.end ? ' – ' + item.end : '') : '';
      if (item) agendaTime.dateTime = (stats || window.DailySpaceLoop.getTodayStats()).today + 'T' + item.time;
      else agendaTime.removeAttribute('datetime');
      agendaLink.textContent = item?.text || t('Open calendar','打开日历');
      agendaLink.href = item?.href || 'calendar.html';
      agendaCard.classList.toggle('is-clear', !item);
      agendaNote.hidden = Boolean(item);
      if (!item) {
        agendaCard.insertBefore(agendaNote, agendaLink);
        agendaNote.textContent = t('Nothing else scheduled today','今天没有其他安排了');
        agendaNote.prepend(calendarIcon);
      }
    }
    function render() {
      root.hidden = !media.matches || !Preferences.ready();
      hours.sky.hidden = root.hidden;
      completion.hidden = root.hidden;
      if (root.hidden) { completion.textContent = ''; focusId = null; renderOwner = ''; focusTitle.textContent = ''; spendAmount.textContent = ''; monthStatus.textContent = ''; noteLink.textContent = ''; budgetProgress.value = 0; quickLinks.replaceChildren(); linksSignature = ''; return; }
      renderOwner = owner();
      const config = Preferences.read(), tasks = api.getTasks(), stats = window.DailySpaceLoop.getTodayStats();
      const customLayout = config.desktopLayout ? Preferences.desktopLayout(config.desktopLayout) : null;
      root.dataset.customLayout = String(Boolean(customLayout));
      if (customLayout) customLayout.order.forEach((id,index) => {
        const card = widgetNodes[id]; if (grid.children[index] !== card) grid.insertBefore(card,grid.children[index] || null);
        card.dataset.wideWidget = String(id === customLayout.wide);
      });
      taskTitle.textContent = t('Today','今日');
      taskCount.textContent = String(stats.dueTodayOpen);
      taskCaption.textContent = t('tasks left today','项今日待办') + (stats.plannedMinutes ? t(` · ${stats.plannedMinutes} min planned`,` · 计划 ${stats.plannedMinutes} 分钟`) : '');
      const labels = compact.matches ? [t('Done','已完成'),t('Due','到期'),t('Overdue','逾期')] : [t('Completed','已完成'),t('Due today','今日到期'),t('Overdue','逾期')];
      [stats.dueTodayDone,stats.dueTodayTotal,stats.overdueOpen].forEach((value,index) => { metrics[index].value.textContent = String(value); metrics[index].label.textContent = labels[index]; });
      const percentage = stats.dueTodayTotal ? Math.round(stats.dueTodayDone / stats.dueTodayTotal * 100) : 0;
      fill.style.width = `${percentage}%`; progress.setAttribute('aria-valuenow',String(percentage)); progress.setAttribute('aria-label',t('Today’s task progress','今日任务进度')); progress.setAttribute('aria-valuetext',`${stats.dueTodayDone} / ${stats.dueTodayTotal}`);
      const now = new Date();
      // Custom layouts still own a full Today card. Keep one visible source of counts.
      taskCard.hidden = !customLayout;
      completion.hidden = Boolean(customLayout);
      completion.textContent = `${stats.dueTodayDone}/${stats.dueTodayTotal} ${t('completed', '已完成')} · ${stats.overdueOpen} ${t('overdue', '逾期')}`;
      completion.title = t('Today’s task progress', '今日任务进度');
      renderAgenda(hours.refresh(), stats, tasks);
      const priority = {high:0,normal:1,low:2};
      const activeId = readOverviewStore(window.DailySpaceFocusCore).active?.taskId;
      const candidate = tasks.find(task => task.id === activeId) || tasks.filter(task => !task.completed && !task.inbox && (task.todayPinDate === stats.today || task.plannedDate === stats.today || !task.dueDate || task.dueDate <= stats.today)).sort((a,b) =>
        Number(b.todayPinDate === stats.today) - Number(a.todayPinDate === stats.today) ||
        (a.todayPinDate === stats.today && b.todayPinDate === stats.today ? (a.todayPinOrder || 0) - (b.todayPinOrder || 0) : 0) ||
        (priority[a.priority] ?? 1) - (priority[b.priority] ?? 1) || (a.dueDate || stats.today).localeCompare(b.dueDate || stats.today) || (a.dueTime || '99:99').localeCompare(b.dueTime || '99:99'))[0];
      focusId = candidate?.id || null;
      focusCard.dataset.candidate = focusId || ''; focusKicker.textContent = t('Focus','专注');
      focusTitle.textContent = candidate?.text || t('No task selected','暂无待专注任务');
      focusMeta.textContent = candidate ? [candidate.dueDate && candidate.dueDate < stats.today ? t('Overdue','逾期') : '',candidate.dueTime].filter(Boolean).join(' · ') : '';
      focusMeta.hidden = !focusMeta.textContent;
      focusOpen.textContent = candidate ? t('Open task','打开任务') : t('New task','新建任务');
      const state = window.DailySpaceTallyCore.readState();
      const amount = state.records.filter(record => record.date === stats.today && record.scope !== 'shared').reduce((sum,record) => sum + window.DailySpaceTallyCore.baseAmount(record),0);
      spendLabel.textContent = t('Today’s spending','今日支出'); window.DayflyQuietHours.amount(spendAmount, window.DailySpaceTallyCore.formatAmount(state,amount,state.baseCurrency));
      const tally = window.DailySpaceTallyCore;
      const total = tally.monthSpending(tally.personalRecords(state.records), now.getFullYear(), now.getMonth()+1).total;
      const budget = state.budgetConfigured ? state.budget : 0;
      const percent = budget > 0 ? Math.round(total / budget * 100) : 0;
      budgetProgress.hidden = budget <= 0; budgetProgress.value = Math.min(100, percent);
      budgetProgress.setAttribute('aria-label',t('Monthly budget','月预算'));
      monthStatus.textContent = budget > 0 ? t(`Monthly budget · ${percent}%`,`月预算 · ${percent}%`) : t('This month · ','本月累计 · ') + tally.formatAmount(state,total,state.baseCurrency);
      const notes = readOverviewStore(window.DailySpaceNotesCore);
      const count = notes.notes.filter(note => !note.tags.length).length;
      noteLink.textContent = count ? t(`Quick notes to organize · ${count} →`,`待整理速记 · ${count} →`) : t('Write a note →','写条笔记 →');
      noteLink.href = count ? 'notes.html?filter=inbox' : 'notes.html';
      const shortcuts = config.shortcuts.join(',') === 'planner,mail,travel' ? [] : config.shortcuts;
      const external = Preferences.getBookmarks(config);
      const signature = JSON.stringify([config.shortcuts,external,window.DailySpaceI18n?.locale()]);
      if (signature !== linksSignature) {
        linksSignature = signature; quickLinks.replaceChildren(...shortcuts.map(id => { const tool = tools[id], link = node('a','',t(tool[0],tool[1])); link.href = tool[2]; return link; }),
          ...external.map(item => { const link = node('a','overview-external-link',`${item.icon ? `${item.icon} ` : ''}${item.title} ↗`); link.href = item.url; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.dataset.bookmarkId = item.id; link.title = [item.group,...item.tags].filter(Boolean).join(' · '); return link; }));
      }
      agendaCard.hidden = config.hidden.includes('agenda'); spendLink.hidden = config.hidden.includes('spend'); quickLinks.hidden = config.hidden.includes('shortcuts') || (!shortcuts.length && !external.length);
      band.hidden = false;
      root.dataset.showAgenda = String(!agendaCard.hidden); root.dataset.showSpend = String(!spendLink.hidden); root.dataset.showShortcuts = String(!quickLinks.hidden);
      // Card order follows the saved auxiliary section order; the action list stays below the overview.
      const order = config.sections.filter(id => id === 'spend' || id === 'shortcuts');
      order.forEach((id,index) => { const el = id === 'spend' ? spendLink : quickLinks; if (band.children[index] !== el) band.insertBefore(el,band.children[index] || null); });
    }
    function schedule() { if (queued) return; queued = true; queueMicrotask(() => { queued = false; render(); }); }
    for (const event of ['daily-space-workbench-updated','daily-space-focus-updated','daily-space-notes-updated','daily-space-agent-data-updated','daily-space-todo-view-updated','daily-space-user-sync-updated','daily-space-auth-updated','daily-space-locale-changed','storage']) window.addEventListener(event,schedule);
    media.addEventListener('change',schedule); document.addEventListener('visibilitychange',() => { if (!document.hidden) schedule(); });
    compact.addEventListener('change',schedule);
    setInterval(() => { if (!document.hidden) schedule(); },60000);
    render();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',boot,{once:true}); else boot();
})();
