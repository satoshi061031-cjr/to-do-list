// Phone is the confirmation surface; Codex only submits a proposal.
(function () {
  function boot() {
    const anchor = document.querySelector('.phone-workbench-overview .phone-overview-summary');
    if (!anchor) return;
    const t = (en, zh) => window.DailySpaceI18n?.t(en, zh) || en;
    const root = document.createElement('details');
    root.className = 'phone-day-plan'; root.hidden = true; root.dataset.i18nIgnore = '';
    const summary = document.createElement('summary'), title = document.createElement('strong'), teaser = document.createElement('span');
    summary.append(title, teaser);
    const content = document.createElement('div'), heading = document.createElement('p'), list = document.createElement('ol');
    const form = document.createElement('form'), choice = document.createElement('select'), time = document.createElement('input');
    time.type = 'time';
    const ask = document.createElement('input'); ask.type = 'text'; ask.maxLength = 240;
    const button = () => { const el = document.createElement('button'); el.type = 'button'; return el; };
    const revise = button(), submit = button(), confirm = button(), pages = document.createElement('select');
    submit.type = 'submit';
    const feedback = document.createElement('p'); feedback.setAttribute('role', 'status');
    const edit = document.createElement('div'), query = document.createElement('div');
    edit.className = query.className = 'day-plan-controls';
    edit.append(time, revise); query.append(ask, submit);
    form.append(choice, edit, query); content.append(pages, heading, list, form, feedback, confirm); root.append(summary, content); anchor.after(root);
    let plans = [], active = '', lastOwner = '', fetching = 0, working = false;
    const owner = () => {
      const user = String(window.DailySpaceView?.owner() || '').trim().toLowerCase();
      const state = document.documentElement.dataset;
      return user && user !== 'guest' && state.workspaceReady === 'true' && state.workspaceLocked !== 'true' &&
        state.workspaceOwner === user ? user : '';
    };
    const current = () => plans.find(p => p.id === active);
    const chosen = () => current()?.items.find(item => item.id === choice.value);
    function option(id, text) { const el = document.createElement('option'); el.value = id; el.textContent = text; return el; }
    function label(el, value) { el.setAttribute('aria-label', value); }
    function draw() {
      const p = current();
      root.hidden = !p;
      if (!p) { root.open = false; list.replaceChildren(); choice.replaceChildren(); pages.replaceChildren(); title.textContent = teaser.textContent = heading.textContent = feedback.textContent = ask.value = time.value = ''; return; }
      const draft = p.status === 'draft';
      const state = draft ? t('Preview', '待确认') : p.status === 'applied' ? t('Scheduled', '已安排') : t('Undone', '已撤销');
      title.textContent = t('Plan today', '安排今天') + ' · ' + state;
      teaser.textContent = p.items[0].start + '  ' + p.items[0].title + (p.items.length > 1 ? '  +' + (p.items.length - 1) : '');
      heading.textContent = p.date + ' · ' + p.zone;
      pages.hidden = plans.length < 2; label(pages, t('Choose proposal', '选择提案'));
      pages.replaceChildren(...plans.map(plan => option(plan.id, plan.items[0].title + ' · ' + plan.items[0].start))); pages.value = p.id;
      list.replaceChildren(...p.items.map(item => { const li = document.createElement('li'), range = document.createElement('time');
        range.textContent = item.start + '–' + item.end; li.append(range, document.createTextNode(item.title)); return li; }));
      const previous = choice.value;
      choice.replaceChildren(...p.items.map(item => option(item.id, item.title)));
      if (p.items.some(item => item.id === previous)) choice.value = previous;
      choice.hidden = p.items.length < 2; label(choice, t('Task to discuss or move', '选择要追问或调整的任务'));
      time.value = chosen()?.start || ''; label(time, t('New start time', '新的开始时间'));
      revise.textContent = t('Change time', '改时间'); submit.textContent = t('Ask', '追问');
      ask.placeholder = t('Why this time?', '为什么安排在这个时间？'); label(ask, t('Ask about this plan', '追问这份安排'));
      confirm.textContent = draft ? t('Confirm plan', '确认安排') : t('Undo plan', '撤销安排');
      form.hidden = p.status === 'undone'; edit.hidden = !draft; confirm.hidden = p.status === 'undone';
    }
    async function load() {
      const user = owner();
      if (user !== lastOwner) {
        fetching++; plans = []; active = ''; lastOwner = user; draw();
      }
      if (!user || document.hidden || working) return;
      const sequence = ++fetching;
      try {
        const res = await fetch('/api/user/day-plan', { cache: 'no-store' });
        if (!res.ok) { if (res.status === 401 && sequence === fetching) { plans = []; draw(); } return; }
        const data = await res.json();
        if (sequence !== fetching || working || user !== owner()) return;
        if (data.owner !== user) { plans = []; active = ''; draw(); return; }
        if (JSON.stringify(plans) === JSON.stringify(data.plans)) return;
        const newPlan = data.plans[0]?.id !== plans[0]?.id;
        plans = data.plans;
        if (!current() || (newPlan && !root.open)) active = plans[0]?.id || '';
        draw();
      } catch (_) { /* Retry on visibility, focus, or the next poll. */ }
    }
    async function change(action, start) {
      const p = current(), user = owner(), taskId = choice.value;
      if (!p || !user || working) return;
      working = true; fetching++;
      for (const el of [revise, confirm, submit, time, choice, pages]) el.disabled = true;
      feedback.textContent = '';
      try {
        const revision = await window.DailySpaceDayPlanSync.prepare(user);
        if (owner() !== user) return;
        const res = await fetch('/api/user/day-plan', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ owner: user, revision, id: p.id, version: p.version, action, taskId, start }) });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || t('Refresh and retry.', '请刷新并重试。'));
        if (owner() !== user || data.owner !== user) return;
        plans = plans.map(plan => plan.id === p.id ? data.plan : plan); draw();
        feedback.textContent = action === 'confirm' ? t('Saved to your tasks and calendar.', '已更新原待办和日历。') :
          action === 'undo' ? t('Original schedule restored.', '已恢复原安排。') : t('Preview updated.', '预览已更新。');
        await window.DailySpaceDayPlanSync.refresh();
      } catch (error) { if (owner() === user) feedback.textContent = error.message; }
      finally { working = false; for (const el of [revise, confirm, submit, time, choice, pages]) el.disabled = false; void load(); }
    }
    function answer() {
      const p = current(), item = chosen(), question = ask.value.trim();
      if (!question || !item) return;
      const match = /(?:改到|改成|改为|移到|换到|move to|change to)\s*(\d{1,2})[:：](\d{2})/i.exec(question);
      if (match && p.status === 'draft') { void change('revise', match[1].padStart(2, '0') + ':' + match[2]); return; }
      const busy = p.busy.map(b => b.start + '–' + b.end + ' ' + b.title).join('、');
      if (/多久|多长|duration|how long/i.test(question)) feedback.textContent = t(item.title + ' needs ' + item.duration + ' minutes.', item.title + ' 预留了 ' + item.duration + ' 分钟。');
      else if (/为什么|为何|空档|冲突|日程|上午|下午|why|busy|free|morning|afternoon|overlap/i.test(question)) {
        const why = item.start === item.originalStart ? t('First available slot in task order. ', '按任务顺序取最早能放下整段的空档。') :
          t('You moved the original suggestion from ' + item.originalStart + '. ', '你把最初建议的 ' + item.originalStart + ' 改到了这个时间。');
        feedback.textContent = why + t('Proposal window ' + p.start + '–' + p.end + '. ' + item.start + '–' + item.end + ' reserves ' + item.duration + ' min. Timed ghostly entries at proposal creation: ' + (busy || 'none') + '.',
          '这份提案使用的时段是 ' + p.start + '–' + p.end + '。这项安排从 ' + item.start + ' 到 ' + item.end + '，预留 ' + item.duration + ' 分钟。提案生成时 ghostly 已有的定时安排：' + (busy || '无') + '。');
      } else feedback.textContent = t('Ask why this time, how long, or enter “move to 16:00”.', '可以问「为什么是这个时间」「需要多久」，或输入「改到 16:00」。');
    }
    form.addEventListener('submit', e => { e.preventDefault(); answer(); });
    pages.onchange = () => { active = pages.value; feedback.textContent = ask.value = ''; draw(); };
    choice.onchange = () => { time.value = chosen().start; feedback.textContent = ''; };
    revise.onclick = () => change('revise', time.value); confirm.onclick = () => change(current()?.status === 'draft' ? 'confirm' : 'undo');
    for (const e of ['focus', 'daily-space-auth-updated', 'daily-space-user-sync-updated']) window.addEventListener(e, load);
    window.addEventListener('daily-space-locale-changed', draw); document.addEventListener('visibilitychange', load);
    setInterval(load, 10000); load();
  }
  if (document.readyState === 'loading') document.addEventListener(window.DayflyArrival?.dashboard || 'DOMContentLoaded', boot, { once: true }); else boot();
})();
