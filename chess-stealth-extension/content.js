/*
 * Sessiz Satranç — sayfa tarafı sensör.
 *
 * Tasarım kuralı: BU DOSYA SAYFAYA HİÇBİR ŞEY YAZMAZ.
 *  - DOM elemanı oluşturmaz / silmez / stil vermez
 *  - window üzerine global koymaz
 *  - localStorage / sessionStorage / IndexedDB'ye dokunmaz
 *  - sayfa JS'ini yamalamaz, postMessage kanalı açmaz
 *
 * Sadece okur: taş yerleşimi, saatler, oyuncu panelleri.
 * Hamleler CDP (chrome.debugger) ile gerçek (isTrusted) girdi olarak
 * gönderilir; bu dosya yalnızca koordinat hesaplar.
 */
(() => {
  'use strict';

  const TAG = 'sessiz';
  let lastSig = '';
  let lastTick = 0;
  let seq = 0;
  let prevMap = null;

  /* ---------------------------------------------------------------- */
  /* DOM yardımcıları                                                  */
  /* ---------------------------------------------------------------- */

  function boardEl() {
    return document.querySelector('wc-chess-board') ||
           document.querySelector('chess-board') ||
           document.querySelector('#board-play-computer') ||
           document.querySelector('#board-single') ||
           document.querySelector('#game-board');
  }

  function shadowRoots(root, out, depth) {
    if (!root || depth > 8) return;
    if (root.shadowRoot) {
      out.push(root.shadowRoot);
      const kids = root.shadowRoot.querySelectorAll('*');
      for (let i = 0; i < kids.length; i++) shadowRoots(kids[i], out, depth + 1);
    }
  }

  function rootsFor(el) {
    const out = [];
    if (!el) return out;
    shadowRoots(el, out, 0);
    out.push(el);
    return out;
  }

  function deepAll(el, selector) {
    const acc = [];
    for (const root of rootsFor(el)) {
      if (!root.querySelectorAll) continue;
      const found = root.querySelectorAll(selector);
      for (let i = 0; i < found.length; i++) acc.push(found[i]);
    }
    return acc;
  }

  function deepOne(el, selector) {
    for (const root of rootsFor(el)) {
      if (!root.querySelector) continue;
      const found = root.querySelector(selector);
      if (found) return found;
    }
    return null;
  }

  /* ---------------------------------------------------------------- */
  /* Tahta okuma                                                       */
  /* ---------------------------------------------------------------- */

  const FILES = 'abcdefgh';

  function squareOf(el) {
    const cls = el.classList;
    if (!cls) return null;
    for (let i = 0; i < cls.length; i++) {
      const c = cls[i];
      let m = /^square-([1-8])([1-8])$/.exec(c);
      if (m) return FILES[+m[1] - 1] + m[2];
      m = /^square-([a-h])([1-8])$/.exec(c);
      if (m) return m[1] + m[2];
    }
    const ds = el.getAttribute && (el.getAttribute('data-square') || el.getAttribute('data-sq'));
    if (ds && /^[a-h][1-8]$/.test(ds)) return ds;
    return null;
  }

  function pieceOf(el) {
    const cls = el.classList;
    if (cls) {
      for (let i = 0; i < cls.length; i++) {
        const m = /^([wb])([kqrbnp])$/i.exec(cls[i]);
        if (m) return (m[1] + m[2]).toLowerCase();
      }
    }
    const dp = el.getAttribute && (el.getAttribute('data-piece') || el.getAttribute('data-piece-type'));
    if (dp && /^[wb][kqrbnp]$/i.test(dp)) return dp.toLowerCase();
    return null;
  }

  function readBoard() {
    const b = boardEl();
    if (!b) return null;
    const map = Object.create(null);
    const pieces = deepAll(b, '.piece');
    for (let i = 0; i < pieces.length; i++) {
      const sq = squareOf(pieces[i]);
      const pc = pieceOf(pieces[i]);
      if (sq && pc) map[sq] = pc;
    }
    // Tahtada hiç taş yoksa oyun kurulmamış demektir.
    if (!Object.keys(map).length) return null;
    return map;
  }

  /* ---------------------------------------------------------------- */
  /* Durum tespiti                                                     */
  /* ---------------------------------------------------------------- */

  function isFlipped(b) {
    const el = b || boardEl();
    if (!el) return false;
    if (el.classList && (el.classList.contains('flipped') || el.classList.contains('board-flipped'))) return true;
    if (el.getAttribute && (el.getAttribute('flipped') === 'true' || el.getAttribute('orientation') === 'black')) return true;
    const inner = deepOne(el, '.flipped, .board-flipped');
    return !!inner;
  }

  function playerNameFrom(root) {
    if (!root) return null;
    const link = root.querySelector('a[href*="/member/"]');
    if (link) {
      const m = /\/member\/([^/?#]+)/.exec(link.getAttribute('href') || '');
      if (m) return m[1].toLowerCase();
    }
    const el = root.querySelector('[data-username], .user-username-component, .player-username');
    if (el) {
      const v = el.getAttribute && el.getAttribute('data-username');
      if (v) return v.toLowerCase();
      const t = (el.textContent || '').trim();
      if (t && t.length < 40) return t.toLowerCase();
    }
    return null;
  }

  function loggedUser() {
    for (const sel of ['a[href*="/member/"][class*="username"]', '.nav-menu-username', '.navigation-username']) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const href = el.getAttribute && el.getAttribute('href');
      if (href) {
        const m = /\/member\/([^/?#]+)/.exec(href);
        if (m) return m[1].toLowerCase();
      }
      const t = (el.textContent || '').trim();
      if (t && t.length < 40 && !/\s/.test(t)) return t.toLowerCase();
    }
    const a = document.querySelector('a[href^="/member/"]');
    if (a) {
      const m = /\/member\/([^/?#]+)/.exec(a.getAttribute('href') || '');
      if (m) return m[1].toLowerCase();
    }
    return null;
  }

  function colorOfPlayerNode(node) {
    const cls = (node.className || '') + ' ' +
      (node.querySelector('[class*="clock-black"], [class*="clock-white"]')?.className || '');
    if (/clock-black|-black\b|\bblack\b/.test(cls)) return 'b';
    if (/clock-white|-white\b|\bwhite\b/.test(cls)) return 'w';
    return null;
  }

  function userColor() {
    const me = loggedUser();
    const nodes = Array.from(document.querySelectorAll(
      '.player-component, .board-player-default, [class*="player-component"], .player-bottom, .player-top'
    ));
    if (me) {
      for (const n of nodes) {
        const name = playerNameFrom(n);
        if (name && name === me) {
          const c = colorOfPlayerNode(n);
          if (c) return c;
          const isBottom = /player-bottom|board-layout-player-bottom/.test(n.className || '') ||
                           !!n.closest('[class*="player-bottom"]');
          if (isBottom) return isFlipped() ? 'b' : 'w';
          return isFlipped() ? 'w' : 'b';
        }
      }
    }
    // Kullanıcı adı okunamadıysa: chess.com tahtayı oyuncunun rengine çevirir.
    return isFlipped() ? 'b' : 'w';
  }

  function turnFromClock() {
    const el = document.querySelector('.clock-player-turn, .clock-component.clock-player-turn');
    if (!el) return null;
    const own = (el.className || '') + ' ' + (el.parentElement?.className || '');
    if (/clock-black|-black\b|\bblack\b/.test(own)) return 'b';
    if (/clock-white|-white\b|\bwhite\b/.test(own)) return 'w';
    // aktif saatin kardeşi üzerinden
    const box = el.closest('[class*="clock-black"], [class*="clock-white"]');
    if (box) {
      if (/clock-black/.test(box.className || '')) return 'b';
      if (/clock-white/.test(box.className || '')) return 'w';
    }
    return null;
  }

  function turnFromMoveList() {
    const nodes = document.querySelectorAll(
      '.move-list .node, vertical-move-list .node, .play-controller-move-list .node'
    );
    if (!nodes.length) return null;
    let moves = 0;
    for (const n of nodes) {
      const san = (n.querySelector('.node-san, .san')?.textContent || '').trim();
      if (san && san !== '...') moves++;
    }
    if (!moves) return null;
    return moves % 2 === 0 ? 'w' : 'b';
  }

  function clockMs(which) {
    const root = which === 'b'
      ? document.querySelector('.clock-black, [class*="clock-black"]')
      : document.querySelector('.clock-white, [class*="clock-white"]');
    if (!root) return null;
    const el = root.querySelector('.clock-time-monospace, .clock-time, [class*="clock-time"]') || root;
    const txt = (el.textContent || '').trim();
    const m = /^(\d+):(\d{2})(?:\.(\d))?$/.exec(txt);
    if (!m) return null;
    return ((+m[1] * 60) + (+m[2])) * 1000 + (m[3] ? +m[3] * 100 : 0);
  }

  function isGamePage() {
    const p = location.pathname;
    if (p === '/play' || p.startsWith('/play/')) return true;
    if (p.startsWith('/game/') || p.startsWith('/live/')) return true;
    return false;
  }

  function gameOver() {
    const modal = document.querySelector('.game-over-modal-content, .game-over-modal, .board-modal-container .game-over');
    if (modal) {
      const r = modal.getBoundingClientRect();
      const cs = getComputedStyle(modal);
      if (r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none') return true;
    }
    const el = boardEl();
    if (el && el.classList && (el.classList.contains('game-over') || el.classList.contains('board-game-over'))) return true;
    return false;
  }

  /* ---------------------------------------------------------------- */
  /* FEN üretimi                                                       */
  /* ---------------------------------------------------------------- */

  function mapToFenPlacement(map) {
    let out = '';
    for (let rank = 8; rank >= 1; rank--) {
      let empty = 0;
      for (let f = 0; f < 8; f++) {
        const sq = FILES[f] + rank;
        const pc = map[sq];
        if (!pc) { empty++; continue; }
        if (empty) { out += empty; empty = 0; }
        const t = pc[1].toUpperCase();
        out += pc[0] === 'w' ? t : t.toLowerCase();
      }
      if (empty) out += empty;
      if (rank > 1) out += '/';
    }
    return out;
  }

  function castlingRights(map) {
    let r = '';
    if (map.e1 === 'wk' && map.h1 === 'wr') r += 'K';
    if (map.e1 === 'wk' && map.a1 === 'wr') r += 'Q';
    if (map.e8 === 'bk' && map.h8 === 'br') r += 'k';
    if (map.e8 === 'bk' && map.a8 === 'br') r += 'q';
    return r || '-';
  }

  function enPassant(map, prev, turn) {
    if (!prev) return '-';
    // Rakip piyon iki kare ilerlediyse hedef kare geçerli olur.
    for (const sq in map) {
      const pc = map[sq];
      if (pc[1] !== 'p') continue;
      const file = sq[0];
      const rank = +sq[1];
      const fromRank = pc[0] === 'w' ? rank - 2 : rank + 2;
      const fromSq = file + fromRank;
      if (!prev[sq] && prev[fromSq] === pc && !(fromSq in map)) {
        // yalnızca sıra rakipteyse (yani bizim hamlemizden sonra) anlamlı
        if (pc[0] !== turn) return file + ((rank + fromRank) / 2);
      }
    }
    return '-';
  }

  function buildFen(map, turn, prev) {
    const placement = mapToFenPlacement(map);
    const rights = castlingRights(map);
    const ep = enPassant(map, prev, turn);
    const startpos = placement === 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';
    if (startpos) return 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    return `${placement} ${turn} ${rights} ${ep} 0 1`;
  }

  /* ---------------------------------------------------------------- */
  /* Koordinatlar                                                      */
  /* ---------------------------------------------------------------- */

  function coordsFor(from, to) {
    const b = boardEl();
    if (!b) return null;
    let r = b.getBoundingClientRect();
    if (!(r.width > 100 && r.height > 100)) return null;

    // Tahta görünür alanda değilse kaydır (sayfaya hiçbir şey eklemez).
    if (r.bottom > window.innerHeight - 8 || r.top < 0) {
      try { b.scrollIntoView({ block: 'center', behavior: 'instant' }); } catch (e) { b.scrollIntoView(); }
      r = b.getBoundingClientRect();
    }

    const flipped = isFlipped(b);
    const cw = r.width / 8;
    const ch = r.height / 8;
    const pt = (sq) => {
      const f = FILES.indexOf(sq[0]);
      const rank = +sq[1] - 1;
      let fi = f;
      let ri = 7 - rank;
      if (flipped) { fi = 7 - f; ri = rank; }
      return { x: r.left + fi * cw + cw / 2, y: r.top + ri * ch + ch / 2, w: cw, h: ch };
    };
    return { from: pt(from), to: pt(to), flipped, width: r.width, height: r.height };
  }

  /* ---------------------------------------------------------------- */
  /* Terfi penceresi                                                   */
  /* ---------------------------------------------------------------- */

  function promoCoords(color, piece) {
    const want = String(color || 'w').toLowerCase() + String(piece || 'q').toLowerCase();
    const b = boardEl();
    const roots = [];
    if (b) roots.push(...deepAll(b, '.promotion-piece, .promotion-window .piece, .promotion-menu .piece, [class*="promotion"] .piece'));
    const extra = document.querySelectorAll('.promotion-piece, [class*="promotion"] .piece');
    for (let i = 0; i < extra.length; i++) roots.push(extra[i]);
    for (const n of roots) {
      if (pieceOf(n) !== want) continue;
      const r = n.getBoundingClientRect();
      if (r.width > 4 && r.height > 4) {
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      }
    }
    return null;
  }

  /* ---------------------------------------------------------------- */
  /* Yayın                                                             */
  /* ---------------------------------------------------------------- */

  let lastFen = null;
  let lastPlacement = null;

  function snapshot() {
    const map = readBoard();
    if (!map) {
      return { active: false, reason: 'no-board' };
    }
    const turn = turnFromClock() || turnFromMoveList() || 'w';
    const me = userColor();
    const placement = mapToFenPlacement(map);
    const changed = placement !== lastPlacement;

    let fen;
    if (changed) {
      // En passant yalnızca son hamlenin hemen ardından geçerlidir; bu yüzden
      // yalnızca yerleşim değiştiğinde önceki tahtayla hesaplanır.
      fen = buildFen(map, turn, prevMap);
      prevMap = map;
      lastPlacement = placement;
      lastFen = fen;
    } else {
      const cachedTurn = lastFen ? lastFen.split(' ')[1] : null;
      fen = (lastFen && cachedTurn === turn) ? lastFen : buildFen(map, turn, null);
      lastFen = fen;
    }

    return {
      active: isGamePage() && !gameOver(),
      visible: !document.hidden,
      focused: document.hasFocus(),
      fen,
      turn,
      userColor: me,
      flipped: isFlipped(),
      myClockMs: clockMs(me),
      oppClockMs: clockMs(me === 'w' ? 'b' : 'w'),
      myTurn: turn === me,
      changed,
      pieces: Object.keys(map).length,
      at: Date.now()
    };
  }

  function publish(force) {
    let s;
    try { s = snapshot(); } catch (e) { return; }
    const sig = JSON.stringify(s);
    if (!force && sig === lastSig) return;
    lastSig = sig;
    s.seq = ++seq;
    s.tag = TAG;
    if (force) s.forced = true;
    try {
      const p = chrome.runtime.sendMessage({ type: 'state', state: s });
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch (e) { /* service worker uyuyor olabilir */ }
  }

  /* ---------------------------------------------------------------- */
  /* Tetikleyiciler                                                    */
  /* ---------------------------------------------------------------- */

  let debounce = null;
  function schedule(ms) {
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(() => publish(false), ms == null ? 120 : ms);
  }

  function watch() {
    const b = boardEl();
    if (!b) { setTimeout(watch, 800); return; }
    const mo = new MutationObserver((list) => {
      for (let i = 0; i < list.length; i++) {
        const t = list[i];
        if (t.type === 'childList' || t.type === 'attributes') { schedule(); return; }
      }
    });
    mo.observe(b, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style'] });
    const root = b.getRootNode && b.getRootNode();
    if (root && root !== document && root.host) {
      mo.observe(root, { subtree: true, childList: true, attributes: true });
    }
  }

  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (!msg || !msg.type) return;
    if (msg.type === 'coords') {
      const c = coordsFor(msg.from, msg.to);
      reply({ ok: !!c, coords: c });
      return true;
    }
    if (msg.type === 'promo') {
      const c = promoCoords(msg.color, msg.piece);
      reply({ ok: !!c, coords: c });
      return true;
    }
    if (msg.type === 'ping') {
      const s = snapshot();
      reply({ ok: true, state: s });
      return true;
    }
    if (msg.type === 'nudge') { publish(true); reply({ ok: true }); return true; }
  });

  function boot() {
    watch();
    publish(true);
    setInterval(() => {
      const now = Date.now();
      if (now - lastTick < 950) return;
      lastTick = now;
      publish(false);
    }, 1000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
