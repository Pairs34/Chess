(function () {
  'use strict';

  const S = window.ChessStealth;
  if (!S || S.isInjected('content-poc')) return;
  S.markInjected('content-poc');
  const EXT_ID = 'poc';
  if (!S.isPrimaryExtension(EXT_ID)) return;
  const EVT = S.events;
  const sk = S.storageKey.bind(S);
  const ov = S.overlayClass.bind(S);

  const STOCKFISH_URL = 'https://www.chess.com/r2/assets-chess-engine/Stockfish/stockfish-18-lite-single-7a33f10.js';

  let engine = null;
  let isAnalyzing = false;
  let lastBestMoveUCI = null;
  let lastSentFEN = null;
  let lastCompletedFEN = null;
  let lastActiveColor = null;
  let queuedFEN = null;
  let logs = [];
  let lastEvaluatedColor = null;
  let lastInjectActiveColor = null;
  let lastGameLive = false;
  let cachedBoardOrientation = null;
  let observer = null;

  function addLog(msg) {
    const time = new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    logs.push({ time: time, msg: msg });
    if (window.ChessPanelUI) ChessPanelUI.renderLogs(logs);
  }

  function requestFreshState() {
    S.dispatch(EVT.reqState);
  }

  function broadcastState() {
    try {
      chrome.runtime.sendMessage({
        type: 'pocState',
        data: {
          status: (document.getElementById('poc-status') || {}).textContent || '',
          engine: engine ? 'Hazır' : 'Yükleniyor',
          bestMove: lastBestMoveUCI || '—'
        }
      });
    } catch (e) {}
  }

  function txt(id, s) {
    const e = document.getElementById(id);
    if (!e) return;
    if (id === 'poc-move' && window.ChessPanelUI) {
      e.textContent = ChessPanelUI.formatMoveDisplay(s);
    } else {
      e.textContent = s;
    }
    if (id === 'poc-status' || id === 'poc-move') broadcastState();
  }

  function updateTurnLine() {
    const user = getUserColor();
    const active = lastSentFEN ? getActiveColor(lastSentFEN) : null;
    const el = document.getElementById('poc-turn-line');
    if (!el) return;
    const colorLabel = user === 'b' ? '♟ Siyah' : '♙ Beyaz';
    if (!lastGameLive) {
      el.textContent = colorLabel + ' · Oyun bekleniyor';
      return;
    }
    if (active === user) {
      el.textContent = colorLabel + ' · Sıra sende';
    } else if (active) {
      el.textContent = colorLabel + ' · Rakip sırası';
    } else {
      el.textContent = colorLabel;
    }
  }

  function getLoggedUser() {
    if (window.chesscom && window.chesscom.user && window.chesscom.user.username) {
      return window.chesscom.user.username.toLowerCase();
    }
    if (window.Config && window.Config.user && window.Config.user.username) {
      return window.Config.user.username.toLowerCase();
    }
    const selectors = [
      '.nav-menu-username', '.user-username-component', '.navigation-username',
      '.nav-link-profile-name', 'a[href*="/member/"] span', 'a[href*="/member/"]'
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const text = el.textContent ? el.textContent.trim() : '';
      if (text && text.length > 2 && !text.includes(' ') && !text.includes('\n')) {
        return text.toLowerCase();
      }
      if (el.tagName === 'A') {
        const href = el.getAttribute('href');
        const match = href && href.match(/\/member\/([^/]+)/);
        if (match) return match[1].toLowerCase();
      }
    }
    return null;
  }

  function getUserColorFromPlayers() {
    try {
      const loggedUser = getLoggedUser();
      if (!loggedUser) return null;
      const players = document.querySelectorAll('.player-component, .board-player-default, .board-player-user, .player-bottom, .player-top');
      for (const p of players) {
        const userEl = p.querySelector('.user-username-component, .player-username-link, a[href*="/member/"]');
        if (!userEl) continue;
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
        if (name !== loggedUser && nameFromHref !== loggedUser) continue;
        if (p.querySelector('.clock-black, .black, [class*="clock-black"]')) return 'b';
        if (p.querySelector('.clock-white, .white, [class*="clock-white"]')) return 'w';
        const isBottom = p.classList.contains('player-bottom') ||
          p.closest('.board-layout-player-bottom, .player-bottom-component, [class*="player-bottom"]');
        if (isBottom) return cachedBoardOrientation || 'w';
        const isTop = p.classList.contains('player-top') ||
          p.closest('.board-layout-player-top, .player-top-component, [class*="player-top"]');
        if (isTop) return cachedBoardOrientation === 'b' ? 'w' : 'b';
      }
    } catch (e) {}
    return null;
  }

  function getUserColorFromBoardFlip() {
    const cb = document.querySelector('chess-board, wc-chess-board') ||
               document.querySelector('.board') ||
               document.querySelector('#board-layout-main');
    if (!cb) return null;
    if (cb.classList.contains('flipped') || cb.classList.contains('board-flipped') ||
        cb.querySelector('.flipped, .board-flipped') ||
        document.querySelector('.board-flipped, [class*="board-flipped"]') ||
        cb.getAttribute('flipped') === 'true' || cb.getAttribute('orientation') === 'black') {
      return 'b';
    }
    return 'w';
  }

  function getUserColor() {
    const fromPlayers = getUserColorFromPlayers();
    if (fromPlayers) {
      cachedBoardOrientation = fromPlayers;
      return fromPlayers;
    }
    if (cachedBoardOrientation === 'b' || cachedBoardOrientation === 'w') {
      return cachedBoardOrientation;
    }
    return getUserColorFromBoardFlip() || 'w';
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

  function getActiveColor(fen) {
    const clock = getActiveColorFromClocks();
    if (clock) return clock;
    const fromList = getActiveColorFromMoveList();
    if (fromList) return fromList;
    if (lastInjectActiveColor === 'b' || lastInjectActiveColor === 'w') return lastInjectActiveColor;
    const fenActive = fen && fen.split(' ')[1];
    if (fenActive === 'b' || fenActive === 'w') return fenActive;
    return 'w';
  }

  function isUsersTurn(fen) {
    if (!fen) return false;
    return getActiveColor(fen) === getUserColor();
  }

  function shouldSkipAnalysis(fen) {
    if (fen === lastSentFEN && isAnalyzing) return true;
    if (fen !== lastCompletedFEN) return false;
    if (getActiveColor(fen) !== lastActiveColor) return false;
    if (getUserColor() !== lastEvaluatedColor) return false;
    return true;
  }

  function watchBoard() {
    if (observer) observer.disconnect();
    const cb = document.querySelector('chess-board, wc-chess-board');
    if (!cb) return;
    observer = new MutationObserver(function () {
      const prev = cachedBoardOrientation;
      cachedBoardOrientation = getUserColorFromBoardFlip();
      if (cachedBoardOrientation !== prev && lastSentFEN) {
        lastCompletedFEN = null;
        updateTurnLine();
        if (lastGameLive) analyzeFen(lastSentFEN);
      }
    });
    observer.observe(cb, { attributes: true, attributeFilter: ['class', 'orientation', 'flipped'] });
  }

  function createPanel() {
    const panelId = ChessPanelUI.panelId();
    if (document.getElementById(panelId)) return;
    ChessPanelUI.injectStyles();

    const panel = document.createElement('div');
    panel.id = panelId;
    panel.className = 'chess-ui-panel';
    panel.setAttribute('data-cfx', S.ns);
    panel.innerHTML = ChessPanelUI.buildPanelHtml();
    document.body.appendChild(panel);

    S.migrateStorage('poc-panel-left', 'panel-left');
    S.migrateStorage('poc-panel-top', 'panel-top');
    S.migrateStorage('poc-allow-opponent', 'allow-opponent');
    const savedLeft = localStorage.getItem(sk('panel-left'));
    const savedTop = localStorage.getItem(sk('panel-top'));
    if (savedLeft !== null && savedTop !== null) {
      panel.style.left = savedLeft;
      panel.style.top = savedTop;
      panel.style.bottom = 'auto';
      panel.style.right = 'auto';
    }

    const toggleOpponent = document.getElementById('poc-toggle-opponent');
    const savedOpponent = localStorage.getItem(sk('allow-opponent'));
    if (toggleOpponent && savedOpponent !== null) {
      toggleOpponent.checked = savedOpponent === 'true';
    }

    let isDragging = false;
    let offsetX = 0;
    let offsetY = 0;
    const header = document.getElementById('poc-header');
    header.addEventListener('mousedown', function (e) {
      isDragging = true;
      offsetX = e.clientX - panel.offsetLeft;
      offsetY = e.clientY - panel.offsetTop;
      e.preventDefault();
    });
    document.addEventListener('mousemove', function (e) {
      if (!isDragging) return;
      const leftVal = (e.clientX - offsetX) + 'px';
      const topVal = (e.clientY - offsetY) + 'px';
      panel.style.left = leftVal;
      panel.style.top = topVal;
      panel.style.bottom = 'auto';
      panel.style.right = 'auto';
      localStorage.setItem(sk('panel-left'), leftVal);
      localStorage.setItem(sk('panel-top'), topVal);
    });
    document.addEventListener('mouseup', function () { isDragging = false; });

    if (toggleOpponent) {
      toggleOpponent.addEventListener('change', function () {
        localStorage.setItem(sk('allow-opponent'), toggleOpponent.checked);
        addLog('Rakip önerileri: ' + (toggleOpponent.checked ? 'Açık' : 'Kapalı'));
        lastCompletedFEN = null;
        if (lastSentFEN && lastGameLive) analyzeFen(lastSentFEN);
      });
    }
  }

  async function analyzeFen(fen) {
    if (!fen) return;
    if (!engine) {
      await startEngine();
      if (!engine) return;
    }
    if (!lastGameLive) {
      clearOverlay();
      txt('poc-status', 'Oyun bekleniyor…');
      txt('poc-move', '—');
      updateTurnLine();
      return;
    }
    if (shouldSkipAnalysis(fen)) return;

    const userColor = getUserColor();
    const activeColor = getActiveColor(fen);
    lastActiveColor = activeColor;
    const isOpponentTurn = activeColor !== userColor;
    const toggleOpponent = document.getElementById('poc-toggle-opponent');
    const allowOpponent = toggleOpponent ? toggleOpponent.checked : false;

    if (isOpponentTurn && !allowOpponent) {
      clearOverlay();
      txt('poc-move', '—');
      txt('poc-status', 'Rakip sırası');
      txt('poc-eval', '');
      addLog('Rakip sırası (' + activeColor.toUpperCase() + ')');
      updateTurnLine();
      if (isAnalyzing && engine) engine.postMessage('stop');
      isAnalyzing = false;
      queuedFEN = null;
      lastSentFEN = fen;
      lastCompletedFEN = fen;
      lastEvaluatedColor = userColor;
      return;
    }

    if (isAnalyzing) {
      if (fen === lastSentFEN || fen === queuedFEN) return;
      queuedFEN = fen;
      engine.postMessage('stop');
      return;
    }

    lastSentFEN = fen;
    txt('poc-status', 'Analiz ediliyor…');
    addLog('Analiz (' + activeColor.toUpperCase() + ', sen: ' + userColor.toUpperCase() + ')');
    updateTurnLine();

    try {
      engine.postMessage('position fen ' + fen);
      engine.postMessage('go depth 20 movetime 3000');
      isAnalyzing = true;
      lastEvaluatedColor = userColor;
    } catch (e) {
      isAnalyzing = false;
    }
  }

  function boardRect() {
    const el = document.querySelector('chess-board, wc-chess-board') ||
               document.getElementById('board-play-computer') ||
               document.getElementById('board-single') ||
               document.querySelector('#board-layout-main');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return (r.width > 100 && r.height > 100) ? { el: el, rect: r } : null;
  }

  function sqPos(sq) {
    const bi = boardRect();
    if (!bi) return null;
    const isFlipped = bi.el.classList.contains('flipped') || bi.el.classList.contains('board-flipped');
    const f = sq.charCodeAt(0) - 97;
    const r = parseInt(sq[1], 10) - 1;
    const cw = bi.rect.width / 8;
    const ch = bi.rect.height / 8;
    let fileIdx = f;
    let rankIdx = 7 - r;
    if (isFlipped) {
      fileIdx = 7 - f;
      rankIdx = r;
    }
    return { x: bi.rect.left + fileIdx * cw + cw / 2, y: bi.rect.top + rankIdx * ch + ch / 2, w: cw, h: ch };
  }

  function clearOverlay() {
    document.querySelectorAll('.' + ov('arrow') + ', .' + ov('hl-from') + ', .' + ov('hl-to') + ', .' + ov('label')).forEach(function (e) { e.remove(); });
  }

  const PIECE_SYMS = { 'wk':'♔','wq':'♕','wr':'♖','wb':'♗','wn':'♘','wp':'♙','bk':'♚','bq':'♛','br':'♜','bb':'♝','bn':'♞','bp':'♟' };

  function showSuggestion(uci) {
    clearOverlay();
    if (!uci || uci === '(none)') return;
    const from = uci.substring(0, 2);
    const to = uci.substring(2, 4);
    const fp = sqPos(from);
    const tp = sqPos(to);
    if (!fp || !tp) return;

    [fp, tp].forEach(function (p, i) {
      const d = document.createElement('div');
      d.className = i === 0 ? ov('hl-from') : ov('hl-to');
      Object.assign(d.style, { left: (p.x - p.w / 2) + 'px', top: (p.y - p.h / 2) + 'px', width: p.w + 'px', height: p.h + 'px' });
      document.body.appendChild(d);
    });

    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', ov('arrow'));
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', '100%');
    svg.style.cssText = 'position:fixed;top:0;left:0;pointer-events:none;z-index:100';
    const markerId = 'cfx-' + S.ns + '-ah';
    const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
    defs.innerHTML = '<marker id="' + markerId + '" markerWidth="12" markerHeight="8" refX="12" refY="4" orient="auto"><polygon points="0 0,12 4,0 8" fill="#a78bfa" opacity="0.9"/></marker>';
    svg.appendChild(defs);
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    line.setAttribute('x1', fp.x);
    line.setAttribute('y1', fp.y);
    line.setAttribute('x2', tp.x);
    line.setAttribute('y2', tp.y);
    line.setAttribute('stroke', '#a78bfa');
    line.setAttribute('stroke-width', '4');
    line.setAttribute('stroke-linecap', 'round');
    line.setAttribute('marker-end', 'url(#' + markerId + ')');
    line.setAttribute('opacity', '0.85');
    svg.appendChild(line);
    document.body.appendChild(svg);
  }

  async function startEngine() {
    if (engine) return;
    if (!S.claimEngineLock(EXT_ID)) {
      addLog('Motor Board Helper tarafından kullanılıyor');
      txt('poc-status', 'Motor paylaşımlı');
      return;
    }
    txt('poc-status', 'Motor yükleniyor…');
    addLog('Stockfish yükleniyor…');
    try {
      engine = new Worker(STOCKFISH_URL);
      engine.onmessage = function (e) {
        const msg = e.data;
        if (msg === 'readyok') {
          txt('poc-status', 'Hazır');
          addLog('Motor hazır');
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
          const activeColor = lastSentFEN ? getActiveColor(lastSentFEN) : 'w';
          const userColor = getUserColor();
          const isOpponentTurn = activeColor !== userColor;
          const toggleOpponent = document.getElementById('poc-toggle-opponent');
          const allowOpponent = toggleOpponent ? toggleOpponent.checked : false;
          if (isOpponentTurn && !allowOpponent) {
            clearOverlay();
            txt('poc-move', '—');
            return;
          }
          const bm = msg.split(' ')[1];
          if (bm && bm !== '(none)') {
            txt('poc-move', bm);
            addLog('Öneri: ' + bm);
            lastBestMoveUCI = bm;
            showSuggestion(bm);
          } else {
            clearOverlay();
            txt('poc-move', '—');
          }
          lastCompletedFEN = lastSentFEN;
          txt('poc-status', 'Hazır');
          updateTurnLine();
        }
        if (typeof msg === 'string' && msg.includes('info depth')) {
          const cp = msg.match(/cp (-?\d+)/);
          const mate = msg.match(/mate (-?\d+)/);
          let evalText = '';
          if (mate) {
            evalText = 'Mat ' + Math.abs(parseInt(mate[1], 10));
          } else if (cp) {
            const v = parseInt(cp[1], 10) / 100;
            evalText = (v > 0 ? '+' : '') + v.toFixed(1);
          }
          if (evalText) txt('poc-eval', evalText);
        }
      };
      engine.onerror = function () {
        txt('poc-status', 'Motor hatası');
        engine = null;
        isAnalyzing = false;
      };
      engine.postMessage('uci');
      engine.postMessage('isready');
      engine.postMessage('ucinewgame');
      engine.postMessage('setoption name Hash value 64');
      engine.postMessage('setoption name Threads value 1');
    } catch (e) {
      txt('poc-status', 'Motor hatası');
      addLog('Motor başlatılamadı: ' + e.message);
    }
  }

  S.on(EVT.state, function (e) {
    const fen = e.detail && e.detail.fen;
    const orientation = e.detail && e.detail.orientation;
    const force = e.detail && e.detail.force;
    const gameLive = !!(e.detail && e.detail.gameLive);
    const activeColor = e.detail && e.detail.activeColor;
    if (activeColor === 'b' || activeColor === 'w') {
      lastInjectActiveColor = activeColor;
    }

    if (gameLive !== lastGameLive) {
      lastGameLive = gameLive;
      if (lastGameLive) {
        addLog('Oyun başladı');
        txt('poc-status', 'Oyun aktif');
        lastCompletedFEN = null;
      } else {
        clearOverlay();
        txt('poc-status', 'Oyun bekleniyor…');
        txt('poc-move', '—');
        addLog('Oyun bekleniyor');
      }
      updateTurnLine();
    }

    if (orientation === 'b' || orientation === 'w') {
      if (cachedBoardOrientation !== orientation) {
        cachedBoardOrientation = orientation;
        updateTurnLine();
      }
    }

    if (!fen || !fen.includes('/')) return;
    if (!lastGameLive) return;

    const active = getActiveColor(fen);
    const userColor = getUserColor();
    if (force && fen === lastCompletedFEN && active === lastActiveColor && userColor === lastEvaluatedColor) {
      return;
    }
    const needAnalyze = fen !== lastCompletedFEN ||
      active !== lastActiveColor ||
      userColor !== lastEvaluatedColor;
    if (needAnalyze) {
      watchBoard();
      analyzeFen(fen);
    }
  });

  S.on(EVT.debug, function (e) {
    if (e.detail && e.detail.msg) {
      const el = document.getElementById('poc-debug');
      if (el) el.textContent = e.detail.msg;
    }
  });

  function init() {
    S.forceEngineLock(EXT_ID);
    window.addEventListener('pagehide', function () {
      S.releaseEngineLock(EXT_ID);
    });
    createPanel();
    txt('poc-status', 'Başlatılıyor…');
    S.injectPageScript(function () { return chrome.runtime.getURL('inject.js'); })
      .then(function () { requestFreshState(); })
      .catch(function () { addLog('Sayfa köprüsü yüklenemedi'); });
    startEngine();
    watchBoard();
    updateTurnLine();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
