(function () {
  'use strict';

  if (window.__chessAutoInjected) return;
  window.__chessAutoInjected = true;

  // ── 1. Tehlikeli feature'ları filtrele ─────────────────────────────────────
  // fp_chrome_extension_list : DOM taraması yapan uzantı tespit sistemi
  // play_be_detection        : bot/engine detection feature
  // play_game_monitor        : retroaktif metrik toplama (14 gün)
  // play_global_connection_test : zorla metrik gönderimi
  const BLOCKED_FEATURES = new Set([
    'fp_chrome_extension_list',
    'play_be_detection',
    'play_game_monitor',
    'play_global_connection_test',
  ]);

  (function patchFeatures() {
    // window.chesscom.features dizisi oluşturulurken concat kullanıldığı için hookla
    const _origConcat = Array.prototype.concat;
    Array.prototype.concat = function (...args) {
      const result = _origConcat.apply(this, args);
      // Sadece string dizisi ise filtrele (diğer concat çağrılarını bozma)
      if (result.every(x => typeof x === 'string')) {
        return result.filter(f => !BLOCKED_FEATURES.has(f));
      }
      return result;
    };

    // featuresConfig'den de temizle — DOM selector listesini engelle
    const _origAssign = Object.assign;
    Object.assign = function (target, ...sources) {
      const result = _origAssign(target, ...sources);
      if (result && typeof result === 'object') {
        for (const key of BLOCKED_FEATURES) {
          if (key in result) delete result[key];
        }
      }
      return result;
    };
  })();

  // ── 2. IndexedDB monitor worker DB'sini gizle ─────────────────────────────
  // monitor-game-worker 'performance_tracking' DB'sini kullanıyor.
  // Bu DB'ye yazılan event'leri silerek retroaktif analizi engelle.
  (function patchIndexedDB() {
    const _origOpen = indexedDB.open.bind(indexedDB);
    indexedDB.open = function (name, version) {
      const req = _origOpen(name, version);
      if (name === 'performance_tracking') {
        // DB açılır ama tüm yazma işlemlerini sessizce görmezden gel
        req.addEventListener('success', function () {
          const db = req.result;
          const _origTransaction = db.transaction.bind(db);
          db.transaction = function (stores, mode) {
            const tx = _origTransaction(stores, mode);
            if (mode === 'readwrite') {
              const _origObjectStore = tx.objectStore.bind(tx);
              tx.objectStore = function (storeName) {
                const store = _origObjectStore(storeName);
                // add/put işlemlerini no-op yap
                const noop = () => {
                  const r = { result: undefined, error: null };
                  setTimeout(() => { if (r.onsuccess) r.onsuccess({ target: r }); }, 0);
                  return r;
                };
                store.add = noop;
                store.put = noop;
                return store;
              };
            }
            return tx;
          };
        });
      }
      return req;
    };
  })();

  // ── 3. client-metrics POST'larını engelle ──────────────────────────────────
  // client-metrics-cf.chess.com/play — metrik gönderim endpoint'i
  const BLOCKED_METRIC_HOSTS = ['client-metrics-cf.chess.com'];

  (function patchFetch() {
    const _origFetch = window.fetch;
    window.fetch = function (input, init) {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      if (BLOCKED_METRIC_HOSTS.some(h => url.includes(h))) {
        // Boş başarılı yanıt döndür — worker hata üretmesin
        return Promise.resolve(new Response(
          JSON.stringify({ acceptedEvents: [], requiredGames: [] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        ));
      }
      return _origFetch.apply(this, arguments);
    };
  })();

  // ── 4. Utility: debug mesajı gönder ───────────────────────────────────────

  // ── MAIN ↔ ISOLATED köprüsü — postMessage ──────────────────────────────────
  // MV3'te world:MAIN ve world:ISOLATED farklı JS ortamı.
  // CustomEvent pencere nesnesi üzerinden geçmez, postMessage geçer.
  const MSG_NS = '__ca';

  function sendToIsolated(type, detail) {
    window.postMessage({ [MSG_NS]: true, type, detail }, '*');
  }

  function dbg(m) {
    sendToIsolated('debug', { msg: m });
  }

  // ── 5. Board orientation ───────────────────────────────────────────────────
  function getBoardOrientation() {
    try {
      const cb = document.querySelector('chess-board, wc-chess-board');
      if (!cb) return null;
      if (cb.classList.contains('flipped') ||
          cb.classList.contains('board-flipped') ||
          cb.getAttribute('flipped') === 'true' ||
          cb.getAttribute('orientation') === 'black') return 'b';
      if (cb.querySelector('.flipped, .board-flipped')) return 'b';
      if (document.querySelector('.board-flipped, [class*="board-flipped"]')) return 'b';
      return 'w';
    } catch (e) { return null; }
  }

  // ── 6. Active color ────────────────────────────────────────────────────────
  function getActiveColorFromClocks() {
    try {
      const running = document.querySelectorAll('.clock-running, .running, [class*="clock-running"]');
      for (const el of running) {
        const combined = (el.className || '') + ' ' + (el.parentElement ? el.parentElement.className : '');
        if (/clock-black|player-black|\bblack\b/i.test(combined) && !/clock-white/i.test(combined)) return 'b';
        if (/clock-white|player-white|\bwhite\b/i.test(combined) && !/clock-black/i.test(combined)) return 'w';
      }
      if (document.querySelector('.clock-white.clock-running, .clock-white.running')) return 'w';
      if (document.querySelector('.clock-black.clock-running, .clock-black.running')) return 'b';
    } catch (e) {}
    return null;
  }

  function getActiveColorFromMoveList() {
    try {
      const moves = document.querySelectorAll(
        '.move-list .node-highlight-content, .move-list-item, .move-node, [data-ply], .vertical-move-list .node'
      );
      if (!moves.length) return null;
      const last = moves[moves.length - 1];
      const plyAttr = last.getAttribute('data-ply');
      if (plyAttr) {
        const ply = parseInt(plyAttr, 10);
        if (!isNaN(ply)) return ply % 2 === 0 ? 'w' : 'b';
      }
      const moveNum = document.querySelectorAll('.move-list .move, .move-text-component').length;
      if (moveNum > 0) return moveNum % 2 === 0 ? 'b' : 'w';
    } catch (e) {}
    return null;
  }

  function isGameLive() {
    if (getActiveColorFromClocks()) return true;
    const moves = document.querySelectorAll(
      '.move-list .node-highlight-content, .move-list-item, .move-node, [data-ply], .vertical-move-list .node, .move-text-component'
    );
    if (moves.length > 0) return true;
    const resignSelectors = [
      '[data-cy="resign-button"]', '.resign-button', '[class*="resign-button"]',
      'button[aria-label*="Resign"]', '[data-cy="draw-button"]', '.draw-button'
    ];
    return resignSelectors.some(s => document.querySelector(s));
  }

  function resolveActiveColor(fenFromBoard) {
    return getActiveColorFromClocks() ||
           getActiveColorFromMoveList() ||
           (fenFromBoard && fenFromBoard.includes(' b ') ? 'b' : null) ||
           'w';
  }

  // ── 7. FEN okuma ───────────────────────────────────────────────────────────
  function fromWebComponent() {
    try {
      const cb = document.querySelector('chess-board, wc-chess-board');
      if (!cb) return null;
      if (cb.fen && typeof cb.fen === 'string' && cb.fen.includes('/')) {
        const m = cb.fen.match(/((?:[rnbqkpRNBQKP1-8]{1,8}\/){7}[rnbqkpRNBQKP1-8]{1,8})\s+([wb])/);
        if (m) return m[1] + ' ' + m[2] + ' KQkq - 0 1';
        return cb.fen;
      }
      const c = cb.component || cb.__vue_component__ || cb.game;
      if (c) {
        if (typeof c.fen === 'string' && c.fen.includes('/')) return c.fen;
        if (typeof c.getFEN === 'function') { const f = c.getFEN(); if (f && f.includes('/')) return f; }
        if (c.position && typeof c.position === 'string' && c.position.includes('/')) return c.position;
        if (c.model && c.model.fen) return c.model.fen;
        if (c.boardState && c.boardState.fen) return c.boardState.fen;
        if (c.state && c.state.fen) return c.state.fen;
        if (c._data && c._data.fen) return c._data.fen;
        if (c.setup && c.setup.fen) return c.setup.fen;
      }
      const root = cb.shadowRoot || cb;
      const pieces = root.querySelectorAll('.piece, [data-square], [class*="piece-"]');
      if (pieces.length > 0) {
        const board = {};
        for (const p of pieces) {
          let sq = p.getAttribute('data-square');
          if (!sq) {
            for (const cls of p.classList) {
              const sm = cls.match(/^square-(\d{2})$/);
              if (sm) { sq = sm[1]; break; }
            }
          }
          if (!sq) continue;
          let algSq = sq;
          if (/^\d{2}$/.test(sq)) {
            const file = parseInt(sq[0], 10);
            const rank = parseInt(sq[1], 10);
            if (file >= 1 && file <= 8 && rank >= 1 && rank <= 8)
              algSq = 'abcdefgh'[file - 1] + rank;
          }
          let piece = null;
          for (const cls of p.classList) {
            if (cls.length === 2 && (cls.startsWith('w') || cls.startsWith('b'))) { piece = cls; break; }
          }
          if (!piece) {
            const img = p.querySelector('img');
            if (img) { const im = img.src.match(/\/([wb][kqrnbp])\.(png|webp|svg)/i); if (im) piece = im[1]; }
          }
          if (!piece) piece = p.getAttribute('data-piece');
          if (piece && algSq) board[algSq] = piece;
        }
        if (Object.keys(board).length >= 2) return boardToFEN(board);
      }
    } catch (e) { dbg('M1:' + e.message); }
    return null;
  }

  function boardToFEN(board) {
    const map = { 'wk':'K','wq':'Q','wr':'R','wb':'B','wn':'N','wp':'P','bk':'k','bq':'q','br':'r','bb':'b','bn':'n','bp':'p' };
    let fen = '';
    for (let r = 8; r >= 1; r--) {
      let e = 0;
      for (let c = 0; c < 8; c++) {
        const sq = 'abcdefgh'[c] + r;
        const p = board[sq];
        if (p) { if (e > 0) { fen += e; e = 0; } fen += map[p] || p; } else { e++; }
      }
      if (e > 0) fen += e;
      if (r > 1) fen += '/';
    }
    let activeColor = 'w';
    try {
      const turnEl = document.querySelector('.round-active, .turn-active, [class*="turn-active"], .is-turn, [class*="is-turn"]');
      if (turnEl) {
        const cn = turnEl.className + ' ' + (turnEl.id || '');
        if (/black|\bb\b/i.test(cn)) activeColor = 'b';
      } else { activeColor = resolveActiveColor(null); }
    } catch (err) { activeColor = resolveActiveColor(null); }
    return fen + ' ' + activeColor + ' KQkq - 0 1';
  }

  function fromGameObj() {
    try {
      const app = document.querySelector('#board-layout-main');
      if (app && app.__vue_app__) {
        const ctx = app.__vue_app__._context;
        if (ctx && ctx.config && ctx.config.globalProperties) {
          const m = JSON.stringify(ctx.config.globalProperties)
            .match(/((?:[rnbqkpRNBQKP1-8]{1,8}\/){7}[rnbqkpRNBQKP1-8]{1,8})\s+([wb])/);
          if (m) return m[1] + ' ' + m[2] + ' KQkq - 0 1';
        }
        const states = app.__vue_app__._context.provides;
        if (states) {
          const m = JSON.stringify(states)
            .match(/((?:[rnbqkpRNBQKP1-8]{1,8}\/){7}[rnbqkpRNBQKP1-8]{1,8})\s+([wb])/);
          if (m) return m[1] + ' ' + m[2] + ' KQkq - 0 1';
        }
      }
    } catch (e) {}
    return null;
  }

  function fromAttributes() {
    try {
      for (const el of document.querySelectorAll('[fen],[data-fen],[board-fen],[data-board-state]')) {
        for (const a of ['fen', 'data-fen', 'board-fen', 'position', 'current-fen', 'data-position']) {
          const v = el.getAttribute(a);
          if (v && v.includes('/')) {
            const m = v.match(/((?:[rnbqkpRNBQKP1-8]{1,8}\/){7}[rnbqkpRNBQKP1-8]{1,8})\s+([wb])/);
            if (m) return m[1] + ' ' + m[2] + ' KQkq - 0 1';
          }
        }
        const json = el.getAttribute('data-board-state');
        if (json) { try { const d = JSON.parse(json); if (d.fen) return d.fen; } catch (e2) {} }
      }
    } catch (e) {}
    return null;
  }

  function fromTextContent() {
    try {
      const main = document.getElementById('board-layout-main') ||
                   document.querySelector('.board') ||
                   document.querySelector('[class*="board"]');
      if (main) {
        const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT, null, false);
        let node;
        while ((node = walker.nextNode())) {
          const m = node.textContent.match(/((?:[rnbqkpRNBQKP1-8]{1,8}\/){7}[rnbqkpRNBQKP1-8]{1,8})\s+([wb])/);
          if (m) return m[1] + ' ' + m[2] + ' KQkq - 0 1';
        }
      }
    } catch (e) {}
    return null;
  }

  function fromWindow() {
    try {
      for (const key of ['__NUXT__', '__INITIAL_STATE__']) {
        const d = window[key];
        if (d) {
          const m = JSON.stringify(d)
            .match(/((?:[rnbqkpRNBQKP1-8]{1,8}\/){7}[rnbqkpRNBQKP1-8]{1,8})\s+([wb])/);
          if (m) return m[1] + ' ' + m[2] + ' KQkq - 0 1';
        }
      }
    } catch (e) {}
    return null;
  }

  function findFEN() {
    return fromWebComponent() || fromGameObj() || fromAttributes() || fromTextContent() || fromWindow();
  }

  // ── 8. State gönder ────────────────────────────────────────────────────────
  function sendFEN(fen, force) {
    if (!fen || !fen.includes('/')) return;
    sendToIsolated('state', {
      fen,
      orientation: getBoardOrientation(),
      force: !!force,
      gameLive: isGameLive()
    });
  }

  let lastFEN = null;
  let lastOrientation = null;
  let noFENCount = 0;
  let sentOrientationForce = false;

  function poll(forceStateSend) {
    const fen = findFEN();
    const orientation = getBoardOrientation();
    if (!fen) {
      noFENCount++;
      if (noFENCount === 5) dbg('Tahta henüz yok — oyun sayfasında olun');
      return;
    }
    noFENCount = 0;
    if (fen !== lastFEN) {
      lastFEN = fen;
      lastOrientation = orientation;
      sentOrientationForce = false;
      dbg('FEN: ' + fen.substring(0, 24) + '... renk:' + (orientation || '?'));
      sendFEN(fen, false);
      return;
    }
    if (forceStateSend) { sendFEN(fen, true); return; }
    if (orientation && orientation !== lastOrientation && !sentOrientationForce) {
      lastOrientation = orientation;
      sentOrientationForce = true;
      dbg('Tahta yönü: ' + orientation);
      sendFEN(fen, true);
    }
  }

  // ── 9. Polling — aralıkları hafif rastgele yap ─────────────────────────────
  // Sabit 350ms periyot makine izlenimi verir; ±50ms jitter ekle
  function schedulePoll() {
    const jitter = Math.random() * 100 - 50; // -50..+50ms
    setTimeout(() => { poll(false); schedulePoll(); }, 350 + jitter);
  }
  schedulePoll();
  [50, 150, 300, 600, 1000, 1500, 2500, 4000, 6000, 10000]
    .forEach(ms => setTimeout(poll, ms + Math.random() * 50));

  window.addEventListener('message', function (e) {
    if (!e.data || !e.data[MSG_NS]) return;
    if (e.data.type === 'requestState') poll(true);
  });

  // ── 10. Hamle oynatma API ──────────────────────────────────────────────────
  function tryMoveOnObject(obj, from, to, promo, seen, depth) {
    if (!obj || depth > 7 || typeof obj !== 'object' || seen.has(obj)) return false;
    seen.add(obj);
    const move = { from, to };
    if (promo) move.promotion = promo;
    const fns = ['move', 'makeMove', 'playMove', 'tryMove', 'onUserMove', 'submitMove', 'handleUserMove', 'userMove'];
    for (const fn of fns) {
      if (typeof obj[fn] !== 'function') continue;
      try {
        const r = obj[fn].call(obj, move);
        if (r !== false && r !== null) return true;
      } catch (e1) {
        try { obj[fn].call(obj, from, to, promo || 'q'); return true; } catch (e2) {
          try { obj[fn].call(obj, from + to); return true; } catch (e3) {}
        }
      }
    }
    for (const key of Object.keys(obj)) {
      if (key === 'parent' || key === 'el' || key === 'vnode') continue;
      try {
        const child = obj[key];
        if (child && typeof child === 'object' && tryMoveOnObject(child, from, to, promo, seen, depth + 1)) return true;
      } catch (e4) {}
    }
    return false;
  }

  function playMoveInPage(from, to, promo) {
    const cb = document.getElementById('board-play-computer') ||
               document.querySelector('wc-chess-board, chess-board');
    if (!cb) return false;
    const seen = new WeakSet();
    const roots = [
      cb, cb.game, cb.component, cb.board, cb.chessboard,
      cb.__vueParentComponent && cb.__vueParentComponent.ctx,
      cb.__vueParentComponent && cb.__vueParentComponent.setupState,
      cb.__vueParentComponent && cb.__vueParentComponent.exposed,
      cb._instance && cb._instance.ctx,
      cb._instance && cb._instance.setupState,
      cb._instance && cb._instance.exposed
    ];
    for (const r of roots) {
      if (tryMoveOnObject(r, from, to, promo, seen, 0)) return true;
    }
    const proto = Object.getPrototypeOf(cb);
    if (proto) {
      for (const name of Object.getOwnPropertyNames(proto)) {
        if (typeof cb[name] === 'function' && /move|play|drop/i.test(name)) {
          try { cb[name]({ from, to, promotion: promo }); return true; } catch (e5) {}
        }
      }
    }
    return false;
  }

  window.addEventListener('message', function (e) {
    if (!e.data || !e.data[MSG_NS] || e.data.type !== 'playMove') return;
    const d = e.data.detail || {};
    const ok = playMoveInPage(d.from, d.to, d.promo);
    sendToIsolated('playMoveResult', { ok, method: ok ? 'api' : 'none' });
  });

  dbg('Inject aktif (v2)');
})();
