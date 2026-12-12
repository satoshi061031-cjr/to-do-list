/**
 * Persistent left rail / mobile dock.
 * Desktop: six workspace destinations and Toolbox, with separate account and appearance controls.
 * Mobile (≤819px): Workbench / Calendar / Tally / More. Theme & language live in Toolbox.
 */
(function () {
  const ICON = {
    todo:
      '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-4.5v-6h-5v6H5a1 1 0 0 1-1-1z"/></svg>',
    calendar:
      '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 10h18"/></svg>',
    planner:
      '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M15 4v16"/></svg>',
    mail:
      '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 7 9-7"/></svg>',
    notes: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="3" width="15" height="18" rx="2"/><path d="M9 3v18m3-12h5m-5 4h4"/></svg>',
    tally:
      '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 19V5M4 19h16"/><path d="M8 16v-4M12 16V8M16 16v-6"/></svg>',
    tools:
      '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
    menu:
      '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/></svg>',
    more:
      '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="5" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.4" fill="currentColor" stroke="none"/></svg>',
  };

  function isNarrow() {
    return (
      document.body.classList.contains("todo-mobile") ||
      window.matchMedia("(max-width: 819px)").matches
    );
  }

  function todoHref() {
    const file = ((location.pathname || "").split("/").pop() || "").toLowerCase();
    const onMobileTodo = file.includes("todo-m");
    return isNarrow() || onMobileTodo ? "todo-m.html#today" : "todo.html#today";
  }

  const DESKTOP_LINKS = [
    { id: "todo", href: "todo.html#today", title: "Home", icon: ICON.todo },
    { id: "calendar", href: "calendar.html", title: "Calendar", icon: ICON.calendar },
    { id: "planner", href: "planner.html", title: "Projects", icon: ICON.planner },
    { id: "mail", href: "mail.html", title: "Mail", icon: ICON.mail },
    { id: "tally", href: "tally.html", title: "Tally", icon: ICON.tally },
    { id: "notes", href: "notes.html", title: "Notes", icon: ICON.notes },
    { id: "tools", href: "tools.html", title: "Toolbox", icon: ICON.tools },
  ];

  const MOBILE_LINKS = [
    { id: "todo", href: "todo.html#today", title: "Home", icon: ICON.todo },
    { id: "calendar", href: "calendar.html", title: "Calendar", icon: ICON.calendar },
    { id: "tally", href: "tally.html", title: "Tally", icon: ICON.tally },
  ];

  // Use the same section order for links, keyboard navigation and browser history.
  function sectionIndex(href) {
    if (!href) return -1;
    const url = new URL(href);
    if (url.origin !== location.origin) return -1;
    const name = url.pathname.split("/").pop().replace(/\.html$/, "");
    return DESKTOP_LINKS.findIndex(link => link.id === (name === "todo-m" ? "todo" : name));
  }

  const section = sectionIndex(location.href);
  const root = document.documentElement;
  const motionAllowed = () => !matchMedia("(prefers-reduced-motion: reduce)").matches &&
    root.dataset.workspaceLocked !== "true" && root.dataset.workspaceReady !== "false";

  // A restored document keeps its original referrer. On older engines remember
  // the current section as soon as it appears, before the next navigation.
  const lastSectionKey = "dayfly-active-section";
  let wasHidden = false;
  let restoreFrame;
  function revealSection() {
    const activation = window.navigation?.activation;
    const kind = activation?.navigationType || performance.getEntriesByType("navigation")[0]?.type;
    const traversal = wasHidden || kind === "traverse" || kind === "back_forward";
    wasHidden = false;
    let previous = sectionIndex(activation ? activation.from?.url : document.referrer);
    if (!activation) {
      try {
        if (traversal) {
          const departed = sessionStorage.getItem(lastSectionKey);
          previous = DESKTOP_LINKS.findIndex(link => link.id === departed);
        }
        // An external or direct arrival breaks the known in-app history chain.
        // A reload of this entry keeps the chain it already belongs to.
        if (kind !== "reload" || traversal) {
          if (section >= 0 && previous >= 0) sessionStorage.setItem(lastSectionKey, DESKTOP_LINKS[section].id);
          else sessionStorage.removeItem(lastSectionKey);
        }
      } catch {
        if (traversal) previous = -1;
      }
    }
    if ((!traversal && kind === "reload") || previous < 0 || section < 0 || previous === section || !motionAllowed()) return;
    if (document.referrer || traversal) root.dataset.sectionEntry = section > previous ? "down" : "up";
  }
  if ("onpagereveal" in window) window.addEventListener("pagereveal", revealSection);
  else {
    revealSection();
    window.addEventListener("pageshow", event => { if (event.persisted) restoreFrame = requestAnimationFrame(revealSection); });
  }
  function clearEntry() { delete root.dataset.sectionEntry; }
  window.addEventListener("pagehide", () => {
    cancelAnimationFrame(restoreFrame);
    wasHidden = true;
    clearEntry();
  });
  function finishEntry(event) {
    if (event.animationName === "section-arrive" && event.target.matches(".main-area")) clearEntry();
  }
  document.addEventListener("animationend", finishEntry);
  document.addEventListener("animationcancel", finishEntry);

  function navLinks() {
    return isNarrow() ? MOBILE_LINKS : DESKTOP_LINKS;
  }

  function railPagesKey() {
    return `${isNarrow() ? "m" : "d"}:${navLinks()
      .map((item) => item.id)
      .join(",")}|v5`;
  }

  function pageId() {
    const path = (location.pathname || "").toLowerCase();
    const file = path.split("/").pop() || "";
    if (file === "notes.html" && !isNarrow() && !document.body.classList.contains("has-mobile-dock")) return "notes";
    if (/^(tools|notes|review)\.html$/.test(file)) return "tools";
    if (file.includes("calendar")) return "calendar";
    if (file.includes("planner")) return "planner";
    if (file.includes("mail")) return "mail";
    if (file.includes("tally")) return "tally";
    if (file.includes("teamwork")) return "teamwork";
    if (file.includes("todo-m") || file.includes("todo") || file === "" || file === "index.html") {
      return "todo";
    }
    return "";
  }

  function readAuthLabel() {
    try {
      const parsed = JSON.parse(localStorage.getItem("daily-space-auth-v1") || "null");
      if (!parsed || typeof parsed !== "object") return { letter: "", title: "dayfly" };
      let name = typeof parsed.label === "string" ? parsed.label.trim() : "";
      name = name.replace(/\s*\([^)]*@[^)]*\)\s*$/, "").trim();
      if (!name && typeof parsed.email === "string") {
        name = String(parsed.email).split("@")[0].trim();
      }
      const ch = name ? Array.from(name)[0] : "";
      if (!ch) return { letter: "", title: "dayfly" };
      const letter = /[a-z]/i.test(ch) ? ch.toUpperCase() : ch;
      return { letter, title: name || "dayfly" };
    } catch (_) {
      return { letter: "", title: "dayfly" };
    }
  }

  function syncBrandMark(rail) {
    const brand = (rail || document).querySelector(".bento-rail-brand");
    if (!brand) return;
    const { letter, title } = readAuthLabel();
    let mark = brand.querySelector("[data-rail-brand-letter]");
    if (!mark) {
      mark = document.createElement("span");
      mark.setAttribute("data-rail-brand-letter", "");
      mark.setAttribute("aria-hidden", "true");
      brand.replaceChildren(mark);
    }
    mark.textContent = letter;
    if (window.DayflyGhost && !brand.querySelector("svg")) brand.insertAdjacentHTML("beforeend", window.DayflyGhost.outline);
    brand.title = title;
    brand.setAttribute("aria-label", title);
  }

  /** Pin EN/中 beside theme on the desktop rail — never inside page links. */
  function dockLanguageToggle(rail) {
    const hostRail = rail || document.querySelector(".bento-rail");
    if (!hostRail || isNarrow()) return;
    const lang = document.getElementById("language-toggle");
    if (!lang) return;
    lang.classList.add("bento-rail-lang");
    if (!hostRail.contains(lang)) {
      const theme = hostRail.querySelector(".bento-rail-theme, #theme-toggle");
      if (theme) hostRail.insertBefore(lang, theme);
      else hostRail.appendChild(lang);
    }
  }

  function ensureSidebarChrome() {
    const inner = document.querySelector(".sidebar-inner");
    if (!inner) return null;
    let chrome = document.getElementById("sidebar-chrome");
    if (!chrome) {
      chrome = document.createElement("div");
      chrome.id = "sidebar-chrome";
      chrome.className = "sidebar-chrome";
      inner.insertBefore(chrome, inner.firstChild);
    }
    return chrome;
  }

  function placeAppearanceChrome(rail) {
    const theme = document.getElementById("theme-toggle");
    const lang = document.getElementById("language-toggle");
    if (isNarrow()) {
      const chrome = ensureSidebarChrome();
      if (!chrome) return;
      if (theme) {
        theme.classList.remove("bento-rail-theme", "m-theme");
        chrome.appendChild(theme);
      }
      if (lang) {
        lang.classList.remove("bento-rail-lang");
        chrome.appendChild(lang);
      }
      return;
    }
    const chrome = document.getElementById("sidebar-chrome");
    if (chrome && chrome.childElementCount === 0) chrome.remove();
    if (theme && rail && !rail.contains(theme)) {
      theme.classList.add("bento-rail-theme");
      rail.appendChild(theme);
    }
    dockLanguageToggle(rail);
  }

  function syncSidebarForDock() {
    const inner = document.querySelector(".sidebar-inner");
    if (!inner) return;
    const hideDockDupes = isNarrow();
    inner.querySelectorAll(".sidebar-page-link").forEach((link) => {
      if (link.closest(".sidebar-more")) return;
      const href = String(link.getAttribute("href") || "").toLowerCase();
      const inDock =
        href.includes("todo") || href.includes("calendar.html") || href.includes("tally.html");
      link.hidden = hideDockDupes && inDock;
    });
    inner.querySelectorAll(".sidebar-heading").forEach((heading) => {
      const label = heading.textContent.replace(/\s+/g, " ").trim().toLowerCase();
      if (label === "pages" || label === "页面") heading.hidden = hideDockDupes;
    });
  }

  function syncNavLinks(nav) {
    if (!(nav instanceof HTMLElement)) return;
    const key = railPagesKey();
    const links = navLinks();
    const needsRebuild =
      nav.dataset.railPages !== key ||
      isNarrow() !== Boolean(nav.querySelector("#bento-menu-toggle")) ||
      links.some((item) => !nav.querySelector(`[data-rail-page="${item.id}"]`));
    if (!needsRebuild) {
      const todoLink = nav.querySelector('.bento-rail-link[data-rail-page="todo"]');
      if (todoLink) todoLink.setAttribute("href", todoHref());
      return;
    }
    nav.innerHTML = buildNavHtml();
    nav.dataset.railPages = key;
    const menuBtn = nav.querySelector("#bento-menu-toggle");
    if (menuBtn) delete menuBtn.dataset.railWired;
  }

  function syncExpanded(open) {
    const expanded = open ? "true" : "false";
    const trigger = document.getElementById("sidebar-trigger");
    const menuBtn = document.getElementById("bento-menu-toggle");
    if (trigger) trigger.setAttribute("aria-expanded", expanded);
    if (menuBtn instanceof HTMLButtonElement) menuBtn.setAttribute("aria-expanded", expanded);
  }

  function setSidebarOpen(open) {
    const sidebar = document.getElementById("sidebar");
    const backdrop = document.getElementById("sidebar-backdrop");
    if (!sidebar || (open && !isNarrow())) return;
    sidebar.classList.toggle("is-open", open);
    sidebar.classList.remove("is-auto-open");
    if (backdrop) {
      backdrop.hidden = !open;
      backdrop.classList.toggle("is-visible", open);
    }
    document.body.classList.toggle("sidebar-drawer-open", open);
    syncExpanded(open);
  }

  function toggleSidebar() {
    const sidebar = document.getElementById("sidebar");
    if (!sidebar) return;
    setSidebarOpen(!sidebar.classList.contains("is-open"));
  }

  function markCurrent(rail) {
    nameNotesLink();
    const current = pageId();
    rail.querySelectorAll(".bento-rail-link[data-rail-page]").forEach((link) => {
      const active = link.getAttribute("data-rail-page") === current;
      link.classList.toggle("is-current", active);
      if (active) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
  }

  function nameNotesLink() {
    const link = document.querySelector('.bento-rail [data-rail-page="notes"]');
    if (!link) return;
    const name = window.DailySpaceI18n?.t('Notes', '笔记') || 'Notes';
    link.setAttribute('aria-label', name);
    link.querySelector('.bento-rail-sr').textContent = name;
  }
  window.addEventListener('daily-space-locale-changed', nameNotesLink);

  function buildNavHtml() {
    const mobile = isNarrow();
    const links = navLinks()
      .map((item) => {
        const href = item.id === "todo" ? todoHref() : item.href;
        const separator = !mobile && item.id === "tools" ? '<span class="bento-rail-divider" aria-hidden="true"></span>' : "";
        return (
          separator + `<a href="${href}" class="bento-rail-link" data-rail-page="${item.id}" ${item.id === "notes" ? "data-i18n-ignore" : ""} ${mobile ? "title" : "aria-label"}="${item.title}">` +
          item.icon +
          `<span class="bento-rail-sr">${item.title}</span></a>`
        );
      })
      .join("");
    const menuBtn = mobile ? `<a href="tools.html" class="bento-rail-link" id="bento-menu-toggle" data-rail-page="tools" title="More">${ICON.more}<span class="bento-rail-sr">More</span></a>` : "";
    return `<span class="bento-rail-lens" aria-hidden="true"></span>` + links + menuBtn;
  }

  function ensureRail() {
    const layout = document.querySelector(".layout");
    if (!layout || !document.getElementById("sidebar")) return null;

    document.body.classList.add("has-bento-rail");
    document.body.classList.toggle("has-mobile-dock", isNarrow());

    let rail = document.querySelector(".bento-rail");
    if (!rail) {
      rail = document.createElement("nav");
      rail.className = "bento-rail";
      rail.setAttribute("aria-label", "Pages");
      rail.innerHTML =
        `<a class="bento-rail-brand" href="${todoHref()}" title="dayfly" aria-label="dayfly"><span data-rail-brand-letter aria-hidden="true"></span></a>` +
        `<div class="bento-rail-nav" data-rail-pages="${railPagesKey()}">${buildNavHtml()}</div>`;
      layout.insertBefore(rail, layout.firstChild);
    } else {
      let nav = rail.querySelector(".bento-rail-nav");
      if (!nav) {
        nav = document.createElement("div");
        nav.className = "bento-rail-nav";
        rail.appendChild(nav);
      }
      syncNavLinks(nav);
      const brand = rail.querySelector(".bento-rail-brand");
      if (brand) brand.setAttribute("href", todoHref());
      const legacy = document.getElementById("bento-cat-toggle");
      if (legacy && !document.getElementById("bento-menu-toggle")) {
        legacy.id = "bento-menu-toggle";
      }
    }

    syncBrandMark(rail);
    let account = rail.querySelector('.rail-account');
    if (isNarrow()) account?.remove();
    else {
      if (!account) {
        account = document.createElement('button');
        account.type = 'button'; account.className = 'rail-account';
        account.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="12" cy="8" r="3.5"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/></svg>';
        account.addEventListener('click', () => document.querySelector('.sidebar-auth-entry')?.click());
        rail.querySelector('.bento-rail-nav').after(account);
      }
      account.title = window.DailySpaceI18n?.t('Account & sync','账户与同步') || 'Account & sync';
      account.setAttribute('aria-label',account.title);
    }

    let toggle = document.getElementById("theme-toggle");
    if (!toggle) {
      toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "theme-toggle";
      toggle.id = "theme-toggle";
      toggle.setAttribute("aria-pressed", "false");
      toggle.innerHTML =
        `<span class="theme-toggle-icon" aria-hidden="true">D</span>` +
        `<span class="theme-toggle-label">Dark</span>`;
    }
    if (!toggle.isConnected) document.body.appendChild(toggle);

    if (!isNarrow()) {
      toggle.classList.remove("m-theme-float");
      toggle.classList.add("bento-rail-theme");
      if (!rail.contains(toggle)) rail.appendChild(toggle);
    }

    placeAppearanceChrome(rail);
    syncSidebarForDock();

    markCurrent(rail);
    if (window.DailySpaceAgentUi && typeof window.DailySpaceAgentUi.mountInHeader === "function") {
      window.DailySpaceAgentUi.mountInHeader();
    } else {
      document.dispatchEvent(new CustomEvent("dailyspace:bento-rail-ready"));
    }
    return rail;
  }

  function wireDockGesture(nav) {
    if (!(nav instanceof HTMLElement) || nav.dataset.gestureWired === "1") return;
    nav.dataset.gestureWired = "1";
    const surface = nav.closest(".bento-rail") || nav;
    const nativeTouch = typeof window.TouchEvent === "function" || "ontouchstart" in window;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const transitionKey = "daily-space-dock-transition-v1";
    let gesture = null;
    let suppressClick = false;
    let frame = 0;
    let center = 0;
    let startup = true;

    const controls = () => Array.from(nav.querySelectorAll(".bento-rail-link"));
    function selected() {
      return nav.querySelector('[aria-expanded="true"]') ||
        nav.querySelector('[aria-current="page"]') || controls().at(-1);
    }
    function geometry(control) {
      const box = nav.getBoundingClientRect();
      const rect = control.getBoundingClientRect();
      return { x: rect.left - box.left, y: rect.top - box.top,
        width: rect.width, height: rect.height, center: rect.left - box.left + rect.width / 2 };
    }
    function highlight(control) {
      for (const item of controls()) item.toggleAttribute("data-dock-active", item === control);
    }
    function place(control, position) {
      if (!control || !isNarrow()) return;
      const rect = geometry(control);
      center = position ?? rect.center;
      nav.style.setProperty("--dock-active-x", `${center - rect.width / 2}px`);
      nav.style.setProperty("--dock-active-y", `${rect.y}px`);
      nav.style.setProperty("--dock-active-width", `${rect.width}px`);
      nav.style.setProperty("--dock-active-height", `${rect.height}px`);
      nav.style.setProperty("--dock-active-visible", "1");
      highlight(control);
    }
    // Content paging owns the lens only between lock and release. Geometry is
    // measured once so finger tracking performs no layout reads on move.
    let pageTracking = false;
    nav.startPageSwipe = targetIndex => {
      if (gesture || pageTracking || !isNarrow() || motion.matches) return null;
      const source = selected(), target = controls()[targetIndex];
      if (!source || !target) return null;
      if (!nav.classList.contains("dock-ready")) sync();
      const from = geometry(source), to = geometry(target);
      pageTracking = true;
      return {
        move(progress) {
          if (!pageTracking) return;
          const width = from.width + (to.width - from.width) * progress;
          center = from.center + (to.center - from.center) * progress;
          nav.style.setProperty("--dock-active-width", width + "px");
          nav.style.setProperty("--dock-active-x", (center - width / 2) + "px");
          highlight(progress < 0.5 ? source : target);
        },
        release(commit) {
          // Hold the destination against observers until pagehide restores the old page for Back.
          pageTracking = commit;
          if (commit) {
            // The lens already arrived. The destination initializes at its own tab.
            try { sessionStorage.removeItem(transitionKey); } catch (_) {}
          } else place(selected());
        }
      };
    };
    function fraction() {
      const items = controls();
      const first = geometry(items[0]).center;
      const last = geometry(items.at(-1)).center;
      return last > first ? (center - first) / (last - first) : 0;
    }
    function readTransition() {
      try {
        const saved = JSON.parse(sessionStorage.getItem(transitionKey) || "null");
        sessionStorage.removeItem(transitionKey);
        return saved && saved.to === location.pathname && Date.now() - saved.at < 3000 &&
          Number.isFinite(saved.from) && saved.from >= 0 && saved.from <= 1 ? saved : null;
      } catch (_) { return null; }
    }
    function sync() {
      if (pageTracking || gesture?.dragging) return;
      if (!isNarrow()) {
        nav.classList.remove("dock-ready");
        nav.style.setProperty("--dock-active-visible", "0");
        highlight(null);
        return;
      }
      if (!nav.querySelector(".bento-rail-lens")) return;
      const target = selected();
      if (!target) return;
      const saved = startup ? readTransition() : null;
      startup = false;
      if (!nav.classList.contains("dock-ready") || (saved && !motion.matches)) {
        nav.classList.add("dock-instant");
        const items = controls();
        const first = geometry(items[0]).center;
        const last = geometry(items.at(-1)).center;
        place(target, saved && !motion.matches ? first + saved.from * (last - first) : undefined);
        nav.classList.add("dock-ready");
        // Commit the initial geometry before transitioning to the destination.
        nav.getBoundingClientRect();
        requestAnimationFrame(() => {
          nav.classList.remove("dock-instant");
          if (!pageTracking && !gesture?.dragging) place(selected());
        });
      } else place(target);
    }
    function schedule() {
      if (frame) return;
      frame = requestAnimationFrame(() => { frame = 0; sync(); });
    }
    function activate(control) {
      if (!control) return;
      if (control instanceof HTMLAnchorElement) control.click();
      else if (control.getAttribute("aria-expanded") !== "true") control.click();
      else sync();
    }
    function finish(cancelled) {
      if (!gesture) return;
      const ending = gesture;
      gesture = null;
      nav.classList.remove("is-dragging");
      if (ending.input === "pointer" && surface.hasPointerCapture(ending.id)) {
        surface.releasePointerCapture(ending.id);
      }
      if (ending.dragging || cancelled) suppressClick = true;
      if (ending.dragging) {
        if (!cancelled) activate(ending.target);
        else sync();
      } else sync();
    }

    function begin(id, x, y, input) {
      if (pageTracking) return;
      suppressClick = false;
      gesture = { id, x, y, input, dragging: false, target: null };
    }
    function move(x, y) {
      if (!gesture) return false;
      const dx = x - gesture.x;
      const dy = y - gesture.y;
      if (!gesture.dragging) {
        if (Math.abs(dy) > 8 && Math.abs(dy) >= Math.abs(dx)) { finish(true); return false; }
        if (Math.abs(dx) < 8 || Math.abs(dx) <= Math.abs(dy)) return false;
        gesture.dragging = true;
        if (gesture.input === "pointer") surface.setPointerCapture(gesture.id);
        nav.classList.add("is-dragging");
      }
      const box = nav.getBoundingClientRect();
      const items = controls();
      const position = Math.max(geometry(items[0]).center,
        Math.min(geometry(items.at(-1)).center, x - box.left));
      const target = items.reduce((closest, item) =>
        Math.abs(geometry(item).center - position) < Math.abs(geometry(closest).center - position) ? item : closest);
      gesture.target = target;
      place(target, position);
      return true;
    }
    function end(x, y) {
      const box = surface.getBoundingClientRect();
      finish(x < box.left - 24 || x > box.right + 24 || y < box.top - 24 || y > box.bottom + 24);
    }

    // A native touch stream keeps its original surface while crossing icons,
    // labels and padding. Ignore its duplicate PointerEvents to activate once.
    surface.addEventListener("touchstart", (event) => {
      if (!isNarrow()) return;
      if (event.touches.length !== 1) { finish(true); return; }
      const touch = event.touches[0];
      begin(touch.identifier, touch.clientX, touch.clientY, "touch");
    }, { passive: true });
    surface.addEventListener("touchmove", (event) => {
      if (gesture?.input !== "touch") return;
      if (event.touches.length !== 1) { finish(true); return; }
      const touch = Array.from(event.touches).find(item => item.identifier === gesture.id);
      if (touch && move(touch.clientX, touch.clientY) && event.cancelable) event.preventDefault();
    }, { passive: false });
    surface.addEventListener("touchend", (event) => {
      if (gesture?.input !== "touch") return;
      const touch = Array.from(event.changedTouches).find(item => item.identifier === gesture.id);
      if (!touch) return;
      if (gesture.dragging && event.cancelable) event.preventDefault();
      end(touch.clientX, touch.clientY);
    }, { passive: false });
    surface.addEventListener("touchcancel", () => {
      if (gesture?.input === "touch") finish(true);
    }, { passive: true });

    surface.addEventListener("pointerdown", (event) => {
      if (!isNarrow() || event.button !== 0 || (nativeTouch && event.pointerType === "touch")) return;
      if (!event.isPrimary) { finish(true); return; }
      begin(event.pointerId, event.clientX, event.clientY, "pointer");
    });
    surface.addEventListener("pointermove", (event) => {
      if (gesture?.input === "pointer" && gesture.id === event.pointerId) move(event.clientX, event.clientY);
    });
    surface.addEventListener("pointerup", (event) => {
      if (gesture?.input === "pointer" && gesture.id === event.pointerId) end(event.clientX, event.clientY);
    });
    surface.addEventListener("pointercancel", () => {
      if (gesture?.input === "pointer") finish(true);
    });
    surface.addEventListener("lostpointercapture", (event) => {
      // Touch starts with implicit capture on the icon/label. Its transfer to
      // the dock bubbles a loss event from that child; the gesture is still live.
      if (event.target === surface && gesture?.input === "pointer" && gesture.id === event.pointerId) finish(true);
    });
    window.addEventListener("blur", () => finish(true));
    window.addEventListener("pagehide", () => finish(true));
    window.addEventListener("resize", () => { finish(true); schedule(); });
    window.addEventListener("pageshow", schedule);
    motion.addEventListener("change", schedule);

    surface.addEventListener("click", (event) => {
      if (suppressClick && event.isTrusted && event.detail > 0) {
        suppressClick = false;
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if (!isNarrow() || event.defaultPrevented || event.button > 0 ||
          event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const control = event.target.closest(".bento-rail-link");
      if (!control) return;
      if (control instanceof HTMLAnchorElement) {
        const next = new URL(control.href, location.href);
        if (next.pathname !== location.pathname && next.origin === location.origin) {
          try {
            sessionStorage.setItem(transitionKey, JSON.stringify({
              from: Math.max(0, Math.min(1, fraction())), to: next.pathname, at: Date.now(),
            }));
          } catch (_) {}
        }
      }
      place(control);
    }, true);
    new MutationObserver(schedule).observe(nav, {
      subtree: true, childList: true, attributes: true, attributeFilter: ["aria-current", "aria-expanded"],
    });
    new ResizeObserver(schedule).observe(nav);
    schedule();
  }

  function wire() {
    const rail = ensureRail();
    if (!rail) return;
    wireDockGesture(rail.querySelector(".bento-rail-nav"));

    const menuBtn = document.getElementById("bento-menu-toggle");
    if (menuBtn instanceof HTMLButtonElement && !menuBtn.dataset.railWired) {
      menuBtn.dataset.railWired = "1";
      menuBtn.addEventListener("click", (event) => {
        event.preventDefault();
        toggleSidebar();
      });
    }

    const backdrop = document.getElementById("sidebar-backdrop");
    if (backdrop && !backdrop.dataset.railWired) {
      backdrop.dataset.railWired = "1";
      backdrop.addEventListener("click", () => setSidebarOpen(false));
    }

    if (!document.documentElement.dataset.bentoRailAuthWired) {
      document.documentElement.dataset.bentoRailAuthWired = "1";
      window.addEventListener("daily-space-auth-updated", () => {
        syncBrandMark(document.querySelector(".bento-rail"));
      });
    }

    const nav = rail.querySelector(".bento-rail-nav");
    function positionTip(link) {
      const box = link.getBoundingClientRect();
      const y = box.top + box.height / 2;
      const bounds = nav.getBoundingClientRect();
      link.style.setProperty("--rail-tip-y", `${y}px`);
      link.toggleAttribute("data-tip-outside", y < bounds.top || y > bounds.bottom);
    }
    const refreshTips = () => {
      if (isNarrow()) return;
      nav.querySelectorAll(".bento-rail-link:is(:hover, :focus-visible)").forEach(positionTip);
    };
    const resumeTip = (event) => {
      if (isNarrow()) return;
      const link = event.target.closest(".bento-rail-link");
      if (!link || link.contains(event.relatedTarget)) return;
      positionTip(link);
      delete link.dataset.tipDismissed;
      link.parentElement.toggleAttribute("data-keyboard-tip", event.type === "focusin" && link.matches(":focus-visible"));
    };
    rail.addEventListener("pointerover", resumeTip);
    rail.addEventListener("focusin", resumeTip);
    nav.addEventListener("scroll", refreshTips, { passive: true });
    window.addEventListener("resize", refreshTips);
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      if (!isNarrow()) {
        for (const link of rail.querySelectorAll(".bento-rail-link:is(:hover, :focus-visible)")) {
          link.dataset.tipDismissed = "";
        }
      }
      const sidebar = document.getElementById("sidebar");
      if (sidebar && sidebar.classList.contains("is-open")) setSidebarOpen(false);
    });
  }

  function wireLanguageWhenReady() {
    placeAppearanceChrome(document.querySelector(".bento-rail"));
    if (document.getElementById("language-toggle")) return;
    const observer = new MutationObserver(() => {
      if (!document.getElementById("language-toggle")) return;
      placeAppearanceChrome(document.querySelector(".bento-rail"));
      observer.disconnect();
    });
    observer.observe(document.body, { childList: true });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      wire();
      wireLanguageWhenReady();
    });
  } else {
    wire();
    wireLanguageWhenReady();
  }

  window.addEventListener("resize", () => {
    const rail = document.querySelector(".bento-rail");
    if (!rail) return;
    document.body.classList.toggle("has-mobile-dock", isNarrow());
    const nav = rail.querySelector(".bento-rail-nav");
    if (nav) {
      syncNavLinks(nav);
      if (!nav.querySelector(".bento-rail-lens")) {
        const lens = document.createElement("span");
        lens.className = "bento-rail-lens";
        lens.setAttribute("aria-hidden", "true");
        nav.insertBefore(lens, nav.firstChild);
      }
      wireDockGesture(nav);
    }
    const menuBtn = document.getElementById("bento-menu-toggle");
    if (menuBtn instanceof HTMLButtonElement && !menuBtn.dataset.railWired) {
      menuBtn.dataset.railWired = "1";
      menuBtn.addEventListener("click", (event) => {
        event.preventDefault();
        toggleSidebar();
      });
    }
    placeAppearanceChrome(rail);
    syncSidebarForDock();
    markCurrent(rail);
  });

  window.DailySpaceBentoRail = {
    toggleSidebar,
    setSidebarOpen,
    pageId,
    syncBrandMark,
    dockLanguageToggle,
    placeAppearanceChrome,
  };
})();
