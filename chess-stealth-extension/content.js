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
    // Birden çok oyun sekmesi aynı anda DOM'da olabilir (chess.com oyunları
    // sekme olarak tutar). Gizli sekmelerdeki eski tahtayı değil, GÖRÜNÜR
    // tahtayı oku; aksi halde önceki maçın yönü/panelleri sonraki maça sızar.
    const sels = ['wc-chess-board', 'chess-board', '#board-play-computer', '#board-single', '#game-board'];
    for (const sel of sels) {
      const all = document.querySelectorAll(sel);
      for (let i = 0; i < all.length; i++) {
        if (isVisible(all[i])) return all[i];
      }
    }
    // Görünür yoksa ilkini dön (eski davranış).
    for (const sel of sels) {
      const el = document.querySelector(sel);
      if (el) return el;
    }
    return null;
  }

  function isVisible(el) {
    if (!el) return false;
    try {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      const r = el.getBoundingClientRect();
      return r.width > 1 && r.height > 1;
    } catch (e) { return false; }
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
    // Yeni istemci: kullanıcı bloğunun ad parçası
    const uname = root.querySelector('[data-user-block-part="username"], [data-test-element="user-tagline-username"]');
    if (uname) {
      const t = (uname.textContent || '').trim();
      if (t && t.length < 40) return t.toLowerCase();
    }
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

  /* Sunucu, `window.context.user` nesnesini satır içi <script> olarak gömer.
   * ISOLATED world'den sayfa globaline erişilemez ama script'in metni
   * DOM'dan okunabilir. Bu, "ben kimim" sorusunun en güvenilir kaynağıdır. */

  function extractBalancedJson(text, startIdx) {
    // startIdx: '{' konumu. Dize farkındalıklı parantez eşleştirme.
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let i = startIdx; i < text.length; i++) {
      const c = text[i];
      if (inStr) {
        if (esc) esc = false;
        else if (c === '\\') esc = true;
        else if (c === '"') inStr = false;
        continue;
      }
      if (c === '"') { inStr = true; continue; }
      if (c === '{') { depth++; continue; }
      if (c === '}') {
        depth--;
        if (depth === 0) return text.slice(startIdx, i + 1);
      }
    }
    return null;
  }

  function validUsername(name) {
    return typeof name === 'string' &&
      /^[A-Za-z0-9_\-\.]{2,50}$/.test(name) &&
      name.toLowerCase() !== 'guest';
  }

  function decodeJsString(s) {
    // '\\u007B\\u0022...' biçimindeki JS dize kaçışlarını çözer.
    try {
      return s.replace(/\\(u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|.)/g, (all, g) => {
        if (g === 'n') return '\n';
        if (g === 't') return '\t';
        if (g === 'r') return '\r';
        if (g === 'b') return '\b';
        if (g === 'f') return '\f';
        if (g.length > 1 && (g[0] === 'u' || g[0] === 'x')) {
          return String.fromCharCode(parseInt(g.slice(1), 16));
        }
        return g; // \" \\ \' vb.
      });
    } catch (e) { return s; }
  }

  function usernameFromJson(text) {
    try {
      const obj = JSON.parse(text);
      if (obj && validUsername(obj.username)) return obj.username.toLowerCase();
      if (obj && obj.user && validUsername(obj.user.username)) return obj.user.username.toLowerCase();
    } catch (e) { /* sonraki */ }
    return null;
  }

  function userFromContextScripts() {
    const scripts = document.querySelectorAll('script');
    for (let i = 0; i < scripts.length; i++) {
      const text = scripts[i].textContent || '';
      if (!text || text.indexOf('context') === -1) continue;

      // A) context.user = {...} / window.context.user = {...}
      let m = /(?:window\.)?context\.user\s*=\s*\{/.exec(text);
      if (m) {
        const lit = extractBalancedJson(text, m.index + m[0].length - 1);
        let u = null;
        if (lit) u = usernameFromJson(lit);
        if (u) return u;
        // JSON çözülemediyse (tek tırnak vb.): atamadan sonraki ilk username alanı
        const win = text.slice(m.index, m.index + 12000);
        const um = /["']username["']\s*:\s*["']([^"']+)["']/.exec(win);
        if (um && validUsername(um[1])) return um[1].toLowerCase();
      }

      // B) context = {...} / window.context = {...} (içinde "user" alanı)
      m = /(?:window\.)?context\s*=\s*\{/.exec(text);
      if (m) {
        const lit = extractBalancedJson(text, m.index + m[0].length - 1);
        let u = null;
        if (lit) u = usernameFromJson(lit);
        if (u) return u;
      }

      // C) Kaçışlı form: context.user = JSON.parse('\\u007B...') vb.
      const esr = /(?:window\.)?context(?:\.user)?\s*=\s*JSON\.parse\(\s*(["'])((?:\\.|(?!\1)[^\\])*)\1\s*\)/g;
      let em;
      while ((em = esr.exec(text))) {
        const decoded = decodeJsString(em[2]);
        const u = usernameFromJson(decoded);
        if (u) return u;
      }
    }
    return null;
  }

  let loggedUserCache = { at: 0, value: null };

  function inPlayerPanel(el) {
    return !!el.closest(
      '.player-component, [class*="player-component"], .board-player-default, ' +
      '#board-layout-player-top, #board-layout-player-bottom, [class*="board-layout-player"]'
    );
  }

  function loggedUser() {
    const now = Date.now();
    // Yalnızca BULUNAN kimlik önbelleklenir; bulunamadıysa yeniden dene.
    if (loggedUserCache.value && now - loggedUserCache.at < 30000) return loggedUserCache.value;
    loggedUserCache.at = now;

    const fromContext = userFromContextScripts();
    if (fromContext) {
      loggedUserCache.value = fromContext;
      return fromContext;
    }

    // DOM yedekleri: gezinme çubuğundaki oturum linki.
    // DİKKAT: yeni istemcide oyuncu panellerinin kullanıcı adı linkleri de
    // "username" sınıfı taşır (user-username-component); bunlar kimlik kaynağı
    // değildir — ilk panel üstteki oyuncuya aittir ve yanlış kişiyi döndürür.
    for (const sel of [
      'header a[href*="/member/"]',
      'nav a[href*="/member/"]',
      '.nav-menu-username',
      '.navigation-username'
    ]) {
      const all = document.querySelectorAll(sel);
      for (let i = 0; i < all.length; i++) {
        const el = all[i];
        if (inPlayerPanel(el)) continue;
        const href = el.getAttribute && el.getAttribute('href');
        if (href) {
          const m = /\/member\/([^/?#]+)/.exec(href);
          if (m && validUsername(m[1])) return m[1].toLowerCase();
        }
        const t = (el.textContent || '').trim();
        if (t && t.length < 40 && !/\s/.test(t) && validUsername(t)) return t.toLowerCase();
      }
    }
    // Paneller dışındaki ilk üye linki (eski istemci nav vb.)
    const links = document.querySelectorAll('a[href*="/member/"]');
    for (let i = 0; i < links.length; i++) {
      const a = links[i];
      if (inPlayerPanel(a)) continue;
      const m = /\/member\/([^/?#]+)/.exec(a.getAttribute('href') || '');
      if (m && validUsername(m[1])) return m[1].toLowerCase();
    }
    return null;
  }

  function colorOfPlayerNode(node) {
    // Yeni istemci: saat bileşeni saat rengini taşır
    // (clock-white / clock-black; theatre modunda clock-arrow … white/black)
    const clock = node.querySelector('[class*="clock"]');
    if (clock) {
      const cls = ' ' + (clock.className || '') + ' ';
      if (/\bblack\b/.test(cls)) return 'b';
      if (/\bwhite\b/.test(cls)) return 'w';
    }
    const cls = ' ' + (node.className || '') + ' ';
    if (/\bblack\b/.test(cls)) return 'b';
    if (/\bwhite\b/.test(cls)) return 'w';
    return null;
  }

  function playerIsBottom(node) {
    return /\bplayer-bottom\b/.test(node.className || '') ||
      !!node.closest('[class*="player-bottom"]');
  }

  function colorFromPosition(node, flipped) {
    // chess.com'un kendi formülü: panel konumu + tahta yönü → renk.
    // (play.js: position top → flipped ? white : black)
    return playerIsBottom(node) ? (flipped ? 'b' : 'w') : (flipped ? 'w' : 'b');
  }

  function userColor() {
    const me = loggedUser();
    const flipped = isFlipped();
    const nodes = Array.from(document.querySelectorAll(
      '.player-component, .board-player-default, [class*="player-component"], .player-bottom, .player-top'
    )).filter(isVisible);
    if (me) {
      for (const n of nodes) {
        const name = playerNameFrom(n);
        if (name && name === me) {
          return colorOfPlayerNode(n) || colorFromPosition(n, flipped);
        }
      }
      // Kimlik belli ama panele eşlenemedi: renk bilinmiyor.
      // Yanlış renge "tahmin" yürütüp rakibe öneri üretmektense boş bırak.
      return null;
    }
    // Kimlik okunamadı (misafir vb.): chess.com tahtayı oyuncunun rengine çevirir.
    return flipped ? 'b' : 'w';
  }

  function turnFromClock() {
    const els = document.querySelectorAll('.clock-player-turn, .clock-component.clock-player-turn');
    for (let i = 0; i < els.length; i++) {
      const el = els[i];
      if (!isVisible(el)) continue;
      const own = (el.className || '') + ' ' + ((el.parentElement && el.parentElement.className) || '');
      if (/clock-black|-black\b|\bblack\b/.test(own)) return 'b';
      if (/clock-white|-white\b|\bwhite\b/.test(own)) return 'w';
      // aktif saatin kardeşi üzerinden
      const box = el.closest('[class*="clock-black"], [class*="clock-white"]');
      if (box) {
        if (/clock-black/.test(box.className || '')) return 'b';
        if (/clock-white/.test(box.className || '')) return 'w';
      }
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
      if (!isVisible(n)) continue; // gizli sekmelerdeki eski oyunları sayma
      const san = (n.querySelector('.node-san, .san')?.textContent || '').trim();
      if (san && san !== '...') moves++;
    }
    if (!moves) return null;
    return moves % 2 === 0 ? 'w' : 'b';
  }

  function clockMs(which) {
    const sels = which === 'b'
      ? ['.clock-black', '[class*="clock-black"]']
      : ['.clock-white', '[class*="clock-white"]'];
    let root = null;
    for (const sel of sels) {
      const all = document.querySelectorAll(sel);
      for (let i = 0; i < all.length; i++) {
        if (isVisible(all[i])) { root = all[i]; break; }
      }
      if (root) break;
    }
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
    const modals = document.querySelectorAll('.game-over-modal-content, .game-over-modal, .board-modal-container .game-over');
    for (let i = 0; i < modals.length; i++) {
      const modal = modals[i];
      if (!isVisible(modal)) continue; // gizli sekmedeki eski oyunun modal'ı sayılmaz
      const cs = getComputedStyle(modal);
      if (cs.visibility !== 'hidden' && cs.display !== 'none') return true;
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
