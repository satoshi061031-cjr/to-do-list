/** Discoverable tools and review, over the existing workspace stores. */
(function () {
  function boot() {
    const host = document.getElementById('toolbox-content');
    if (!host) return;
    const t = (en, zh) => window.DailySpaceI18n?.t(en, zh) || en;
    const ready = () => window.DailySpaceWorkbenchPreferences?.ready() === true;
    const owner = () => window.DailySpaceView?.owner() || 'guest';
    const node = (tag, text = '', cls = '') => { const el = document.createElement(tag); el.textContent = text; el.className = cls; return el; };
    const button = (label, run) => { const el = node('button', label); el.type = 'button'; el.addEventListener('click', run); return el; };
    const status = document.getElementById('toolbox-status');
    let renderedSignature = '';
    function report(error) { if (window.DailySpaceFeedback) window.DailySpaceFeedback.set(status, error, 'error'); else status.textContent = error.message; }
    const paths = {
      notes: 'M5 3h11l3 3v15H5z M8 10h8 M8 14h8 M8 18h5',
      focus: 'M12 8v4l3 2 M9 2h6 M12 2v3',
      templates: 'M4 4h7v7H4z M14 4h6v7h-6z M4 14h7v6H4z M14 14h6v6h-6z',
      history: 'M3 11a9 9 0 1 1 2 7 M3 4v7h7 M12 7v6l4 2',
      backup: 'M4 15v5h16v-5 M12 16V3 M7 8l5-5 5 5',
      mail: 'M3 5h18v14H3z M3 6l9 7 9-7',
      travel: 'M4 7h16v14H4z M8 7V3h8v4 M8 7v14 M16 7v14',
      teamwork: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M22 21v-2a4 4 0 0 0-3-4 M9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M17 3a4 4 0 0 1 0 8',
      page: 'M5 3h14v18H5z M8 8h8 M8 12h8 M8 16h5',
    };
    function icon(name) {
      const span = node('span', '', 'toolbox-icon'); span.setAttribute('aria-hidden', 'true');
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      for (const [key, value] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) svg.setAttribute(key, value);
      const path = document.createElementNS(svg.namespaceURI, 'path'); path.setAttribute('d', paths[name] || paths.page); svg.append(path);
      if (name === 'focus') { const circle = document.createElementNS(svg.namespaceURI, 'circle'); for (const [key,value] of Object.entries({cx:12,cy:13,r:8})) circle.setAttribute(key,value); svg.append(circle); }
      span.append(svg); return span;
    }
    function section(title) { const el = node('section', '', 'toolbox-section'); el.append(node('h2', title)); host.append(el); return el; }
    function card(grid, id, title, description, target) {
      const el = typeof target === 'string' ? node('a') : button('', () => { if (ready()) target(); });
      el.className = 'toolbox-card'; el.dataset.tool = id;
      if (typeof target === 'string') el.href = target; else el.disabled = !ready();
      const copy = node('span'); copy.append(node('strong', title),node('small', description, 'tool-description'));
      const arrow = node('span', '›', 'toolbox-arrow'); arrow.setAttribute('aria-hidden', 'true');
      el.append(icon(id), copy, arrow); grid.append(el);
    }
    function command(id) { if (!window.DailySpaceCommand?.execute(`action:${id}`)) report(new Error(t('Workspace is still loading. Please retry.', '工作台正在加载，请重试。'))); }
    function renderTools() {
      const work = section(t('Tools', '工具')), grid = node('div', '', 'toolbox-grid'); work.append(grid);
      let notesDescription = t('Ideas, references and linked tasks', '记录想法、资料，关联任务');
      if (ready() && window.DailySpaceNotes) {
        try {
          const notes = window.DailySpaceNotes.list();
          const unfiled = notes.filter(note => !note.tags.length).length;
          notesDescription = t(`${notes.length} saved · ${unfiled} to organize`, `已保存 ${notes.length} 篇 · ${unfiled} 篇待整理`);
        } catch (_) { /* Keep the generic description when local storage is unavailable. */ }
      }
      card(grid, 'notes', t('Notes', '笔记'), notesDescription, 'notes.html');
      card(grid, 'focus', t('Focus', '专注'), t('Choose one task and start a timer', '选一件事，开始一段专注时间'), () => command('start-focus'));
      card(grid, 'templates', t('Task templates', '任务模板'), t('Create tasks from a routine you have saved', '从已保存的流程快速新建任务'), () => command('templates'));
      const pages = section(t('Workspace', '工作与生活')), links = node('div', '', 'toolbox-grid'); pages.append(links);
      const projects = node('a',t('Projects · Personal & team','项目 · 个人与团队'),'toolbox-projects-link');
      projects.href = 'planner.html'; pages.insertBefore(projects,links);
      for (const [id, en, zh, hint, hintZh] of [
        ['mail', 'Mail', '邮箱', 'Connected Google inbox', '查看 Google 邮箱'],
        ['travel', 'Travel', '旅行', 'Trips, bookings and itineraries', '管理旅行、预订与行程'],
      ]) card(links, id, t(en, zh), t(hint, hintZh), `${id}.html`);
      const data = section(t('Data management', '数据管理')), manage = node('div', '', 'toolbox-grid'); data.append(manage);
      card(manage, 'history', t('History & recycle bin', '历史与回收站'), t('Inspect previous versions and recover deleted records', '查看旧版本，恢复已删除记录'), () => window.DailySpaceHistory?.open());
      card(manage, 'backup', t('Import & export', '导入与导出'), t('Download a backup or preview a file before importing', '下载备份，或预览文件后导入'), () => window.DailySpaceWorkspaceTools?.open());
      const connect = window.DailySpaceAssistantConnect?.element(); if (connect) manage.append(connect);
      manage.append(window.GhostlyBridge.element());
      const settings = section(t('Account & appearance', '账户与外观')), controls = node('div', '', 'toolbox-settings'); settings.append(controls);
      const account = button(t('Account & sync', '账户与同步'), () => document.querySelector('.sidebar-auth-entry')?.click()); account.dataset.toolboxAccount = '';
      const dark = document.documentElement.dataset.theme === 'dark';
      const theme = button(t(dark ? 'Appearance · Dark' : 'Appearance · Light', dark ? '外观 · 深色' : '外观 · 浅色'), () => { document.getElementById('theme-toggle')?.click(); render(); }); theme.dataset.toolboxTheme = ''; theme.setAttribute('aria-pressed', String(dark));
      const language = button(t('Language · English', '语言 · 简体中文'), () => document.getElementById('language-toggle')?.click()); language.dataset.toolboxLanguage = '';
      controls.append(account, theme, language);
    }
    function render() {
      let signature = '';
      try { signature = JSON.stringify([owner(), ready(), window.DailySpaceI18n?.locale(), document.documentElement.dataset.theme, window.DailySpaceFocusCore.localDate(), ready() ? localStorage.getItem('dayfly-notes-v1') : null]); } catch (_) {}
      if (signature && signature === renderedSignature) return;
      renderedSignature = signature;
      const focused = document.activeElement?.closest('[data-tool],[data-toolbox-theme],[data-toolbox-language],[data-toolbox-account]');
      const selector = focused?.hasAttribute('data-toolbox-account') ? '[data-toolbox-account]' : focused?.dataset.tool ? `[data-tool="${focused.dataset.tool}"]` : focused?.hasAttribute('data-toolbox-theme') ? '[data-toolbox-theme]' : focused?.hasAttribute('data-toolbox-language') ? '[data-toolbox-language]' : null;
      // The assistant card is one persistent element; it is re-attached, so its own control keeps focus.
      const keep = document.activeElement?.closest('[data-connect],#ghostly-bridge') ? document.activeElement : null;
      host.replaceChildren(); status.textContent = '';
      document.getElementById('toolbox-title').textContent = t('Toolbox', '工具箱');
      document.title = `${document.getElementById('toolbox-title').textContent} · ghostly`;
      document.getElementById('toolbox-description').textContent = t('A place for ideas, progress and the tools you need.', '想法、进展和日常工具，都在这里。');
      try { renderTools(); } catch (error) { report(error); }
      if (selector) { const target = host.querySelector(selector); if (target && !target.hidden && !target.disabled) target.focus({ preventScroll: true }); }
      else if (keep?.isConnected) keep.focus({ preventScroll: true });
    }
    for (const event of ['daily-space-user-sync-updated', 'daily-space-auth-updated', 'daily-space-agent-data-updated', 'daily-space-notes-updated', 'daily-space-locale-changed', 'storage']) window.addEventListener(event, render);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });
    window.addEventListener('focus', render);
    function revealConnection() {
      if (location.hash !== '#ghostly-bridge') return;
      const card = host.querySelector(location.hash);
      if (!card) return;
      card.open = true;
      requestAnimationFrame(() => {
        card.scrollIntoView({ block: 'start' });
        card.querySelector('summary').focus({ preventScroll: true });
      });
    }
    window.addEventListener('hashchange', revealConnection);
    render();
    revealConnection();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true }); else boot();
})();
