// Install before page controllers capture storage or start network requests.
// A device tab edits its own keys even while a cloud tab is open in the same browser.
(() => {
  const disk = window.localStorage, tab = window.sessionStorage;
  const prefix = 'dayfly-device-store-v1:', modeKey = 'dayfly-workspace-mode-v1';
  const initialized = 'dayfly-device-initialized-v1', authKey = 'daily-space-auth-v1';
  const welcome = /\/(?:index\.html)?$/.test(location.pathname);
  const local = !welcome && (tab.getItem(modeKey) === 'device' ||
    (disk.getItem(initialized) && !disk.getItem(authKey)));
  function account() {
    try { return String(JSON.parse(disk.getItem(authKey) || 'null')?.email || '').trim().toLowerCase(); }
    catch (_) { return ''; }
  }
  function initialize(keys) {
    if (disk.getItem(initialized)) return;
    function readObject(key, valid) {
      const raw = disk.getItem(key);
      if (raw === null) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !valid(parsed)) {
        throw Error('Cannot safely identify legacy workspace');
      }
      return parsed;
    }
    const marker = readObject('daily-space-workspace-owner-v1', item => typeof item.owner === 'string');
    const owner = marker?.owner ?? disk.getItem('daily-space-last-user-v1') ?? account();
    const payload = item => item && typeof item === 'object' && !Array.isArray(item) &&
      Object.values(item).every(value => typeof value === 'string');
    const recovery = readObject('daily-space-snapshot-recovery-v1', item =>
      typeof item.ownerBefore === 'string' && payload(item.payloadBefore));
    const guest = recovery && !recovery.ownerBefore ? recovery.payloadBefore :
      (owner || recovery ? readObject('daily-space-user-cache-v1:__guest__', payload) || {} : null);
    const changes = new Map();
    for (const key of [...keys, 'todo-list-v1']) {
      const value = guest ? guest[key] : disk.getItem(key);
      changes.set(prefix + key, typeof value === 'string' ? value : null);
    }
    for (const key of ['daily-space-language-v1', 'todo-theme']) {
      const value = disk.getItem(key);
      if (value && !disk.getItem(prefix + key)) changes.set(prefix + key, value);
    }
    changes.set(initialized, '1');
    const written = [];
    try {
      for (const [key, value] of changes) {
        const previous = disk.getItem(key);
        if (previous === value) continue;
        if (value === null) disk.removeItem(key); else disk.setItem(key, value);
        written.push([key, previous]);
        if (disk.getItem(key) !== value) throw Error('Storage did not retain the workspace');
      }
    } catch (error) {
      for (const [key] of written) disk.removeItem(key);
      for (const [key, previous] of written) if (previous !== null) disk.setItem(key, previous);
      throw error;
    }
  }
  let departing = false;
  window.DayflyWorkspace = {
    get departing() { return departing; },
    local: Boolean(local), account, initialize,
    get separated() { return Boolean(disk.getItem(initialized)); },
    deviceValue(key) { return disk.getItem(prefix + key); },
    switchTo(mode, keys) {
      initialize(keys);
      tab.setItem(modeKey, mode);
      departing = true;
      if (mode === 'cloud' && !account()) location.assign('index.html');
      else location.reload();
    }
  };
  if (!local) {
    const fetchCloud = window.fetch.bind(window);
    let pageAccount = account();
    // Some pages hydrate the next owner in place. Rebind only after its data
    // and rendered page have both switched to that same authenticated owner.
    window.addEventListener('daily-space-user-sync-updated', event => {
      const owner = account();
      if (owner && event.detail?.workspaceReady && event.detail.workspaceOwner === owner) pageAccount = owner;
    });
    window.fetch = (input, options = {}) => {
      const url = new URL(input instanceof Request ? input.url : input, location.href);
      const method = String(options.method || input.method || 'GET').toUpperCase();
      if (url.origin !== location.origin || !url.pathname.startsWith('/api/') ||
          (options.credentials ?? input.credentials) === 'omit' || ['GET','HEAD','OPTIONS'].includes(method)) {
        return fetchCloud(input, options);
      }
      const owner = account();
      if (pageAccount && owner !== pageAccount) {
        return Promise.resolve(Response.json({error:'Account changed. Reopen the workspace.'}, {status:409}));
      }
      if (!owner) return fetchCloud(input, options);
      const headers = new Headers(options.headers ?? input.headers);
      if (!headers.has('X-Dayfly-Workspace-Owner')) headers.set('X-Dayfly-Workspace-Owner', owner);
      return fetchCloud(input, {...options, headers});
    };
    // Once enrolled, signing out returns to the authoritative device namespace.
    function restoreDevice() {
      if (!welcome && disk.getItem(initialized) && !disk.getItem(authKey)) location.reload();
    }
    window.addEventListener('daily-space-auth-updated', restoreDevice);
    window.addEventListener('storage', event => {
      if (event.key === initialized || event.key === authKey || event.key === null) restoreDevice();
    });
    window.addEventListener('pageshow', event => {
      if (event.persisted && !welcome && tab.getItem(modeKey) === 'device') location.reload();
      else if (event.persisted) restoreDevice();
    });
    return;
  }

  function scoped(storage) {
    const keys = () => Object.keys(storage).filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length));
    return new Proxy({
      get length() { return keys().length; },
      key: i => keys()[i] ?? null,
      getItem: k => storage.getItem(prefix + k),
      setItem: (k, v) => storage.setItem(prefix + k, v),
      removeItem: k => storage.removeItem(prefix + k),
      clear: () => keys().forEach(k => storage.removeItem(prefix + k))
    }, {
      get: (api, key) => typeof key !== 'string' || key in api ? api[key] : storage.getItem(prefix + key) ?? undefined,
      set: (_, key, value) => { storage.setItem(prefix + key, value); return true; },
      has: (api, key) => key in api || (typeof key === 'string' && storage.getItem(prefix + key) !== null),
      deleteProperty: (_, key) => { storage.removeItem(prefix + key); return true; },
      ownKeys: keys,
      getOwnPropertyDescriptor: (_, k) => storage.getItem(prefix + k) === null ? undefined :
        { enumerable: true, configurable: true, value: storage.getItem(prefix + k) }
    });
  }
  Object.defineProperty(window, 'localStorage', {value: scoped(disk)});
  Object.defineProperty(window, 'sessionStorage', {value: scoped(tab)});
  window.addEventListener('storage', event => {
    if (!event.isTrusted) return;
    event.stopImmediatePropagation();
    if ((event.key === authKey || event.key === null)) window.dispatchEvent(new Event('dayfly-device-account-changed'));
    if (event.key === null || event.key.startsWith(prefix)) window.dispatchEvent(new StorageEvent('storage', {
      key: event.key?.slice(prefix.length) ?? null, oldValue: event.oldValue, newValue: event.newValue, url: event.url
    }));
  }, true);
  // Keep blanket API isolation. Only a user-enabled composer may send a
  // single message and date, with neither session cookies nor page path.
  const fetchAsset = window.fetch.bind(window);
  let enabled = false;
  window.DayflyWorkspace.deviceAgent = Object.freeze({
    get enabled() { return enabled; },
    toggle(prompt) {
      enabled = !enabled && !departing && window.confirm(prompt);
      return enabled;
    },
    request(message, today, signal) {
      if (!enabled || departing || typeof message !== 'string' || typeof today !== 'string') {
        throw Error('Device AI is disabled');
      }
      return fetchAsset('/api/agent/device', {
        method:'POST', mode:'same-origin', credentials:'omit', redirect:'error', referrerPolicy:'strict-origin',
        cache:'no-store', signal, headers:{'Content-Type':'application/json'}, body:JSON.stringify({message,today})
      });
    }
  });
  window.addEventListener('dayfly-device-account-changed', () => { enabled = false; });
  window.addEventListener('pagehide', () => { enabled = false; });
  window.fetch = (input, options) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (url.origin !== location.origin || url.pathname.startsWith('/api/')) {
      return Promise.resolve(Response.json({error: 'Open the cloud workspace to use this feature.'}, {status: 403}));
    }
    return fetchAsset(input, {...options, credentials: 'omit'});
  };
  window.addEventListener('pageshow', event => {
    if (event.persisted && tab.getItem(modeKey) === 'cloud' && account()) location.reload();
  });
})();
