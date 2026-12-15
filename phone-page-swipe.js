// Horizontal paging between adjacent phone dock sections. Only the active page runs.
(() => {
  const routes = ['todo-m.html', 'calendar.html', 'tally.html', 'tools.html'];
  const source = location.pathname.split('/').pop();
  const index = routes.indexOf(source);
  if (index === -1) return;
  const phone = matchMedia('(max-width: 819px)');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const root = document.documentElement;
  const key = 'dayfly-phone-page-swipe';
  const view = window.DailySpaceView;
  const prefs = window.DailySpaceWorkbenchPreferences;
  if (!view || !prefs) return;
  let main;

  // The static server versions hrefs inside the inert template too. Warm only
  // adjacent public bundles, never another document or an authenticated API.
  window.addEventListener('load', () => {
    function warm() {
      const network = navigator.connection;
      if (!phone.matches || document.hidden || !navigator.onLine || network?.saveData ||
          /2g$/.test(network?.effectiveType) || !/^https?:$/.test(location.protocol)) return;
      const template = document.getElementById('phone-neighbors');
      if (!template) return;
      for (const hint of template.content.querySelectorAll('link[rel=prefetch]')) {
        const url = new URL(hint.getAttribute('href'), document.baseURI);
        if (url.origin !== location.origin || !/\.(css|js)$/.test(url.pathname)) continue;
        if (hint.relList.supports?.('prefetch')) document.head.append(hint.cloneNode());
        else fetch(url, { mode: 'same-origin', credentials: 'same-origin', priority: 'low' }).catch(() => {});
      }
    }
    if (window.requestIdleCallback) window.requestIdleCallback(warm);
    else setTimeout(warm, 350);
  }, { once: true });

  // Each destination already saves and restores its own reading position and filters.
  // Suppress its normal entry animation only for a fresh, same-tab swipe.
  let arrivalOwner;
  try {
    const saved = JSON.parse(sessionStorage.getItem(key));
    sessionStorage.removeItem(key);
    const referrer = document.referrer && new URL(document.referrer);
    const age = Date.now() - saved?.at;
    // A navigation timing entry can still be absent before the first paint.
    const kind = window.navigation?.activation?.navigationType || performance.getEntriesByType('navigation')[0]?.type;
    const freshNavigation = kind ? ['navigate', 'push', 'replace'].includes(kind) : performance.navigation?.type === 0;
    const from = routes.indexOf(saved?.source);
    const adjacent = from >= 0 && Math.abs(from - index) === 1;
    if (adjacent && phone.matches && saved.target === source && prefs.ready() && saved.owner && saved.owner === view.owner() &&
        age >= 0 && age < 15000 && (!referrer || (referrer.origin === location.origin &&
        referrer.pathname === new URL(saved.source, location.href).pathname)) && freshNavigation) {
      arrivalOwner = saved.owner;
      root.dataset.swipeArrival = '';
    }
  } catch { /* Navigation still works without session storage. */ }

  const reserved = 'form,label,input,textarea,select,details[open],[contenteditable]:not([contenteditable="false"]),[draggable="true"],[role="slider"],[role="tab"],[role="tablist"],[role="switch"],[role="checkbox"],[role="menuitem"],.todo-item,.bento-rail,#week-grid,.phone-calendar-month,.task-planning-tabs,.calendar-list-item,.cal-event,.tally-record,.tally-period-switcher,.tally-view-switch,.tally-layout-switch,.tally-month-grid';
  const editing = 'input:not([type="button"]):not([type="checkbox"]), textarea, select';
  function blocked() {
    const focus = document.activeElement;
    if (!phone.matches || !prefs.ready() || focus?.matches(editing) || focus?.isContentEditable ||
        window.visualViewport?.scale > 1.01 || getSelection()?.isCollapsed === false) return true;
    if (document.body.matches('.task-selecting,.m-task-editor-open,.calendar-editor-open,.sidebar-drawer-open,.todo-agent-open,.phone-calendar-month-open,.tally-sheet-open,.workspace-tool-open')) return true;
    return Array.from(document.querySelectorAll('[role="dialog"],[data-dialog-root],dialog[open],[role="menu"],[role="listbox"],[popover],[data-page-menu][open]'))
      .some(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
  }

  function availableSurface(el) {
    if (!(el instanceof Element)) el = el?.parentElement;
    if (!el || !main.contains(el) || el.closest(reserved)) return false;
    for (let node = el; node && node !== main; node = node.parentElement) {
      if (node.scrollWidth > node.clientWidth + 1 && /^(auto|scroll)$/.test(getComputedStyle(node).overflowX)) return false;
    }
    return true;
  }

  // A read-only destination preview uses the same local data as the phone overview.
  // It never starts another page's sync, dispatches actions or retains task text.
  function previewPane(route, initialX = 0) {
    const pane = document.createElement('div');
    pane.className = 'phone-swipe-preview';
    const showCalendar = route === 'calendar.html';
    if (route === 'todo-m.html') pane.classList.add('phone-swipe-home');
    pane.dataset.previewPage = route.split('.')[0];
    if (initialX) pane.dataset.leadingEdge = initialX > 0 ? 'left' : 'right';
    pane.style.translate = initialX + 'px';
    pane.inert = true;
    pane.setAttribute('aria-hidden', 'true');
    const t = (en, zh) => window.DailySpaceI18n.t(en, zh);
    const locale = window.DailySpaceI18n.localeTag();
    function line(tag, value) {
      const el = document.createElement(tag);
      el.textContent = value;
      pane.append(el);
      return el;
    }
    if (route === 'tally.html') {
      line('h1', t('Tally', '记账'));
      line('div', '').className = 'phone-swipe-period';
      line('div', '').className = 'phone-swipe-ledger-switch';
      line('div', '').className = 'phone-swipe-ledger-total';
      line('h2', t('Transactions', '交易记录'));
      for (let i = 0; i < 3; i++) line('div', '').className = 'phone-swipe-record';
    } else if (route === 'tools.html') {
      line('h1', t('Toolbox', '工具箱'));
      line('h2', t('Tools', '工具'));
      for (const label of [t('Notes', '笔记'), t('Focus', '专注'), t('Task templates', '任务模板')]) {
        line('div', label).className = 'phone-swipe-tool';
      }
    } else {
      if (showCalendar) line('h1', t('Calendar', '日历'));
      else {
        const brand = line('header', '');
        brand.className = 'phone-daily-brand';
        const wordmark = document.createElement('strong');
        wordmark.textContent = 'ghostly';
        brand.append(wordmark);
      }
      if (showCalendar) line('time', new Intl.DateTimeFormat(locale, { weekday: showCalendar ? 'long' : 'short', month: 'long', day: 'numeric' }).format(new Date()));
      if (showCalendar) {
        const strip = line('div', '');
        strip.className = 'phone-swipe-week';
        const now = new Date();
        const monday = now.getDate() - (now.getDay() + 6) % 7;
        const format = new Intl.DateTimeFormat(locale, { weekday: 'narrow' });
        for (let i = 0; i < 7; i++) {
          const date = new Date(now.getFullYear(), now.getMonth(), monday + i);
          const cell = document.createElement('span');
          const day = document.createElement('b');
          day.textContent = date.getDate();
          cell.append(format.format(date), day);
          if (i === (now.getDay() + 6) % 7) cell.className = 'is-today';
          strip.append(cell);
        }
        line('h2', t('Today', '今天'));
        line('p', t('Tasks', '待办') + ' · ' + window.DailySpaceLoop.getTodayStats().dueTodayTotal);
        for (let i = 0; i < 2; i++) line('div', '').className = 'phone-swipe-record';
      } else {
        const hero = line('div', '');
        hero.className = 'editorial-hero';
        const date = document.createElement('time');
        date.textContent = new Date().toLocaleDateString(locale,{month:'long',day:'numeric'});
        const caption = document.createElement('span');
        caption.textContent = new Date().toLocaleDateString(locale,{weekday:'short'});
        hero.append(date, caption);

      }
    }
    const frame = document.createElement('div');
    frame.className = 'phone-swipe-window';
    frame.append(pane);
    document.body.append(frame);
    return pane;
  }

  // Both documents paint the same read-only return pane. Reveal the live dashboard
  // after its DOMContentLoaded handlers have restored the overview and scroll position.
  let cover;
  function clearCover() {
    cover?.remove();
    cover = null;
  }
  if (arrivalOwner && !reduced.matches) {
    try { cover = previewPane(source).parentElement; } catch { clearCover(); }
  }
  // Stagger initialization behind the Home or Calendar cover. Keep the
  // dashboard and its planning controls together, before peripheral tools.
  const stages = cover && index <= 1 && phone.matches
    ? { dashboard: 'dayfly-arrival-dashboard', tools: 'dayfly-arrival-tools' } : null;
  if (stages) window.DayflyArrival = stages;
  document.addEventListener('DOMContentLoaded', () => {
    main = document.querySelector('main.main-area');
    if (!cover && !stages) return;
    // Keep the incoming cover opaque through the first layout. Start the
    // dissolve only once the destination has had a paint opportunity.
    function reveal() {
      if (!cover || !prefs.ready() || view.owner() !== arrivalOwner || reduced.matches) return clearCover();
      cover.classList.add('phone-swipe-reveal');
      cover.addEventListener('animationend', clearCover, { once: true });
      // Also retire the inert pane if CSS animations are disabled or interrupted.
      setTimeout(clearCover, 350);
    }
    if (!stages) return requestAnimationFrame(() => requestAnimationFrame(reveal));
    delete window.DayflyArrival;
    requestAnimationFrame(() => {
      document.dispatchEvent(new Event(stages.dashboard));
      // The Home dashboard is ready. Let the existing fade overlap tool
      // setup instead of holding the opaque preview for another frame.
      if (index === 0) reveal();
      requestAnimationFrame(() => {
        document.dispatchEvent(new Event(stages.tools));
        if (index !== 0) reveal();
      });
    });
  }, { once: true });

  let gesture = null;
  function reset() {
    if (gesture) {
      if (gesture.locked) suppressUntil = performance.now() + 650;
      clearTimeout(gesture.timer);
      if (gesture.onEnd) main.removeEventListener('transitionend', gesture.onEnd);
      gesture.lens?.release(false);
      cancelAnimationFrame(gesture.frame);
    }
    gesture?.pane?.parentElement?.remove();
    gesture = null;
    delete root.dataset.pageSwiping;
    main?.style.removeProperty('translate');
  }
  function position(dx) {
    main.style.translate = dx + 'px';
    if (gesture.pane) {
      gesture.pane.style.translate = (dx - gesture.direction * gesture.width) + 'px';
      gesture.lens?.move(Math.min(1, Math.abs(dx) / gesture.width));
    }
  }
  let suppressTouchClick = false, suppressUntil = 0;
  document.addEventListener('click', event => {
    if (!suppressTouchClick || event.detail === 0 || performance.now() > suppressUntil) return;
    suppressTouchClick = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  document.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'touch') suppressTouchClick = false;
  }, true);
  document.addEventListener('touchstart', event => {
    if (!main) return;
    clearCover();
    if (event.touches.length !== 1) return reset();
    suppressTouchClick = false;
    const target = event.target instanceof Element ? event.target : event.target?.parentElement;
    if (gesture?.settling && !target?.closest('.bento-rail')) return;
    reset();
    if (blocked() || !availableSurface(event.target)) return;
    const touch = event.touches[0];
    if (touch.clientX <= 28 || touch.clientX >= innerWidth - 28) return;
    gesture = { x: touch.clientX, y: touch.clientY, lastX: touch.clientX, lastAt: event.timeStamp, speed: 0, width: innerWidth, frame: 0, owner: view.owner() };
  }, { passive: true, capture: true });
  document.addEventListener('touchmove', event => {
    if (!gesture || gesture.settling) return;
    if (event.touches.length !== 1 || !event.cancelable || gesture.owner !== view.owner() || !prefs.ready()) return reset();
    const dx = event.touches[0].clientX - gesture.x;
    const dy = event.touches[0].clientY - gesture.y;
    if (!gesture.locked) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 12) return;
      gesture.direction = Math.sign(dx);
      gesture.target = routes[index - gesture.direction];
      if (Math.abs(dx) < 12 || Math.abs(dx) < Math.abs(dy) * 2 || blocked()) return reset();
      if (!reduced.matches) {
        if (gesture.target) {
          try { gesture.pane = previewPane(gesture.target, -gesture.direction * gesture.width); } catch { return reset(); }
          gesture.lens = document.querySelector('.bento-rail-nav')?.startPageSwipe?.(index - gesture.direction);
        }
        root.dataset.pageSwiping = 'drag';
      }
      gesture.locked = true;
      suppressTouchClick = true;
      suppressUntil = Infinity;
    }
    const { direction } = gesture;
    const x = event.touches[0].clientX;
    if (x !== gesture.lastX) {
      gesture.speed = direction * (x - gesture.lastX) / Math.max(1, event.timeStamp - gesture.lastAt);
      gesture.lastX = x;
      gesture.lastAt = event.timeStamp;
    }
    event.preventDefault();
    if (!reduced.matches) {
      const travel = Math.max(0, direction * dx);
      gesture.dx = direction * (gesture.target ? Math.min(gesture.width, travel) : Math.min(24, travel * 0.16));
      if (!gesture.frame) gesture.frame = requestAnimationFrame(() => {
        gesture.frame = 0;
        position(gesture.dx);
      });
    }
  }, { passive: false });

  document.addEventListener('touchend', event => {
    if (suppressTouchClick) suppressUntil = performance.now() + 650;
    if (!gesture || gesture.settling) return;
    if (!gesture.locked || event.touches.length || blocked()) return reset();
    if (event.cancelable) event.preventDefault();
    const { direction, target } = gesture;
    const distance = direction * (event.changedTouches[0].clientX - gesture.x);
    const flick = distance >= 42 && gesture.speed >= 0.5 && event.timeStamp - gesture.lastAt < 100;
    const commit = Boolean(target) && (distance >= gesture.width / 3 || flick);
    const pendingSample = Boolean(gesture.frame);
    if (pendingSample) {
      cancelAnimationFrame(gesture.frame);
      position(gesture.dx);
    }
    gesture.settling = true;
    const ending = gesture;
    function finish() {
      if (gesture !== ending || ending.finished) return;
      ending.finished = true;
      clearTimeout(ending.timer);
      if (ending.onEnd) main.removeEventListener('transitionend', ending.onEnd);
      if (!commit || blocked() || view.owner() !== ending.owner) return reset();
      ending.lens?.release(true);
      try {
        sessionStorage.setItem(key, JSON.stringify({ source, target, owner: ending.owner, at: Date.now() }));
      } catch { /* Continue to the normal route. */ }
      location.assign(target);
    }
    const destination = commit ? direction * ending.width : 0;
    if (reduced.matches || ending.dx === destination) return finish();
    // Commit the last drag sample even if the flick ended before the first paint.
    if (pendingSample) main.getBoundingClientRect();
    root.dataset.pageSwiping = 'settle';
    ending.onEnd = event => { if (event.target === main && event.propertyName === 'translate') finish(); };
    main.addEventListener('transitionend', ending.onEnd);
    const duration = getComputedStyle(main).transitionDuration.split(',')[0].trim();
    const ms = parseFloat(duration) * (duration.endsWith('ms') ? 1 : 1000);
    position(destination);
    if (!ms) return finish();
    ending.timer = setTimeout(finish, ms + 50);
  }, { passive: false });
  document.addEventListener('touchcancel', () => { suppressUntil = performance.now() + 650; reset(); }, { passive: true });
  for (const media of [phone, reduced]) media.addEventListener('change', () => { clearCover(); reset(); });
  window.addEventListener('resize', () => {
    if (gesture && innerWidth !== gesture.width) reset();
  });
  function surfaceChanged() {
    if (gesture && blocked()) reset();
  }
  document.addEventListener('focusin', surfaceChanged);
  document.addEventListener('toggle', surfaceChanged, true);
  window.addEventListener('pagehide', () => { clearCover(); reset(); delete root.dataset.swipeArrival; });
  window.addEventListener('blur', () => { clearCover(); reset(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { clearCover(); reset(); } });
  function workspaceChanged() {
    if (arrivalOwner && (arrivalOwner !== view.owner() || !prefs.ready())) {
      clearCover();
      arrivalOwner = null;
      delete root.dataset.swipeArrival;
    }
    if (gesture && (gesture.owner !== view.owner() || !prefs.ready())) reset();
  }
  window.addEventListener('daily-space-auth-updated', workspaceChanged);
  window.addEventListener('daily-space-user-sync-updated', workspaceChanged);
  window.addEventListener('storage', workspaceChanged);
})();
