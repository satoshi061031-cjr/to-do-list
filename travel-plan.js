// Travel is the only confirmation surface. Codex only sends a proposal.
(function () {
  const root = document.getElementById('travel-plan');
  const path = '/api/user/travel-plan';
  const t = (en,zh) => window.DailySpaceI18n?.t(en,zh) || en;
  const node = (tag,cls,text = '') => {
    const el = document.createElement(tag);
    el.className = cls; el.textContent = text;
    return el;
  };
  function button(cls,label,fn) {
    const el = node('button',cls,label);
    el.type = 'button'; el.onclick = fn;
    return el;
  }
  const current = () => plans.find(p => p.id === active);
  let plans = [], active = '', day = 0, account = '', pending = false, sequence = 0, notice = '';
  function owner() {
    const user = String(window.DailySpaceView?.owner() || '').trim().toLowerCase();
    const state = document.documentElement.dataset;
    if (window.DayflyWorkspace?.local || window.DayflyWorkspace?.departing) return '';
    return user && user !== 'guest' && state.workspaceReady === 'true' && state.workspaceLocked !== 'true' &&
      state.workspaceOwner === user ? user : '';
  }
  function dates(p) {
    const format = date => new Intl.DateTimeFormat(t('en','zh-CN'), { month:'short', day:'numeric', year:'numeric', timeZone:'UTC' }).format(new Date(date));
    return p.start === p.end ? format(p.start) : format(p.start) + ' – ' + format(p.end);
  }
  function schedule(p) {
    const section = node('div','tp-schedule'), nav = node('div','tp-days'), list = node('ol','tp-list');
    nav.setAttribute('role','group'); nav.setAttribute('aria-label',t('Days','按天预览'));
    function pick(index) {
      day = index;
      Array.from(nav.children).forEach((el,i) => el.setAttribute('aria-pressed',String(index === i)));
      const selected = p.days[index];
      list.replaceChildren(...selected.stops.map(s => {
        const row = node('li','tp-stop'), copy = node('div','tp-copy');
        copy.append(node('strong','',s.title));
        if (s.note) copy.append(node('span','',s.note));
        row.append(node('time','',s.time || t('Anytime','不限')),copy);
        if (s.duplicate) row.append(node('span','tp-skipped',t('Skip repeat','重复跳过')));
        return row;
      }));
      if (!selected.stops.length) list.append(node('li','tp-free',t('Free day','自由安排')));
      list.setAttribute('aria-label',selected.date);
    }
    p.days.forEach((item,index) => {
      const tab = button('tp-day',t('Day ','第 ') + (index + 1) + t('',' 天'), () => pick(index));
      const date = item.date.slice(5).replace('-','/');
      tab.append(node('span','',date)); nav.append(tab);
    });
    section.append(nav,list);
    pick(day < p.days.length ? day : 0);
    return section;
  }
  function explanation(p) {
    if (p.blocked === 'shared') return t('This trip is shared. Nothing will be changed.','匹配到共享行程，暂不导入。');
    if (p.blocked === 'overlap') return t('Trips overlap. Check the dates and destination in Codex.','已有行程与这份规划重叠，请在 Codex 核对日期和目的地。');
    if (p.blocked === 'capacity') return t('Not enough space for these stops.','地点或行程数量已达上限。');
    if (p.status === 'undone') return t('Only the additions from this import were removed.','仅移除了这次导入的内容。');
    if (!p.added) return t('All stops are already in this trip.','地点均已在行程中，无需导入。');
    const count = t(p.added === 1 ? '1 new stop' : p.added + ' new stops','新增 ' + p.added + ' 站') +
      (p.skipped ? t(' · ' + p.skipped + ' skipped',' · 跳过 ' + p.skipped + ' 处重复') : '');
    if (p.status === 'applied') return count + t(' · Undo within 30 days',' · 30 天内可撤销');
    return count + (p.target ? t(' · Append to ',' · 补充到「') + p.target + t('','」') :
      t(' · New trip and departure task',' · 新建行程和出发待办'));
  }
  function draw() {
    const p = current();
    root.hidden = !p; root.replaceChildren();
    if (!p) return;
    const draft = p.status === 'draft', applied = p.status === 'applied';
    root.dataset.status = p.status;
    const card = node('div','tp-card'), intro = node('div','tp-intro'), top = node('div','tp-top');
    const mark = node('span','tp-mark');
    mark.innerHTML = window.DayflyGhost?.outline || '';
    const status = draft ? t('Travel draft · Not imported','行程草稿 · 尚未导入') :
      applied ? t('Imported','已导入') : t('Import undone','已撤销导入');
    top.append(mark,node('span','', 'MCP · ' + status));
    if (plans.length > 1) {
      const select = node('select','tp-pick');
      select.setAttribute('aria-label',t('Travel proposals','选择规划'));
      plans.forEach((v,i) => select.add(new Option((i + 1) + ' · ' + v.name + ' · ' + v.start +
        (v.status === 'draft' ? t(' · Draft',' · 草稿') : v.status === 'applied' ? t(' · Imported',' · 已导入') : t(' · Undone',' · 已撤销')),v.id)));
      select.value = active;
      select.onchange = () => { active = select.value; day = 0; notice = ''; draw(); root.querySelector('select')?.focus(); };
      intro.append(select);
    }
    const title = node('h2','tp-title',p.name);
    title.id = 'tp-title'; root.setAttribute('aria-labelledby',title.id);
    intro.append(top,title,node('p','tp-date',p.destination + ' · ' + dates(p)));
    const info = node('div','tp-info');
    const copy = node('p','tp-count',explanation(p));
    const actions = node('div','tp-actions');
    if (draft && !p.blocked && p.added) actions.append(button('tp-primary',t('Confirm import','确认导入'),() => change('confirm')));
    if (applied) actions.append(button('tp-undo',t('Undo import','撤销导入'),() => change('undo')));
    else actions.append(button('tp-dismiss',draft ? t('Dismiss draft','忽略草稿') : t('Close','关闭'),() => change('dismiss')));
    const feedback = node('p','tp-notice',notice);
    feedback.setAttribute('role','status'); feedback.tabIndex = -1;
    info.append(copy,actions,feedback);
    card.append(intro);
    if (draft) card.append(schedule(p));
    card.append(info); root.append(card);
    const selected = card.querySelector('[aria-pressed=true]');
    if (selected) selected.parentElement.scrollLeft = selected.offsetLeft - selected.parentElement.offsetLeft;
  }
  function clear(user) {
    root.removeAttribute('aria-busy');
    sequence++; account = user; pending = false; plans = []; active = ''; notice = ''; day = 0; draw();
  }
  async function load() {
    const user = owner();
    if (account !== user) clear(user);
    if (!user || document.hidden || pending) return;
    const id = ++sequence;
    try {
      const res = await fetch(path,{ cache:'no-store' });
      const data = res.ok && await res.json();
      if (id !== sequence || user !== owner()) return;
      if (!data || data.owner !== user) { clear(''); return; }
      if (JSON.stringify(data.plans) === JSON.stringify(plans)) return;
      plans = data.plans;
      if (!current()) { active = plans[0]?.id || ''; day = 0; notice = ''; }
      draw();
    } catch (_) { /* Offline: prepare() blocks mutations. Retry on focus. */ }
  }
  // A user can tap as the previous workspace sync is still finishing. Wait
  // briefly for a clean preflight. Never retry the mutation itself.
  async function prepare(user,id) {
    for (const delay of [0,120,300,600]) {
      if (delay) await new Promise(resolve => setTimeout(resolve,delay));
      if (id !== sequence || user !== owner() || document.hidden) return;
      try { return await window.DailySpaceDayPlanSync.prepare(user); }
      catch (error) { if (delay === 600 || !navigator.onLine) throw error; }
    }
  }
  async function change(action) {
    const p = current(), user = owner();
    if (pending || !p || !user || user !== account) return;
    const id = ++sequence;
    pending = true;
    root.querySelectorAll('button,select').forEach(el => { el.disabled = true; });
    root.setAttribute('aria-busy','true');
    notice = '';
    let saved = false;
    try {
      const revision = await prepare(user,id);
      if (id !== sequence || user !== owner()) return;
      if (!Number.isSafeInteger(revision) || document.hidden) {
        notice = t('Reopen the preview and check your changes.','请重新核对行程后再操作。');
        return;
      }
      const res = await fetch(path,{ method:'POST',headers:{ 'Content-Type':'application/json' },
        body:JSON.stringify({ owner:user, revision, id:p.id, action, fingerprint:p.fingerprint }) });
      const data = await res.json();
      if (id !== sequence || user !== owner()) return;
      if (!res.ok || data.owner !== user) {
        notice = t('Could not save. Check your sync and retry.','保存失败，请检查同步状态后重试。');
        if (res.status === 409 && data.code === 'SNAPSHOT_CONFLICT') {
          notice = t('Workspace updated. Check the latest version and retry.','工作区已更新，请核对最新内容后重试。');
        } else if (res.status === 409) notice = action === 'undo' ?
          t('Trip or linked data changed. Nothing removed.','行程或关联数据有变化，未删除任何内容。') :
          t('Your data changed. Check the updated preview.','数据有变化，请重新核对预览。');
        if (data.code === 'TRAVEL_CAPACITY') notice = t('Task limit reached.','待办数量已达上限。');
        if (res.status === 401 || data.owner && data.owner !== user) clear('');
        return;
      }
      saved = true;
      plans = plans.map(item => item.id === p.id ? data.plan : item).filter(item => item.status !== 'dismissed');
      if (!current()) { active = plans[0]?.id || ''; day = 0; }
      await window.DailySpaceDayPlanSync.refresh();
    } catch (_) {
      if (id === sequence) notice = saved ? t('Saved. Refresh to sync.','已保存，请刷新以同步。') :
        t('Check sync and refresh to verify the result.','请先处理工作区同步，再刷新核对结果。');
    } finally {
      if (id === sequence) {
        pending = false; root.removeAttribute('aria-busy');
        if (user === owner()) {
          draw();
          root.querySelector(notice ? '.tp-notice' : '.tp-actions button')?.focus({preventScroll:true});
        }
        void load();
      }
    }
  }
  for (const event of ['focus','daily-space-auth-updated','daily-space-user-sync-updated','pageshow']) window.addEventListener(event,load);
  window.addEventListener('daily-space-locale-changed', draw);
  document.addEventListener('visibilitychange',load);
  new MutationObserver(() => { if (account !== owner()) void load(); }).observe(document.documentElement,
    { attributes:true, attributeFilter:['data-workspace-owner','data-workspace-locked','data-workspace-ready'] });
  setInterval(load,15000);
  load();
})();
