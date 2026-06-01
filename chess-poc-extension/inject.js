(function () {
  'use strict';

  if (window.__chessPoCInjected) return;
  window.__chessPoCInjected = true;

  function dbg(m) {
    window.dispatchEvent(new CustomEvent('__chessPoCDebug', { detail: { msg: m } }));
  }

  function sendFEN(fen) {
    if (!fen || !fen.includes('/')) return;
    window.dispatchEvent(new CustomEvent('__chessPoCState', {
      detail: { fen: fen }
    }));
  }

  // --- METHOD 1: chess-board Web Component internal state ---
  function fromWebComponent() {
    try {
      const cb = document.querySelector('chess-board, wc-chess-board');
      if (!cb) return null;

      if (cb.fen && typeof cb.fen === 'string' && cb.fen.includes('/')) return cb.fen;

      const c = cb.component || cb.__vue_component__ || cb.game;
      if (c) {
        if (typeof c.fen === 'string' && c.fen.includes('/')) return c.fen;
        if (typeof c.getFEN === 'function') {
          const f = c.getFEN();
          if (f && f.includes('/')) return f;
        }
        if (c.position) return c.position;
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
              const m = cls.match(/^square-(\d{2})$/);
              if (m) {
                sq = m[1];
                break;
              }
            }
          }
          if (!sq) continue;

          let algSq = sq;
          if (/^\d{2}$/.test(sq)) {
            const file = parseInt(sq[0]);
            const rank = parseInt(sq[1]);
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
              const m = img.src.match(/\/([wb][kqrnbp])\.(png|webp|svg)/i);
              if (m) piece = m[1];
            }
          }
          if (!piece) piece = p.getAttribute('data-piece');

          if (piece && algSq) {
            board[algSq] = piece;
          }
        }
        if (Object.keys(board).length > 0) return boardToFEN(board);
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
        if (p) {
          if (e > 0) { fen += e; e = 0; }
          fen += map[p] || p;
        } else { e++; }
      }
      if (e > 0) fen += e;
      if (r > 1) fen += '/';
    }

    let activeColor = 'w';
    try {
      const turnEl = document.querySelector('.round-active, .turn-active, [class*="turn-active"], .is-turn, [class*="is-turn"]');
      if (turnEl) {
        if (turnEl.classList.contains('black') || turnEl.classList.contains('b') || turnEl.id.includes('black') || turnEl.className.includes('black')) {
          activeColor = 'b';
        }
      } else {
        const moves = document.querySelectorAll('wc-chess-board .move, .move-list-item, .move-node, [data-ply]');
        if (moves.length > 0) {
          const lastMove = moves[moves.length - 1];
          const plyAttr = lastMove.getAttribute('data-ply');
          if (plyAttr) {
            const ply = parseInt(plyAttr);
            if (ply % 2 === 1) {
              activeColor = 'b';
            }
          } else if (lastMove.classList.contains('white') || lastMove.querySelector('.white')) {
            activeColor = 'b';
          }
        }
      }
    } catch (e) {}

    return fen + ' ' + activeColor + ' KQkq - 0 1';
  }

  // --- METHOD 2: chess.com game object ---
  function fromGameObj() {
    try {
      // chess.com'un Pinia store'unda dolaş
      const app = document.querySelector('#board-layout-main');
      if (app && app.__vue_app__) {
        const ctx = app.__vue_app__._context;
        if (ctx && ctx.config && ctx.config.globalProperties) {
          const gp = ctx.config.globalProperties;
          const str = JSON.stringify(gp);
          const m = str.match(/((?:[rnbqkpRNBQKP1-8]{1,8}\/){7}[rnbqkpRNBQKP1-8]{1,8})\s+([wb])/);
          if (m) return m[1] + ' ' + m[2] + ' KQkq - 0 1';
        }
        // Pinia state'lerini dolaş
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

  // --- METHOD 3: attribute'ler ---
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
        // data-board-state JSON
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

  // --- METHOD 4: textContent'te FEN pattern ara ---
  function fromTextContent() {
    try {
      const main = document.getElementById('board-layout-main') ||
                   document.querySelector('.board') ||
                   document.querySelector('[class*="board"]');
      if (main) {
        const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT, null, false);
        let node;
        while (node = walker.nextNode()) {
          const m = node.textContent.match(/((?:[rnbqkpRNBQKP1-8]{1,8}\/){7}[rnbqkpRNBQKP1-8]{1,8})\s+([wb])/);
          if (m) return m[1] + ' ' + m[2] + ' KQkq - 0 1';
        }
      }
    } catch (e) {}
    return null;
  }

  // --- METHOD 5: window global ---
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

  // Tüm methodları dene
  function findFEN() {
    return fromWebComponent() || fromGameObj() || fromAttributes() || fromTextContent() || fromWindow();
  }

  let lastFEN = null;
  let noFENCount = 0;

  function poll() {
    const fen = findFEN();
    if (fen && fen !== lastFEN) {
      lastFEN = fen;
      noFENCount = 0;
      dbg('FEN bulundu: ' + fen.substring(0, 20) + '...');
      sendFEN(fen);
    } else if (!fen) {
      noFENCount++;
      if (noFENCount === 3) dbg('Board bulunamadı, chess.com oyun sayfasında mısınız?');
    }
  }

  // Sık poll: board hızlı güncellenir
  setInterval(poll, 400);
  setTimeout(poll, 50);
  setTimeout(poll, 150);
  setTimeout(poll, 300);
  setTimeout(poll, 600);
  setTimeout(poll, 1000);

  dbg('Inject aktif, board aranıyor...');
})();
