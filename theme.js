(function () {
  const STORAGE_THEME = "todo-theme";
  const STORAGE_AUTH = "daily-space-auth-v1";
  const USER_SNAPSHOT_KEYS = [
    "todo-app-v2",
    "task-templates-v1",
    "planner-app-v1",
    "calendar-app-v1",
    "tally-book-v1",
    "teamwork-page-v1",
    "travel-book-v1",
    "travel-shared-v1",
    "daily-space-mail-accounts-v1",
    STORAGE_THEME,
    "daily-space-workbench-v1",
    "dayfly-task-views-v1",
    "dayfly-focus-v1",
    "dayfly-notes-v1",
    "dayfly-history-v1",
    // Active assistant (MCP) key identifier only; never in backups, so an old key is never re-activated.
    "dayfly-connections-v1",
    "dayfly-habits-v1",
  ];
  const USER_SNAPSHOT_INTERVAL_MS = 30000;

  window.DailySpaceView = {
    owner() {
      try { return JSON.parse(localStorage.getItem(STORAGE_AUTH) || "null")?.email || "guest"; }
      catch (_) { return "guest"; }
    },
    read(page) {
      try { return JSON.parse(sessionStorage.getItem(`daily-space-view:${this.owner()}:${page}`) || "null") || {}; }
      catch (_) { return {}; }
    },
    write(page, value) {
      try { sessionStorage.setItem(`daily-space-view:${this.owner()}:${page}`, JSON.stringify({ ...this.read(page), ...value })); }
      catch (_) { /* Browsing remains available without storage. */ }
    },
  };

  /** Dialog text never passes through the DOM translator, so pick it here. */
  function t(en, zh) {
    const i18n = window.DailySpaceI18n;
    return i18n && typeof i18n.t === "function" ? i18n.t(en, zh) : en;
  }

  const USER_LOCAL_CACHE_PREFIX = "daily-space-user-cache-v1:";
  const CONFLICT_BACKUP_PREFIX = "daily-space-conflict-backup-v1:";
  const PAGEHIDE_WRITE_PREFIX = "dayfly-pending-pagehide-v1:";
  const USER_BASELINE_PREFIX = "daily-space-user-baseline-v1:";
  const USER_LAST_ID_STORAGE = "daily-space-last-user-v1";
  const WORKSPACE_OWNER_STORAGE = "daily-space-workspace-owner-v1";
  const SNAPSHOT_RECOVERY_STORAGE = "daily-space-snapshot-recovery-v1";
  const GUEST_CACHE_OWNER = "__guest__";
  const DARK = "dark";
  const LIGHT = "light";
  let userSnapshotTimer = 0;
  let userSnapshotInFlight = false;
  let userSnapshotUserId = "";
  let userSnapshotBaseline = "";
  let userSnapshotLastSyncedAt = "";
  let userSnapshotStatus = "idle";
  let userSnapshotRevision = null;
  let userSnapshotWriteInFlight = false;
  let snapshotGeneration = 0;
  const snapshotRequests = new Set();
  let snapshotRetryTimer = 0;
  let snapshotRetryCount = 0;
  let snapshotNextRetryAt = 0;
  const snapshotPendingKeys = new Set();
  // Authentication may change before the workspace has loaded. Its data owner
  // is a separate durable fact, including across reloads and browser tabs.
  let snapshotWorkspaceOwner = readWorkspaceOwner();
  let snapshotStorageFault = Boolean(readSnapshotRecovery());
  let snapshotPageOwner = snapshotWorkspaceOwner;
  let snapshotPageRefreshPending = false;
  let snapshotRendering = false;
  const snapshotIsolatedElements = new Set();
  try {
    if (localStorage.getItem(WORKSPACE_OWNER_STORAGE) === null) markWorkspaceOwner(snapshotWorkspaceOwner);
  } catch (_) { snapshotStorageFault = true; }
  if (typeof window.addEventListener === "function") window.addEventListener("daily-space-auth-updated", () => {
    // Capture before page controllers can reuse an old identity's in-memory
    // models. Storage and DOM ownership are separate when multiple tabs exist.
    snapshotPageRefreshPending = true;
    emitUserSnapshotUpdate();
  }, true);

  function resetSnapshotRequests() {
    snapshotGeneration++;
    snapshotRequests.forEach(controller => controller.abort());
    snapshotRequests.clear();
    snapshotPendingKeys.clear();
    clearTimeout(snapshotRetryTimer);
    snapshotRetryTimer = 0; snapshotRetryCount = 0; snapshotNextRetryAt = 0;
    userSnapshotInFlight = false; userSnapshotWriteInFlight = false;
  }

  function isBrowserOnline() {
    return typeof navigator === "undefined" || navigator.onLine !== false;
  }

  function storedTheme() {
    try {
      return localStorage.getItem(STORAGE_THEME) === DARK ? DARK : LIGHT;
    } catch (_) {
      return LIGHT;
    }
  }

  function persistTheme(theme) {
    try {
      localStorage.setItem(STORAGE_THEME, theme === DARK ? DARK : LIGHT);
    } catch (_) {
      /* Theme preference is non-critical. */
    }
  }

  function themeSurfaceColor() {
    return getComputedStyle(document.documentElement).getPropertyValue("--bg").trim();
  }

  function applyTheme(theme) {
    const isDark = theme === DARK;
    document.documentElement.dataset.theme = isDark ? DARK : LIGHT;
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    const surfaceColor = themeMeta ? themeSurfaceColor() : "";
    if (themeMeta && surfaceColor) themeMeta.setAttribute("content", surfaceColor);
    const toggle = document.getElementById("theme-toggle");
    if (!toggle) return;
    toggle.setAttribute("aria-pressed", String(isDark));
    toggle.setAttribute("aria-label", isDark ? "Switch to light mode" : "Switch to dark mode");
    const label = toggle.querySelector(".theme-toggle-label");
    const icon = toggle.querySelector(".theme-toggle-icon");
    if (label) label.textContent = isDark ? "Light" : "Dark";
    // Sun offers light mode, moon offers dark mode; letters alone were cryptic.
    if (icon) icon.innerHTML = isDark
      ? '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4"/></svg>'
      : '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>';
    toggle.title = isDark ? "Switch to light mode" : "Switch to dark mode";

    const cap = window.Capacitor;
    if (cap && typeof cap.isNativePlatform === "function" && cap.isNativePlatform()) {
      const statusBar = cap.Plugins && cap.Plugins.StatusBar;
      if (statusBar) {
        try {
          statusBar.setStyle({ style: isDark ? "LIGHT" : "DARK" });
          if (surfaceColor && typeof statusBar.setBackgroundColor === "function") {
            statusBar.setBackgroundColor({ color: surfaceColor });
          }
        } catch (_) {
          /* ignore */
        }
      }
    }
  }

  function setupThemeToggle() {
    const toggle = document.getElementById("theme-toggle");
    if (!toggle) return;
    applyTheme(storedTheme());
    toggle.addEventListener("click", function () {
      const nextTheme = document.documentElement.dataset.theme === DARK ? LIGHT : DARK;
      persistTheme(nextTheme);
      applyTheme(nextTheme);
      // Keep account snapshots from replaying an older light theme on the next page.
      if (currentUserId()) {
        userSnapshotBaseline = "";
        flushUserSnapshotOnPageHide();
      }
    });
  }

  function setupAutoSidebar() {
    const sidebar = document.getElementById("sidebar");
    if (!sidebar || !window.matchMedia) return;

    const desktopQuery = window.matchMedia("(min-width: 820px)");
    let closeTimer = 0;
    const SIDEBAR_HINT_KEY = "daily-space-sidebar-hint-done-v1";

    function isDesktop() {
      return desktopQuery.matches;
    }

    function sidebarHintDone() {
      try {
        return localStorage.getItem(SIDEBAR_HINT_KEY) === "1";
      } catch (_) {
        return true;
      }
    }

    function markSidebarHintDone() {
      try {
        localStorage.setItem(SIDEBAR_HINT_KEY, "1");
      } catch (_) {
        /* ignore */
      }
      const tip = document.getElementById("sidebar-hint");
      if (tip) tip.remove();
    }

    function showSidebarHint() {
      if (sidebarHintDone()) return;
      if (isWelcomePath(window.location.pathname)) return;
      if (!isDesktop()) return;
      if (document.getElementById("sidebar-hint") || document.body.classList.contains("has-bento-rail")) return;
      if (document.body.classList.contains("welcome-active")) return;

      const tip = document.createElement("div");
      tip.id = "sidebar-hint";
      tip.className = "sidebar-hint";
      tip.setAttribute("role", "status");
      tip.textContent = document.body.classList.contains("has-bento-rail")
        ? "Use the left rail Menu to open the sidebar"
        : "Move to the left edge to open the menu";
      document.body.appendChild(tip);
    }

    function noteSidebarAwake() {
      if (
        sidebar.classList.contains("is-auto-open") ||
        sidebar.classList.contains("is-open") ||
        document.body.classList.contains("sidebar-drawer-open")
      ) {
        markSidebarHintDone();
      }
    }

    function openSidebar() {
      if (!isDesktop()) return;
      if (document.body.classList.contains("has-bento-rail")) return;
      window.clearTimeout(closeTimer);
      sidebar.classList.add("is-auto-open");
      markSidebarHintDone();
    }

    function closeSidebarSoon(delay) {
      window.clearTimeout(closeTimer);
      closeTimer = window.setTimeout(function () {
        if (!isDesktop()) return;
        if (sidebar.matches(":hover") || sidebar.matches(":focus-within")) return;
        sidebar.classList.remove("is-auto-open");
      }, delay);
    }

    document.addEventListener("mousemove", function (event) {
      if (!isDesktop()) return;
      if (event.clientX <= 28) {
        openSidebar();
        return;
      }
      if (!sidebar.classList.contains("is-auto-open")) return;
      const rect = sidebar.getBoundingClientRect();
      if (event.clientX > rect.right + 96 && !sidebar.matches(":hover")) {
        closeSidebarSoon(120);
      }
    });

    sidebar.addEventListener("mouseenter", openSidebar);
    sidebar.addEventListener("mouseleave", function () {
      closeSidebarSoon(180);
    });

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && isDesktop()) {
        sidebar.classList.remove("is-auto-open");
      }
    });

    const classObserver = new MutationObserver(noteSidebarAwake);
    classObserver.observe(sidebar, { attributes: true, attributeFilter: ["class"] });
    classObserver.observe(document.body, { attributes: true, attributeFilter: ["class"] });

    function syncMode() {
      window.clearTimeout(closeTimer);
      sidebar.classList.remove("is-auto-open");
      if (isDesktop()) showSidebarHint();
      else {
        const tip = document.getElementById("sidebar-hint");
        if (tip) tip.remove();
      }
    }

    if (desktopQuery.addEventListener) {
      desktopQuery.addEventListener("change", syncMode);
    } else if (desktopQuery.addListener) {
      desktopQuery.addListener(syncMode);
    }

    showSidebarHint();

    const trigger = document.getElementById("sidebar-trigger");
    if (trigger) {
      trigger.addEventListener(
        "click",
        function (event) {
          if (window.DailySpaceBentoRail) {
            event.preventDefault();
            event.stopImmediatePropagation();
            window.DailySpaceBentoRail.toggleSidebar();
            return;
          }
          if (!isDesktop()) return;
          event.preventDefault();
          event.stopImmediatePropagation();
          const open = sidebar.classList.contains("is-auto-open");
          if (open) {
            sidebar.classList.remove("is-auto-open");
            trigger.setAttribute("aria-expanded", "false");
          } else {
            openSidebar();
            trigger.setAttribute("aria-expanded", "true");
          }
        },
        true
      );
    }
  }

  function readAuthState() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_AUTH) || "null");
      if (!parsed || typeof parsed !== "object") return null;
      if (typeof parsed.provider !== "string" || typeof parsed.label !== "string") return null;
      return {
        provider: parsed.provider,
        label: parsed.label,
        email: typeof parsed.email === "string" ? parsed.email : "",
        workspaceSetupPending: parsed.workspaceSetupPending === true,
        mailProvider: typeof parsed.mailProvider === "string" ? parsed.mailProvider : "",
      };
    } catch (_) {
      return null;
    }
  }

  function saveAuthState(state) {
    if (state.email && (!readAuthState() || readAuthState().workspaceSetupPending)) {
      try { window.DayflyWorkspace?.initialize(USER_SNAPSHOT_KEYS); }
      catch (_) { state = {...state, workspaceSetupPending:true}; }
    }
    try {
      writeStorageChecked(STORAGE_AUTH, JSON.stringify(state));
    } catch (error) {
      handleSnapshotFailure(storageFailure(error));
      window.alert(t('Device storage is unavailable. Free space before signing in.', '本机存储写入失败，请释放空间后重新登录。'));
      return false;
    }
    window.dispatchEvent(new CustomEvent("daily-space-auth-updated"));
    return true;
  }

  function clearAuthState() {
    const owner = currentUserId();
    try {
      if (owner) {
        for (const key of Object.keys(localStorage)) {
          if (key === 'dayfly-note-capture:' + owner || key.startsWith('dayfly-note-draft:' + owner + ':')) localStorage.removeItem(key);
        }
        for (const key of Object.keys(sessionStorage)) {
          if (key.startsWith('dayfly-team-board:' + owner + ':') || key === 'dayfly-notes-context:' + owner) sessionStorage.removeItem(key);
        }
        localStorage.removeItem('daily-space-selected-workspace-v1');
      }
    } catch (_) { /* Continue signout if ephemeral storage is unavailable. */ }
    try {
      localStorage.removeItem(STORAGE_AUTH);
    } catch (_) {
      /* ignore */
    }
    window.dispatchEvent(new CustomEvent("daily-space-auth-updated"));
  }

  function currentUserId() {
    const auth = readAuthState();
    const email = String(auth?.email || "").trim().toLowerCase();
    return email;
  }

  function emitUserSnapshotUpdate() {
    const owner = readWorkspaceOwner(), recovery = readSnapshotRecovery();
    const setupPending = readAuthState()?.workspaceSetupPending;
    const ready = !setupPending && !snapshotStorageFault && !recovery && owner === currentUserId() && !snapshotPageRefreshPending;
    const locked = Boolean(setupPending || recovery || snapshotRendering || (window.DayflyWorkspace?.separated && currentUserId() && owner !== currentUserId()) || (owner && owner !== currentUserId()) ||
      (snapshotPageOwner && snapshotPageOwner !== currentUserId()));
    document.documentElement.dataset.workspaceOwner = owner || "guest";
    document.documentElement.dataset.workspaceReady = String(ready);
    document.documentElement.dataset.workspaceLocked = String(locked);
    renderWorkspaceAccountGate(locked);
    window.dispatchEvent(
      new CustomEvent("daily-space-user-sync-updated", {
        detail: {
          status: userSnapshotStatus,
          lastSyncedAt: userSnapshotLastSyncedAt || "",
          userId: userSnapshotUserId || "",
          nextRetryAt: snapshotNextRetryAt,
          workspaceOwner: owner || "guest",
          workspaceReady: ready,
        },
      })
    );
  }

  function renderWorkspaceAccountGate(locked) {
    const main = document.querySelector(".main-area");
    if (!main) return;
    let gate = document.querySelector(".workspace-account-gate");
    if (!gate) {
      gate = document.createElement("section"); gate.className = "workspace-account-gate"; gate.dataset.i18nIgnore = "";
      gate.setAttribute("aria-labelledby", "workspace-account-gate-title");
      gate.innerHTML = '<h2 id="workspace-account-gate-title"></h2><p role="status"></p><div class="workspace-account-gate-actions"><button type="button" class="btn" data-workspace-gate-retry></button><button type="button" class="btn" data-workspace-gate-account></button><button type="button" class="btn" data-workspace-gate-export></button></div>';
      gate.querySelector('[data-workspace-gate-retry]').addEventListener('click', () => {
        if (currentUserId()) userSnapshotTick(true);
        else stopUserSnapshotSync();
      });
      gate.querySelector('[data-workspace-gate-account]').addEventListener('click', () => document.querySelector('.sidebar-auth-entry')?.click());
      gate.querySelector('[data-workspace-gate-export]').addEventListener('click', () => downloadUserDataExport().catch(handleSnapshotFailure));
      main.before(gate);
    }
    gate.hidden = !locked;
    gate.querySelector('h2').textContent = t('Workspace is protected', '工作区已保护');
    gate.querySelector('p').textContent = userSnapshotStatus === 'storage-error'
      ? t('Device storage is unavailable. Previous account content stays hidden. Free space, then retry or sign in to export your own data.', '本机存储暂不可用，已隐藏上一账号内容。请释放空间后重试，或登录原账号导出自己的数据。')
      : t('Loading this account. Previous account content stays hidden until the workspace is ready.', '正在加载当前账号。工作区就绪前，上一账号内容保持隐藏。');
    gate.querySelector('[data-workspace-gate-retry]').textContent = t('Retry', '重试');
    gate.querySelector('[data-workspace-gate-account]').textContent = t('Account', '账号');
    gate.querySelector('[data-workspace-gate-export]').textContent = t('Download my data', '下载我的数据');
    const areas = [main, ...document.querySelectorAll('.m-add-bar, .task-batch-bar, .todo-agent, .command-palette, #due-day-page, .category-list, .sidebar-actions')];
    if (locked) areas.forEach(area => {
      snapshotIsolatedElements.add(area); area.dataset.workspaceIsolated = "true";
    });
    else {
      snapshotIsolatedElements.forEach(area => { delete area.dataset.workspaceIsolated; });
      snapshotIsolatedElements.clear();
    }
    if (locked && areas.some(area => area.contains(document.activeElement))) gate.querySelector('[data-workspace-gate-retry]').focus({ preventScroll: true });
  }

  const DEFAULT_APP_PATH = "/todo.html";

  function isWelcomePath(pathname) {
    return /\/(?:index\.html)?$/.test(pathname || "/");
  }

  async function linkMailAccountFromAuth(provider, email, label) {
    const normalizedProvider = String(provider || "").trim().toLowerCase();
    const mailProvider =
      normalizedProvider.includes("google") || normalizedProvider.includes("gmail")
        ? "gmail"
        : normalizedProvider.includes("outlook") || normalizedProvider.includes("microsoft")
          ? "outlook"
          : "";
    if (!mailProvider || !email) return;
    await fetch("/api/mail/accounts/link-from-auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: mailProvider,
        email,
        label,
      }),
    });
  }

  function applyUserAuthResultFromUrl(options) {
    const settings = options || {};
    const url = new URL(window.location.href);
    const status = url.searchParams.get("userauth");
    if (!status) return false;

    const provider = url.searchParams.get("provider") || "Google";
    const label = url.searchParams.get("label") || "Google user";
    const email = url.searchParams.get("email") || "";
    const message = url.searchParams.get("message") || "";
    const isWeChat =
      String(provider).toLowerCase() === "wechat" || String(email).toLowerCase().startsWith("wechat:");
    let succeeded = false;

    if (status === "success") {
      succeeded = saveAuthState({
        provider,
        label: isWeChat || !email ? label : `${label} (${email})`,
        email,
        mailProvider: isWeChat
          ? ""
          : String(provider).toLowerCase().includes("google")
            ? "gmail"
            : String(provider).toLowerCase().includes("outlook")
              ? "outlook"
              : "",
      });
      if (succeeded && !isWeChat) {
        linkMailAccountFromAuth(provider, email, label).catch(function () {
          /* Best-effort sync so sign-in UX remains smooth. */
        });
      }
    } else if (message) {
      window.alert(message);
    }

    ["userauth", "provider", "label", "email", "message"].forEach(function (key) {
      url.searchParams.delete(key);
    });
    window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
    window.dispatchEvent(new CustomEvent("daily-space-auth-updated"));

    if (succeeded && settings.redirectToApp && isWelcomePath(url.pathname)) {
      window.location.replace(DEFAULT_APP_PATH);
      return true;
    }

    return succeeded;
  }

  async function redirectSignedInWelcomeUser() {
    if (!isWelcomePath(window.location.pathname)) return false;
    const response = await fetch("/api/auth/me");
    if (!response.ok) return false;
    const payload = await response.json().catch(function () {
      return {};
    });
    const user = payload?.user;
    if (!user || !user.label) return false;
    const stored = saveAuthState({
      label: user.label,
      email: user.email || "",
      provider: user.provider || "Account",
      mailProvider: String(user.provider || "").toLowerCase().includes("google")
        ? "gmail"
        : String(user.provider || "").toLowerCase().includes("outlook")
          ? "outlook"
          : "",
    });
    if (!stored) return false;
    window.location.replace(DEFAULT_APP_PATH);
    return true;
  }

  function setupAuthEntry() {
    const sidebarInner = document.querySelector(".sidebar-inner");
    if (!sidebarInner) return;

    const authBlock = document.createElement("div");
    authBlock.className = "sidebar-auth";

    const heading = document.createElement("div");
    heading.className = "sidebar-heading";
    heading.textContent = "Account";

    const authButton = document.createElement("button");
    authButton.type = "button";
    authButton.className = "sidebar-auth-entry";

    const authLabel = document.createElement("span");
    authLabel.className = "sidebar-auth-label";

    const authHint = document.createElement("span");
    authHint.className = "sidebar-auth-hint";

    const authSync = document.createElement("span");
    authSync.className = "sidebar-auth-sync";

    authButton.append(authLabel, authHint, authSync);
    authBlock.append(heading, authButton);
    sidebarInner.appendChild(authBlock);

    const modal = document.createElement("div");
    modal.className = "auth-modal";
    modal.setAttribute("data-dialog-root", "");
    modal.hidden = true;
    modal.innerHTML = `
      <div class="auth-modal-backdrop" data-auth-close></div>
      <section class="auth-card" role="dialog" aria-modal="true" aria-labelledby="auth-title">
        <button type="button" class="auth-close" data-auth-close data-dialog-close aria-label="Close login">×</button>
        <p class="auth-kicker">ghostly</p>
        <h2 class="auth-title" id="auth-title">Sign in</h2>
        <p class="auth-copy">Sign in with Google to sync your workspace, or continue as guest to keep it on this device.</p>
        <fieldset class="workspace-switch" data-workspace-controls data-i18n-ignore>
          <legend></legend><div class="workspace-switch-actions"><button type="button" class="btn" data-device></button><button type="button" class="btn" data-cloud></button></div>
          <button type="button" class="btn" data-copy-open hidden></button><div data-copy-picker hidden>
            <select></select><button type="button" class="btn" data-preview></button>
            <output aria-live="polite"></output><button type="button" class="btn btn-primary" data-confirm hidden></button>
          </div></fieldset>
        <div class="auth-provider-list">
          <button type="button" class="auth-provider" data-provider="google">
            <span class="auth-provider-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" focusable="false">
                <path
                  fill="#EA4335"
                  d="M12 10.2v3.9h5.4c-.24 1.26-.96 2.33-2.04 3.05l3.3 2.56c1.92-1.77 3.03-4.38 3.03-7.49 0-.72-.06-1.41-.19-2.01H12z"
                />
                <path
                  fill="#34A853"
                  d="M12 22c2.76 0 5.07-.91 6.76-2.48l-3.3-2.56c-.91.61-2.08.97-3.46.97-2.66 0-4.92-1.79-5.73-4.2l-3.41 2.63C4.57 19.72 8.02 22 12 22z"
                />
                <path
                  fill="#4A90E2"
                  d="M6.27 13.73A5.95 5.95 0 0 1 5.95 12c0-.6.11-1.18.32-1.73L2.86 7.64A9.97 9.97 0 0 0 2 12c0 1.61.39 3.14 1.08 4.47l3.19-2.74z"
                />
                <path
                  fill="#FBBC05"
                  d="M12 6.06c1.5 0 2.85.52 3.91 1.54l2.93-2.93C17.05 3.01 14.74 2 12 2 8.02 2 4.57 4.28 2.86 7.64l3.41 2.63c.81-2.41 3.07-4.21 5.73-4.21z"
                />
              </svg>
            </span>
            <span>Sign in with Google</span>
          </button>
          <button type="button" class="auth-provider" data-auth-guest>
            <span class="auth-provider-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" focusable="false"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg>
            </span>
            <span>Continue as guest</span>
          </button>
        </div>
        <div class="auth-account-actions" hidden>
          <div class="auth-conflict-actions" hidden>
            <p data-i18n-ignore>Both this device and cloud changed. Choose which version to keep.</p>
            <a class="btn" href="tally.html#merge-expenses" data-merge-expenses>Review and merge expenses</a>
            <button type="button" class="btn" data-sync-choice="local">Keep entire device workspace</button>
            <button type="button" class="btn" data-sync-choice="cloud">Use entire cloud workspace</button>
          </div>
          <p class="auth-account-hint">Mail and Calendar use your connected account.</p>
          <button type="button" class="btn" data-conflict-backup data-i18n-ignore hidden></button>
          <button type="button" class="auth-export">Download my data</button>
          <button type="button" class="auth-delete">Delete account</button>
          <p class="auth-install-hint" hidden></p>
        </div>
        <button type="button" class="auth-logout" hidden>Sign out</button>
      </section>
    `;
    document.body.appendChild(modal);

    const logoutButton = modal.querySelector(".auth-logout");
    const accountActions = modal.querySelector(".auth-account-actions");
    const exportButton = modal.querySelector(".auth-export");
    const conflictBackup = modal.querySelector("[data-conflict-backup]");
    function currentConflictBackup() {
      const owner = currentUserId();
      if (!owner || readWorkspaceOwner() !== owner) return null;
      try { return localStorage.getItem(CONFLICT_BACKUP_PREFIX + owner); }
      catch (_) { return null; }
    }
    function renderConflictBackup() {
      conflictBackup.hidden = !currentConflictBackup();
      conflictBackup.textContent = t("Download last sync conflict backup", "下载上次同步冲突备份");
    }
    conflictBackup.addEventListener("click", () => {
      const raw = currentConflictBackup();
      if (raw) downloadJsonFile(raw, "ghostly-sync-conflict.json");
    });
    const deleteButton = modal.querySelector(".auth-delete");
    const installHint = modal.querySelector(".auth-install-hint");
    const providerList = modal.querySelector(".auth-provider-list");
    const authTitle = modal.querySelector("#auth-title");
    const authCopy = modal.querySelector(".auth-copy");

    const scope = window.DayflyWorkspace;
    const controls = modal.querySelector('[data-workspace-controls]');
    const device = controls.querySelector('[data-device]');
    const cloud = controls.querySelector('[data-cloud]');
    const copy = controls.querySelector('[data-copy-open]');
    const picker = controls.querySelector('[data-copy-picker]');
    const choose = picker.querySelector('select');
    const preview = picker.querySelector('[data-preview]');
    const confirm = picker.querySelector('[data-confirm]');
    const result = picker.querySelector('output');
    let reviewed = null, committing = false, previewRequest = null, epoch = 0;
    function resetCopy() {
      previewRequest?.abort(); previewRequest = null;
      epoch++; reviewed = null; confirm.hidden = true;
      result.textContent = ''; picker.hidden = true;
    }
    function showError(error) {
      const messages = {
        duplicate: ['This ID already exists in the cloud. Nothing was copied.', '云端已有这条记录，没有重复复制。'],
        currency: ['The ledgers use different base currencies.', '两边账本的本位币不同，无法沿用这笔汇率。'],
        stale: ['The account or records changed. Preview again.', '账号或记录已变化，请重新预览。'],
        busy: ['Sync in progress. Preview again in a moment.', '正在同步，稍后请重新预览。'],
        offline: ['Reconnect to preview and copy.', '联网后可预览并复制。']
      };
      result.textContent = t(...(messages[error.message] || ['Copy unavailable. Check sync and preview again.', '暂时无法复制，请检查同步后重新预览。']));
    }
    function copyContext() {
      if (!isBrowserOnline()) throw Error('offline');
      const owner = currentUserId();
      if (!owner || scope.local || readWorkspaceOwner() !== owner || snapshotPageOwner !== owner ||
          userSnapshotStatus !== 'ok' || readSnapshotRecovery() || snapshotPageRefreshPending) throw Error('stale');
      return owner;
    }
    function visibleEntries(unavailable) { return window.DayflyWorkspaceCopy.entries(scope, unavailable); }
    function entryKey(entry) { return JSON.stringify([entry.store.key,entry.record.id]); }
    function fillPicker() {
      resetCopy(); picker.hidden = false; choose.replaceChildren();
      try {
        copyContext();
        scope.initialize(USER_SNAPSHOT_KEYS);
        const unavailable = [];
        for (const entry of visibleEntries(unavailable)) {
          choose.add(new Option(t(...entry.store.label) + ' · ' + entry.title, entryKey(entry)));
        }
        if (!choose.length) result.textContent = t('No device tasks, notes or personal expenses to copy.', '本机没有可复制的待办、笔记或个人支出。');
        if (unavailable.length) result.textContent = t('Could not read: ', '暂时无法读取：') + unavailable.map(label => t(...label)).join('、');
      } catch (error) { showError(error); }
      preview.disabled = !choose.length;
    }
    copy.addEventListener('click', fillPicker);
    choose.addEventListener('change', () => { epoch++; reviewed = null; confirm.hidden = true; result.textContent = ''; });
    preview.addEventListener('click', async () => {
      if (committing) { showError(Error('busy')); return; }
      previewRequest?.abort();
      const controller = new AbortController(); previewRequest = controller;
      const ticket = ++epoch;
      reviewed = null; confirm.hidden = true; preview.disabled = true;
      try {
        const owner = copyContext(), entry = visibleEntries().find(item => entryKey(item) === choose.value);
        if (!entry) throw Error('stale');
        const data = await requestUserSnapshot('GET', undefined, false, undefined, controller.signal);
        if (ticket !== epoch || owner !== copyContext() || data.userId?.toLowerCase() !== owner) throw Error('stale');
        window.DayflyWorkspaceCopy.append(entry, data.payload || {});
        reviewed = {owner, entry, revision:data.revision};
        const values = Object.entries(entry.record).filter(([key]) => key !== 'id').map(([,v]) =>
          typeof v === 'boolean' ? (v ? t('Completed','已完成') : t('Open','未完成')) : String(v)).filter(value => value.trim());
        result.textContent = t('From this device → ','从本机复制到 → ') + owner + '\n' + values.join(' · ') + '\n' +
          t('Only the details above will be added. The original stays on this device.', '只新增以上内容，原记录保留在本机。');
        confirm.hidden = false;
      } catch (error) { if (ticket === epoch) showError(error); }
      finally { if (previewRequest === controller) { previewRequest = null; preview.disabled = !choose.length; } }
    });
    confirm.addEventListener('click', async () => {
      if (!reviewed || committing) return;
      if (userSnapshotInFlight || userSnapshotWriteInFlight) {
        reviewed = null; confirm.hidden = true; showError(Error('busy')); return;
      }
      const generation = snapshotGeneration;
      let accepted = false, refresh = false;
      userSnapshotInFlight = true; committing = true;
      const plan = reviewed, ticket = epoch;
      reviewed = null; confirm.hidden = true;
      try {
        if (copyContext() !== plan.owner) throw Error('stale');
        const data = await requestUserSnapshot('GET');
        const fresh = visibleEntries().find(item => entryKey(item) === entryKey(plan.entry));
        if (ticket !== epoch || plan.owner !== copyContext() || data.userId?.toLowerCase() !== plan.owner ||
            data.revision !== plan.revision || JSON.stringify(fresh) !== JSON.stringify(plan.entry) ||
            userSnapshotSignature(collectUserSnapshotPayload()) !== userSnapshotBaseline) throw Error('stale');
        const payload = window.DayflyWorkspaceCopy.append(fresh, data.payload || {});
        const saved = await requestUserSnapshot('PUT', {payload}, false, data.revision);
        accepted = true;
        const before = collectUserSnapshotPayload();
        if (plan.owner === currentUserId() && readWorkspaceOwner() === plan.owner &&
            userSnapshotSignature(before) === userSnapshotBaseline &&
            userSnapshotSignature(data.payload || {}) === userSnapshotBaseline) {
          // Only materialize the accepted store. A phone edit during the request
          // stays intact and goes through normal conflict resolution instead.
          writeStorageChecked(fresh.store.key, payload[fresh.store.key]);
          writeUserLocalCache(plan.owner, collectUserSnapshotPayload());
          setSyncedBaseline(plan.owner, payload);
          userSnapshotLastSyncedAt = saved.updatedAt;
          snapshotSucceeded(); notifySnapshotApplied(before, collectUserSnapshotPayload());
        } else refresh = true;
        if (ticket === epoch) result.textContent = t('Copied to ','已复制到 ') + plan.owner;
      } catch (error) {
        if (accepted) {
          handleSnapshotFailure(storageFailure(error));
          if (ticket === epoch) result.textContent = t('Copied to the cloud. Refresh to update this device’s cache.', '云端已复制成功，请刷新以更新本机缓存。');
        } else if (ticket === epoch) showError(error);
      } finally {
        committing = false;
        if (generation === snapshotGeneration) {
          userSnapshotInFlight = false;
          if (refresh) void userSnapshotTick(true);
        }
      }
    });
    function selectWorkspace(mode) {
      try {
        resetCopy();
        scope.switchTo(mode, USER_SNAPSHOT_KEYS);
      } catch (_) { window.alert(t('Device storage is unavailable. Your workspace is still open.', '本机存储不可用，已保留当前工作区。')); }
    }
    device.addEventListener('click', () => selectWorkspace('device'));
    cloud.addEventListener('click', () => selectWorkspace('cloud'));
    const homeHeading = document.querySelector('.phone-daily-brand, .workbench-header-context') || document.querySelector('.today-hero-copy, .m-top-copy');
    const badge = homeHeading && document.createElement('button');
    if (badge) {
      badge.type = 'button'; badge.className = 'workspace-location'; badge.dataset.i18nIgnore = '';
      badge.addEventListener('click', openModal); homeHeading.append(badge);
    }
    function renderWorkspace() {
      controls.hidden = !scope || !window.DayflyWorkspaceCopy;
      if (controls.hidden) { if (badge) badge.hidden = true; return; }
      const owner = currentUserId(), account = scope.account();
      const inCloud = Boolean(owner && owner === readWorkspaceOwner() && !scope.local);
      const waiting = owner && (readWorkspaceOwner() || scope.separated) && !inCloud;
      const name = waiting ? t('Switching account…','正在切换账号…') :
        inCloud ? t('Cloud workspace','云端工作区') : t('Device workspace','本机工作区');
      if (badge) { badge.textContent = name; badge.title = t('Switch workspace','切换工作区') + (inCloud ? ' · ' + owner : ''); }
      controls.querySelector('legend').textContent = t('Workspace','工作区');
      device.textContent = t('This device','本机'); cloud.textContent = t('Cloud','云端'); cloud.title = account;
      device.setAttribute('aria-pressed', String(!inCloud && !waiting)); cloud.setAttribute('aria-pressed', String(inCloud));
      copy.textContent = t('Copy from this device…','从本机复制…'); copy.hidden = !inCloud;
      choose.setAttribute('aria-label', t('Device record','选择本机记录'));
      preview.textContent = t('Preview copy','预览复制'); confirm.textContent = t('Confirm copy','确认复制');
      if (scope.local) {
        providerList.hidden = true; authTitle.textContent = t('Workspace','工作区');
        authCopy.textContent = t('Changes stay on this device. Open Cloud to sync or copy selected records.', '此处的修改保存在本机。进入云端后，可预览并复制选中的记录。');
      }
      if (!inCloud || (reviewed && reviewed.owner !== owner)) resetCopy();
    }
    window.addEventListener('dayfly-device-account-changed', renderWorkspace);

    function updateInstallHint() {
      if (!installHint) return;
      const standalone =
        window.matchMedia &&
        (window.matchMedia("(display-mode: standalone)").matches ||
          window.matchMedia("(display-mode: minimal-ui)").matches);
      const native = Boolean(window.Capacitor && typeof window.Capacitor.isNativePlatform === "function"
        ? window.Capacitor.isNativePlatform()
        : window.Capacitor);
      if (standalone || native) {
        installHint.hidden = true;
        installHint.textContent = "";
        return;
      }
      installHint.hidden = false;
      installHint.textContent =
        "Install tip: use your browser’s “Install app” or “Add to Home Screen” for a Daily Loop shortcut.";
    }

    function renderAuth() {
      const state = readAuthState();
      authLabel.textContent = state ? state.label : "Sign in";
      authHint.textContent = state ? state.provider : "Google or local guest";
      if (!state) {
        authSync.hidden = true;
      } else if (userSnapshotStatus === "storage-error") {
        authSync.hidden = false;
        authSync.textContent = "Device storage failed — export a backup and retry";
      } else if (userSnapshotStatus === "offline" || !isBrowserOnline()) {
        authSync.hidden = false;
        authSync.textContent = "Offline — saved on this device";
      } else if (userSnapshotStatus === "conflict") {
        authSync.hidden = false;
        authSync.textContent = t("Sync conflict · review changes", "同步冲突 · 查看差异");
      } else if (userSnapshotStatus === "syncing") {
        authSync.hidden = false;
        authSync.textContent = "Syncing…";
      } else if (userSnapshotStatus === "auth-required") {
        authSync.hidden = false;
        authSync.textContent = "Sign-in expired — reconnect Google to sync";
      } else if (userSnapshotStatus === "remote-pending") {
        authSync.hidden = false;
        authSync.textContent = "Cloud updates waiting — finish editing to sync";
      } else if (userSnapshotStatus === "too-large") {
        authSync.hidden = false;
        authSync.textContent = "Cloud storage limit reached — export a backup";
      } else if (["error", "timeout", "unavailable"].includes(userSnapshotStatus)) {
        authSync.hidden = false;
        authSync.textContent = userSnapshotStatus === "timeout" ? "Sync timed out — will retry"
          : userSnapshotStatus === "unavailable" ? "Sync service unavailable — will retry" : "Sync failed — will retry";
      } else if (userSnapshotSignature(collectUserSnapshotPayload()) !== userSnapshotBaseline) {
        authSync.hidden = false;
        authSync.textContent = "Changes waiting to sync";
      } else if (userSnapshotLastSyncedAt) {
        authSync.hidden = false;
        authSync.textContent = `Synced ${formatSyncTime(userSnapshotLastSyncedAt)}`;
      } else {
        authSync.hidden = false;
        authSync.textContent = "Ready to sync";
      }
      authButton.classList.toggle("is-signed-in", !!state);
      if (logoutButton) logoutButton.hidden = !state;
      if (accountActions) accountActions.hidden = !state;
      modal.querySelector('.auth-conflict-actions').hidden = userSnapshotStatus !== 'conflict' || Boolean(scope && !readWorkspaceOwner());
      modal.querySelector('.auth-conflict-actions p').textContent = readWorkspaceOwner()
        ? t("Choose the workspace to keep. You can download the other version here until the next conflict is resolved on this device.", "请选择要保留的工作区。下次在本机处理冲突前，都可在这里下载另一版本。")
        : t("Guest work is backed up on this device. Choose this work or your cloud data.", "访客工作区已在本机备份。请选择保留访客工作区或云端工作区。");
      if (providerList) providerList.hidden = Boolean(state) && userSnapshotStatus !== "auth-required";
      if (authTitle) authTitle.textContent = userSnapshotStatus === "auth-required" ? "Reconnect Google" : state ? "Account" : "Sign in";
      if (authCopy) {
        authCopy.textContent = userSnapshotStatus === "storage-error" ? "Sync is paused. Free device storage or export a backup before retrying."
          : userSnapshotStatus === "auth-required" ? "Your changes are saved on this device. Sign in again to resume sync." : state
          ? "Download a copy, fix sync conflicts from the Account row, or delete your cloud account."
          : "Sign in with Google to sync your workspace, or continue as guest to keep it on this device.";
      }
      if (!modal.hidden) renderConflictBackup();
      updateInstallHint();
      renderWorkspace();
      renderGreeting();
    }

    window.addEventListener("daily-space-auth-updated", renderAuth);
    window.addEventListener("daily-space-user-sync-updated", renderAuth);
    window.addEventListener("daily-space-locale-changed", renderAuth);

    let authOpener;
    function openModal() {
      authOpener = document.activeElement;
      renderAuth();
      modal.hidden = false;
      renderConflictBackup();
      document.body.classList.add("auth-modal-open");
      const state = readAuthState();
      const focusTarget = scope?.local || (scope && !readWorkspaceOwner() && userSnapshotStatus === "conflict") ? device : userSnapshotStatus === "conflict" ? modal.querySelector("[data-merge-expenses]")
        : state ? modal.querySelector(".auth-export") || logoutButton : modal.querySelector(".auth-provider");
      if (focusTarget) focusTarget.focus();
    }

    function closeModal() {
      resetCopy();
      modal.hidden = true;
      document.body.classList.remove("auth-modal-open");
      (authOpener?.isConnected && authOpener !== document.body ? authOpener : authButton).focus();
    }

    async function disconnectLinkedMailbox(authState) {
      const email = String(authState?.email || "").trim().toLowerCase();
      if (!email) return;
      const normalizedProvider = String(authState?.mailProvider || authState?.provider || "")
        .trim()
        .toLowerCase();
      let provider = "";
      if (normalizedProvider.includes("gmail") || normalizedProvider.includes("google")) provider = "gmail";
      else if (normalizedProvider.includes("outlook") || normalizedProvider.includes("microsoft")) provider = "outlook";
      if (!provider) return;

      await fetch("/api/mail/accounts/disconnect-linked", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Dayfly-Workspace-Owner": email },
        body: JSON.stringify({ provider, email }),
        signal: AbortSignal.timeout(10000),
      });
    }

    async function startGoogleSignIn() {
      cacheMaterializedWorkspace();
      const response = await fetch("/api/auth/google/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          returnTo: window.location.pathname + window.location.search + window.location.hash,
        }),
      });
      const payload = await response.json().catch(function () {
        return {};
      });
      if (!response.ok) {
        throw new Error((payload && payload.error) || "Google sign-in failed.");
      }
      if (!payload.authUrl) throw new Error("Missing Google authorization URL.");
      window.location.href = payload.authUrl;
    }

    window.DailySpaceAuth = {
      startGoogleSignIn,
    };

    authButton.addEventListener("click", openModal);

    modal.addEventListener("click", function (event) {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.matches("[data-auth-close]") || target.closest("[data-auth-guest]")) {
        closeModal();
        return;
      }
      if (target.closest('[data-merge-expenses]')) closeModal();
      const choice = target.closest('[data-sync-choice]');
      if (choice) {
        if (choice.disabled) return;
        choice.disabled = true;
        const action = choice.dataset.syncChoice === 'local' ? keepLocalSnapshotOverCloud : applyCloudSnapshotPreferringRemote;
        action().catch(handleSnapshotFailure).finally(() => { choice.disabled = false; });
        return;
      }
      const providerButton = target.closest(".auth-provider");
      if (providerButton) {
        const provider = providerButton.getAttribute("data-provider") || "provider";
        if (provider === "google") {
          startGoogleSignIn().catch(function (error) {
            window.alert(
              error instanceof Error
                ? error.message
                : t("Google sign-in failed.", "Google 登录失败。")
            );
          });
        }
      }
    });

    if (exportButton) {
      exportButton.addEventListener("click", async function () {
        exportButton.setAttribute("disabled", "true");
        try {
          await downloadUserDataExport();
        } catch (error) {
          window.alert(
            error instanceof Error ? error.message : t("Export failed.", "导出失败。")
          );
        } finally {
          exportButton.removeAttribute("disabled");
        }
      });
    }

    if (deleteButton) {
      deleteButton.addEventListener("click", async function () {
        const confirmed = window.confirm(
          t(
            "Delete this ghostly account?\n\nThis removes your cloud snapshot and connected mailboxes on the server. This device will be signed out.",
            "删除这个 ghostly 账号？\n\n服务器上的云端备份和已连接的邮箱都会被移除，本设备将退出登录。"
          )
        );
        if (!confirmed) return;
        const deletedOwner = currentUserId();
        deleteButton.setAttribute("disabled", "true");
        try {
          const response = await fetch("/api/user/account", { method: "DELETE" });
          const payload = await response.json().catch(function () {
            return {};
          });
          if (!response.ok) {
            throw new Error((payload && payload.error) || "Could not delete account.");
          }
          try {
            if (deletedOwner) {
              localStorage.removeItem(CONFLICT_BACKUP_PREFIX + deletedOwner);
              localStorage.removeItem(PAGEHIDE_WRITE_PREFIX + deletedOwner);
            }
          } catch (_) {
            window.alert(t("Cloud account deleted. Clear this site's data to remove its local conflict backup.", "云端账户已删除。请清除此网站的数据，以移除本机的冲突备份。"));
          }
          clearAuthState();
          stopUserSnapshotSync();
          renderAuth();
          closeModal();
          window.location.href = "todo.html#today";
        } catch (error) {
          window.alert(
            error instanceof Error
              ? error.message
              : t("Could not delete account.", "无法删除账号。")
          );
        } finally {
          deleteButton.removeAttribute("disabled");
        }
      });
    }

    if (logoutButton) {
      logoutButton.addEventListener("click", async function () {
        logoutButton.setAttribute("disabled", "true");
        try {
          const auth = readAuthState();
          const owner = auth?.email?.trim().toLowerCase();
          await disconnectLinkedMailbox(auth).catch(() => {});
          if (owner && owner !== readAuthState()?.email?.trim().toLowerCase()) return;
          const response = await fetch("/api/auth/logout", {
            method: "POST", headers: owner ? { "X-Dayfly-Workspace-Owner": owner } : {},
            signal: AbortSignal.timeout(15000),
          }).catch(() => null);
          const revoked = owner && response?.ok ? await response.json().catch(() => null) : null;
          if (owner && owner !== readAuthState()?.email?.trim().toLowerCase()) return;
          if (owner && response?.status === 401) {
            window.alert(t("Session expired. Signing out on this device only. Sign in again and unlink your Mac in Bridge to revoke access.",
              "登录已过期，仅退出本机。Bridge 撤权未确认，请重新登录后在 Bridge 解除 Mac 绑定。"));
          } else if (owner && revoked?.bridgeRevoked !== true) {
            window.alert(t("Sign-out and Bridge revocation could not be confirmed. Please reconnect and retry.",
              "还未确认退出和 Bridge 撤权，请联网后重试。"));
            return;
          }
          clearAuthState();
          renderAuth();
          closeModal();
        } finally {
          logoutButton.removeAttribute("disabled");
        }
      });
    }

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && !modal.hidden) closeModal();
    });

    renderAuth();
    applyUserAuthResultFromUrl();
  }

  function userTimeZone() {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
    } catch (_) {
      return undefined;
    }
  }

  function hourInTimeZone(date, timeZone) {
    if (!timeZone) return date.getHours();
    try {
      const hourPart = new Intl.DateTimeFormat("en-US", {
        hour: "2-digit",
        hourCycle: "h23",
        timeZone,
      })
        .formatToParts(date)
        .find((part) => part.type === "hour");
      const hour = Number(hourPart?.value);
      return Number.isFinite(hour) ? hour : date.getHours();
    } catch (_) {
      return date.getHours();
    }
  }

  function greetingTextForNow(date = new Date(), timeZone = userTimeZone()) {
    const hour = hourInTimeZone(date, timeZone);
    if (hour < 12) return "Good morning";
    if (hour < 14) return "Good noon";
    if (hour < 18) return "Good afternoon";
    return "Good evening";
  }

  function userNameForGreeting() {
    const state = readAuthState();
    return state && state.label ? state.label : "Guest";
  }

  function renderGreeting() {
    const greeting = document.querySelector(".app-greeting");
    if (!greeting) return;
    const title = greeting.querySelector(".app-greeting-title");
    const time = greeting.querySelector(".app-greeting-time");
    const now = new Date();
    const timeZone = userTimeZone();
    if (timeZone) greeting.dataset.timeZone = timeZone;
    if (title) title.textContent = `${greetingTextForNow(now, timeZone)}, ${userNameForGreeting()}`;
    if (time) {
      time.textContent = now.toLocaleString(window.DailySpaceI18n?.localeTag(), {
        weekday: "long",
        hour: "numeric",
        minute: "2-digit",
        timeZone,
      });
    }
  }

  function setupGreeting() {
    const host = document.querySelector(".app, .planner-shell, .calendar-app, .tally-app, .teamwork-app, .mail-app");
    if (!host || host.querySelector(".app-greeting")) return;

    const greeting = document.createElement("section");
    greeting.className = "app-greeting";
    greeting.setAttribute("aria-label", "User greeting");
    greeting.innerHTML = `
      <div class="app-greeting-avatar" aria-hidden="true"></div>
      <div class="app-greeting-copy">
        <p class="app-greeting-title"></p>
        <p class="app-greeting-time"></p>
      </div>
    `;
    host.prepend(greeting);
    renderGreeting();
    window.addEventListener("daily-space-locale-changed", renderGreeting);
    window.setInterval(renderGreeting, 60000);
  }

  function setupWelcomeExperience() {
    if (!document.querySelector(".welcome-screen") || !isWelcomePath(window.location.pathname)) {
      return;
    }

    if (applyUserAuthResultFromUrl({ redirectToApp: true })) {
      return;
    }

    redirectSignedInWelcomeUser()
      .then(function (redirected) {
        if (redirected) return;
        initWelcomeExperience();
      })
      .catch(function () {
        initWelcomeExperience();
      });
  }

  function initWelcomeExperience() {
    const stage = document.querySelector(".welcome-screen");
    if (!(stage instanceof HTMLElement)) return;

    async function startWelcomeSignIn(provider) {
      const response = await fetch(`/api/auth/${provider}/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          returnTo: DEFAULT_APP_PATH,
        }),
      });
      const payload = await response.json().catch(function () {
        return {};
      });
      if (!response.ok) {
        throw new Error((payload && payload.error) || `${provider} sign-in failed.`);
      }
      if (!payload.authUrl) throw new Error("Missing authorization URL.");
      window.location.href = payload.authUrl;
    }

    stage.addEventListener("click", function (event) {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const providerButton = target.closest("[data-welcome-provider]");
      if (!providerButton) return;
      const provider = providerButton.getAttribute("data-welcome-provider");
      if (provider !== "google") return;
      startWelcomeSignIn(provider).catch(function (error) {
        window.alert(
          error instanceof Error ? error.message : t("Sign-in failed.", "登录失败。")
        );
      });
    });

  }

  function handleSnapshotFailure(error) {
    if (error?.code === "SYNC_STALE") return;
    if (error?.code === "SYNC_STORAGE") snapshotStorageFault = true;
    userSnapshotStatus = error?.code === "SYNC_STORAGE" ? "storage-error"
      : !isBrowserOnline() ? "offline"
      : error?.status === 401 ? "auth-required"
      : error?.code === "SNAPSHOT_CONFLICT" ? "conflict"
      : error?.status === 413 ? "too-large"
      : error?.code === "SYNC_TIMEOUT" ? "timeout"
      : error?.status >= 500 ? "unavailable" : "error";
    clearTimeout(snapshotRetryTimer); snapshotRetryTimer = 0; snapshotNextRetryAt = 0;
    if (["error", "timeout", "unavailable"].includes(userSnapshotStatus) && currentUserId()) {
      const generation = snapshotGeneration, userId = currentUserId();
      const delay = Math.min(60000, 5000 * 2 ** Math.min(snapshotRetryCount++, 4));
      snapshotNextRetryAt = Date.now() + delay;
      snapshotRetryTimer = setTimeout(() => {
        snapshotRetryTimer = 0;
        if (generation === snapshotGeneration && currentUserId() === userId) userSnapshotTick(true);
      }, delay);
    }
    emitUserSnapshotUpdate();
  }

  // Large stores travel and are kept gzip-compressed as "gz1:<base64>" (see
  // server/snapshot-values.js), so years of records fit the cloud size limit.
  // localStorage and every reader keep plain JSON; only the wire format changes.
  const SNAPSHOT_GZIP_PREFIX = "gz1:";
  const SNAPSHOT_GZIP_FROM = 2048;
  const canGzipSnapshot = () => typeof CompressionStream === "function" && typeof DecompressionStream === "function"
    && typeof Blob === "function" && typeof Response === "function";
  function snapshotBytesToBase64(bytes) {
    let binary = "";
    for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(index, index + 0x8000));
    return btoa(binary);
  }
  function snapshotBase64ToBytes(text) {
    const binary = atob(text), bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  }
  async function encodeSnapshotPayload(payload) {
    if (!payload || typeof payload !== "object" || !canGzipSnapshot()) return payload;
    const encoded = {};
    for (const [key, value] of Object.entries(payload)) {
      if (typeof value !== "string" || value.length < SNAPSHOT_GZIP_FROM) { encoded[key] = value; continue; }
      try {
        const stream = new Blob([value]).stream().pipeThrough(new CompressionStream("gzip"));
        const packed = SNAPSHOT_GZIP_PREFIX + snapshotBytesToBase64(new Uint8Array(await new Response(stream).arrayBuffer()));
        encoded[key] = packed.length < value.length ? packed : value;
      } catch (_) {
        encoded[key] = value;
      }
    }
    return encoded;
  }
  async function decodeSnapshotPayload(payload) {
    if (!payload || typeof payload !== "object") return payload;
    const decoded = {};
    for (const [key, value] of Object.entries(payload)) {
      if (typeof value !== "string" || !value.startsWith(SNAPSHOT_GZIP_PREFIX)) { decoded[key] = value; continue; }
      if (!canGzipSnapshot()) throw Object.assign(new Error("Update this browser to read synced data."), { status: 426 });
      const stream = new Blob([snapshotBase64ToBytes(value.slice(SNAPSHOT_GZIP_PREFIX.length))]).stream().pipeThrough(new DecompressionStream("gzip"));
      decoded[key] = await new Response(stream).text();
    }
    return decoded;
  }

  async function requestUserSnapshot(method, payload, keepalive = false, baseRevision = userSnapshotRevision, signal) {
    const generation = snapshotGeneration, owner = currentUserId();
    const assertCurrent = () => {
      if (generation !== snapshotGeneration || owner !== currentUserId()) throw Object.assign(new Error("Stale sync request"), { code: "SYNC_STALE" });
    };
    const writing = method === "PUT";
    if (writing && (userSnapshotWriteInFlight || userSnapshotRevision == null)) {
      throw new Error("Wait for cloud data to load before syncing.");
    }
    if (writing) userSnapshotWriteInFlight = true;
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal?.aborted) throw Error('stale');
    signal?.addEventListener('abort', abort, {once:true});
    snapshotRequests.add(controller);
    let timer, timedOut = false;
    const canceled = new Promise((_, reject) => {
      controller.signal.addEventListener("abort", () => reject(Object.assign(new Error("Sync interrupted"), { code: timedOut ? "SYNC_TIMEOUT" : "SYNC_STALE" })), { once: true });
      timer = setTimeout(() => { timedOut = true; controller.abort(); }, 20000);
    });
    try {
      const operation = (async () => {
      // A page-hide flush must start synchronously, so it stays plain (it is size-capped).
      const sent = payload && payload.payload && !keepalive ? { ...payload, payload: await encodeSnapshotPayload(payload.payload) } : payload;
      assertCurrent();
      const response = await fetch("/api/user/snapshot", {
        method,
        headers: { "Content-Type": "application/json", "X-Dayfly-Workspace-Owner": owner },
        body: sent ? JSON.stringify({ ...sent, baseRevision }) : undefined,
        signal: controller.signal,
        keepalive,
        cache: "no-store",
      });
      const data = await response.json().catch(function () { return {}; });
      assertCurrent();
      if (!response.ok) {
        throw Object.assign(new Error(data.error || "User sync request failed."), {
          code: data.code, status: response.status,
        });
      }
      if (!Number.isSafeInteger(data.revision) || data.revision < 0 || (data.payload != null && (typeof data.payload !== "object" || Array.isArray(data.payload)))) {
        throw Object.assign(new Error("Invalid sync response"), { status: 502 });
      }
      if (data.userId && String(data.userId).toLowerCase() !== owner) throw Object.assign(new Error("Sign in again"), { status: 401 });
      if (data.payload) data.payload = await decodeSnapshotPayload(data.payload);
      assertCurrent();
      return data;
      })();
      const data = await Promise.race([operation, canceled]);
      assertCurrent();
      if (writing) userSnapshotRevision = data.revision;
      return data;
    } finally {
      clearTimeout(timer); snapshotRequests.delete(controller); signal?.removeEventListener('abort', abort);
      if (writing && generation === snapshotGeneration) userSnapshotWriteInFlight = false;
    }
  }

  function collectPayloadForKeys(keys) {
    const payload = {};
    keys.forEach(function (key) {
      try {
        const value = localStorage.getItem(key);
        if (value != null) payload[key] = value;
      } catch (_) {
        /* ignore inaccessible keys */
      }
    });
    return payload;
  }

  function collectUserSnapshotPayload() {
    return collectPayloadForKeys(USER_SNAPSHOT_KEYS);
  }

  function readLastUserId() {
    try {
      return String(localStorage.getItem(USER_LAST_ID_STORAGE) || "").trim().toLowerCase();
    } catch (_) {
      return "";
    }
  }

  function storageFailure(cause) {
    return Object.assign(new Error("Device storage failed. Free space or export a backup before retrying."), { code: "SYNC_STORAGE", cause });
  }

  function writeStorageChecked(key, value) {
    try {
      localStorage.setItem(key, value);
      if (localStorage.getItem(key) !== value) throw new Error("Storage did not retain data");
    } catch (error) { throw storageFailure(error); }
  }

  function readWorkspaceOwner() {
    try {
      const stored = localStorage.getItem(WORKSPACE_OWNER_STORAGE);
      if (stored !== null) return String(JSON.parse(stored)?.owner || "").trim().toLowerCase();
    } catch (_) { /* Older installations use the last confirmed account. */ }
    return currentUserId() ? readLastUserId() : "";
  }

  function markWorkspaceOwner(owner) {
    writeStorageChecked(WORKSPACE_OWNER_STORAGE, JSON.stringify({ owner: owner || "" }));
    snapshotWorkspaceOwner = owner || "";
  }

  function readSnapshotRecovery() {
    try {
      const value = JSON.parse(localStorage.getItem(SNAPSHOT_RECOVERY_STORAGE) || "null");
      return value && typeof value.ownerBefore === "string" && value.payloadBefore && typeof value.payloadBefore === "object" ? value : null;
    } catch (_) { return null; }
  }

  function writeLastUserId(userId) {
    if (userId) writeStorageChecked(USER_LAST_ID_STORAGE, userId);
  }

  function readUserLocalCache(userId) {
    if (!userId) return null;
    try {
      const parsed = JSON.parse(localStorage.getItem(`${USER_LOCAL_CACHE_PREFIX}${userId}`) || "null");
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch (_) {
      return null;
    }
  }

  function writeUserLocalCache(userId, payload) {
    if (!userId) return;
    writeStorageChecked(`${USER_LOCAL_CACHE_PREFIX}${userId}`, JSON.stringify(payload || {}));
  }

  function cacheMaterializedWorkspace() {
    // A failed apply may leave partial data behind. Only its complete recovery
    // copy is usable until a successful retry; never cache or upload the mix.
    if (readSnapshotRecovery()) throw storageFailure();
    const owner = readWorkspaceOwner();
    snapshotWorkspaceOwner = owner;
    const payload = collectUserSnapshotPayload();
    writeUserLocalCache(owner || GUEST_CACHE_OWNER, payload);
    return payload;
  }

  function tryCacheMaterializedWorkspace() {
    try { cacheMaterializedWorkspace(); return true; }
    catch (error) { handleSnapshotFailure(error); return false; }
  }

  function readPersistedBaseline(userId) {
    if (!userId) return "";
    try {
      const signature = String(localStorage.getItem(`${USER_BASELINE_PREFIX}${userId}`) || "");
      // New personal stores extend the signature. Validate the complete older
      // prefix by its lengths; task text can itself contain colons and pipes.
      let cursor = 0;
      if (!signature) return signature;
      for (const [index, key] of USER_SNAPSHOT_KEYS.entries()) {
        const prefix = `${key}:`;
        if (!signature.startsWith(prefix, cursor)) return signature;
        cursor += prefix.length;
        const end = signature.indexOf(":", cursor), size = signature.slice(cursor, end);
        if (end < 0 || !/^\d+$/.test(size)) return signature;
        cursor = end + 1 + Number(size);
        if (!Number.isSafeInteger(cursor) || cursor > signature.length) return signature;
        if (cursor === signature.length) return signature + USER_SNAPSHOT_KEYS.slice(index + 1).map(next => `|${next}:0:`).join("");
        if (signature[cursor++] !== "|") return signature;
      }
      return signature;
    } catch (_) {
      return "";
    }
  }

  function writePersistedBaseline(userId, signature) {
    if (!userId) return;
    if (signature) writeStorageChecked(`${USER_BASELINE_PREFIX}${userId}`, signature);
    else {
      try { localStorage.removeItem(`${USER_BASELINE_PREFIX}${userId}`); }
      catch (error) { throw storageFailure(error); }
    }
  }

  function setSyncedBaseline(userId, payload) {
    const signature = userSnapshotSignature(payload);
    writePersistedBaseline(userId, signature);
    userSnapshotBaseline = signature;
    return signature;
  }

  function payloadHasAppData(payload) {
    if (!payload || typeof payload !== "object") return false;
    return USER_SNAPSHOT_KEYS.some(function (key) {
      if (key === STORAGE_THEME) return false;
      const value = payload[key];
      if (typeof value !== "string" || value.length <= 2) return false;
      try {
        const state = JSON.parse(value);
        if (!state || typeof state !== "object") return Boolean(state);
        if (Array.isArray(state)) return state.length > 0;
        if (key === "daily-space-workbench-v1") return Object.keys(state).length > 0;
        if (key === "teamwork-page-v1") return Object.values(state).some(item =>
          typeof item === "string" ? item.trim() : Array.isArray(item) && item.length);
        if (state.active && key === "dayfly-focus-v1") return true;
        if (["todos", "categories", "reminders", "records", "settlements", "entries", "plannerEntries", "trips", "templates", "accounts", "notes", "sessions", "views", "categoryBudgets", "recurringBills", "habits"].some(name => Array.isArray(state[name]) && state[name].length)) return true;
        return Object.values(state.boards || {}).some(board => Array.isArray(board?.entries) && board.entries.length);
      } catch (_) { return true; } // Preserve legacy/plain-text data rather than assume it is empty.
    });
  }

  function formatSyncTime(iso) {
    if (!iso) return "Never";
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return "Never";
    return dt.toLocaleString(window.DailySpaceI18n?.localeTag(), {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  }

  function userSnapshotSignature(payload) {
    return USER_SNAPSHOT_KEYS.map(function (key) {
      const value = payload && typeof payload[key] === "string" ? payload[key] : "";
      return `${key}:${value.length}:${value}`;
    }).join("|");
  }

  function applyUserSnapshotPayload(payload, options = {}) {
    const nextPayload = payload && typeof payload === "object" ? payload : {};
    const clearMissing = Boolean(options.clearMissing);
    const owner = options.owner ?? currentUserId();
    const recovery = readSnapshotRecovery() || { ownerBefore: readWorkspaceOwner(), payloadBefore: collectUserSnapshotPayload() };
    // Persist rollback data before the first write. If even this backup cannot
    // fit, leave the old workspace intact and ask the user to free space.
    writeStorageChecked(SNAPSHOT_RECOVERY_STORAGE, JSON.stringify(recovery));
    try {
      USER_SNAPSHOT_KEYS.forEach(key => {
        const value = nextPayload[key];
        if (typeof value === "string") {
          if (key === STORAGE_THEME && value !== DARK && value !== LIGHT) return;
          writeStorageChecked(key, value);
        } else if (clearMissing && key !== STORAGE_THEME) {
          localStorage.removeItem(key);
          if (localStorage.getItem(key) !== null) throw new Error("Could not clear stored data");
        }
      });
      markWorkspaceOwner(owner);
      localStorage.removeItem(SNAPSHOT_RECOVERY_STORAGE);
      if (localStorage.getItem(SNAPSHOT_RECOVERY_STORAGE) !== null) throw new Error("Could not finish local restore");
    } catch (error) {
      // Best-effort rollback. Keep the durable recovery copy if any rollback
      // write fails; subsequent syncs cannot upload this partial workspace.
      try {
        USER_SNAPSHOT_KEYS.forEach(key => {
          const value = recovery.payloadBefore[key];
          if (typeof value === "string") writeStorageChecked(key, value);
          else localStorage.removeItem(key);
        });
        markWorkspaceOwner(recovery.ownerBefore);
        localStorage.removeItem(SNAPSHOT_RECOVERY_STORAGE);
      } catch (_) { /* Recovery stays available after quota/permission errors. */ }
      throw storageFailure(error);
    }
    snapshotStorageFault = false;
    applyTheme(storedTheme());
    renderGreeting();
  }

  // Device-only. Preserve the displaced version before either side can be replaced.
  function preserveConflictBackup(owner, payload) {
    const portable = Object.fromEntries(USER_SNAPSHOT_KEYS
      .filter(key => key !== "dayfly-connections-v1" && typeof payload[key] === "string")
      .map(key => [key, payload[key]]));
    writeStorageChecked(CONFLICT_BACKUP_PREFIX + owner, JSON.stringify({
      format: "daily-space", version: 1, exportedAt: new Date().toISOString(), payload: portable,
    }));
  }

  async function applyCloudSnapshotPreferringRemote() {
    const userId = currentUserId();
    if (!userId || !isBrowserOnline()) {
      userSnapshotStatus = isBrowserOnline() ? "error" : "offline";
      emitUserSnapshotUpdate(); return;
    }
    userSnapshotStatus = "syncing"; emitUserSnapshotUpdate();
    const before = collectUserSnapshotPayload();
    const data = await requestUserSnapshot("GET");
    const nextPayload = data.payload || {};
    // Guest data was backed up before the conflict appeared. Preserve any
    // later edits too before the explicit cloud choice replaces the workspace.
    const recovery = readSnapshotRecovery();
    if (!recovery) cacheMaterializedWorkspace();
    if ((recovery?.ownerBefore ?? readWorkspaceOwner()) === userId) {
      preserveConflictBackup(userId, recovery?.payloadBefore ?? collectUserSnapshotPayload());
    }
    applyUserSnapshotPayload(nextPayload, { clearMissing: true, owner: userId });
    userSnapshotRevision = data.revision;
    userSnapshotUserId = userId; writeLastUserId(userId);
    writeUserLocalCache(userId, collectUserSnapshotPayload());
    setSyncedBaseline(userId, collectUserSnapshotPayload());
    userSnapshotLastSyncedAt = data.updatedAt || new Date().toISOString();
    snapshotSucceeded();
    notifySnapshotApplied(before, collectUserSnapshotPayload(), true);
    window.location.reload();
  }

  async function keepLocalSnapshotOverCloud() {
    const userId = currentUserId();
    if (!userId || !isBrowserOnline()) {
      userSnapshotStatus = isBrowserOnline() ? "error" : "offline";
      emitUserSnapshotUpdate(); return;
    }
    if (snapshotStorageFault || readSnapshotRecovery()) throw storageFailure();
    const beforeOwner = readWorkspaceOwner();
    // An unresolved signed-in workspace belongs to its original account, even
    // when the account chooser is already showing another identity.
    if (beforeOwner && beforeOwner !== userId) throw Object.assign(new Error("Wait for this account to load."), { code: "SYNC_STALE" });
    userSnapshotStatus = "syncing"; emitUserSnapshotUpdate();
    const latest = await requestUserSnapshot("GET");
    const payload = cacheMaterializedWorkspace();
    preserveConflictBackup(userId, latest.payload || {});
    if (beforeOwner !== userId) applyUserSnapshotPayload(payload, { clearMissing: true, owner: userId });
    userSnapshotRevision = latest.revision;
    // Remember the version explicitly compared by the user. A failed upload
    // must remain a local-only change on retry, rather than being discarded.
    setSyncedBaseline(userId, latest.payload || {});
    writeUserLocalCache(userId, payload);
    userSnapshotUserId = userId; writeLastUserId(userId);
    const saved = await requestUserSnapshot("PUT", { payload });
    setSyncedBaseline(userId, payload);
    userSnapshotLastSyncedAt = saved.updatedAt || new Date().toISOString();
    snapshotSucceeded();
    notifySnapshotApplied(payload, collectUserSnapshotPayload(), beforeOwner !== userId);
  }

  window.DailySpaceDayPlanSync = {
    async prepare(owner) {
      await userSnapshotTick(true);
      if (!owner || currentUserId() !== owner || readWorkspaceOwner() !== owner || userSnapshotStatus !== "ok" ||
          userSnapshotInFlight || userSnapshotWriteInFlight || snapshotStorageFault || readSnapshotRecovery() ||
          userSnapshotSignature(collectUserSnapshotPayload()) !== userSnapshotBaseline) {
        throw new Error(t("Finish syncing your phone edits, then retry.", "请先同步手机上的更改，再重试。"));
      }
      return userSnapshotRevision;
    },
    refresh: () => userSnapshotTick(true),
  };

  const LEDGER_KEY = "tally-book-v1";
  const staleLedger = () => new Error(t("Data changed. Open a fresh preview.", "数据已变化，请重新预览。"));

  window.DailySpaceLedgerSync = {
    available: () => userSnapshotStatus === "conflict" && Boolean(currentUserId()) &&
      (!readWorkspaceOwner() || readWorkspaceOwner() === currentUserId()),
    async preview() {
      if (!this.available() || snapshotStorageFault || readSnapshotRecovery()) throw staleLedger();
      const owner = currentUserId(), materialized = readWorkspaceOwner(), generation = snapshotGeneration;
      const remote = await requestUserSnapshot("GET");
      const current = () => this.available() && currentUserId() === owner && readWorkspaceOwner() === materialized &&
        snapshotGeneration === generation && !snapshotStorageFault && !readSnapshotRecovery();
      if (!current()) throw staleLedger();
      const local = localStorage.getItem(LEDGER_KEY), cloud = remote.payload?.[LEDGER_KEY] ?? null;
      return {
        local, cloud, guest: !materialized, owner,
        async apply(ledger) {
          if (!current() || userSnapshotWriteInFlight || localStorage.getItem(LEDGER_KEY) !== local) throw staleLedger();
          const before = collectUserSnapshotPayload();
          const merged = JSON.stringify(ledger);
          const payload = { ...remote.payload, [LEDGER_KEY]: merged };
          if (!materialized) cacheMaterializedWorkspace();
          // A lost acknowledgement or reload must never turn remaining differences
          // into a one-sided change eligible for automatic upload/download.
          const pending = "unresolved-ledger-merge";
          writePersistedBaseline(owner, pending);
          userSnapshotBaseline = pending;
          const saved = await requestUserSnapshot("PUT", { payload }, false, remote.revision);
          if (!current() || localStorage.getItem(LEDGER_KEY) !== local ||
              (!materialized && userSnapshotSignature(before) !== userSnapshotSignature(collectUserSnapshotPayload()))) throw staleLedger();
          if (materialized) writeStorageChecked(LEDGER_KEY, merged);
          else applyUserSnapshotPayload(payload, { clearMissing: true, owner });
          const after = collectUserSnapshotPayload();
          const remaining = userSnapshotSignature(after) !== userSnapshotSignature(payload);
          writeUserLocalCache(owner, after);
          userSnapshotUserId = owner;
          writeLastUserId(owner);
          userSnapshotLastSyncedAt = saved.updatedAt || new Date().toISOString();
          if (remaining) { userSnapshotStatus = "conflict"; emitUserSnapshotUpdate(); }
          else { setSyncedBaseline(owner, payload); snapshotSucceeded(); }
          notifySnapshotApplied(before, after, !materialized);
          return { remaining };
        }
      };
    }
  };

  async function downloadUserDataExport() {
    const owner = currentUserId(), generation = snapshotGeneration;
    const recovery = readSnapshotRecovery();
    const materializedOwner = readWorkspaceOwner();
    const localPayload = recovery?.ownerBefore === owner ? recovery.payloadBefore
      : materializedOwner === owner && !recovery ? collectUserSnapshotPayload() : readUserLocalCache(owner || GUEST_CACHE_OWNER) || {};
    let cloudPayload = null;
    let cloudUpdatedAt = null;
    if (currentUserId() && isBrowserOnline()) {
      try {
        const data = await requestUserSnapshot("GET");
        cloudPayload = data.payload && typeof data.payload === "object" ? data.payload : {};
        cloudUpdatedAt = data.updatedAt || null;
      } catch (_) {
        /* fall back to local-only export */
      }
    }
    if (owner !== currentUserId() || generation !== snapshotGeneration) return;
    const exportedAt = new Date().toISOString();
    const body = {
      exportedAt,
      source: "daily-space",
      local: localPayload,
      cloud: cloudPayload,
      cloudUpdatedAt,
    };
    if (!materializedOwner || recovery?.ownerBefore === "") {
      const guest = recovery?.ownerBefore === "" ? recovery.payloadBefore
        : !recovery && !materializedOwner ? collectUserSnapshotPayload() : readUserLocalCache(GUEST_CACHE_OWNER);
      if (guest && Object.keys(guest).length) body.guest = { owner: "guest", payload: guest };
    }
    downloadJsonFile(JSON.stringify(body, null, 2), `ghostly-export-${exportedAt.slice(0, 10)}.json`);
  }

  function downloadJsonFile(content, filename) {
    const blob = new Blob([content], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  function snapshotEditorActive() {
    const focused = document.activeElement;
    return Boolean(document.querySelector('[data-dialog-root]:not([hidden]), .todo-item.is-editing') ||
      (focused?.matches?.('input, textarea, [contenteditable="true"]') && !focused.closest?.('.phone-day-plan') && String(focused.value || focused.textContent || '').trim()));
  }

  function notifySnapshotApplied(before, after, materialized = false) {
    materialized = materialized || snapshotPageRefreshPending || snapshotPageOwner !== readWorkspaceOwner();
    const mapping = { "todo-app-v2": "todo", "calendar-app-v1": "calendar", "planner-app-v1": "planner",
      "tally-book-v1": "tally", "teamwork-page-v1": "teamwork", "travel-book-v1": "travel", "travel-shared-v1": "travel",
      "daily-space-workbench-v1": "workbench", "dayfly-task-views-v1": "task-views",
      "dayfly-focus-v1": "focus", "dayfly-notes-v1": "notes", "dayfly-history-v1": "history",
      "dayfly-connections-v1": "connections", "dayfly-habits-v1": "habits" };
    Object.keys(mapping).filter(key => materialized || before[key] !== after[key]).forEach(key => snapshotPendingKeys.add(key));
    if (!materialized && snapshotEditorActive()) return;
    const domains = [...new Set([...snapshotPendingKeys].map(key => mapping[key]).filter(Boolean))];
    snapshotPendingKeys.clear();
    if (materialized) {
      snapshotPageOwner = readWorkspaceOwner(); snapshotPageRefreshPending = false; snapshotRendering = true;
      emitUserSnapshotUpdate();
    }
    const wasApplying = window.DailySpaceSnapshotApplying;
    window.DailySpaceSnapshotApplying = true;
    try {
      if (domains.length) window.dispatchEvent(new CustomEvent("daily-space-agent-data-updated", { detail: { domains, source: "cloud-sync" } }));
    } finally {
      window.DailySpaceSnapshotApplying = wasApplying;
      if (materialized) { snapshotRendering = false; emitUserSnapshotUpdate(); }
    }
  }

  function snapshotSucceeded() {
    clearTimeout(snapshotRetryTimer); snapshotRetryTimer = 0; snapshotNextRetryAt = 0; snapshotRetryCount = 0;
    userSnapshotStatus = "ok";
    emitUserSnapshotUpdate();
  }

  async function loadSnapshotForCurrentUser() {
    const userId = currentUserId();
    if (!userId) return;
    const ownerBefore = readWorkspaceOwner();
    const switched = ownerBefore !== userId;
    if (switched) { userSnapshotRevision = null; userSnapshotLastSyncedAt = ""; }
    const recovery = readSnapshotRecovery();
    const initialPayload = collectUserSnapshotPayload();
    // Never cache a workspace under the requested account until that account
    // has actually been materialized. This also handles failed/offline switches.
    if (!recovery) cacheMaterializedWorkspace();
    if (!isBrowserOnline()) { userSnapshotStatus = "offline"; emitUserSnapshotUpdate(); return; }
    let baseline = readPersistedBaseline(userId) || (userSnapshotUserId === userId ? userSnapshotBaseline : "");
    userSnapshotStatus = "syncing"; emitUserSnapshotUpdate();
    const data = await requestUserSnapshot("GET");
    userSnapshotRevision = data.revision;
    if (readWorkspaceOwner() !== ownerBefore) throw Object.assign(new Error("Workspace owner changed during sync"), { code: "SYNC_STALE" });
    const accountCache = readUserLocalCache(userId);
    const guestPayload = !ownerBefore && !recovery ? collectUserSnapshotPayload() : readUserLocalCache(GUEST_CACHE_OWNER);
    if (!ownerBefore && !recovery) writeUserLocalCache(GUEST_CACHE_OWNER, guestPayload);
    const importGuest = !window.DayflyWorkspace?.separated && switched && !ownerBefore && !accountCache && payloadHasAppData(guestPayload);
    let localPayload;
    if (recovery) localPayload = recovery.ownerBefore === userId ? recovery.payloadBefore
      : accountCache || (importGuest ? guestPayload : {});
    else localPayload = switched ? accountCache || (importGuest ? guestPayload : {}) : collectUserSnapshotPayload();
    const remotePayload = data.payload || {};
    const localSig = userSnapshotSignature(localPayload);
    const remoteSig = userSnapshotSignature(remotePayload);
    // A keepalive upload can commit after its page unloads. Only an exact echo at
    // a subsequent revision acknowledges it; edits made since then remain pending.
    const intentKey = PAGEHIDE_WRITE_PREFIX + userId;
    const rawIntent = localStorage.getItem(intentKey);
    if (rawIntent) {
      let intent;
      try { intent = JSON.parse(rawIntent); } catch (_) { /* Ignore an incomplete receipt. */ }
      if (intent && data.revision > intent.revision && remoteSig === intent.signature) {
        baseline = remoteSig;
        writePersistedBaseline(userId, baseline);
      }
      if ((!intent || data.revision > intent.revision) && localStorage.getItem(intentKey) === rawIntent) localStorage.removeItem(intentKey);
    }
    const unbasedWork = window.DayflyWorkspace?.separated && payloadHasAppData(localPayload);
    const localDirty = baseline ? localSig !== baseline : importGuest || unbasedWork ||
      (!switched && localSig !== userSnapshotSignature(initialPayload));
    const remoteDirty = baseline ? remoteSig !== baseline : Boolean(data.updatedAt);
    if (switched && !snapshotPageRefreshPending && snapshotEditorActive()) { userSnapshotStatus = "remote-pending"; emitUserSnapshotUpdate(); return; }
    if (localSig !== remoteSig && localDirty && (remoteDirty || importGuest)) {
      // For a first Guest sign-in, keep the materialized Guest owner until an
      // explicit choice. The separate Guest backup survives reload and logout.
      const restoredConflict = (switched && !importGuest) || Boolean(recovery) || snapshotStorageFault;
      if (restoredConflict) applyUserSnapshotPayload(localPayload, { clearMissing: true, owner: importGuest ? "" : userId });
      if (!importGuest) writeUserLocalCache(userId, localPayload);
      userSnapshotUserId = userId; userSnapshotBaseline = baseline;
      if (!importGuest) writeLastUserId(userId);
      userSnapshotStatus = "conflict"; emitUserSnapshotUpdate();
      if (restoredConflict) notifySnapshotApplied(initialPayload, collectUserSnapshotPayload(), true);
      return;
    }
    let syncedPayload = remotePayload;
    if (localSig !== remoteSig && (localDirty || !data.updatedAt)) {
      syncedPayload = localPayload;
      if (switched || recovery || snapshotStorageFault) applyUserSnapshotPayload(localPayload, { clearMissing: true, owner: userId });
      if (Object.keys(syncedPayload).length) {
        const saved = await requestUserSnapshot("PUT", { payload: syncedPayload });
        userSnapshotLastSyncedAt = saved.updatedAt || new Date().toISOString();
      }
    } else if (localSig !== remoteSig || switched || recovery || snapshotStorageFault) {
      if (!snapshotPageRefreshPending && snapshotEditorActive()) { userSnapshotStatus = "remote-pending"; emitUserSnapshotUpdate(); return; }
      applyUserSnapshotPayload(remotePayload, { clearMissing: true, owner: userId });
    }
    userSnapshotUserId = userId; writeLastUserId(userId);
    userSnapshotLastSyncedAt = userSnapshotLastSyncedAt || data.updatedAt || "";
    if (data.updatedAt && syncedPayload === remotePayload) userSnapshotLastSyncedAt = data.updatedAt;
    writeUserLocalCache(userId, collectUserSnapshotPayload());
    setSyncedBaseline(userId, syncedPayload);
    snapshotStorageFault = false;
    snapshotSucceeded();
    notifySnapshotApplied(initialPayload, collectUserSnapshotPayload(), switched || Boolean(recovery));
  }

  async function userSnapshotTick(force = false) {
    if (window.DayflyWorkspace?.departing || userSnapshotInFlight || userSnapshotWriteInFlight || document.hidden) return;
    const userId = currentUserId();
    if (!userId) return;
    const auth = readAuthState();
    if (auth?.workspaceSetupPending) {
      try {
        window.DayflyWorkspace.initialize(USER_SNAPSHOT_KEYS);
        delete auth.workspaceSetupPending;
        writeStorageChecked(STORAGE_AUTH, JSON.stringify(auth));
        snapshotStorageFault = false;
      } catch (error) { handleSnapshotFailure(storageFailure(error)); return; }
    }
    if (!isBrowserOnline()) {
      if (!tryCacheMaterializedWorkspace()) return;
      userSnapshotStatus = "offline"; emitUserSnapshotUpdate(); return;
    }
    if (["conflict", "auth-required"].includes(userSnapshotStatus)) {
      tryCacheMaterializedWorkspace(); return;
    }
    if (userSnapshotStatus === "storage-error" && !force) return;
    if (!force && snapshotNextRetryAt > Date.now()) return;
    const recovery = readSnapshotRecovery();
    const candidate = recovery?.ownerBefore === userId ? recovery.payloadBefore
      : readWorkspaceOwner() === userId && !recovery ? collectUserSnapshotPayload() : readUserLocalCache(userId) || {};
    // The server enforces its limit on the compressed upload; this only stops absurd sizes early.
    if (new Blob([JSON.stringify(candidate)]).size > 16 * 1024 * 1024) {
      if (tryCacheMaterializedWorkspace()) handleSnapshotFailure({ status: 413 }); return;
    }
    const generation = snapshotGeneration;
    userSnapshotInFlight = true;
    try {
      await loadSnapshotForCurrentUser();
    } catch (error) {
      if (generation !== snapshotGeneration || userId !== currentUserId()) return;
      if (error?.code === "SYNC_STORAGE") handleSnapshotFailure(error);
      else if (tryCacheMaterializedWorkspace()) handleSnapshotFailure(error);
    } finally {
      if (generation === snapshotGeneration) userSnapshotInFlight = false;
    }
  }

  function flushUserSnapshotOnPageHide() {
    if (readAuthState()?.workspaceSetupPending) return;
    if (window.DayflyWorkspace?.departing) { tryCacheMaterializedWorkspace(); return; }
    const userId = currentUserId();
    if (!userId) { tryCacheMaterializedWorkspace(); return; }
    if (!tryCacheMaterializedWorkspace()) return;
    if (readWorkspaceOwner() !== userId || snapshotStorageFault) return;
    const payload = collectUserSnapshotPayload();
    if (["conflict", "auth-required", "too-large", "remote-pending", "storage-error"].includes(userSnapshotStatus)) return;
    if (userSnapshotSignature(payload) === userSnapshotBaseline) return;
    if (!isBrowserOnline()) { userSnapshotStatus = "offline"; emitUserSnapshotUpdate(); return; }
    if (userSnapshotWriteInFlight || userSnapshotInFlight || userSnapshotRevision == null) return;
    if (new Blob([JSON.stringify({ payload, baseRevision: userSnapshotRevision })]).size > 60 * 1024) return;
    const generation = snapshotGeneration;
    const intentKey = PAGEHIDE_WRITE_PREFIX + userId;
    const intent = JSON.stringify({revision:userSnapshotRevision,signature:userSnapshotSignature(payload)});
    try { writeStorageChecked(intentKey, intent); } catch (_) { return; }
    requestUserSnapshot("PUT", { payload }, true).then(data => {
      setSyncedBaseline(userId, payload);
      userSnapshotLastSyncedAt = data.updatedAt;
      if (localStorage.getItem(intentKey) === intent) localStorage.removeItem(intentKey);
    }).catch(error => { if (generation === snapshotGeneration && userId === currentUserId()) handleSnapshotFailure(error); });
  }

  function stopUserSnapshotSync() {
    resetSnapshotRequests();
    const ownerBefore = readWorkspaceOwner();
    const before = collectUserSnapshotPayload();
    try {
      if (ownerBefore || readSnapshotRecovery()) {
        if (!readSnapshotRecovery()) cacheMaterializedWorkspace();
        applyUserSnapshotPayload(readUserLocalCache(GUEST_CACHE_OWNER) || {}, { clearMissing: true, owner: "" });
      } else {
        // Repeated stop calls must not erase a Guest restored by the first call.
        cacheMaterializedWorkspace();
        markWorkspaceOwner("");
      }
    } catch (error) {
      handleSnapshotFailure(error);
      return;
    }
    window.clearInterval(userSnapshotTimer); userSnapshotTimer = 0;
    userSnapshotUserId = ""; userSnapshotRevision = null; userSnapshotBaseline = "";
    userSnapshotLastSyncedAt = ""; userSnapshotStatus = "idle";
    emitUserSnapshotUpdate();
    notifySnapshotApplied(before, collectUserSnapshotPayload(), Boolean(ownerBefore));
  }

  function startUserSnapshotSync() {
    if (userSnapshotTimer) return;
    userSnapshotTimer = window.setInterval(userSnapshotTick, USER_SNAPSHOT_INTERVAL_MS);
  }

  async function refreshUserSnapshotSession(forceLoad) {
    const userId = currentUserId();
    if (!userId) { stopUserSnapshotSync(); return; }
    startUserSnapshotSync();
    if (forceLoad) { resetSnapshotRequests(); userSnapshotStatus = "idle"; }
    await userSnapshotTick(true);
  }

  function setupUserSnapshotSync() {
    window.addEventListener("daily-space-auth-updated", () => refreshUserSnapshotSession(true));
    window.addEventListener("daily-space-locale-changed", () => renderWorkspaceAccountGate(document.documentElement.dataset.workspaceLocked === "true"));
    window.addEventListener("storage", event => {
      if (event.key === STORAGE_AUTH || event.key === WORKSPACE_OWNER_STORAGE || event.key === null) {
        snapshotPageRefreshPending = true;
        emitUserSnapshotUpdate();
        window.dispatchEvent(new CustomEvent("daily-space-auth-updated"));
      }
      else if (USER_SNAPSHOT_KEYS.includes(event.key)) {
        snapshotPendingKeys.add(event.key);
        userSnapshotTick();
      }
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) flushUserSnapshotOnPageHide();
      else userSnapshotTick(true);
    });
    window.addEventListener("focus", () => userSnapshotTick(true));
    document.addEventListener("focusout", () => {
      if (userSnapshotStatus === "remote-pending") setTimeout(() => userSnapshotTick(), 200);
    });
    window.addEventListener("pagehide", flushUserSnapshotOnPageHide);
    window.addEventListener("online", () => userSnapshotTick(true));
    window.addEventListener("offline", () => {
      if (!currentUserId()) return;
      if (!tryCacheMaterializedWorkspace()) return;
      userSnapshotStatus = "offline"; emitUserSnapshotUpdate();
    });
    document.addEventListener('keydown', event => {
      if (document.documentElement.dataset.workspaceLocked !== 'true' || event.target.closest?.('.auth-modal, .workspace-account-gate')) return;
      const key = String(event.key).toLowerCase();
      if (((event.metaKey || event.ctrlKey) && key === 'k') || (!event.metaKey && !event.ctrlKey && !event.altKey && ['n','t','g'].includes(key))) {
        event.preventDefault(); event.stopImmediatePropagation();
      }
    }, true);
    window.addEventListener('daily-space-shortcut', event => {
      if (document.documentElement.dataset.workspaceLocked === 'true') { event.preventDefault(); event.stopImmediatePropagation(); }
    }, true);
    refreshUserSnapshotSession(false);
  }

  function setupPageScroll(page) {
    const main = document.querySelector(".main-area");
    const owner = window.DailySpaceView.owner();
    const scrollContainer = () => main && /^(auto|scroll)$/.test(getComputedStyle(main).overflowY) ? main : document.scrollingElement;
    window.addEventListener("pagehide", () => {
      if (window.DailySpaceView.owner() === owner) {
        window.DailySpaceView.write(page, { scroll: scrollContainer().scrollTop });
      }
    });
    const saved = window.DailySpaceView.read(page);
    if (new URLSearchParams(location.search).has("focus") || !(saved.scroll > 0)) return;

    let observer, timeout, stopped = false;
    const inputEvents = ["pointerdown", "touchstart", "wheel", "keydown"];
    function stop() {
      stopped = true;
      observer?.disconnect();
      clearTimeout(timeout);
      inputEvents.forEach(type => window.removeEventListener(type, stop, true));
      window.removeEventListener("pagehide", stop);
    }
    function restore() {
      if (stopped) return;
      if (window.DailySpaceView.owner() !== owner) { stop(); return; }
      const container = scrollContainer();
      container.scrollTop = saved.scroll;
      if (Math.abs(container.scrollTop - saved.scroll) <= 1) stop();
    }
    inputEvents.forEach(type => window.addEventListener(type, stop, { capture: true, passive: true }));
    window.addEventListener("pagehide", stop);
    timeout = setTimeout(stop, 4000);
    if (main && typeof ResizeObserver === "function") {
      observer = new ResizeObserver(restore);
      observer.observe(main);
      [...main.children].forEach(child => observer.observe(child));
    }
    requestAnimationFrame(() => requestAnimationFrame(restore));
  }

  function setupPageChrome() {
    const header = document.querySelector("[data-page-header]");
    const actions = header?.querySelector(".page-action-cluster");
    if (!actions) return;
    header.classList.add("workspace-page-header");
    const search = document.createElement("button");
    search.type = "button";
    search.className = "workspace-icon-button";
    search.dataset.workspaceSearch = "true";
    search.setAttribute("aria-label", "Search ghostly");
    search.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></svg>';
    search.addEventListener("click", () => window.DailySpaceSearchUi?.open());
    actions.prepend(search);
    const ledgerTools = header.querySelector("#tally-tools .workspace-menu-panel");
    if (ledgerTools) {
      const home = document.createComment("Ledger search"); search.before(home);
      const media = matchMedia("(max-width: 819px)");
      const place = () => { if (media.matches) ledgerTools.prepend(search); else home.after(search); };
      place(); media.addEventListener("change",place);
    }
    document.addEventListener("click", event => {
      for (const menu of document.querySelectorAll("[data-page-menu][open]")) {
        if (menu.querySelector('[data-workspace-search]') && event.target.closest('.command-palette')) continue;
        if (!menu.contains(event.target)) menu.open = false;
      }
    });
    document.addEventListener("keydown", event => {
      if (event.key !== "Escape" || event.target.closest(".command-palette")) return;
      for (const menu of document.querySelectorAll("[data-page-menu][open]")) {
        const returnFocus = menu.contains(document.activeElement);
        menu.open = false;
        if (returnFocus) {
          event.preventDefault();
          menu.querySelector("summary")?.focus({ preventScroll: true });
        }
      }
    });
    const page = location.pathname.split("/").pop().replace(/\.html$/, "");
    if (!page.startsWith("todo")) setupPageScroll(page);
  }

  function setupNotifications() {
    if (document.getElementById("notif-bell")) return;
    if (document.body.classList.contains("welcome-active")) return;
    if (isWelcomePath(window.location.pathname)) return;

    const root = document.createElement("div");
    root.className = "notif-root";
    root.id = "notif-root";
    root.hidden = true;

    const bell = document.createElement("button");
    bell.type = "button";
    bell.id = "notif-bell";
    bell.className = "notif-bell";
    bell.setAttribute("aria-label", "Notifications");
    bell.setAttribute("aria-expanded", "false");
    bell.setAttribute("aria-haspopup", "true");
    bell.innerHTML =
      '<span class="notif-bell-glyph" aria-hidden="true">N</span><span class="notif-bell-dot" hidden></span>';

    const panel = document.createElement("div");
    panel.className = "notif-panel";
    panel.hidden = true;
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "Notifications");
    panel.innerHTML = `
      <header class="notif-panel-header">
        <h2 class="notif-panel-title">Notifications</h2>
        <button type="button" class="notif-mark-all" id="notif-mark-all">Mark all read</button>
      </header>
      <ul class="notif-list" id="notif-list"></ul>
      <p class="notif-empty" id="notif-empty" hidden>No notifications yet.</p>
    `;

    root.append(bell, panel);
    const pageActions = document.querySelector(".page-action-cluster");
    if (pageActions) {
      pageActions.insertBefore(root, pageActions.querySelector("details"));
      bell.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></svg><span class="notif-bell-dot" hidden></span>';
    } else {
      document.body.appendChild(root);
    }

    const listEl = panel.querySelector("#notif-list");
    const emptyEl = panel.querySelector("#notif-empty");
    const markAllBtn = panel.querySelector("#notif-mark-all");
    const dotEl = bell.querySelector(".notif-bell-dot");

    let items = [];
    let unreadCount = 0;
    let pollTimer = 0;
    let open = false;

    async function apiRequest(path, init) {
      const response = await fetch(path, init);
      const payload = await response.json().catch(function () {
        return {};
      });
      if (!response.ok) throw new Error(payload.error || "Request failed");
      return payload;
    }

    function formatRelative(iso) {
      const t = Date.parse(iso || "");
      if (!Number.isFinite(t)) return "";
      const diff = Date.now() - t;
      const mins = Math.round(diff / 60000);
      if (mins < 1) return "just now";
      if (mins < 60) return mins + "m ago";
      const hours = Math.round(mins / 60);
      if (hours < 24) return hours + "h ago";
      const days = Math.round(hours / 24);
      return days + "d ago";
    }

    function renderList() {
      listEl.innerHTML = "";
      if (!items.length) {
        emptyEl.hidden = false;
        listEl.hidden = true;
        return;
      }
      emptyEl.hidden = true;
      listEl.hidden = false;
      items.forEach(function (item) {
        const li = document.createElement("li");
        li.className = "notif-item" + (item.readAt ? "" : " is-unread");
        li.dataset.id = item.id;
        const href = (item.meta && item.meta.href) || "/todo.html#assigned";
        li.innerHTML =
          '<button type="button" class="notif-item-btn">' +
          '<strong class="notif-item-title"></strong>' +
          '<span class="notif-item-body"></span>' +
          '<span class="notif-item-time"></span>' +
          "</button>";
        li.querySelector(".notif-item-title").textContent = item.title || "Notification";
        li.querySelector(".notif-item-body").textContent = item.body || "";
        li.querySelector(".notif-item-time").textContent = formatRelative(item.createdAt);
        li.querySelector(".notif-item-btn").addEventListener("click", async function () {
          try {
            if (!item.readAt) {
              await apiRequest("/api/me/notifications/" + encodeURIComponent(item.id) + "/read", {
                method: "POST",
              });
              item.readAt = new Date().toISOString();
              unreadCount = Math.max(0, unreadCount - 1);
              updateChrome();
              renderList();
            }
          } catch (_) {
            /* ignore */
          }
          closePanel();
          if (href.indexOf("/") === 0 && href.indexOf("//") !== 0) {
            if (window.location.pathname + window.location.hash === href) {
              window.dispatchEvent(new CustomEvent("daily-space-open-assigned"));
            } else {
              window.location.href = href;
            }
          }
        });
        listEl.appendChild(li);
      });
    }

    function updateChrome() {
      const signedIn = Boolean(currentUserId());
      root.hidden = !signedIn;
      if (!signedIn) {
        closePanel();
        return;
      }
      const hasUnread = unreadCount > 0;
      dotEl.hidden = !hasUnread;
      bell.classList.toggle("has-unread", hasUnread);
      bell.setAttribute(
        "aria-label",
        hasUnread ? "Notifications, " + unreadCount + " unread" : "Notifications"
      );
      document.body.classList.toggle("has-notif-bell", signedIn);
    }

    async function refresh() {
      if (!currentUserId()) {
        items = [];
        unreadCount = 0;
        updateChrome();
        return;
      }
      try {
        const payload = await apiRequest("/api/me/notifications?limit=30");
        items = Array.isArray(payload.notifications) ? payload.notifications : [];
        unreadCount = Number(payload.unreadCount) || 0;
        updateChrome();
        if (open) renderList();
      } catch (_) {
        updateChrome();
      }
    }

    function openPanel() {
      open = true;
      panel.hidden = false;
      bell.setAttribute("aria-expanded", "true");
      renderList();
      refresh();
    }

    root.addEventListener("keydown", function (event) {
      if (event.key !== "Escape" || !open || !root.closest(".editorial-home-menu")) return;
      event.preventDefault();
      event.stopPropagation();
      closePanel();
      bell.focus({ preventScroll: true });
    });

    function closePanel() {
      open = false;
      panel.hidden = true;
      bell.setAttribute("aria-expanded", "false");
    }

    bell.addEventListener("click", function (event) {
      event.stopPropagation();
      for (const menu of document.querySelectorAll("[data-page-menu], #mail-tools")) menu.open = false;
      if (open) closePanel();
      else openPanel();
    });

    markAllBtn.addEventListener("click", async function (event) {
      event.stopPropagation();
      try {
        await apiRequest("/api/me/notifications/read-all", { method: "POST" });
        items = items.map(function (item) {
          return Object.assign({}, item, { readAt: item.readAt || new Date().toISOString() });
        });
        unreadCount = 0;
        updateChrome();
        renderList();
      } catch (_) {
        /* ignore */
      }
    });

    document.addEventListener("click", function (event) {
      if (!open) return;
      if (root.contains(event.target)) return;
      closePanel();
    });

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && open) closePanel();
    });

    window.addEventListener("daily-space-auth-updated", function () {
      refresh();
    });

    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) refresh();
    });

    function startPoll() {
      window.clearInterval(pollTimer);
      pollTimer = window.setInterval(function () {
        if (document.hidden) return;
        refresh();
      }, 30000);
    }

    updateChrome();
    refresh();
    startPoll();
  }

  function ensurePwaShell() {
    const head = document.head;
    if (!head) return;

    function ensureMeta(name, content) {
      let el = head.querySelector('meta[name="' + name + '"]');
      if (!el) {
        el = document.createElement("meta");
        el.setAttribute("name", name);
        head.appendChild(el);
      }
      el.setAttribute("content", content);
    }

    ensureMeta("theme-color", themeSurfaceColor());
    ensureMeta("mobile-web-app-capable", "yes");
    ensureMeta("apple-mobile-web-app-capable", "yes");
    ensureMeta("apple-mobile-web-app-status-bar-style", "black-translucent");
    ensureMeta("apple-mobile-web-app-title", "ghostly");

    const viewport = head.querySelector('meta[name="viewport"]');
    if (viewport) {
      const current = String(viewport.getAttribute("content") || "");
      if (!/viewport-fit\s*=/.test(current)) {
        viewport.setAttribute(
          "content",
          (current ? current.replace(/\s*$/, "") + ", " : "") + "viewport-fit=cover"
        );
      }
    }

    if (!head.querySelector('link[rel="manifest"]')) {
      const manifest = document.createElement("link");
      manifest.rel = "manifest";
      manifest.href = "manifest.json";
      head.appendChild(manifest);
    }

    if (!head.querySelector('link[rel="apple-touch-icon"]')) {
      const icon = document.createElement("link");
      icon.rel = "apple-touch-icon";
      icon.href = "apple-touch-icon.png";
      head.appendChild(icon);
    }
  }

  function registerServiceWorker() {
    if (!("serviceWorker" in navigator)) return;
    const cap = window.Capacitor;
    if (cap && typeof cap.isNativePlatform === "function" && cap.isNativePlatform()) {
      // Native shell already caches via WebView / HTTP; avoid competing SWs.
      return;
    }
    let refreshing = false;
    navigator.serviceWorker.addEventListener("controllerchange", function () {
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    });
    const run = function () {
      navigator.serviceWorker.register("sw.js").catch(function () {
        /* Offline shell is best-effort. */
      });
    };
    if (document.readyState === "complete") run();
    else window.addEventListener("load", run, { once: true });
  }

  function setupNativeShell() {
    const cap = window.Capacitor;
    if (!cap || typeof cap.isNativePlatform !== "function" || !cap.isNativePlatform()) {
      return;
    }

    document.documentElement.classList.add("is-native-shell");
    document.body?.classList.add("is-native-shell");

    if (cap.getPlatform?.() === "ios") {
      import("./native-widget.js").then(() => {
        const widgetReady = window.DailySpaceNativeWidget.session();
        window.DailySpaceNativeWidget?.connect(cap, () => {
          const userId = currentUserId();
          const ready = widgetReady({ userId, snapshotUserId: userSnapshotUserId, status: userSnapshotStatus });
          let todos = [];
          if (ready) {
            try { todos = JSON.parse(localStorage.getItem("todo-app-v2") || "{}").todos || []; } catch (_) {}
          }
          return { ready, todos, locale: window.DailySpaceI18n?.locale?.() };
        });
      }).catch(() => { /* The website and older iOS builds remain usable. */ });
    }

    const plugins = cap.Plugins || {};

    try {
      if (plugins.StatusBar) {
        const isDark = document.documentElement.dataset.theme === DARK;
        // Keep WebView below the status bar so Menu / language are tappable.
        if (typeof plugins.StatusBar.setOverlaysWebView === "function") {
          plugins.StatusBar.setOverlaysWebView({ overlay: false });
        }
        plugins.StatusBar.setStyle({ style: isDark ? "LIGHT" : "DARK" });
        const surfaceColor = themeSurfaceColor();
        if (surfaceColor && typeof plugins.StatusBar.setBackgroundColor === "function") {
          plugins.StatusBar.setBackgroundColor({
            color: surfaceColor,
          });
        }
      }
    } catch (_) {
      /* Status bar is optional polish. */
    }

    try {
      if (plugins.SplashScreen && typeof plugins.SplashScreen.hide === "function") {
        plugins.SplashScreen.hide();
      }
    } catch (_) {
      /* ignore */
    }

    try {
      if (plugins.App && typeof plugins.App.addListener === "function") {
        plugins.App.addListener("backButton", function (event) {
          if (window.DailySpaceMobileTodo?.closeIfOpen()) return;
          if (event && event.canGoBack) {
            window.history.back();
          } else if (plugins.App.exitApp) {
            plugins.App.exitApp();
          }
        });
      }
    } catch (_) {
      /* ignore */
    }
  }

  function setupPrimaryNav() {
    const sidebarInner = document.querySelector(".sidebar-inner");
    if (!sidebarInner || sidebarInner.dataset.navReady === "1") return;

    const headings = Array.from(sidebarInner.querySelectorAll(".sidebar-heading"));
    const pagesHeading = headings.find(function (el) {
      return /^(pages|页面)$/i.test(String(el.textContent || "").trim());
    });
    if (!pagesHeading) return;

    const page = (window.location.pathname.split("/").pop() || "todo.html").toLowerCase();
    const primary = [
      { href: "todo.html#today", label: "Workbench", match: /^(todo|todo-m)\.html$/ },
      { href: "calendar.html", label: "Calendar", match: /^calendar\.html$/ },
      { href: "planner.html", label: "Projects", match: /^planner\.html$/ },
      { href: "mail.html", label: "Mail", match: /^mail\.html$/ },
      { href: "tally.html", label: "Tally book", match: /^tally\.html$/ },
      { href: "tools.html", label: "Toolbox", match: /^tools\.html$/ },
    ];
    const secondary = [
      { href: "notes.html", label: "Notebook", match: /^notes\.html$/ },
      { href: "calendar.html?view=review", label: "Weekly review", match: /^review\.html$/ },      { href: "travel.html", label: "Travel", match: /^travel\.html$/ },
      { href: "planner.html?mode=team", label: "Teamwork", match: /^teamwork\.html$/ },
    ];

    let cursor = pagesHeading.nextElementSibling;
    while (cursor) {
      if (cursor.classList.contains("sidebar-heading") || cursor.classList.contains("sidebar-auth")) {
        break;
      }
      const next = cursor.nextElementSibling;
      if (
        cursor.matches("a.sidebar-page-link") ||
        cursor.matches("details.sidebar-more") ||
        cursor.matches(".sidebar-nav-primary")
      ) {
        cursor.remove();
      }
      cursor = next;
    }

    const frag = document.createDocumentFragment();
    primary.forEach(function (item) {
      const a = document.createElement("a");
      a.href = item.href;
      a.className = "sidebar-page-link";
      a.textContent = item.label;
      if (item.match.test(page)) {
        a.classList.add("is-active");
        a.setAttribute("aria-current", "page");
      }
      frag.appendChild(a);
    });

    const more = document.createElement("details");
    more.className = "sidebar-more";
    // Keep More expanded so Travel / Teamwork stay discoverable.
    more.open = true;
    const summary = document.createElement("summary");
    summary.className = "sidebar-more-summary";
    summary.textContent = "More";
    more.appendChild(summary);
    secondary.forEach(function (item) {
      const a = document.createElement("a");
      a.href = item.href;
      a.className = "sidebar-page-link";
      a.textContent = item.label;
      if (item.match.test(page)) {
        a.classList.add("is-active");
        a.setAttribute("aria-current", "page");
      }
      more.appendChild(a);
    });
    frag.appendChild(more);
    pagesHeading.after(frag);
    sidebarInner.dataset.navReady = "1";
  }

  function setupKeyboardShortcuts() {
    const NAV = {
      t: "todo.html#today",
      c: "calendar.html",
      p: "planner.html",
      m: "mail.html",
      a: "tally.html",
      v: "travel.html",
      w: "planner.html?mode=team",
    };
    let pendingGo = false;
    let pendingTimer = 0;

    function clearPendingGo() {
      pendingGo = false;
      window.clearTimeout(pendingTimer);
      document.body.classList.remove("shortcut-go-armed");
    }

    function armGo() {
      pendingGo = true;
      document.body.classList.add("shortcut-go-armed");
      window.clearTimeout(pendingTimer);
      pendingTimer = window.setTimeout(clearPendingGo, 1400);
    }

    function isTypingTarget(target) {
      if (!target || !(target instanceof Element)) return false;
      const el = target.closest("input, textarea, select, [contenteditable='true'], [contenteditable='']");
      if (!el) return false;
      if (el.tagName === "TEXTAREA" || el.tagName === "SELECT") return true;
      if (el.isContentEditable) return true;
      if (el.tagName === "INPUT") {
        const type = String(el.getAttribute("type") || "text").toLowerCase();
        return (
          [
            "button",
            "submit",
            "checkbox",
            "radio",
            "file",
            "reset",
            "range",
            "color",
            "hidden",
          ].indexOf(type) === -1
        );
      }
      return false;
    }

    function ensureSheet() {
      let sheet = document.getElementById("shortcuts-sheet");
      if (sheet) return sheet;
      sheet = document.createElement("div");
      sheet.id = "shortcuts-sheet";
      sheet.className = "shortcuts-sheet";
      sheet.setAttribute("data-dialog-root", "");
      sheet.hidden = true;
      sheet.innerHTML = `
        <div class="shortcuts-sheet-backdrop" data-shortcuts-close></div>
        <section class="shortcuts-sheet-panel" role="dialog" aria-modal="true" aria-labelledby="shortcuts-title">
          <button type="button" class="shortcuts-sheet-close" data-shortcuts-close data-dialog-close aria-label="Close shortcuts">×</button>
          <p class="shortcuts-sheet-kicker">ghostly</p>
          <h2 class="shortcuts-sheet-title" id="shortcuts-title">Keyboard shortcuts</h2>
          <p class="shortcuts-sheet-copy">Press ? anytime to open this list. Keys are ignored while typing.</p>
          <div class="shortcuts-sheet-grid">
            <div class="shortcuts-group">
              <h3 class="shortcuts-group-title">Go</h3>
              <ul class="shortcuts-list">
                <li><kbd>g</kbd> then <kbd>t</kbd><span>Workbench</span></li>
                <li><kbd>g</kbd> then <kbd>c</kbd><span>Calendar</span></li>
                <li><kbd>g</kbd> then <kbd>p</kbd><span>Planner</span></li>
                <li><kbd>g</kbd> then <kbd>m</kbd><span>Mail</span></li>
                <li><kbd>g</kbd> then <kbd>a</kbd><span>Tally book</span></li>
                <li><kbd>g</kbd> then <kbd>v</kbd><span>Travel</span></li>
                <li><kbd>g</kbd> then <kbd>w</kbd><span>Teamwork</span></li>
              </ul>
            </div>
            <div class="shortcuts-group">
              <h3 class="shortcuts-group-title">Workbench</h3>
              <ul class="shortcuts-list">
                <li><kbd>n</kbd><span>New task</span></li>
                <li><kbd>t</kbd><span>Focus today</span></li>
                <li><kbd>⌘</kbd><kbd>K</kbd><span>Jump palette</span></li>
                <li><kbd>/</kbd><span>Slash commands</span></li>
              </ul>
            </div>
            <div class="shortcuts-group">
              <h3 class="shortcuts-group-title">Anywhere</h3>
              <ul class="shortcuts-list">
                <li><kbd>?</kbd><span>This help</span></li>
                <li><kbd>d</kbd><span>Toggle theme</span></li>
                <li><kbd>Esc</kbd><span>Close panels</span></li>
              </ul>
            </div>
          </div>
        </section>
      `;
      document.body.appendChild(sheet);
      sheet.addEventListener("click", function (event) {
        const closeEl = event.target && event.target.closest("[data-shortcuts-close]");
        if (closeEl) closeSheet();
      });
      return sheet;
    }

    function isOpen() {
      const sheet = document.getElementById("shortcuts-sheet");
      return Boolean(sheet && !sheet.hidden);
    }

    function openSheet() {
      const sheet = ensureSheet();
      sheet.hidden = false;
      clearPendingGo();
      if (window.DailySpaceI18n && typeof window.DailySpaceI18n.apply === "function") {
        try {
          window.DailySpaceI18n.apply(sheet);
        } catch (_) {
          /* optional */
        }
      }
    }

    function closeSheet() {
      const sheet = document.getElementById("shortcuts-sheet");
      if (sheet) sheet.hidden = true;
    }

    function toggleTheme() {
      const nextTheme = document.documentElement.dataset.theme === DARK ? LIGHT : DARK;
      persistTheme(nextTheme);
      applyTheme(nextTheme);
      if (currentUserId()) {
        userSnapshotBaseline = "";
        flushUserSnapshotOnPageHide();
      }
    }

    function go(href) {
      clearPendingGo();
      if (!href) return;
      const here = (window.location.pathname.split("/").pop() || "todo.html").toLowerCase();
      const target = String(href).split("#")[0].toLowerCase();
      if (here === target && String(href).includes("#")) {
        window.location.hash = String(href).split("#")[1] || "";
        return;
      }
      if (here === target) return;
      window.location.href = href;
    }

    document.addEventListener("keydown", function (event) {
      if (document.body.classList.contains("welcome-active")) return;
      if (event.defaultPrevented) return;

      if (event.key === "Escape" && isOpen()) {
        event.preventDefault();
        closeSheet();
        return;
      }

      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTypingTarget(event.target)) {
        if (pendingGo) clearPendingGo();
        return;
      }

      if (event.key === "?" || (event.key === "/" && event.shiftKey)) {
        event.preventDefault();
        if (isOpen()) closeSheet();
        else openSheet();
        return;
      }

      if (isOpen()) return;

      const key = String(event.key || "").toLowerCase();

      if (pendingGo) {
        if (NAV[key]) {
          event.preventDefault();
          go(NAV[key]);
          return;
        }
        clearPendingGo();
        return;
      }

      if (key === "g" && !event.repeat) {
        event.preventDefault();
        armGo();
        return;
      }

      if (key === "d" && !event.repeat) {
        event.preventDefault();
        toggleTheme();
        return;
      }

      if (key === "n" || key === "t") {
        window.dispatchEvent(
          new CustomEvent("daily-space-shortcut", {
            detail: { action: key === "n" ? "new-task" : "focus-today" },
          })
        );
      }
    });

    window.DailySpaceShortcuts = {
      openHelp: openSheet,
      closeHelp: closeSheet,
    };
  }

  function setupGuestSavePrompt() {
    if (window.DayflyWorkspace?.local) return;
    if (isWelcomePath(window.location.pathname)) return;
    const DISMISS_KEY = "daily-space-guest-save-dismissed-v1";

    function signedIn() {
      return Boolean(currentUserId());
    }

    function dismissed() {
      try {
        return sessionStorage.getItem(DISMISS_KEY) === "1";
      } catch (_) {
        return false;
      }
    }

    function hasWork() {
      return Boolean(window.DailySpaceTasks && window.DailySpaceTasks.guestHasWorkspaceData());
    }

    function removeBanner() {
      const existing = document.getElementById("guest-save-banner");
      if (existing) existing.remove();
    }

    /** A row-flex main area would lay the banner out as a narrow side column. */
    function bannerHost() {
      const main = document.querySelector(".main-area");
      if (!main) return document.querySelector(".app") || document.body;
      const style = window.getComputedStyle(main);
      const isRow = style.display.includes("flex") && style.flexDirection.startsWith("row");
      return isRow && main.firstElementChild ? main.firstElementChild : main;
    }

    function renderBanner() {
      // Mail already has a single Google connection prompt for guests.
      if (document.body.classList.contains("mail-page")) {
        removeBanner();
        return;
      }
      removeBanner();
      if (signedIn() || dismissed() || !hasWork()) return;
      const banner = document.createElement("aside");
      banner.id = "guest-save-banner";
      banner.className = "guest-save-banner";
      banner.setAttribute("aria-label", "Save your workspace");
      banner.innerHTML =
        '<div class="guest-save-copy">' +
        '<p class="guest-save-kicker">Guest</p>' +
        '<p class="guest-save-title">Sign in to keep this work</p>' +
        '<p class="guest-save-hint">Saved on this device</p>' +
        "</div>" +
        '<div class="guest-save-actions">' +
        '<button type="button" class="btn btn-primary" data-guest-signin="google">Continue with Google</button>' +
        '<button type="button" class="btn btn-ghost" data-guest-save-later>Later</button>' +
        "</div>";
      const host = bannerHost();
      const pageHeader = host.querySelector("[data-page-header]");
      if (pageHeader) pageHeader.insertAdjacentElement("afterend", banner);
      else host.insertBefore(banner, host.firstChild);
      if (window.DailySpaceI18n && typeof window.DailySpaceI18n.apply === "function") {
        window.DailySpaceI18n.apply();
      }
    }

    document.addEventListener("click", function (event) {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest("[data-guest-save-later]")) {
        try {
          sessionStorage.setItem(DISMISS_KEY, "1");
        } catch (_) {
          /* ignore */
        }
        removeBanner();
        return;
      }
      const button = target.closest("[data-guest-signin]");
      if (!button) return;
      const provider = button.getAttribute("data-guest-signin");
      const auth = window.DailySpaceAuth;
      if (!auth) return;
      if (provider !== "google") return;
      const start = auth.startGoogleSignIn;
      if (typeof start === "function") {
        start().catch(function (error) {
          window.alert(
            error instanceof Error ? error.message : t("Sign-in failed.", "登录失败。")
          );
        });
      }
    });

    window.addEventListener("daily-space-auth-updated", renderBanner);
    window.addEventListener("daily-space-agent-data-updated", renderBanner);
    renderBanner();
  }

  function setupSaveFeedback() {
    const header = document.querySelector('[data-page-header]'); if (!header) return;
    const row = document.createElement('div'); row.className = 'workspace-save-status'; row.dataset.i18nIgnore = '';
    const label = document.createElement('span'); label.setAttribute('role','status'); label.setAttribute('aria-live','polite');
    const retry = document.createElement('button'); retry.type = 'button'; retry.hidden = true; row.append(label,retry); header.after(row);
    const home = document.querySelector('body.conversation-home #conversation-home');
    if (home) home.append(row);
    else if (header.matches('.m-top, .today-hero')) {
      const heading = document.createElement('div'); heading.className = 'today-heading';
      header.before(heading); heading.append(header, row);
    }
    let localSave = false, timer = 0;
    function schedule() { clearTimeout(timer); if (currentUserId() && isBrowserOnline() && !['conflict','auth-required'].includes(userSnapshotStatus)) timer = setTimeout(() => userSnapshotTick().then(render), 1000); }
    function render() {
      const user = currentUserId(); const dirty = user && userSnapshotSignature(collectUserSnapshotPayload()) !== userSnapshotBaseline;
      retry.hidden = true; row.hidden = !user && !localSave && userSnapshotStatus !== 'storage-error'; row.inert = row.hidden;
      // Keep the short device acknowledgement in the phone masthead. Errors,
      // reconnect and other cloud status messages need a full line for actions.
      if (!home && header.matches('.m-top')) {
        const inline = !user && localSave && userSnapshotStatus !== 'storage-error';
        if (inline && row.parentNode !== header) header.querySelector('.page-action-cluster')?.before(row);
        if (!inline && row.parentNode === header) header.parentNode.append(row);
      }
      label.hidden = !user && userSnapshotStatus !== 'storage-error' && Boolean(document.getElementById('guest-save-banner'));
      if (userSnapshotStatus === 'storage-error') { label.textContent=t('Device storage failed · sync paused','本机存储失败 · 同步已暂停');retry.hidden=false;retry.textContent=t('Retry','重试'); }
      else if (!user) label.textContent = t('Saved on this device','已保存到本机');
      else if (userSnapshotStatus === 'conflict') {
        label.textContent = '';
        label.hidden = true;
        retry.hidden = false;
        retry.textContent = t('Review sync differences','查看同步差异');
      }
      else if (!isBrowserOnline() || userSnapshotStatus === 'offline') label.textContent=t('Saved locally · waiting for connection','已保存到本机 · 等待联网');
      else if (userSnapshotStatus === 'auth-required') { label.textContent=t('Saved locally · sign in again to sync','已保存到本机 · 登录已失效，请重新登录');retry.hidden=false;retry.textContent=t('Reconnect','重新登录'); }
      else if (userSnapshotStatus === 'remote-pending') label.textContent=t('Cloud updates waiting · finish editing to sync','云端有更新 · 结束编辑后同步');
      else if (userSnapshotStatus === 'too-large') { label.textContent=t('Saved locally · cloud storage limit reached','已保存到本机 · 超出云端容量限制');retry.hidden=false;retry.textContent=t('Review','查看'); }
      else if (['error','timeout','unavailable'].includes(userSnapshotStatus)) { label.textContent=userSnapshotStatus==='timeout' ? t('Saved locally · sync timed out, retrying','已保存到本机 · 同步超时，将自动重试') : userSnapshotStatus==='unavailable' ? t('Saved locally · cloud sync failed (service unavailable), retrying','已保存到本机 · 同步服务暂不可用，将自动重试') : t('Saved locally · cloud sync failed (connection error), retrying','已保存到本机 · 同步连接失败，将自动重试');retry.hidden=false;retry.textContent=t('Retry','重试'); }
      else if (userSnapshotStatus === 'syncing') label.textContent=t('Saved locally · syncing…','已保存到本机 · 正在同步…');
      else if (dirty) { label.textContent=t('Saved locally · waiting to sync','已保存到本机 · 等待同步'); if(userSnapshotStatus==='ok')schedule(); }
      else label.textContent=t('Synced to cloud','已同步到云端');
      if (home) {
        row.hidden = retry.hidden && !(user && (userSnapshotStatus === 'offline' || !isBrowserOnline()));
        row.inert = row.hidden;
      }
      row.toggleAttribute('data-settled', !dirty && isBrowserOnline() && userSnapshotStatus === 'ok');
    }
    retry.addEventListener('click',()=>{if(['conflict','too-large'].includes(userSnapshotStatus))document.querySelector('.sidebar-auth-entry')?.click();else if(userSnapshotStatus==='storage-error'&&!currentUserId()){stopUserSnapshotSync();render();}else if(userSnapshotStatus==='auth-required')window.DailySpaceAuth.startGoogleSignIn().catch(()=>{label.textContent=t('Could not open sign-in. Please try again.','暂时无法打开登录，请重试。');});else { userSnapshotTick(true).then(render); }});
    window.addEventListener('daily-space-agent-data-updated',event=>{if(event.detail?.source==='cloud-sync')return;localSave=true;render();schedule();});
    window.addEventListener('daily-space-travel-saved',()=>{localSave=true;render();schedule();});
    window.addEventListener('daily-space-user-sync-updated',render);
    window.addEventListener('daily-space-auth-updated',()=>{localSave=false;clearTimeout(timer);render();});
    window.addEventListener('daily-space-locale-changed',render);
    window.addEventListener('offline',render);window.addEventListener('online',()=>{render();schedule();});render();
  }

  function setupSharedUi() {
    ensurePwaShell();
    registerServiceWorker();
    setupThemeToggle();
    setupAutoSidebar();
    setupPrimaryNav();
    setupKeyboardShortcuts();
    setupAuthEntry();
    if (window.DailySpaceTasks && typeof window.DailySpaceTasks.syncLinkedWork === "function") {
      try {
        window.DailySpaceTasks.syncLinkedWork({ silent: true });
      } catch (_) {
        /* Keep chrome even if task linking fails. */
      }
    }
    if (window.DailySpaceLoop) {
      try {
        window.DailySpaceLoop.setupSidebarTodayStrip();
        window.DailySpaceLoop.setupReminderNotifications();
        window.DailySpaceLoop.setupWorkspaceSearch();
      } catch (_) {
        /* Keep shared chrome (greeting, sync) even if Today strip fails. */
      }
    }
    setupUserSnapshotSync();
    setupGreeting();
    setupWelcomeExperience();
    setupPageChrome();
    setupSaveFeedback();
    setupNotifications();
    setupGuestSavePrompt();
    setupNativeShell();
  }

  applyTheme(storedTheme());

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", setupSharedUi);
  } else {
    setupSharedUi();
  }
})();
