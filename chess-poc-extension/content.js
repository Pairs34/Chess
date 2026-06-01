(function () {
  'use strict';

  if (window.__chessPoCContentInjected) return;
  window.__chessPoCContentInjected = true;

  const STOCKFISH_URL = 'https://www.chess.com/r2/assets-chess-engine/Stockfish/stockfish-18-lite-single-7a33f10.js';

  let engine = null;
  let isAnalyzing = false;
  let lastBestMoveUCI = null;
  let lastSentFEN = null;
  let lastCompletedFEN = null;
  let bestmoveSkipCount = 0;
  let debugFEN = '-';
  let queuedFEN = null;
  let logs = [];
  let lastEvaluatedColor = null;

  function addLog(msg) {
    const time = new Date().toLocaleTimeString();
    const formatted = `[${time}] ${msg}`;
    logs.push(formatted);
    const logEl = document.getElementById('poc-logs');
    if (logEl) {
      logEl.textContent = logs.join('\n');
      logEl.scrollTop = logEl.scrollHeight;
    }
  }

  let observer = null;

  function watchBoard() {
    if (observer) observer.disconnect();
    const cb = document.querySelector('chess-board, wc-chess-board');
    if (!cb) return;
    observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === 'attributes' && m.attributeName === 'class') {
          addLog("Tahta yönü değişti, öneriler güncelleniyor...");
          if (lastSentFEN) {
            lastCompletedFEN = null;
            analyzeFen(lastSentFEN);
          }
          break;
        }
      }
    });
    observer.observe(cb, { attributes: true, attributeFilter: ['class'] });
  }

  function getLoggedUser() {
    if (window.chesscom && window.chesscom.user && window.chesscom.user.username) {
      return window.chesscom.user.username.toLowerCase();
    }
    if (window.Config && window.Config.user && window.Config.user.username) {
      return window.Config.user.username.toLowerCase();
    }
    const selectors = [
      '.nav-menu-username',
      '.user-username-component',
      '.navigation-username',
      '.nav-link-profile-name',
      'a[href*="/member/"] span',
      'a[href*="/member/"]'
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el) {
        const text = el.textContent ? el.textContent.trim() : '';
        if (text && text.length > 2 && !text.includes(' ') && !text.includes('\n')) {
          return text.toLowerCase();
        }
        if (el.tagName === 'A') {
          const href = el.getAttribute('href');
          const match = href.match(/\/member\/([^/]+)/);
          if (match) return match[1].toLowerCase();
        }
      }
    }
    return null;
  }

  function getUserColor() {
    try {
      const loggedUser = getLoggedUser();
      if (loggedUser) {
        const players = document.querySelectorAll('.player-component, .board-player-default, .board-player-user');
        for (const p of players) {
          const userEl = p.querySelector('.user-username-component, .player-username-link, a[href*="/member/"]');
          if (userEl) {
            const name = userEl.textContent.trim().toLowerCase();
            let nameFromHref = '';
            const link = userEl.tagName === 'A' ? userEl : userEl.querySelector('a');
            if (link) {
              const href = link.getAttribute('href');
              if (href) {
                const match = href.match(/\/member\/([^/]+)/);
                if (match) nameFromHref = match[1].toLowerCase();
              }
            }
            if (name === loggedUser || nameFromHref === loggedUser) {
              if (p.querySelector('.clock-black, .black, [class*="clock-black"]')) {
                return 'b';
              }
              if (p.querySelector('.clock-white, .white, [class*="clock-white"]')) {
                return 'w';
              }
            }
          }
        }
      }
    } catch (e) {}

    const cb = document.querySelector('chess-board, wc-chess-board') ||
               document.querySelector('.board') ||
               document.querySelector('#board-layout-main');
    if (cb) {
      if (cb.classList.contains('flipped') || 
          cb.classList.contains('board-flipped') || 
          cb.querySelector('.flipped, .board-flipped') ||
          document.querySelector('.board-flipped, [class*="board-flipped"]') ||
          cb.getAttribute('flipped') === 'true' ||
          cb.getAttribute('orientation') === 'black') {
        return 'b';
      }
    }
    return 'w';
  }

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
      #poc-header { font-weight: bold; color: #e94560; margin-bottom: 6px; font-size: 13px; cursor: move; }
      #poc-status { color: #ffd460; margin-bottom: 4px; }
      #poc-move { font-size: 16px; font-weight: bold; color: #4ecca3; margin: 6px 0; }
      #poc-fen { color: #888; font-size: 9px; word-break: break-all; margin-top: 4px; }
      #poc-debug { color: #666; font-size: 9px; word-break: break-all; margin-top: 2px; }
      #poc-pv { color: #888; font-size: 10px; margin-top: 2px; }
      .chess-poc-highlight-from {
        position: fixed; pointer-events: none; z-index: 99;
        border-radius: 50%; background: rgba(78, 204, 163, 0.4);
        box-shadow: 0 0 20px rgba(78, 204, 163, 0.5), inset 0 0 15px rgba(78, 204, 163, 0.3);
        animation: poc-pulse-from 1.2s ease-in-out infinite;
      }
      .chess-poc-highlight-to {
        position: fixed; pointer-events: none; z-index: 99;
        border-radius: 50%; background: rgba(233, 69, 96, 0.45);
        box-shadow: 0 0 25px rgba(233, 69, 96, 0.6), inset 0 0 15px rgba(233, 69, 96, 0.3);
        animation: poc-pulse-to 1.2s ease-in-out infinite;
      }
      .chess-poc-label {
        position: fixed; pointer-events: none; z-index: 101;
        background: rgba(26, 26, 46, 0.9); border: 1px solid #4ecca3;
        border-radius: 6px; padding: 3px 8px; color: #4ecca3;
        font-size: 13px; font-weight: bold; font-family: 'Courier New', monospace;
        white-space: nowrap; box-shadow: 0 2px 10px rgba(0,0,0,0.5);
      }
      .chess-poc-label .label-arrow { color: #e94560; margin: 0 4px; }
      @keyframes poc-pulse-from { 0%,100% { transform: scale(1); opacity: 0.7; } 50% { transform: scale(1.15); opacity: 1; } }
      @keyframes poc-pulse-to { 0%,100% { transform: scale(1); opacity: 0.7; } 50% { transform: scale(1.2); opacity: 1; } }
      .poc-switch {
        position: relative; display: inline-block; width: 34px; height: 20px;
      }
      .poc-switch input {
        opacity: 0; width: 0; height: 0;
      }
      .poc-slider {
        position: absolute; cursor: pointer; top: 0; left: 0; right: 0; bottom: 0;
        background-color: #555; transition: .3s; border-radius: 20px;
      }
      .poc-slider:before {
        position: absolute; content: ""; height: 14px; width: 14px;
        left: 3px; bottom: 3px; background-color: white; transition: .3s;
        border-radius: 50%;
      }
      .poc-switch input:checked + .poc-slider {
        background-color: #e94560;
      }
      .poc-switch input:checked + .poc-slider:before {
        transform: translateX(14px);
      }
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
      
      <div style="margin-top: 8px; display: flex; align-items: center; justify-content: space-between; border-top: 1px solid #333; padding-top: 6px;">
        <span style="color: #ccc; font-size: 11px;">Rakip Önerileri</span>
        <label class="poc-switch">
          <input type="checkbox" id="poc-toggle-opponent" checked>
          <span class="poc-slider"></span>
        </label>
      </div>

      <div style="margin-top: 8px; border-top: 1px solid #e94560; padding-top: 8px;">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
          <span style="font-weight: bold; color: #e94560; font-size: 11px;">Sistem Günlüğü (Logs)</span>
          <button id="poc-copy-logs" style="background: #e94560; color: #fff; border: none; padding: 2px 6px; border-radius: 4px; cursor: pointer; font-size: 10px; font-family: monospace;">Kopyala</button>
        </div>
        <div id="poc-logs" style="height: 120px; overflow-y: auto; background: #0f0f1b; padding: 6px; border-radius: 4px; color: #4ecca3; font-size: 9px; white-space: pre-wrap; word-break: break-all; font-family: monospace;"></div>
      </div>
    `;
    document.body.appendChild(panel);

    const savedLeft = localStorage.getItem('poc-panel-left');
    const savedTop = localStorage.getItem('poc-panel-top');
    if (savedLeft !== null && savedTop !== null) {
      panel.style.left = savedLeft;
      panel.style.top = savedTop;
      panel.style.bottom = 'auto';
      panel.style.right = 'auto';
    }

    const savedOpponent = localStorage.getItem('poc-allow-opponent');
    const toggleOpponent = document.getElementById('poc-toggle-opponent');
    if (toggleOpponent && savedOpponent !== null) {
      toggleOpponent.checked = savedOpponent === 'true';
    }

    let isDragging = false;
    let offsetX = 0;
    let offsetY = 0;
    const header = document.getElementById('poc-header');
    
    header.addEventListener('mousedown', (e) => {
      isDragging = true;
      offsetX = e.clientX - panel.offsetLeft;
      offsetY = e.clientY - panel.offsetTop;
      e.preventDefault();
    });

    document.addEventListener('mousemove', (e) => {
      if (!isDragging) return;
      const leftVal = (e.clientX - offsetX) + 'px';
      const topVal = (e.clientY - offsetY) + 'px';
      panel.style.left = leftVal;
      panel.style.top = topVal;
      panel.style.bottom = 'auto';
      panel.style.right = 'auto';
      localStorage.setItem('poc-panel-left', leftVal);
      localStorage.setItem('poc-panel-top', topVal);
    });

    document.addEventListener('mouseup', () => {
      isDragging = false;
    });

    if (toggleOpponent) {
      toggleOpponent.addEventListener('change', () => {
        localStorage.setItem('poc-allow-opponent', toggleOpponent.checked);
        addLog(`Rakip önerileri: ${toggleOpponent.checked ? 'Açık' : 'Kapalı'}`);
        if (lastSentFEN) {
          lastCompletedFEN = null;
          analyzeFen(lastSentFEN);
        }
      });
    }

    const copyBtn = document.getElementById('poc-copy-logs');
    if (copyBtn) {
      copyBtn.addEventListener('click', () => {
        navigator.clipboard.writeText(logs.join('\n')).then(() => {
          const oldText = copyBtn.textContent;
          copyBtn.textContent = 'Kopyalandı!';
          setTimeout(() => { copyBtn.textContent = oldText; }, 1500);
        });
      });
    }
  }

  function txt(id, s) { const e = document.getElementById(id); if (e) e.textContent = s; }

  async function analyzeFen(fen) {
    if (!fen) return;
    if (!engine) {
      await startEngine();
      if (!engine) return;
    }
    const userColor = getUserColor();
    if (fen === lastCompletedFEN && userColor === lastEvaluatedColor) {
      txt('poc-debug', '✓ zaten analiz edildi');
      return;
    }

    const parts = fen.split(' ');
    const activeColor = parts[1] || 'w';
    const isOpponentTurn = activeColor !== userColor;

    const toggleOpponent = document.getElementById('poc-toggle-opponent');
    const allowOpponent = toggleOpponent ? toggleOpponent.checked : true;

    if (isOpponentTurn && !allowOpponent) {
      clearOverlay();
      txt('poc-move', 'Rakip Sırası');
      txt('poc-status', 'Rakip bekleniyor...');
      addLog(`Rakip sırası (${activeColor.toUpperCase()}). Öneriler kapatıldı.`);
      if (isAnalyzing && engine) {
        engine.postMessage('stop');
      }
      isAnalyzing = false;
      queuedFEN = null;
      lastCompletedFEN = fen;
      lastEvaluatedColor = userColor;
      return;
    }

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
    addLog(`Konum analiz ediliyor (${activeColor.toUpperCase()}): ${fen}`);

    try {
      engine.postMessage('position fen ' + fen);
      engine.postMessage('go depth 20 movetime 3000');
      isAnalyzing = true;
      lastEvaluatedColor = userColor;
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
    const isFlipped = bi.el.classList.contains('flipped') || bi.el.classList.contains('board-flipped');
    const f = sq.charCodeAt(0) - 97, r = parseInt(sq[1]) - 1;
    const cw = bi.rect.width / 8, ch = bi.rect.height / 8;
    let fileIdx = f;
    let rankIdx = 7 - r;
    if (isFlipped) {
      fileIdx = 7 - f;
      rankIdx = r;
    }
    return { x: bi.rect.left + fileIdx * cw + cw / 2, y: bi.rect.top + rankIdx * ch + ch / 2, w: cw, h: ch };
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
    svg.setAttribute('class', 'chess-poc-arrow');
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
    addLog('Stockfish motoru yükleniyor...');
    try {
      engine = new Worker(STOCKFISH_URL);
      engine.onmessage = (e) => {
        const msg = e.data;
        if (msg === 'readyok') {
          txt('poc-status', 'Motor hazır');
          addLog('Stockfish motoru hazır.');
          return;
        }
        if (typeof msg === 'string' && msg.startsWith('bestmove')) {
          isAnalyzing = false;
          if (queuedFEN) {
            const nextFEN = queuedFEN;
            queuedFEN = null;
            analyzeFen(nextFEN);
            return;
          }
          const parts = lastSentFEN ? lastSentFEN.split(' ') : [];
          const activeColor = parts[1] || 'w';
          const userColor = getUserColor();
          const isOpponentTurn = activeColor !== userColor;
          const toggleOpponent = document.getElementById('poc-toggle-opponent');
          const allowOpponent = toggleOpponent ? toggleOpponent.checked : true;
          if (isOpponentTurn && !allowOpponent) {
            clearOverlay();
            return;
          }
          const bm = msg.split(' ')[1];
          if (bm && bm !== '(none)') {
            txt('poc-move', `Öneri: ${bm.substring(0,2)}-${bm.substring(2,4)}`);
            addLog(`Hamle önerildi: ${bm}`);
            lastBestMoveUCI = bm;
            showSuggestion(bm);
          } else {
            clearOverlay();
            txt('poc-move', 'Öneri: -');
            addLog('Hamle önerilemedi.');
          }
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
        addLog('Motor hatası oluştu!');
        engine = null;
        isAnalyzing = false;
        queuedFEN = null;
      };
      engine.postMessage('uci');
      engine.postMessage('isready');
      engine.postMessage('ucinewgame');
      engine.postMessage('setoption name Hash value 64');
      engine.postMessage('setoption name Threads value 1');
    } catch (e) {
      txt('poc-status', 'Motor hatası: ' + e.message);
      addLog('Motor başlatılamadı: ' + e.message);
    }
  }

  window.addEventListener('__chessPoCState', (e) => {
    const fen = e.detail && e.detail.fen;
    if (fen && fen.includes('/') && fen !== lastCompletedFEN) {
      txt('poc-debug', 'FEN event alındı, uzunluk: ' + fen.length);
      watchBoard();
      analyzeFen(fen);
    }
  });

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
    watchBoard();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
