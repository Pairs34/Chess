(function () {
  'use strict';

  const STOCKFISH_URL = 'https://www.chess.com/r2/assets-chess-engine/Stockfish/stockfish-18-lite-single-7a33f10.js';

  let engine = null;
  let isAnalyzing = false;
  let lastBestMoveUCI = null;
  let lastSentFEN = null;
  let lastCompletedFEN = null;
  let bestmoveSkipCount = 0;
  let debugFEN = '-';
  let queuedFEN = null;

  // Panel
  function createPanel() {
    if (document.getElementById('chess-poc-panel')) return;
    const style = document.createElement('style');
    style.id = 'chess-poc-styles';
    style.textContent = `
      #chess-poc-panel {
        position: fixed; bottom: 10px; right: 10px; width: 320px;
        background: #1a1a2e; color: #eee;
        font-family: 'Courier New', monospace; font-size: 12px;
        z-index: 999999; border: 1px solid #e94560;
        border-radius: 8px; padding: 10px;
        box-shadow: 0 4px 20px rgba(0,0,0,0.8); opacity: 0.95;
      }
      #poc-header { font-weight: bold; color: #e94560; margin-bottom: 6px; font-size: 13px; }
      #poc-status { color: #ffd460; margin-bottom: 4px; }
      #poc-move { font-size: 16px; font-weight: bold; color: #4ecca3; margin: 6px 0; }
      #poc-fen { color: #888; font-size: 9px; word-break: break-all; margin-top: 4px; }
      #poc-debug { color: #666; font-size: 9px; word-break: break-all; margin-top: 2px; }
      #poc-pv { color: #888; font-size: 10px; margin-top: 2px; }
      .chess-poc-highlight-from {
        position: absolute; pointer-events: none; z-index: 99;
        border-radius: 50%; background: rgba(78, 204, 163, 0.4);
        box-shadow: 0 0 20px rgba(78, 204, 163, 0.5), inset 0 0 15px rgba(78, 204, 163, 0.3);
        animation: poc-pulse-from 1.2s ease-in-out infinite;
      }
      .chess-poc-highlight-to {
        position: absolute; pointer-events: none; z-index: 99;
        border-radius: 50%; background: rgba(233, 69, 96, 0.45);
        box-shadow: 0 0 25px rgba(233, 69, 96, 0.6), inset 0 0 15px rgba(233, 69, 96, 0.3);
        animation: poc-pulse-to 1.2s ease-in-out infinite;
      }
      .chess-poc-label {
        position: absolute; pointer-events: none; z-index: 101;
        background: rgba(26, 26, 46, 0.9); border: 1px solid #4ecca3;
        border-radius: 6px; padding: 3px 8px; color: #4ecca3;
        font-size: 13px; font-weight: bold; font-family: 'Courier New', monospace;
        white-space: nowrap; box-shadow: 0 2px 10px rgba(0,0,0,0.5);
      }
      .chess-poc-label .label-arrow { color: #e94560; margin: 0 4px; }
      @keyframes poc-pulse-from { 0%,100% { transform: scale(1); opacity: 0.7; } 50% { transform: scale(1.15); opacity: 1; } }
      @keyframes poc-pulse-to { 0%,100% { transform: scale(1); opacity: 0.7; } 50% { transform: scale(1.2); opacity: 1; } }
    `;
    document.head.appendChild(style);

    const panel = document.createElement('div');
    panel.id = 'chess-poc-panel';
    panel.innerHTML = `
      <div id="poc-header">♜ Chess PoC</div>
      <div id="poc-status">Bekleniyor...</div>
      <div id="poc-move"></div>
      <div id="poc-debug"></div>
      <div id="poc-fen"></div>
      <div id="poc-pv"></div>
    `;
    document.body.appendChild(panel);
  }

  function txt(id, s) { const e = document.getElementById(id); if (e) e.textContent = s; }

  async function analyzeFen(fen) {
    if (!fen) return;
    if (!engine) {
      await startEngine();
      if (!engine) return;
    }
    if (fen === lastCompletedFEN) { txt('poc-debug', '✓ zaten analiz edildi'); return; }

    if (isAnalyzing) {
      queuedFEN = fen;
      engine.postMessage('stop');
      txt('poc-debug', 'Analiz durduruluyor, yeni hamle kuyruğa alındı...');
      return;
    }

    lastSentFEN = fen;
    debugFEN = fen;
    txt('poc-fen', 'FEN: ' + fen);
    txt('poc-debug', 'Yeni pozisyon analiz ediliyor...');
    txt('poc-status', 'Analiz ediliyor...');

    try {
      engine.postMessage('position fen ' + fen);
      engine.postMessage('go depth 20 movetime 3000');
      isAnalyzing = true;
    } catch (e) { isAnalyzing = false; }
  }

  // Board overlay
  function boardRect() {
    const el = document.querySelector('chess-board, wc-chess-board') ||
               document.querySelector('.board') ||
               document.querySelector('#board-layout-main') ||
               document.querySelector('[class*="board-layout-main"]');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return (r.width > 100 && r.height > 100) ? { el, rect: r } : null;
  }

  function sqPos(sq) {
    const bi = boardRect();
    if (!bi) return null;
    const f = sq.charCodeAt(0) - 97, r = parseInt(sq[1]) - 1;
    const cw = bi.rect.width / 8, ch = bi.rect.height / 8;
    return { x: bi.rect.left + f * cw + cw / 2, y: bi.rect.top + (7 - r) * ch + ch / 2, w: cw, h: ch };
  }

  function clearOverlay() {
    document.querySelectorAll('.chess-poc-arrow, .chess-poc-highlight-from, .chess-poc-highlight-to, .chess-poc-label').forEach(e => e.remove());
  }

  const PIECE_SYMS = { 'wk':'♔','wq':'♕','wr':'♖','wb':'♗','wn':'♘','wp':'♙','bk':'♚','bq':'♛','br':'♜','bb':'♝','bn':'♞','bp':'♟' };

  function algToNumeric(alg) {
    if (!alg || alg.length !== 2) return null;
    const file = alg.charCodeAt(0) - 97 + 1;
    const rank = parseInt(alg[1]);
    if (file >= 1 && file <= 8 && rank >= 1 && rank <= 8) {
      return `${file}${rank}`;
    }
    return null;
  }

  function showSuggestion(uci) {
    clearOverlay();
    if (!uci || uci === '(none)') return;
    const from = uci.substring(0, 2), to = uci.substring(2, 4);
    const fp = sqPos(from), tp = sqPos(to);
    if (!fp || !tp) return;

    [fp, tp].forEach((p, i) => {
      const d = document.createElement('div');
      d.className = i === 0 ? 'chess-poc-highlight-from' : 'chess-poc-highlight-to';
      Object.assign(d.style, { left: (p.x - p.w / 2) + 'px', top: (p.y - p.h / 2) + 'px', width: p.w + 'px', height: p.h + 'px' });
      document.body.appendChild(d);
    });

    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', '100%'); svg.setAttribute('height', '100%');
    svg.style.position = 'fixed'; svg.style.top = '0'; svg.style.left = '0';
    svg.style.pointerEvents = 'none'; svg.style.zIndex = '100';
    const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
    defs.innerHTML = '<marker id="poc-ah" markerWidth="14" markerHeight="10" refX="14" refY="5" orient="auto"><polygon points="0 0,14 5,0 10" fill="#4ecca3" opacity="0.9"/></marker>';
    svg.appendChild(defs);
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    Object.entries({ x1: fp.x, y1: fp.y, x2: tp.x, y2: tp.y, stroke: '#4ecca3', 'stroke-width': '5', 'stroke-linecap': 'round', 'stroke-dasharray': '8,4', 'marker-end': 'url(#poc-ah)', opacity: '0.9' }).forEach(([k, v]) => line.setAttribute(k, v));
    svg.appendChild(line);
    document.body.appendChild(svg);

    let sym = '?';
    try {
      const cb = document.querySelector('chess-board, wc-chess-board');
      if (cb) {
        const root = cb.shadowRoot || cb;
        const numSq = algToNumeric(from);
        const e2 = root.querySelector(`[data-square="${from}"], [data-square="${numSq}"], .square-${numSq}`);
        if (e2) {
          let piece = null;
          for (const cls of e2.classList) {
            if (cls.length === 2 && (cls.startsWith('w') || cls.startsWith('b'))) {
              piece = cls;
              break;
            }
          }
          if (!piece) {
            const img = e2.querySelector('img');
            if (img) {
              const m = img.src.match(/\/([wb][kqrnbp])\./i);
              if (m) piece = m[1];
            }
          }
          if (!piece) piece = e2.getAttribute('data-piece');
          if (piece) sym = PIECE_SYMS[piece] || '?';
        }
      }
    } catch (e) {}

    const label = document.createElement('div');
    label.className = 'chess-poc-label';
    label.innerHTML = `<span style="font-size:18px">${sym}</span><span class="label-arrow">→</span><span>${to}</span>`;
    label.style.left = (tp.x + tp.w / 2 + 8) + 'px';
    label.style.top = (tp.y - tp.h / 2 - 6) + 'px';
    document.body.appendChild(label);
  }

  async function startEngine() {
    if (engine) return;
    txt('poc-status', 'Stockfish yükleniyor...');
    try {
      engine = new Worker(STOCKFISH_URL);
      engine.onmessage = (e) => {
        const msg = e.data;
        if (msg === 'readyok') { txt('poc-status', 'Motor hazır'); return; }
        if (typeof msg === 'string' && msg.startsWith('bestmove')) {
          isAnalyzing = false;
          if (queuedFEN) {
            const nextFEN = queuedFEN;
            queuedFEN = null;
            analyzeFen(nextFEN);
            return;
          }
          const bm = msg.split(' ')[1];
          if (bm && bm !== '(none)') {
            txt('poc-move', `Öneri: ${bm.substring(0,2)}-${bm.substring(2,4)}`);
            lastBestMoveUCI = bm;
            showSuggestion(bm);
          } else { clearOverlay(); txt('poc-move', 'Öneri: -'); }
          lastCompletedFEN = lastSentFEN;
          txt('poc-status', '✓ Hazır');
          txt('poc-debug', 'Son pozisyon analiz edildi. Yeni hamle bekleniyor...');
        }
        if (typeof msg === 'string' && msg.includes('info depth')) {
          const d = msg.match(/depth (\d+)/), cp = msg.match(/cp (-?\d+)/), mate = msg.match(/mate (-?\d+)/);
          const pv = msg.match(/pv (.+)/);
          let s = '';
          if (d) s += `D${d[1]}`;
          if (cp) s += ` ${(+cp[1] > 0 ? '+' : '') + cp[1]}`;
          if (mate) s += ` Mate in ${Math.abs(mate[1])}`;
          if (d && parseInt(d[1]) > 3) txt('poc-status', s);
          if (pv) txt('poc-pv', 'PV: ' + pv[1].substring(0, 60));
        }
      };
      engine.onerror = () => {
        txt('poc-status', 'Motor hatası');
        engine = null;
        isAnalyzing = false;
        queuedFEN = null;
      };
      engine.postMessage('uci');
      engine.postMessage('isready');
      engine.postMessage('ucinewgame');
      engine.postMessage('setoption name Hash value 64');
      engine.postMessage('setoption name Threads value 1');
    } catch (e) { txt('poc-status', 'Motor hatası: ' + e.message); }
  }

  // inject.js'den gelen FEN eventi
  window.addEventListener('__chessPoCState', (e) => {
    const fen = e.detail && e.detail.fen;
    if (fen && fen.includes('/') && fen !== lastCompletedFEN) {
      txt('poc-debug', 'FEN event alındı, uzunluk: ' + fen.length);
      analyzeFen(fen);
    }
  });

  // inject.js'den gelen debug mesajları
  window.addEventListener('__chessPoCDebug', (e) => {
    if (e.detail && e.detail.msg) {
      txt('poc-debug', e.detail.msg);
    }
  });

  function injectScript() {
    const s = document.createElement('script');
    s.src = chrome.runtime.getURL('inject.js');
    s.onload = () => s.remove();
    (document.head || document.documentElement).appendChild(s);
  }

  function init() {
    createPanel();
    txt('poc-status', 'Başlatılıyor...');
    txt('poc-debug', 'inject.js yükleniyor...');
    injectScript();
    startEngine();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
