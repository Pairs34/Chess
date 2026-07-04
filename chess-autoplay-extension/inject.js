(function () {
  'use strict';

  // stealth.js ile aynı META_SEED_KEY türetme mantığı
  const META_SEED_KEY = '__meta_' + (function () {
    const base = (navigator.hardwareConcurrency || 4) +
                 (navigator.language || 'en') +
                 (screen.colorDepth || 24) +
                 (screen.width || 0);
    let h = 0;
    for (let i = 0; i < base.length; i++) {
      h = (Math.imul(31, h) + base.charCodeAt(i)) | 0;
    }
    return Math.abs(h).toString(36).slice(0, 6);
  })();

  function readMeta() {
    try {
      const raw = sessionStorage.getItem(META_SEED_KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) {}
    return null;
  }

  const _meta = readMeta() || { ns: '_n', inj: '_i' };
  const NS_STORE     = _meta.ns;
  const INJECT_STORE = _meta.inj;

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
      if (noFENCount === 5) dbg('Tahta henüz yok — oyun sayfasında olun');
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
      dbg('Tahta yönü: ' + orientation);
      sendFEN(fen, true);
    }
  }

  setInterval(poll, 350);
  [50, 150, 300, 600, 1000, 1500, 2500, 4000, 6000, 10000].forEach((ms) => setTimeout(poll, ms));

  document.addEventListener(EVT.reqState, function () {
    poll(true);
  });

  function algToSquareClass(sq) {
    const file = sq.charCodeAt(0) - 97 + 1;
    const rank = parseInt(sq[1], 10);
    return 'square-' + file + rank;
  }

  function algToNumeric(sq) {
    if (!sq || sq.length !== 2) return null;
    const file = sq.charCodeAt(0) - 97 + 1;
    const rank = parseInt(sq[1], 10);
    if (file >= 1 && file <= 8 && rank >= 1 && rank <= 8) return file + '' + rank;
    return null;
  }

  function squareFromClassList(className, sq) {
    const cls = algToSquareClass(sq);
    const num = algToNumeric(sq);
    const parts = (className || '').split(/\s+/);
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (p === cls || p === 'square-' + num) return true;
      const m = p.match(/^square-(\d)(\d)$/);
      if (m) {
        const alg = 'abcdefgh'[parseInt(m[1], 10) - 1] + m[2];
        if (alg === sq) return true;
      }
    }
    return false;
  }

  function walkShadowRoots(node, out, depth) {
    if (!node || depth > 8) return;
    if (node.shadowRoot) {
      out.push(node.shadowRoot);
      const kids = node.shadowRoot.querySelectorAll('*');
      for (let i = 0; i < kids.length; i++) walkShadowRoots(kids[i], out, depth + 1);
    }
  }

  function boardRect() {
    const candidates = [
      document.getElementById('board-play-computer'),
      document.getElementById('board-single'),
      document.getElementById('game-board'),
      document.querySelector('wc-chess-board'),
      document.querySelector('chess-board'),
      document.querySelector('#board-layout-chessboard'),
      document.querySelector('.board-board')
    ];
    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 100 && r.height > 100) return { el: el, rect: r };
    }
    return null;
  }

  function getBoardEl() {
    const bi = boardRect();
    return bi ? bi.el : null;
  }

  function sqCenter(sq) {
    const bi = boardRect();
    if (!bi) return null;
    const isFlipped = bi.el.classList.contains('flipped') || bi.el.classList.contains('board-flipped');
    const f = sq.charCodeAt(0) - 97;
    const rank = parseInt(sq[1], 10) - 1;
    const cw = bi.rect.width / 8;
    const ch = bi.rect.height / 8;
    let fileIdx = f;
    let rankIdx = 7 - rank;
    if (isFlipped) {
      fileIdx = 7 - f;
      rankIdx = rank;
    }
    return { x: bi.rect.left + fileIdx * cw + cw / 2, y: bi.rect.top + rankIdx * ch + ch / 2 };
  }

  function collectBoardRoots() {
    const roots = [];
    const cb = document.querySelector('chess-board, wc-chess-board');
    if (cb) {
      walkShadowRoots(cb, roots, 0);
      roots.push(cb);
    }
    const extra = document.querySelectorAll('#board-play-computer, #board-single, #game-board, .board-board');
    for (let i = 0; i < extra.length; i++) {
      walkShadowRoots(extra[i], roots, 0);
      roots.push(extra[i]);
    }
    return roots;
  }

  function getPieceAt(sq) {
    const cls = algToSquareClass(sq);
    const roots = collectBoardRoots();
    for (let r = 0; r < roots.length; r++) {
      const root = roots[r];
      if (!root || !root.querySelectorAll) continue;
      const el = root.querySelector('.piece.' + cls);
      if (el) return el;
      const pieces = root.querySelectorAll('.piece');
      for (let j = 0; j < pieces.length; j++) {
        if (squareFromClassList(pieces[j].className, sq)) return pieces[j];
      }
    }
    return null;
  }

  function getInteractionSurface() {
    const bi = boardRect();
    if (!bi) return null;
    const sr = bi.el.shadowRoot;
    if (sr) {
      return sr.querySelector('.cg-board, .cg-wrap, .board') || sr;
    }
    return bi.el;
  }

  function nativeEventCtors() {
    const saved = window['_cfx4.native'];
    return {
      PointerEvent: (saved && saved.PointerEvent) || window.PointerEvent,
      MouseEvent: (saved && saved.MouseEvent) || window.MouseEvent
    };
  }

  function dispatchAt(target, type, x, y, buttons) {
    const el = target || document.elementFromPoint(x, y);
    if (!el) return false;
    const ctors = nativeEventCtors();
    const opts = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX: x,
      clientY: y,
      screenX: window.screenX + x,
      screenY: window.screenY + y,
      button: 0,
      buttons: buttons || 0,
      pointerId: 1,
      pointerType: 'mouse',
      isPrimary: true,
      detail: type === 'click' ? 1 : 0
    };
    try {
      if (type.indexOf('pointer') === 0) {
        el.dispatchEvent(new ctors.PointerEvent(type, opts));
      } else if (type.indexOf('mouse') === 0 || type === 'click') {
        el.dispatchEvent(new ctors.MouseEvent(type, opts));
      }
      const mouseType = type.replace('pointer', 'mouse');
      if (mouseType !== type && mouseType.indexOf('mouse') === 0) {
        el.dispatchEvent(new ctors.MouseEvent(mouseType, opts));
      }
    } catch (err) {
      dbg('EV:' + err.message);
      return false;
    }
    return true;
  }

  // Gerçekçi koordinat/timing jitter yardımcıları
  function jitter(range) {
    // Gaussian benzeri dağılım: iki uniform'un ortalaması (Box-Muller'dan daha hafif)
    return (Math.random() + Math.random() - 1) * range;
  }

  function randInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
  }

  // Kübik easing: düzgün ivmelenip yavaşlar (gerçek fare hareketi gibi)
  function easeInOut(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  // Başlangıç noktasını taşın merkezi yerine üst 1/3 bölgesinde rastgele seç
  function pickDownPoint(rect) {
    const x = rect.left + rect.width  * (0.3 + Math.random() * 0.4);
    const y = rect.top  + rect.height * (0.2 + Math.random() * 0.35);
    return { x, y };
  }

  // Hedef noktasını kare merkezinden biraz kaydır
  function pickUpPoint(center, squareW, squareH) {
    return {
      x: center.x + jitter(squareW * 0.18),
      y: center.y + jitter(squareH * 0.18)
    };
  }

  function playSyntheticMove(from, to, mode, done) {
    const piece = getPieceAt(from);
    const bi = boardRect();
    const surface = getInteractionSurface();
    if (!piece || !bi || !surface) {
      if (done) done(false);
      return false;
    }
    const tp = sqCenter(to);
    if (!tp) {
      if (done) done(false);
      return false;
    }

    const fr = piece.getBoundingClientRect();
    const sqW = bi.rect.width / 8;
    const sqH = bi.rect.height / 8;

    // Başlangıç: taşın merkezi değil, rastgele bir iç nokta
    const downPt = pickDownPoint(fr);
    const sx = downPt.x;
    const sy = downPt.y;

    // Hedef: kare merkezinden biraz sapmış
    const upPt = pickUpPoint(tp, sqW, sqH);
    const tx = upPt.x;
    const ty = upPt.y;

    // pointerdown öncesi kısa bir hover gecikmesi (40-90ms)
    const hoverDelay = randInt(40, 90);

    dispatchAt(surface, 'pointerover', sx, sy, 0);
    dispatchAt(surface, 'pointerenter', sx, sy, 0);

    function finishUp() {
      try {
        dispatchAt(null, 'pointerup', tx, ty, 0);
        dispatchAt(null, 'mouseup', tx, ty, 0);
        // click koordinatı da hafifçe farklı olabilir
        dispatchAt(null, 'click', tx + jitter(2), ty + jitter(2), 0);
        if (done) done(true);
      } catch (err) {
        dbg('UP:' + err.message);
        if (done) done(false);
      }
    }

    setTimeout(function () {
      dispatchAt(piece, 'pointerdown', sx, sy, 1);
      dispatchAt(piece, 'mousedown', sx, sy, 1);

      if (mode === 'click') {
        // Click modu: tek bir pointermove sonra bırak (25-55ms gecikme)
        setTimeout(function () {
          try {
            dispatchAt(null, 'pointermove', tx + jitter(3), ty + jitter(3), 1);
            dispatchAt(null, 'mousemove',  tx + jitter(3), ty + jitter(3), 1);
            setTimeout(finishUp, randInt(25, 55));
          } catch (err) {
            dbg('CL:' + err.message);
            if (done) done(false);
          }
        }, randInt(35, 70));
        return;
      }

      // Drag modu: easing eğrisiyle, değişken adım sayısı ve timing
      const steps   = randInt(10, 18);       // 14 sabit değil
      const stepMs  = randInt(12, 24);       // 18ms sabit değil
      let step = 0;

      // Hafif yay (arc) efekti: dikey eksenде küçük kavis
      const arcHeight = jitter(sqH * 0.12);

      setTimeout(function dragStep() {
        try {
          step++;
          const raw = step / steps;
          const t   = easeInOut(raw);
          const x   = sx + (tx - sx) * t + jitter(1.5);
          // Hafif kübik arc: sin eğrisi ile dikey kavis
          const arc = arcHeight * Math.sin(Math.PI * raw);
          const y   = sy + (ty - sy) * t + arc + jitter(1.5);
          dispatchAt(surface, 'pointermove', x, y, 1);
          dispatchAt(surface, 'mousemove',   x, y, 1);
          if (step < steps) {
            setTimeout(dragStep, stepMs + randInt(-4, 4));
          } else {
            setTimeout(finishUp, randInt(18, 40));
          }
        } catch (err) {
          dbg('DR:' + err.message);
          if (done) done(false);
        }
      }, randInt(30, 60));
    }, hoverDelay);

    return true;
  }

  function tryMoveOnObject(obj, from, to, promo, seen, depth) {
    if (!obj || depth > 7) return false;
    if (typeof obj !== 'object') return false;
    if (seen.has(obj)) return false;
    seen.add(obj);

    const move = { from: from, to: to };
    if (promo) move.promotion = promo;

    const uci = from + to + (promo || '');
    const fns = ['move', 'makeMove', 'playMove', 'tryMove', 'onUserMove', 'submitMove', 'handleUserMove', 'userMove', 'sendMove', 'onMove'];
    for (let j = 0; j < fns.length; j++) {
      const fn = obj[fns[j]];
      if (typeof fn !== 'function') continue;
      try {
        const r = fn.call(obj, move);
        if (r === true) return true;
      } catch (e1) {
        try {
          const r2 = fn.call(obj, from, to, promo || 'q');
          if (r2 === true) return true;
        } catch (e2) {
          try {
            const r3 = fn.call(obj, uci);
            if (r3 === true) return true;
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

  function collectMoveRoots(cb) {
    const roots = [
      cb,
      cb && cb.game,
      cb && cb.component,
      cb && cb.board,
      cb && cb.chessboard,
      cb && cb.__vueParentComponent && cb.__vueParentComponent.ctx,
      cb && cb.__vueParentComponent && cb.__vueParentComponent.setupState,
      cb && cb.__vueParentComponent && cb.__vueParentComponent.exposed,
      cb && cb._instance && cb._instance.ctx,
      cb && cb._instance && cb._instance.setupState,
      cb && cb._instance && cb._instance.exposed
    ];
    const layout = document.getElementById('board-layout-main');
    if (layout && layout.__vue_app__) {
      roots.push(layout.__vue_app__);
      try {
        const provides = layout.__vue_app__._context && layout.__vue_app__._context.provides;
        if (provides) {
          Object.keys(provides).forEach(function (k) {
            const v = provides[k];
            if (v && typeof v === 'object') roots.push(v);
          });
        }
      } catch (e) {}
    }
    return roots;
  }

  function playMoveInPage(from, to, promo) {
    const cb = getBoardEl();
    if (!cb) return false;

    const seen = new WeakSet();
    const roots = collectMoveRoots(cb);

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

  document.addEventListener(EVT.playMove, function (e) {
    const d = e.detail || {};
    let ok = false;
    let method = 'none';
    let reason = '';
    if (d.synth) {
      if (!getBoardEl()) {
        reason = 'no-board';
      } else if (!getPieceAt(d.from)) {
        reason = 'no-piece';
      } else {
        playSyntheticMove(d.from, d.to, d.synth, function (synthOk) {
          document.dispatchEvent(new CustomEvent(EVT.playMoveResult, {
            detail: { ok: synthOk, method: synthOk ? d.synth : 'none', reason: synthOk ? '' : 'synth-fail' },
            bubbles: true
          }));
        });
        return;
      }
      ok = false;
      method = 'none';
    } else {
      ok = playMoveInPage(d.from, d.to, d.promo);
      method = ok ? 'api' : 'none';
      if (!ok) reason = !getBoardEl() ? 'no-board' : 'api-fail';
    }
    document.dispatchEvent(new CustomEvent(EVT.playMoveResult, {
      detail: { ok: ok, method: method, reason: reason },
      bubbles: true
    }));
  });
})();
