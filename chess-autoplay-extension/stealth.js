(function (global) {
  'use strict';

  const NS_STORE = '_cfx0';
  const INJECT_STORE = '_cfx1';
  const ENGINE_LOCK = '_cfx2';
  const EXT_SLOT = '_cfx3';

  function rand(n) {
    const c = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let s = '';
    for (let i = 0; i < n; i++) s += c[(Math.random() * c.length) | 0];
    return s;
  }

  function store() {
    try { return global.sessionStorage; } catch (e) { return null; }
  }

  function read(key) {
    const s = store();
    return s ? s.getItem(key) : null;
  }

  function write(key, val) {
    const s = store();
    if (s) s.setItem(key, val);
  }

  function namespace() {
    let ns = read(NS_STORE);
    if (!ns) {
      ns = rand(10);
      write(NS_STORE, ns);
    }
    return ns;
  }

  const ns = namespace();
  const ev = (tag) => 'cfx.' + ns + '.' + tag;

  const Stealth = {
    ns: ns,

    events: {
      state: ev('st'),
      debug: ev('db'),
      reqState: ev('rs'),
      playMove: ev('pm'),
      playMoveResult: ev('pr')
    },

    prefix: function (themeKey) {
      return themeKey === 'poc' ? 'poc' : 'auto';
    },

    panelId: function (themeKey) {
      return 'cfx-' + ns + '-' + (themeKey === 'poc' ? 'p' : 'a');
    },

    uiClass: function (name) {
      return 'cfx-' + ns + '-' + name;
    },

    overlayClass: function (kind) {
      return 'cfx-' + ns + '-ov-' + kind;
    },

    storageKey: function (key) {
      return 'cfx.' + ns + '.' + key;
    },

    migrateStorage: function (legacyKey, newKey) {
      try {
        const lk = legacyKey;
        const nk = Stealth.storageKey(newKey);
        const cur = localStorage.getItem(nk);
        if (cur !== null) return cur;
        const old = localStorage.getItem(lk);
        if (old !== null) {
          localStorage.setItem(nk, old);
          localStorage.removeItem(lk);
          return old;
        }
      } catch (e) {}
      return null;
    },

    markInjected: function (slot) {
      const key = INJECT_STORE + '.' + slot;
      try {
        Object.defineProperty(global, key, {
          value: 1,
          enumerable: false,
          configurable: true,
          writable: false
        });
      } catch (e) {
        global[key] = 1;
      }
    },

    isInjected: function (slot) {
      const key = INJECT_STORE + '.' + slot;
      return !!global[key];
    },

    claimExtensionSlot: function (id) {
      const cur = read(EXT_SLOT);
      if (!cur) {
        write(EXT_SLOT, id);
        return true;
      }
      if (cur === id) return true;
      if (id === 'auto' && cur === 'poc') {
        write(EXT_SLOT, 'auto');
        return true;
      }
      return false;
    },

    isPrimaryExtension: function (id) {
      return read(EXT_SLOT) === id || Stealth.claimExtensionSlot(id);
    },

    claimEngineLock: function (owner) {
      const now = Date.now();
      const cur = read(ENGINE_LOCK);
      const ts = parseInt(read(ENGINE_LOCK + '.ts') || '0', 10);
      if (cur && ts && (now - ts) > 45000) {
        write(ENGINE_LOCK, '');
        write(ENGINE_LOCK + '.ts', '');
      }
      const active = read(ENGINE_LOCK);
      if (!active) {
        write(ENGINE_LOCK, owner);
        write(ENGINE_LOCK + '.ts', String(now));
        return true;
      }
      if (active === owner) {
        write(ENGINE_LOCK + '.ts', String(now));
        return true;
      }
      if (owner === 'auto' && active === 'poc') {
        write(ENGINE_LOCK, owner);
        write(ENGINE_LOCK + '.ts', String(now));
        return true;
      }
      return false;
    },

    forceEngineLock: function (owner) {
      write(ENGINE_LOCK, owner);
      write(ENGINE_LOCK + '.ts', String(Date.now()));
    },

    releaseEngineLock: function (owner) {
      if (read(ENGINE_LOCK) === owner) {
        write(ENGINE_LOCK, '');
        write(ENGINE_LOCK + '.ts', '');
      }
    },

    hasEngineLock: function (owner) {
      return read(ENGINE_LOCK) === owner;
    },

    injectPageScript: function (getUrl, onError) {
      return new Promise(function (resolve) {
        const s = document.createElement('script');
        s.src = getUrl();
        s.onload = function () {
          s.remove();
          resolve(true);
        };
        s.onerror = function (e) {
          if (onError) onError(e);
          resolve(false);
        };
        (document.head || document.documentElement).appendChild(s);
      });
    },

    dispatch: function (name, detail) {
      global.document.dispatchEvent(new CustomEvent(name, { detail: detail || {}, bubbles: true }));
    },

    on: function (name, fn) {
      global.document.addEventListener(name, fn);
    },

    scanLeaks: function () {
      const leaks = [];
      try {
        for (const k in global) {
          if (/chess|__chess|chessAuto|chessPoC/i.test(k)) leaks.push('global:' + k);
        }
        if (document.getElementById('chess-auto-panel')) leaks.push('dom:chess-auto-panel');
        if (document.getElementById('chess-poc-panel')) leaks.push('dom:chess-poc-panel');
        document.querySelectorAll('script[src*="chrome-extension"]').forEach(function (el) {
          leaks.push('script:' + el.src);
        });
      } catch (e) {}
      return leaks;
    }
  };

  try {
    sessionStorage.removeItem(INJECT_STORE + '.page');
    sessionStorage.removeItem(INJECT_STORE + '.content-auto');
    sessionStorage.removeItem(INJECT_STORE + '.content-poc');
    if (sessionStorage.getItem(EXT_SLOT) === 'poc') {
      sessionStorage.removeItem(EXT_SLOT);
    }
    if (sessionStorage.getItem(ENGINE_LOCK) === 'poc') {
      sessionStorage.removeItem(ENGINE_LOCK);
      sessionStorage.removeItem(ENGINE_LOCK + '.ts');
    }
  } catch (e) {}

  global.ChessStealth = Stealth;
})(typeof window !== 'undefined' ? window : self);
