(function () {
  'use strict';

  const NS_STORE = '_cfx0';
  const INJECT_STORE = '_cfx1';

  function readStore(key) {
    try { return sessionStorage.getItem(key); } catch (e) { return null; }
  }

  function evt(tag) {
    const ns = readStore(NS_STORE) || 'x';
    return 'cfx.' + ns + '.' + tag;
  }

  const EVT = {
    state: evt('st'),
    debug: evt('db'),
    reqState: evt('rs'),
    playMove: evt('pm'),
    playMoveResult: evt('pr')
  };

  const injKey = INJECT_STORE + '.page';
  if (window[injKey]) return;
  try {
    Object.defineProperty(window, injKey, { value: 1, enumerable: false, configurable: true, writable: false });
  } catch (e) {
    window[injKey] = 1;
  }

  function dbg(m) {
    document.dispatchEvent(new CustomEvent(EVT.debug, { detail: { msg: m }, bubbles: true }));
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
      const running = document.querySelectorAll('.clock-running, [class*="clock-running"]');
      for (const el of running) {
        const cls = el.className || '';
        const parentCls = el.parentElement ? el.parentElement.className : '';
        const combined = cls + ' ' + parentCls;
        if (/clock-black|player-clock-black|player-black-clock/i.test(combined)) return 'b';
        if (/clock-white|player-clock-white|player-white-clock/i.test(combined)) return 'w';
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
        '.draw-button',
        '[data-cy="move-list"]',
        '.move-list',
        '.vertical-move-list'
      ];
      for (let i = 0; i < selectors.length; i++) {
        if (document.querySelector(selectors[i])) return true;
      }
    } catch (e) {}
    return false;
  }

  function hasVisibleBoard() {
    const cb = document.querySelector('chess-board, wc-chess-board');
    if (!cb) return false;
    const r = cb.getBoundingClientRect();
    return r.width > 100 && r.height > 100;
  }

  function isGamePageUrl() {
    const p = (location.pathname || '').toLowerCase();
    if (/^\/game\/\d+/.test(p)) return true;
    if (/^\/live(\/|$)/.test(p)) return true;
    if (p.indexOf('/play/online') === 0) return true;
    if (p.indexOf('/play/computer') === 0) return true;
    if (p.indexOf('/play/coach') === 0) return true;
    return false;
  }

  function isGameLive() {
    if (isGamePageUrl() && hasVisibleBoard()) return true;
    if (getActiveColorFromClocks()) return true;
    if (hasMoveListActivity()) return true;
    if (hasLiveGameControls()) return true;
    return false;
  }

  function fenActiveColor(fen) {
    if (!fen || !fen.includes(' ')) return null;
    const c = fen.split(' ')[1];
    return c === 'b' || c === 'w' ? c : null;
  }

  function resolveActiveColor(fenFromBoard) {
    const clockActive = getActiveColorFromClocks();
    if (clockActive) return clockActive;
    const fromList = getActiveColorFromMoveList();
    if (fromList) return fromList;
    return fenActiveColor(fenFromBoard) || 'w';
  }

  function applyResolvedActive(fen) {
    if (!fen || !fen.includes('/')) return fen;
    const resolved = resolveActiveColor(fen);
    const parts = fen.split(' ');
    if (resolved && parts[1] !== resolved) {
      parts[1] = resolved;
      return parts.join(' ');
    }
    return fen;
  }

  function sendFEN(fen, force) {
    if (!fen || !fen.includes('/')) return;
    fen = applyResolvedActive(fen);
    const orientation = getBoardOrientation();
    const gameLive = isGameLive();
    const activeColor = resolveActiveColor(fen);
    document.dispatchEvent(new CustomEvent(EVT.state, {
      detail: { fen, orientation, force: !!force, gameLive: gameLive, activeColor: activeColor },
      bubbles: true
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
  let lastGameLiveSent = false;
  let noFENCount = 0;
  let sentOrientationForce = false;

  function poll(forceStateSend) {
    let fen = findFEN();
    const orientation = getBoardOrientation();
    const gameLiveNow = isGameLive();

    if (!fen) {
      noFENCount++;
      if (noFENCount === 5) dbg('Tahta henÃ¼z yok â€” oyun sayfasÄ±nda olun');
      return;
    }
    noFENCount = 0;
    fen = applyResolvedActive(fen);

    if (fen !== lastFEN) {
      lastFEN = fen;
      lastOrientation = orientation;
      lastGameLiveSent = gameLiveNow;
      sentOrientationForce = false;
      dbg('FEN: ' + fen.substring(0, 24) + '... renk:' + (orientation || '?'));
      sendFEN(fen, false);
      return;
    }

    if (gameLiveNow !== lastGameLiveSent) {
      lastGameLiveSent = gameLiveNow;
      sendFEN(fen, true);
      return;
    }

    if (forceStateSend) {
      sendFEN(fen, true);
      return;
    }

    if (orientation && orientation !== lastOrientation && !sentOrientationForce) {
      lastOrientation = orientation;
      sentOrientationForce = true;
      dbg('Tahta yÃ¶nÃ¼: ' + orientation);
      sendFEN(fen, true);
    }
  }

  setInterval(poll, 350);
  [50, 150, 300, 600, 1000, 1500, 2500, 4000, 6000, 10000].forEach((ms) => setTimeout(poll, ms));

  document.addEventListener(EVT.reqState, function () {
    poll(true);
  });
