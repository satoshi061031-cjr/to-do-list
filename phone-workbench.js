/** Compact phone overview; every action leads to the existing workspace. */
(function () {
  function boot() {
    if (!document.body.classList.contains('todo-mobile')) return;
    const Preferences = window.DailySpaceWorkbenchPreferences, api = window.DailySpaceTodo;
    const sections = document.querySelector('.workbench-sections');
    if (!Preferences || !api || !sections) return;
    document.body.classList.add('phone-widget-home');
    const t = (en, zh) => window.DailySpaceI18n?.t(en, zh) || en;
    const root = document.createElement('section'); root.className = 'phone-workbench-overview'; root.dataset.i18nIgnore = ''; root.hidden = true;
    const summary = document.createElement('div'); summary.className = 'phone-overview-summary';
    const today = document.createElement('button'); today.type = 'button'; today.className = 'phone-summary-tasks'; today.dataset.phoneSummary = 'tasks';
    const todayValue = document.createElement('strong'), todayLabel = document.createElement('span'); today.append(todayValue,todayLabel);
    const next = document.createElement('a'); next.className = 'phone-summary-next'; next.dataset.phoneSummary = 'next'; next.href = 'calendar.html#today';
    const nextLabel = document.createElement('span'), nextValue = document.createElement('strong'); next.append(nextLabel,nextValue);
    const toggle = document.createElement('button'); toggle.type = 'button'; toggle.className = 'phone-overview-toggle'; toggle.dataset.phoneOverviewToggle = '';
    toggle.classList.add('editorial-month-label');
    const grid = document.createElement('div'); grid.className = 'phone-overview-grid'; grid.id = 'phone-overview-details'; grid.hidden = true;
    toggle.setAttribute('aria-controls',grid.id); toggle.setAttribute('aria-expanded','false');
    const error = document.createElement('p'); error.className = 'phone-overview-error'; error.setAttribute('role','status'); error.hidden = true;
    const brand = document.createElement('header');
    brand.className = 'phone-daily-brand';
    const greeting = document.querySelector('#m-top .home-greeting');
    const wordmark = document.createElement('strong'); wordmark.textContent = 'ghostly';
    const add = document.getElementById('m-add-task');

    const workspace = document.querySelector('.workspace-location');
    const menu = document.createElement('details'), menuTrigger = document.createElement('summary');
    menu.className = 'editorial-home-menu';
    const secondary = document.createElement('div'); secondary.className='editorial-home-options';
    menuTrigger.append(wordmark); menu.append(menuTrigger,secondary); brand.append(menu);
    menu.addEventListener('keydown',event => {
      if (event.key === 'Escape' && menu.open) { menu.open=false; menuTrigger.focus(); }
    });
    window.addEventListener('daily-space-auth-updated', () => { menu.open = false; });
    document.addEventListener('pointerdown',event => {
      if (menu.open && !menu.contains(event.target) && !event.target.closest('[role=dialog],[data-dialog-root]')) menu.open=false;
    });
    const header = document.getElementById('m-top');
    // Keep the real header and its keyboard actions even when account data is locked.
    header.prepend(brand);

    const date = document.createElement('time');
    const metrics = document.createElement('div');
    metrics.className = 'phone-daily-metrics';
    const hero = document.createElement('div'); hero.className = 'editorial-hero';
    const copy = document.createElement('div'); copy.className = 'editorial-date-copy';
    summary.append(next, metrics, today); copy.append(toggle);
    hero.append(date, copy); if (greeting) hero.append(greeting); root.append(hero, summary);
    const details = document.createElement('div');
    details.className = 'phone-daily-details';
    details.append(grid, error);
    sections.before(details);
    header.after(root);
    // On a covered return, load may have fired before this dashboard stage.
    function placeControls() {
      const filter = document.querySelector('.task-filter-content');
      if (!filter) return;
      document.querySelector('.task-planning-tabs')?.after(today);
      const tools = document.createElement('div'); tools.className = 'editorial-workbench-tools';
      for (const element of [workspace || document.querySelector('.workspace-location'), document.querySelector('[data-workbench-settings]'),
        document.querySelector('[data-focus-card-start]'), document.getElementById('notif-root')]) {
        if (element) secondary.append(element);
      }
      const select = document.querySelector('#task-select-mode');
      const matrix = document.querySelector('[data-planning-mode=matrix]');
      if (select) tools.append(select);
      if (matrix) tools.append(matrix);
      filter.prepend(tools);
      tools.addEventListener('click', event => {
        if (!event.target.closest('button')) return;
        window.DailySpaceTaskPlanning?.closeFilters();
        document.querySelector('.task-batch-bar button:not(:disabled), [data-task-filters-open]')?.focus();
      });
    }
    if (document.readyState === 'complete') requestAnimationFrame(placeControls);
    else window.addEventListener('load', placeControls, { once: true });
    const tiles = {};
    const destinations = {schedule:'calendar.html#today',projects:'planner.html',spend:'tally.html'};
    for (const id of ['tasks','schedule','projects','spend']) {
      const tile = document.createElement(id === 'tasks' ? 'button' : 'a');
      tile.className = 'phone-overview-tile'; tile.dataset.phoneOverview = id;
      if (id === 'tasks') tile.type = 'button'; else tile.href = destinations[id];
      const value = document.createElement('strong'), label = document.createElement('span');
      value.className = 'phone-overview-value'; label.className = 'phone-overview-label'; tile.append(value,label); (id === 'spend' ? metrics : grid).append(tile);
      tiles[id] = {tile,value,label};
    }
    const inbox = document.createElement('a');
    inbox.className = 'phone-notes-inbox'; inbox.href = 'notes.html?filter=inbox'; metrics.append(inbox);
    function showToday() {
      if (!Preferences.ready()) return;
      api.showToday();
      const target = document.querySelector('[data-planning-mode=tasks]') || document.querySelector('.m-task-controls') || document.getElementById('todo-list');
      target?.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
      if (target?.matches('button')) target.focus({preventScroll:true});
    }
    tiles.tasks.tile.addEventListener('click',showToday); today.addEventListener('click',showToday);
    let renderOwner = '';
    toggle.addEventListener('click', () => {
      if (!Preferences.ready() || renderOwner !== window.DailySpaceView?.owner()) return;
      try {
        const config = Preferences.read(); Preferences.save({...config,phoneOverviewExpanded:config.phoneOverviewExpanded !== true});
        error.hidden = true; render();
      } catch (_) {
        error.textContent = t('Could not save this choice. Your overview is unchanged; try again.', '未能保存此设置，概览保持原样，请重试。'); error.hidden = false;
      }
    });
    const labels = {tasks:['Open today’s tasks','打开今日待办'],schedule:['Today’s schedule','今日日程'],projects:['Projects','项目'],spend:['Today’s spending','今日支出']};
    let queued = false;
    function renderAgenda(hm, stats, tasks) {
      if (root.hidden || !Preferences.ready() || renderOwner !== window.DailySpaceView.owner()) return;
      const { item, active } = window.DayflySummary.upcoming(hm, stats, tasks);
      const label = active ? t('In progress','正在进行') : t('Next today','接下来');
      nextLabel.textContent = item?.time || '';
      nextValue.textContent = item?.text || t('No plans','暂无安排');
      next.href = item?.href || 'calendar.html#today';
      next.title = [item && label,nextLabel.textContent,nextValue.textContent].filter(Boolean).join(' · ');
      next.setAttribute('aria-label',next.title);
    }
    function render() {
      menuTrigger.setAttribute('aria-label',t('ghostly workspace options','ghostly 工作台选项'));
      root.hidden = !Preferences.ready();
      details.hidden = today.hidden = root.hidden;
      if (root.hidden) {
        renderOwner = ''; inbox.textContent=''; tiles.spend.tile.removeAttribute('title'); today.removeAttribute('aria-label'); todayValue.textContent = ''; todayLabel.textContent = ''; nextLabel.textContent = ''; nextValue.textContent = ''; next.href = 'calendar.html#today'; next.removeAttribute('title'); next.removeAttribute('aria-label'); error.hidden = true;
        for (const tile of Object.values(tiles)) tile.value.textContent = ''; return;
      }
      if (renderOwner !== window.DailySpaceView?.owner()) error.hidden = true;
      renderOwner = window.DailySpaceView?.owner();
      root.setAttribute('aria-label',t('Today at a glance','今天概览'));
      const config = Preferences.read(), stats = window.DailySpaceLoop.getTodayStats(), tasks = api.getTasks();
      const expanded = config.phoneOverviewExpanded === true;
      grid.hidden = !expanded; root.dataset.expanded = String(expanded); toggle.setAttribute('aria-expanded',String(expanded));
      toggle.setAttribute('aria-label',expanded?t('Hide detailed overview','收起详细概览'):t('Show detailed overview','展开详细概览'));
      toggle.title = expanded?t('Hide detailed overview','收起详细概览'):t('Show detailed overview','展开详细概览');
      add.setAttribute('aria-label', t('New task','新建任务'));
      todayValue.textContent = String(stats.dueTodayOpen);
      todayLabel.textContent = t(stats.dueTodayOpen === 1 ? 'task' : 'tasks','项');
      today.setAttribute('aria-label',stats.dueTodayOpen?t(`${stats.dueTodayOpen} tasks left today. Open today.`, `今天剩余 ${stats.dueTodayOpen} 项待办，打开今天。`):t('No unfinished tasks today. Open today.','今天暂无未完成任务，打开今天。'));
      next.hidden = config.hidden.includes('agenda');
      summary.classList.toggle('has-no-agenda',next.hidden);
      renderAgenda(window.DayflySummary.dateLabel(date, toggle), stats, tasks);
      for (const [id,label] of Object.entries(labels)) tiles[id].label.textContent = id === 'spend' ? t('Spent','支出') : t(...label);
      tiles.tasks.value.textContent = String(stats.dueTodayOpen);
      if (stats.plannedMinutes) tiles.tasks.label.textContent += t(` · ${stats.plannedMinutes} min planned`,` · 计划 ${stats.plannedMinutes} 分钟`);
      tiles.schedule.value.textContent = String(stats.remindersToday.filter(reminder => !tasks.some(task => task.sourceReminderId === reminder.id && task.completed)).length);
      let planners = [];
      try { const state = JSON.parse(localStorage.getItem('planner-app-v1') || '{}'); planners = Array.isArray(state.planners) ? state.planners : []; } catch (_) {}
      tiles.projects.value.textContent = String(planners.filter(item => item && typeof item.id === 'string' && typeof item.name === 'string').length);
      const state = window.DailySpaceTallyCore.readState();
      const amount = state.records.filter(record => record.date === stats.today && record.scope !== 'shared').reduce((sum,record) => sum + window.DailySpaceTallyCore.baseAmount(record),0);
      tiles.spend.value.textContent = window.DailySpaceTallyCore.formatAmount(state,amount,state.baseCurrency);
      tiles.spend.tile.title = tiles.spend.value.textContent;
      const notesCore = window.DailySpaceNotesCore;
      inbox.textContent = t('Notes','速记');
      try {
        const notes = notesCore.normalize(JSON.parse(localStorage.getItem(notesCore.KEY))).notes;
        inbox.textContent += ' ' + notes.filter(note => !note.tags.length).length;
      } catch (_) { /* The inbox link stays usable if local storage is unavailable. */ }
      tiles.tasks.tile.hidden = false;
      tiles.schedule.tile.hidden = config.hidden.includes('agenda');
      tiles.spend.tile.hidden = config.hidden.includes('spend');
      tiles.projects.tile.hidden = config.hidden.includes('shortcuts') || !config.shortcuts.includes('planner');
    }
    function schedule() { if (queued) return; queued = true; queueMicrotask(() => { queued = false; render(); }); }
    for (const event of ['daily-space-notes-updated','daily-space-workbench-updated','daily-space-agent-data-updated','daily-space-todo-view-updated','daily-space-user-sync-updated','daily-space-auth-updated','daily-space-locale-changed','storage']) window.addEventListener(event,schedule);
    document.addEventListener('visibilitychange',() => { if (!document.hidden) schedule(); });
    setInterval(() => { if (!document.hidden) schedule(); },60000);
    render();
  }
  if (document.readyState === 'loading') document.addEventListener(window.DayflyArrival?.dashboard || 'DOMContentLoaded',boot,{once:true}); else boot();
})();
