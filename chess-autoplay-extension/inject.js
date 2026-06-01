(function () {
  'use strict';

  if (window.__chessAutoInjected) return;
  window.__chessAutoInjected = true;

  function dbg(m) {
    window.dispatchEvent(new CustomEvent('__chessAutoDebug', { detail: { msg: m } }));
  }

  function getBoardOrientation() {
    try {
      const cb = document.querySelector('chess-board, wc-chess-board');
      if (!cb) return null;
      if (cb.classList.contains('flipped') ||
          cb.classList.contains('board-flipped') ||
          cb.getAttribute('flipped') === 'true' ||
          cb.getAttribute('orientation') === 'black') {
        return 'b';
      }
      const flippedChild = cb.querySelector('.flipped, .board-flipped');
      if (flippedChild) return 'b';
      if (document.querySelector('.board-flipped, [class*="board-flipped"]')) return 'b';
      return 'w';
    } catch (e) {
      return null;
    }
  }

  function getActiveColorFromClocks() {
    try {
      const running = document.querySelectorAll('.clock-running, .running, [class*="clock-running"]');
      for (const el of running) {
        const cls = el.className || '';
        const parentCls = el.parentElement ? el.parentElement.className : '';
        const combined = cls + ' ' + parentCls;
        if (/clock-black|player-black|\bblack\b/i.test(combined) && !/clock-white/i.test(combined)) return 'b';
        if (/clock-white|player-white|\bwhite\b/i.test(combined) && !/clock-black/i.test(combined)) return 'w';
      }
      const whiteActive = document.querySelector('.clock-white.clock-running, .clock-white.running, .player-clock-white.running');
      if (whiteActive) return 'w';
      const blackActive = document.querySelector('.clock-black.clock-running, .clock-black.running, .player-clock-black.running');
      if (blackActive) return 'b';
    } catch (e) {}
    return null;
  }

  function getActiveColorFromMoveList() {
    try {
      const moves = document.querySelectorAll(
        '.move-list .node-highlight-content, .move-list-item, .move-node, [data-ply], .vertical-move-list .node'
      );
      if (moves.length === 0) return null;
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

  function hasMoveListActivity() {
    try {
      const moveNodes = document.querySelectorAll(
        '.move-list .node-highlight-content, .move-list-item, .move-node, [data-ply], .vertical-move-list .node, .move-text-component'
      );
      if (moveNodes.length > 0) return true;
    } catch (e) {}
    return false;
  }

  function hasLiveGameControls() {
    try {
      const selectors = [
        '[data-cy="resign-button"]',
        '.resign-button',
        '[class*="resign-button"]',
        'button[aria-label*="Resign"]',
        'button[title*="Resign"]',
        '[data-cy="draw-button"]',
        '.draw-button'
      ];
      for (let i = 0; i < selectors.length; i++) {
        if (document.querySelector(selectors[i])) return true;
      }
    } catch (e) {}
    return false;
  }

  function isGameLive() {
    if (getActiveColorFromClocks()) return true;
    if (hasMoveListActivity()) return true;
    if (hasLiveGameControls()) return true;
    return false;
  }

  function resolveActiveColor(fenFromBoard) {
    return getActiveColorFromClocks() ||
           getActiveColorFromMoveList() ||
           (fenFromBoard && fenFromBoard.includes(' b ') ? 'b' : null) ||
           'w';
  }

  function sendFEN(fen, force) {
    if (!fen || !fen.includes('/')) return;
    const orientation = getBoardOrientation();
    const gameLive = isGameLive();
    window.dispatchEvent(new CustomEvent('__chessAutoState', {
      detail: { fen, orientation, force: !!force, gameLive: gameLive }
    }));
  }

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
        if (typeof c.getFEN === 'function') {
          const f = c.getFEN();
          if (f && f.includes('/')) return f;
        }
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
              if (sm) {
                sq = sm[1];
                break;
              }
            }
          }
          if (!sq) continue;

          let algSq = sq;
          if (/^\d{2}$/.test(sq)) {
            const file = parseInt(sq[0], 10);
            const rank = parseInt(sq[1], 10);
            if (file >= 1 && file <= 8 && rank >= 1 && rank <= 8) {
              algSq = 'abcdefgh'[file - 1] + rank;
            }
          }

          let piece = null;
          for (const cls of p.classList) {
            if (cls.length === 2 && (cls.startsWith('w') || cls.startsWith('b'))) {
              piece = cls;
              break;
            }
          }
          if (!piece) {
            const img = p.querySelector('img');
            if (img) {
              const im = img.src.match(/\/([wb][kqrnbp])\.(png|webp|svg)/i);
              if (im) piece = im[1];
            }
          }
          if (!piece) piece = p.getAttribute('data-piece');

          if (piece && algSq) board[algSq] = piece;
        }
        if (Object.keys(board).length >= 2) return boardToFEN(board);
      }
    } catch (e) {
      dbg('M1:' + e.message);
    }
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
        if (p) {
          if (e > 0) { fen += e; e = 0; }
          fen += map[p] || p;
        } else {
          e++;
        }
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
      } else {
        activeColor = resolveActiveColor(null);
      }
    } catch (err) {
      activeColor = resolveActiveColor(null);
    }

    return fen + ' ' + activeColor + ' KQkq - 0 1';
  }

  function fromGameObj() {
    try {
      const app = document.querySelector('#board-layout-main');
      if (app && app.__vue_app__) {
        const ctx = app.__vue_app__._context;
        if (ctx && ctx.config && ctx.config.globalProperties) {
          const str = JSON.stringify(ctx.config.globalProperties);
          const m = str.match(/((?:[rnbqkpRNBQKP1-8]{1,8}\/){7}[rnbqkpRNBQKP1-8]{1,8})\s+([wb])/);
          if (m) return m[1] + ' ' + m[2] + ' KQkq - 0 1';
        }
        const states = app.__vue_app__._context.provides;
        if (states) {
          const str = JSON.stringify(states);
          const m = str.match(/((?:[rnbqkpRNBQKP1-8]{1,8}\/){7}[rnbqkpRNBQKP1-8]{1,8})\s+([wb])/);
          if (m) return m[1] + ' ' + m[2] + ' KQkq - 0 1';
        }
      }
    } catch (e) {}
    return null;
  }

  function fromAttributes() {
    try {
      const attrs = ['fen', 'data-fen', 'board-fen', 'position', 'current-fen', 'data-position'];
      for (const el of document.querySelectorAll('[fen],[data-fen],[board-fen],[data-board-state]')) {
        for (const a of attrs) {
          const v = el.getAttribute(a);
          if (v && v.includes('/')) {
            const m = v.match(/((?:[rnbqkpRNBQKP1-8]{1,8}\/){7}[rnbqkpRNBQKP1-8]{1,8})\s+([wb])/);
            if (m) return m[1] + ' ' + m[2] + ' KQkq - 0 1';
          }
        }
        const json = el.getAttribute('data-board-state');
        if (json) {
          try {
            const d = JSON.parse(json);
            if (d.fen) return d.fen;
          } catch (e2) {}
        }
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
          const s = JSON.stringify(d);
          const m = s.match(/((?:[rnbqkpRNBQKP1-8]{1,8}\/){7}[rnbqkpRNBQKP1-8]{1,8})\s+([wb])/);
          if (m) return m[1] + ' ' + m[2] + ' KQkq - 0 1';
        }
      }
    } catch (e) {}
    return null;
  }

  function findFEN() {
    return fromWebComponent() || fromGameObj() || fromAttributes() || fromTextContent() || fromWindow();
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

    if (forceStateSend) {
      sendFEN(fen, true);
      return;
    }

    if (orientation && orientation !== lastOrientation && !sentOrientationForce) {
      lastOrientation = orientation;
      sentOrientationForce = true;
      dbg('Tahta yönü: ' + orientation);
      sendFEN(fen, true);
    }
  }

  setInterval(poll, 350);
  [50, 150, 300, 600, 1000, 1500, 2500, 4000, 6000, 10000].forEach((ms) => setTimeout(poll, ms));

  window.addEventListener('__chessAutoRequestState', function () {
    poll(true);
  });

  function tryMoveOnObject(obj, from, to, promo, seen, depth) {
    if (!obj || depth > 7) return false;
    if (typeof obj !== 'object') return false;
    if (seen.has(obj)) return false;
    seen.add(obj);

    const move = { from: from, to: to };
    if (promo) move.promotion = promo;

    const fns = ['move', 'makeMove', 'playMove', 'tryMove', 'onUserMove', 'submitMove', 'handleUserMove', 'userMove'];
    for (let j = 0; j < fns.length; j++) {
      const fn = obj[fns[j]];
      if (typeof fn !== 'function') continue;
      try {
        const r = fn.call(obj, move);
        if (r !== false && r !== null) return true;
      } catch (e1) {
        try {
          fn.call(obj, from, to, promo || 'q');
          return true;
        } catch (e2) {
          try {
            fn.call(obj, from + to);
            return true;
          } catch (e3) {}
        }
      }
    }

    const keys = Object.keys(obj);
    for (let k = 0; k < keys.length; k++) {
      const key = keys[k];
      if (key === 'parent' || key === 'el' || key === 'vnode') continue;
      try {
        const child = obj[key];
        if (child && typeof child === 'object' && tryMoveOnObject(child, from, to, promo, seen, depth + 1)) {
          return true;
        }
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
      cb,
      cb.game,
      cb.component,
      cb.board,
      cb.chessboard,
      cb.__vueParentComponent && cb.__vueParentComponent.ctx,
      cb.__vueParentComponent && cb.__vueParentComponent.setupState,
      cb.__vueParentComponent && cb.__vueParentComponent.exposed,
      cb._instance && cb._instance.ctx,
      cb._instance && cb._instance.setupState,
      cb._instance && cb._instance.exposed
    ];

    for (let i = 0; i < roots.length; i++) {
      if (tryMoveOnObject(roots[i], from, to, promo, seen, 0)) return true;
    }

    const proto = Object.getPrototypeOf(cb);
    if (proto) {
      const names = Object.getOwnPropertyNames(proto);
      for (let n = 0; n < names.length; n++) {
        if (typeof cb[names[n]] === 'function' && /move|play|drop/i.test(names[n])) {
          try {
            cb[names[n]]({ from: from, to: to, promotion: promo });
            return true;
          } catch (e5) {}
        }
      }
    }

    return false;
  }

  window.addEventListener('__chessAutoPlayMove', function (e) {
    const d = e.detail || {};
    const ok = playMoveInPage(d.from, d.to, d.promo);
    window.dispatchEvent(new CustomEvent('__chessAutoPlayMoveResult', { detail: { ok: ok, method: ok ? 'api' : 'none' } }));
  });

  dbg('Inject aktif');
})();
