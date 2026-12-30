// The home switcher is a view over the existing task editor and the personal
// Planner. It never starts a run or stores a second copy of workspace data.
(function () {
  const t = (en, zh) => window.DailySpaceI18n?.t(en, zh) || en;
  const element = (tag, cls, text = '') => {
    const el = document.createElement(tag);
    el.className = cls;
    el.textContent = text;
    return el;
  };

  function scope() {
    const user = window.DailySpaceView?.owner();
    const state = document.documentElement.dataset;
    if (!user || user === 'guest' || state.workspaceReady !== 'true' || state.workspaceLocked === 'true' || state.workspaceOwner !== user ||
      window.DayflyWorkspace?.local || window.DayflyWorkspace?.departing || !window.DailySpaceWorkbenchPreferences?.ready()) return null;
    try {
      const data = JSON.parse(localStorage.getItem('planner-app-v1'));
      const board = data?.selectedPlannerId;
      if (typeof board !== 'string' || !/^[\w.:-]{1,128}$/.test(board)) return null;
      const title = id => window.DailySpaceAgentSources.plannerCardTitle(data,board,id);
      const entries = data.boards?.[board]?.entries;
      if (Array.isArray(entries) && entries.some(row => row?.id && title(row.id))) return {user,board,title};
    } catch (_) { /* Locked or unavailable storage must not trigger a fetch. */ }
    return null;
  }

  function activity(panel) {
    let request, timer, displayed;
    function stop() {
      clearTimeout(timer);
      request?.abort();
      request = null;
    }
    function clear() {
      stop();
      displayed = null;
      panel.replaceChildren();
    }
    function empty(message) {
      if (panel.firstElementChild?.textContent === message && panel.lastElementChild?.getAttribute('href') === 'planner.html') return;
      const link = element('a','',t('Open Projects →','打开项目 →'));
      link.href = 'planner.html';
      panel.replaceChildren(element('span','',message),link);
    }
    async function refresh() {
      if (panel.hidden || document.hidden) return clear();
      const view = scope();
      // Sync also fires for ordinary background checks. Keep the live controls
      // only while the same workspace can still display every visible title.
      if (!view || !displayed || displayed.user !== view.user || displayed.board !== view.board ||
          [...panel.querySelectorAll('.home-job')].some(link => view.title(link.dataset.card) !== link.firstChild.textContent)) {
        clear();
      } else stop();
      if (!view) return empty(t('No activity for this workspace','当前工作区暂无 Agent 动态'));
      displayed = {user:view.user,board:view.board};
      const ticket = request = new AbortController();
      if (!panel.childElementCount) panel.append(element('span','',t('Checking projects…','正在查看项目…')));
      try {
        const response = await fetch('/api/bridge/phone/planboard',{
          method:'POST', redirect:'error', cache:'no-store',
          headers:{'Content-Type':'application/json','X-Dayfly-Workspace-Owner':view.user},
          body:JSON.stringify({board:view.board}), signal:AbortSignal.any([ticket.signal,AbortSignal.timeout(10000)])
        });
        const result = await response.json();
        if (ticket !== request) return;
        const current = scope();
        if (current?.user !== view.user || current.board !== view.board) return clear();
        if (!response.ok || !result.ok || result.owner !== view.user || !Array.isArray(result.cards)) throw Error();
        const labels = new Map(Object.entries({
          queued:t('Queued','排队中'), running:t('Running','执行中'), review:t('For review','待复查'),
          cancelling:t('Cancelling','正在取消'), cancelled:t('Cancelled','已取消'), expired:t('Expired','已过期'),
          failed:t('Failed','未完成'), unknown:t('Check Mac','需核对 Mac')
        }));
        const rows = [];
        let pending = false;
        for (const item of result.cards) {
          if (!labels.has(item?.state) || typeof item.card !== 'string') continue;
          const name = current.title(item.card);
          if (!name) continue;
          let link = panel.children[rows.length];
          if (link?.dataset.card !== item.card) {
            link = element('a','home-job');
            link.dataset.card = item.card;
            link.href = 'planner.html?' + new URLSearchParams({focus:'card', id:item.card, board:current.board});
            link.append(element('span',''),element('span',''));
          }
          const status = labels.get(item.state)+' ↗';
          if (link.firstChild.textContent !== name) link.firstChild.textContent = name;
          if (link.lastChild.textContent !== status) link.lastChild.textContent = status;
          rows.push(link);
          if (['queued','running','cancelling'].includes(item.state)) pending = true;
        }
        if (!rows.length) empty(t('No activity on this board','当前看板暂无 Agent 动态'));
        else if (panel.childElementCount !== rows.length || rows.some((row,i) => panel.children[i] !== row)) {
          const focused = panel.contains(document.activeElement) && document.activeElement.href;
          panel.replaceChildren(...rows);
          if (focused) rows.find(row => row.href === focused)?.focus({preventScroll:true});
        }
        if (pending) timer = setTimeout(refresh,3000);
      } catch (_) {
        if (ticket === request) empty(t('Activity unavailable. Try again later.','暂时无法查看动态，请稍后重试。'));
      }
    }
    const reset = () => { clear(); refresh(); };
    window.addEventListener('daily-space-user-sync-updated',refresh);
    window.addEventListener('daily-space-locale-changed',refresh);
    window.addEventListener('pageshow',reset);
    window.addEventListener('daily-space-agent-data-updated',e => {
      if (e.detail?.domains?.includes('planner')) refresh();
    });
    window.addEventListener('storage',e => {
      if (e.key === 'planner-app-v1') refresh();
      else if (!e.key || ['daily-space-workspace-owner-v1','daily-space-auth-v1','daily-space-snapshot-recovery-v1'].includes(e.key)) reset();
    });
    window.addEventListener('pagehide',clear);
    document.addEventListener('visibilitychange',reset);
    return reset;
  }

  function conversation() {
    const root=document.getElementById('conversation-home');
    const glance=root.querySelector('nav'), form=root.querySelector('form'), field=form.querySelector('input');
    const send=form.querySelector('button'), hints=root.querySelector('#chat-suggestions');
    const greeting=document.querySelector('.app .home-greeting');
    const projects=window.GhostlyProjects;
    root.querySelector('.chat-mark').innerHTML=window.DayflyGhost.outline;
    if (greeting) root.querySelector('h1').append(greeting);
    root.hidden=false;
    let ticket=0, identity=window.DailySpaceView.owner();
    const update=()=>{ send.disabled=!field.value.trim() || !window.DailySpaceWorkbenchPreferences.ready(); };
    function link(text,href) {
      const a=element('a','',text); a.href=href;
      if (glance.childElementCount) glance.append(' · ');
      glance.append(a);
    }
    function seed(label,message) {
      const btn=element('button','',label);
      btn.type='button';
      btn.onclick=()=>{
        if (!field.value.trim()) field.value=message;
        field.focus({preventScroll:true}); update();
      };
      hints.append(btn);
    }
    function labels() {
      field.placeholder=t('What’s on your mind?','今天想做些什么？');
      field.setAttribute('aria-label',t('Message ghostly','告诉 ghostly'));
      send.setAttribute('aria-label',t('Send','发送'));
      glance.setAttribute('aria-label',t('Today','今天'));
      hints.replaceChildren();
      seed(t('Plan my day','理清今天优先顺序'),t('Help me prioritize my tasks today','帮我理清今天的任务优先顺序'));
      seed(t('Log an expense','记一笔开销'),t('Lunch ','午饭花了 '));
      const review=element('button','',t('Review deliveries','查看待验收交付'));
      review.onclick=()=>{ if (!field.value.trim()) {field.value=t('Review deliveries','查看待验收交付'); update(); form.requestSubmit();} else field.focus(); };
      hints.append(review);
    }
    async function refresh() {
      const turn=++ticket;
      update();
      if (identity!==window.DailySpaceView.owner() || !window.DailySpaceWorkbenchPreferences.ready()) {
        field.value=''; identity=window.DailySpaceView.owner(); update();
      }
      glance.replaceChildren();
      if (!window.DailySpaceWorkbenchPreferences.ready()) return;
      const stats=window.DailySpaceLoop.getTodayStats(), n=stats.remainingOpen;
      const date=new Date(), time=[date.getHours(),date.getMinutes()].map(v=>String(v).padStart(2,'0')).join(':');
      const next=stats.remindersToday.find(r=>r.startTime>=time && r.text);
      const render=count=>{
        glance.replaceChildren();
        link(t(n+(n===1?' task':' tasks'),n+' 项待办'),'?view=tasks');
        if(count) link(t(count+' to review',count+' 项待复查'),'planner.html?lane=review');
        link(next?next.startTime+' '+next.text:t('Calendar','日历'),'calendar.html#today');
      };
      render(0);
      const ctx=projects.current();
      if (!ctx) return;
      try {
        const state=await projects.request(ctx,'key?view=summary');
        if(turn===ticket) render(projects.select(ctx,state).length);
      } catch { /* A disconnected space never claims it is up to date. */ }
    }
    window.addEventListener('hashchange',()=>{
      if (['#today','#assigned','#related','#inbox'].includes(location.hash)) {
        const url=new URL(location.href);url.searchParams.set('view','tasks');location.replace(url);
      }
    });
    field.oninput=update;
    form.onsubmit=e=>{
      e.preventDefault(); update();
      const input=document.querySelector('#todo-agent-panel .todo-agent-input');
      if(send.disabled || !input || window.DailySpaceAgentUi.setOpen(true)===false) return;
      input.focus({preventScroll:true});
      if (input.value.trim() || input.form.querySelector('.todo-agent-send:disabled')) {
        const log=document.getElementById('todo-agent-messages');
        log.querySelector('.chat-unsent')?.remove();
        const notice=element('small','chat-unsent',t('Finish the previous message first. Your new text is still on Home.','请先处理上一条消息。新输入已保留在首页。'));
        notice.setAttribute('role','status');
        log.append(notice);log.scrollTop=log.scrollHeight;
        input.addEventListener('input',()=>notice.remove(),{once:true});
        return;
      }
      input.value=field.value.trim(); field.value=''; update();
      input.dispatchEvent(new Event('input',{bubbles:true}));
      input.form.requestSubmit();
    };
    document.addEventListener('daily-space-agent-open',event=>{
      root.hidden=event.detail.open;
      if (!root.hidden) {refresh(); if(!matchMedia('(pointer:coarse)').matches) field.focus({preventScroll:true});}
    });
    for(const event of ['pageshow','storage','daily-space-user-sync-updated','daily-space-auth-updated',
      'daily-space-todo-view-updated','daily-space-agent-data-updated','dayfly-device-account-changed'])
      window.addEventListener(event,refresh);
    window.addEventListener('daily-space-locale-changed',()=>{labels();refresh();});
    document.addEventListener('visibilitychange',()=>{if(!document.hidden) refresh();});
    window.setInterval(()=>{if(!document.hidden && !root.hidden) refresh();},60000);
    labels(); refresh();
  }

  function boot() {
    const planning = document.querySelector('.task-planning');
    const api = window.DailySpaceTodo;
    const mobile = document.body.classList.contains('todo-mobile');
    const hero = document.querySelector(mobile ? '.editorial-hero' : '.today-hero-copy');
    if (!planning || !hero || !api) return;
    const body = document.body;
    if (body.classList.contains('conversation-home')) { conversation(); return; }
    body.classList.add('ai-home');
    const hills = element('div','home-hills');
    hills.setAttribute('aria-hidden','true');
    hills.innerHTML = window.DayflyGhost.outline;
    hero.append(hills);
    const manual = document.getElementById('home-manual');
    if (mobile) {
      const theme = document.getElementById('theme-toggle');
      if (theme) {
        const quick = element('button','workspace-icon-button home-theme');
        quick.type = 'button';
        quick.addEventListener('click',() => theme.click());
        document.querySelector('#m-top .page-action-cluster').append(quick);
        const syncTheme = () => {
          const icon = theme.querySelector('svg');
          if (icon) quick.replaceChildren(icon.cloneNode(true));
          quick.setAttribute('aria-label', document.documentElement.dataset.theme === 'dark' ?
            t('Switch to light mode','切换浅色外观') : t('Switch to dark mode','切换深色外观'));
        };
        new MutationObserver(syncTheme).observe(theme,{childList:true,subtree:true});
        window.addEventListener('daily-space-locale-changed',syncTheme);
        syncTheme();
      }
    } else {
      const brand = element('strong','home-wordmark','ghostly');
      brand.dataset.i18nIgnore = '';
      document.querySelector('.today-hero').prepend(brand);
      planning.before(document.querySelector('#add-form'));
    }
    const bar = element('div','home-views');
    bar.dataset.i18nIgnore = '';
    const button = (cls, text) => {
      const el = element('button',cls,text);
      el.type = 'button';
      bar.append(el);
      return el;
    };
    const today = button('home-today');
    const jobs = button('home-activity');
    if (manual) bar.append(manual);
    const more = button('home-more','⋯');
    const panel = element('section','home-jobs');
    panel.dataset.i18nIgnore = '';
    panel.id = 'home-jobs';
    panel.hidden = true;
    jobs.setAttribute('aria-controls',panel.id);
    const reset = activity(panel);
    const shortcuts = element('div','home-actions');
    shortcuts.dataset.i18nIgnore = '';
    shortcuts.id = 'home-actions';
    more.setAttribute('aria-controls',shortcuts.id);
    planning.before(bar,shortcuts,panel);

    // Prefill only. Never submit, choose an executor or replace an unsent draft here.
    function prompt(label, seed) {
      const option = element('button','',label);
      option.type = 'button';
      option.onclick = () => {
        const input = document.querySelector('#todo-agent-panel .todo-agent-input');
        if (!input || window.DailySpaceAgentUi.setOpen(true) === false) return;
        if (!input.value.trim()) {
          input.value = seed;
          input.dispatchEvent(new Event('input',{bubbles:true}));
        }
        input.focus({preventScroll:true});
      };
      return option;
    }

    function labels() {
      const view = api.getPlanningView();
      const names = {inbox:t('Inbox','收集箱'), top:t('Top 3','重点'), matrix:t('Matrix','四象限')};
      today.textContent = view.source === 'related' ? t('Related to me','与我有关') :
        view.source === 'assigned' ? t('Assigned','已指派') :
        names[view.mode] || (view.range === 'week' ? t('Next 7 days','近期 7 天') :
          view.filter === 'today' || view.day === window.DailySpaceLoop.todayIso() ? t('Today','今日安排') :
          view.day ? t('Selected day','已选日期') : t('Tasks','任务'));
      jobs.textContent = t('Agent activity','Agent 动态');
      panel.setAttribute('aria-label',t('Agent activity on the current board','当前看板的 Agent 动态'));
      more.title = t('Overview and task filters','概览与任务筛选');
      more.setAttribute('aria-label',more.title);
    }
    function quickActions() {
      const notes = element('a','',t('Organize notes','整理笔记'));
      notes.href = 'notes.html?filter=inbox';
      shortcuts.replaceChildren(
        prompt(t('Plan today','安排今天'),t('Help me plan today’s tasks','帮我安排今天的任务')),
        prompt(t('Analyze spending','分析支出'),t('Analyze this month’s spending','帮我分析本月支出')),
        notes, prompt(t('Ask Codex','交给 Codex'),'Codex: '));
    }
    function expand(open) {
      body.classList.toggle('home-expanded',open);
      shortcuts.hidden = !open;
      more.setAttribute('aria-expanded',String(open));
    }
    function select(showJobs) {
      body.classList.toggle('home-show-jobs',showJobs);
      panel.hidden = !showJobs;
      today.setAttribute('aria-pressed',String(!showJobs));
      jobs.setAttribute('aria-pressed',String(showJobs));
      if (showJobs) expand(false);
      reset();
    }
    more.onclick = () => {
      if (!panel.hidden) select(false);
      expand(!body.classList.contains('home-expanded'));
    };
    today.onclick = () => {
      if (!panel.hidden) select(false);
      else if (window.DailySpaceWorkbenchPreferences.ready()) api.showToday();
    };
    jobs.onclick = () => select(true);
    for (const control of [manual, document.getElementById('m-add-task'), document.querySelector('#add-form')]) {
      if (control) control.addEventListener(control.tagName === 'FORM' ? 'submit' : 'click',() => {
        if (!panel.hidden) select(false);
      },true);
    }
    // Keyboard shortcuts can open a filter or inbox without first using More.
    window.addEventListener('home-show-planning', () => { select(false); expand(true); });
    window.addEventListener('daily-space-locale-changed',labels);
    window.addEventListener('daily-space-locale-changed',quickActions);
    window.addEventListener('daily-space-todo-view-updated',labels);
    window.addEventListener('daily-space-auth-updated',() => { expand(false); select(false); });
    expand(false);
    select(false);
    quickActions();
    labels();
  }
  if (document.readyState === 'loading') document.addEventListener(window.DayflyArrival?.dashboard || 'DOMContentLoaded',boot,{once:true});
  else boot();
})();
