(function () {
  'use strict';

  const S = window.ChessStealth;
  if (!S || S.isInjected('content-auto')) return;
  S.markInjected('content-auto');
  const EVT = S.events;
  const EXT_ID = 'auto';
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
  let cachedBoardOrientation = null;
  let autoplayTimer = null;
  let autoplayCountdownTimer = null;
  let autoplayDeadline = 0;
  let scheduledAutoplayUci = null;
  let autoplayGen = 0;
  let observer = null;
  let lastGameLive = false;
  let lastInjectActiveColor = null;

  let _pvLines = [];
  let _pvDepth = 0;
  let _currentOpeningLine = null;
  let _openingSelectedForColor = null;
  let _lastGameId = 0;
  let _userMoveCount = 0;
  let _bookDisabled = false;

  const OPENING_BOOK = {
    w: [
      { name: 'Sicilian Invite',     moves: ['e2e4'] },
      { name: 'Ruy Lopez Invite',    moves: ['e2e4'] },
      { name: 'Italian Invite',      moves: ['e2e4'] },
      { name: 'Queens Gambit',       moves: ['d2d4', 'c2c4'] },
      { name: 'London System',       moves: ['d2d4', 'c1f4'] },
      { name: 'Catalan',             moves: ['d2d4', 'c2c4', 'g2g3', 'f1g2'] },
      { name: 'English Opening',     moves: ['c2c4'] },
      { name: 'Reti Opening',        moves: ['g1f3', 'g2g3', 'f1g2'] },
      { name: 'Kings Indian Attack', moves: ['g1f3', 'g2g3', 'f1g2', 'e1g1', 'e2e4'] },
      { name: 'Vienna Game',         moves: ['e2e4', 'b1c3'] },
      { name: 'Scotch Game',         moves: ['e2e4', 'd2d4'] },
      { name: 'Bird Opening',        moves: ['f2f4'] }
    ],
    b: [
      { name: 'Sicilian Defense',     against: 'e2e4', moves: ['e7e5'] },
      { name: 'Sicilian Najdorf',     against: 'e2e4', moves: ['c7c5', 'd7d6', 'a7a6'] },
      { name: 'Sicilian Dragon',      against: 'e2e4', moves: ['c7c5', 'd7d6', 'g8f6', 'g7g6'] },
      { name: 'French Defense',       against: 'e2e4', moves: ['e7e6', 'd7d5'] },
      { name: 'Caro-Kann',            against: 'e2e4', moves: ['c7c6', 'd7d5'] },
      { name: 'Kings Indian',         against: 'd2d4', moves: ['g8f6', 'g7g6', 'f8g7', 'e8g8', 'd7d6'] },
      { name: 'Queens Gambit Declined', against: 'd2d4', moves: ['d7d5', 'e7e6'] },
      { name: 'Slav Defense',         against: 'd2d4', moves: ['d7d5', 'c7c6'] },
      { name: 'Nimzo-Indian',         against: 'd2d4', moves: ['g8f6', 'e7e6', 'f8b4'] },
      { name: 'Grunfeld Defense',     against: 'd2d4', moves: ['g8f6', 'g7g6', 'd7d5'] },
      { name: 'Dutch Defense',        against: 'd2d4', moves: ['f7f5'] },
      { name: 'Pirc Defense',         against: 'e2e4', moves: ['d7d6', 'g8f6', 'g7g6'] }
    ]
  };

  function getMoveNumber(fen) {
    if (!fen) return 1;
    const parts = fen.split(' ');
    const fullmove = parseInt(parts[5], 10);
    return isNaN(fullmove) ? 1 : fullmove;
  }

  function selectOpeningLine(color, opponentFirstMove) {
    const lines = OPENING_BOOK[color];
    if (!lines || lines.length === 0) return null;
    let candidates;
    if (color === 'b' && opponentFirstMove) {
      candidates = lines.filter(function (l) {
        return !l.against || l.against === opponentFirstMove;
      });
      if (candidates.length === 0) candidates = lines;
    } else {
      candidates = lines;
    }
    return candidates[Math.floor(Math.random() * candidates.length)];
  }

  function isGameInProgress() {
    try {
      var moves = document.querySelectorAll(
        '.move-list .node-highlight-content, .move-list-item, .move-node, [data-ply], .vertical-move-list .node, .move-text-component'
      );
      return moves.length > 0;
    } catch (e) { return false; }
  }

  function getPieceAtSquare(fen, square) {
    if (!fen || !square || square.length < 2) return null;
    var board = fen.split(' ')[0];
    var file = square.charCodeAt(0) - 97;
    var rank = parseInt(square[1], 10) - 1;
    if (file < 0 || file > 7 || rank < 0 || rank > 7) return null;
    var rows = board.split('/');
    var row = rows[7 - rank];
    if (!row) return null;
    var col = 0;
    for (var i = 0; i < row.length; i++) {
      var ch = row[i];
      if (/\d/.test(ch)) {
        col += parseInt(ch, 10);
      } else {
        if (col === file) return ch;
        col++;
      }
    }
    return null;
  }

  function getOpeningMove(fen, userColor) {
    const activeColor = fen ? (fen.split(' ')[1] || 'w') : 'w';
    if (activeColor !== userColor) return null;
    const maxBookDepth = 5;
    if (_userMoveCount >= maxBookDepth) return null;
    if (_bookDisabled) return null;
    if (_currentOpeningLine && _openingSelectedForColor !== userColor) {
      _currentOpeningLine = null;
      _openingSelectedForColor = null;
    }
    if (!_currentOpeningLine) {
      _currentOpeningLine = selectOpeningLine(userColor, null);
      _openingSelectedForColor = userColor;
      if (_currentOpeningLine) {
        addLog('Acilis: ' + _currentOpeningLine.name);
      }
    }
    if (!_currentOpeningLine) return null;
    const bookMoves = _currentOpeningLine.moves;
    if (_userMoveCount < bookMoves.length) {
      var move = bookMoves[_userMoveCount];
      var fromSquare = move.substring(0, 2);
      var piece = getPieceAtSquare(fen, fromSquare);
      if (!piece) {
        _bookDisabled = true;
        addLog('Book hamlesi gecersiz (' + move + ', ' + fromSquare + ' bos), Stockfish devrede');
        return null;
      }
      return move;
    }
    return null;
  }

  function addLog(msg) {
    const time = new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    logs.push({ time: time, msg: msg });
    if (window.ChessPanelUI) ChessPanelUI.renderLogs('auto', logs);
  }

  function broadcastState() {
    const statusEl = document.getElementById('auto-status');
    const moveEl = document.getElementById('auto-move');
    const data = {
      status: statusEl ? statusEl.textContent : 'Bekleniyor',
      engine: engine ? 'Hazır' : 'Yükleniyor',
      bestMove: lastBestMoveUCI || (moveEl ? ChessPanelUI.formatMoveDisplay(moveEl.textContent) : '-'),
      fen: lastSentFEN || '-'
    };
    try {
      chrome.runtime.sendMessage({ type: 'pocState', data: data });
    } catch (e) {}
  }

  function getAutoplayEnabled() {
    const el = document.getElementById('auto-toggle-play');
    return el ? el.checked : false;
  }

  function getDelayRangeSec() {
    const minEl = document.getElementById('auto-delay-min');
    const maxEl = document.getElementById('auto-delay-max');
    let min = parseInt(minEl && minEl.value, 10);
    let max = parseInt(maxEl && maxEl.value, 10);
    if (isNaN(min) || min < 1) min = 10;
    if (isNaN(max) || max < 1) max = 30;
    if (max < min) max = min;
    return { min, max };
  }

  // ── Pozisyon karmaşıklığı tahmini ────────────────────────────────────────
  function estimateComplexity(fen) {
    if (!fen) return 0.5;
    const board = fen.split(' ')[0];
    let pieces = 0, pawns = 0;
    for (const c of board) {
      if (/[rnbqkpRNBQKP]/.test(c)) pieces++;
      if (c === 'p' || c === 'P') pawns++;
    }

    // Taş sayısına göre oyun fazı:
    //   32 taş → açılış      → basit (0.10-0.25)
    //   20-28  → orta oyun   → karmaşık (0.55-0.90)
    //   6-16   → endgame     → orta (0.25-0.55)
    //   <6     → basit endgame → (0.10-0.20)
    let base;
    if      (pieces >= 28) base = 0.15;   // açılış
    else if (pieces >= 22) base = 0.30 + (28 - pieces) / 6 * 0.55;  // açılış→orta geçiş
    else if (pieces >= 14) base = 0.80 + (pieces - 14) / 8 * 0.10;  // yoğun orta oyun
    else if (pieces >=  8) base = 0.40 + (pieces - 8) / 6 * 0.35;   // endgame
    else                    base = 0.15 + pieces / 8 * 0.25;          // basit endgame

    // Piyon yapısı: piyonlar azaldıkça pozisyon daha "açık" ve taktiksel
    const pawnRatio  = pawns / Math.max(pieces, 1);
    const openBonus  = (1 - pawnRatio) * 0.15;   // açık → +0.15 karmaşıklık

    const complexity = Math.max(0.10, Math.min(0.95, base + openBonus));
    return complexity;
  }

  // Kalan süreyi chess.com clock elementinden oku (saniye)
  function getRemainingTimeSec() {
    try {
      const userColor = getUserColor();
      // Oyuncu her zaman ekranın altında — clock-bottom veya player-bottom
      const selBottom = '.clock-bottom .clock-time-monospace, [class*="clock-bottom"] .clock-time-monospace';
      const selTop    = '.clock-top .clock-time-monospace, [class*="clock-top"] .clock-time-monospace';
      const sel = (userColor === 'b') ? selBottom : selTop;
      const el = document.querySelector(sel) || document.querySelector('.clock-time-monospace');
      if (!el) return 60;
      const text = el.textContent.replace(/\s/g, '');
      const m = text.match(/(\d+):(\d+)/);
      if (m) return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
      const s = parseFloat(text);
      return isNaN(s) ? 60 : s;
    } catch (e) { return 60; }
  }

  function humanDelay(fen) {
    if (_userMoveCount <= 1 && !_bookDisabled) return 500;

    const range      = getDelayRangeSec();
    const complexity = estimateComplexity(fen);
    const timeSec    = getRemainingTimeSec();

    const ratio = complexity / 0.95;
    let delay = range.min + (range.max - range.min) * ratio;

    const jitter = delay * 0.15 * (Math.random() + Math.random() - 1);
    delay += jitter;

    delay = Math.max(range.min, delay);

    if      (timeSec <  8)  delay = Math.min(delay, 1.0);
    else if (timeSec < 15)  delay = Math.min(delay, 2.0);
    else if (timeSec < 30)  delay = Math.min(delay, 4.0);
    else if (timeSec < 60)  delay = Math.min(delay, range.max * 0.70);

    delay = Math.min(delay, range.max * 1.10);

    return Math.round(delay * 1000);
  }

  // ── İnsancıl hamle seçimi ─────────────────────────────────────────────────
  // pvLines: [{ uci, cp, mate }] — index 0 en iyi hamle
  function pickHumanMove(pvLines, fen) {
    if (!pvLines || pvLines.length === 0) return null;
    if (pvLines.length === 1) return { uci: pvLines[0].uci, reason: 'tek hamle' };

    const activeColor = fen ? (fen.split(' ')[1] || 'w') : 'w';

    function relCp(line) {
      if (line.mate != null) return line.mate > 0 ? 99999 : -99999;
      const cp = line.cp != null ? line.cp : 0;
      return activeColor === 'w' ? cp : -cp;
    }

    const bestCp = relCp(pvLines[0]);

    const candidates = pvLines.map((line, i) => {
      const diff = bestCp - relCp(line); // pozitif = daha kötü hamle
      let weight;
      if      (diff <= 0)   weight = 1.00;  // eşit veya daha iyi
      else if (diff <= 15)  weight = 0.85;  // neredeyse eşit
      else if (diff <= 40)  weight = 0.38;  // hafif suboptimal
      else if (diff <= 80)  weight = 0.10;  // belirgin hata
      else                   weight = 0.02;  // büyük hata (çok nadir)
      return { line, weight, diff, rank: i };
    });

    const totalW = candidates.reduce((s, c) => s + c.weight, 0);
    let r = Math.random() * totalW;
    let chosen = candidates[0];
    for (const c of candidates) {
      r -= c.weight;
      if (r <= 0) { chosen = c; break; }
    }

    const labels = ['en iyi', 'eşdeğer', 'alternatif', 'farklı yaklaşım'];
    return {
      uci: chosen.line.uci,
      reason: labels[Math.min(chosen.rank, labels.length - 1)],
      diff: Math.round(chosen.diff)
    };
  }

  const PROMO_CHARS = { q: true, r: true, b: true, n: true };
  const PROMO_SYM = { q: '♕', r: '♖', b: '♗', n: '♘' };
  const PROMO_LABEL = { q: 'Vezir', r: 'Kale', b: 'Fil', n: 'At' };

  function getPreferredPromotion() {
    const el = document.getElementById('auto-promotion-piece');
    const v = el ? el.value : localStorage.getItem(sk('promotion-piece'));
    const c = (v || 'q').toLowerCase();
    return PROMO_CHARS[c] ? c : 'q';
  }

  function isPromotionMove(uci, fen) {
    if (!uci || uci.length < 4) return false;
    if (uci.length > 4) return true;
    const toRank = parseInt(uci.charAt(3), 10);
    const active = fen && fen.split(' ')[1] ? fen.split(' ')[1] : null;
    if (active === 'w' && toRank === 8) return true;
    if (active === 'b' && toRank === 1) return true;
    return false;
  }

  function applyPromotionPreference(uci, fen) {
    if (!uci || uci.length < 4 || !isPromotionMove(uci, fen)) return uci;
    return uci.substring(0, 4) + getPreferredPromotion();
  }

  function formatMoveLabel(uci, fen) {
    const base = uci.substring(0, 2) + '-' + uci.substring(2, 4);
    if (!isPromotionMove(uci, fen)) return base;
    const p = getPreferredPromotion();
    return base + '=' + (PROMO_SYM[p] || p);
  }

  function clearAutoplayTimersOnly() {
    if (autoplayTimer) {
      clearTimeout(autoplayTimer);
      autoplayTimer = null;
    }
    if (autoplayCountdownTimer) {
      clearInterval(autoplayCountdownTimer);
      autoplayCountdownTimer = null;
    }
    autoplayDeadline = 0;
  }

  function cancelAutoplay() {
    autoplayGen++;
    clearAutoplayTimersOnly();
    scheduledAutoplayUci = null;
  }

  function requestFreshState() {
    S.dispatch(EVT.reqState);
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
          const match = href && href.match(/\/member\/([^/]+)/);
          if (match) return match[1].toLowerCase();
        }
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
    if (cb.classList.contains('flipped') ||
        cb.classList.contains('board-flipped') ||
        cb.querySelector('.flipped, .board-flipped') ||
        document.querySelector('.board-flipped, [class*="board-flipped"]') ||
        cb.getAttribute('flipped') === 'true' ||
        cb.getAttribute('orientation') === 'black') {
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

  function canStillPlayMove(fenBefore, from) {
    if (!fenBefore || !from) return false;
    if (getActiveColor(fenBefore) !== getUserColor()) return false;
    if (!getPieceElement(from)) return false;
    return getActiveColor(lastSentFEN || fenBefore) === getUserColor();
  }

  function isUsersTurn(fen) {
    if (!fen) return false;
    return getActiveColor(fen) === getUserColor();
  }

  function watchBoard() {
    if (observer) observer.disconnect();
    const cb = document.querySelector('chess-board, wc-chess-board');
    if (!cb) return;
    observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === 'attributes' && (m.attributeName === 'class' || m.attributeName === 'orientation' || m.attributeName === 'flipped')) {
          const prev = cachedBoardOrientation;
          cachedBoardOrientation = getUserColorFromBoardFlip();
          addLog('Tahta yönü güncellendi: ' + (cachedBoardOrientation || '?'));
          if (cachedBoardOrientation !== prev && lastSentFEN) {
            lastCompletedFEN = null;
            analyzeFen(lastSentFEN);
          }
          break;
        }
      }
    });
    observer.observe(cb, { attributes: true, attributeFilter: ['class', 'orientation', 'flipped'] });
  }

  function createPanel() {
    const panelId = ChessPanelUI.panelId('auto');
    if (document.getElementById(panelId)) return;
    ChessPanelUI.injectStyles('auto');

    const panel = document.createElement('div');
    panel.id = panelId;
    panel.className = 'chess-ui-panel';
    panel.setAttribute(S.panelAttr, '1');
    panel.innerHTML = ChessPanelUI.buildPanelHtml('auto', {
      showUserColor: true,
      settingsHtml: ChessPanelUI.buildAutoplaySettingsHtml()
    });
    document.body.appendChild(panel);

    S.migrateStorage('auto-panel-left', 'panel-left');
    S.migrateStorage('auto-panel-top', 'panel-top');
    const savedLeft = localStorage.getItem(sk('panel-left'));
    const savedTop = localStorage.getItem(sk('panel-top'));
    if (savedLeft !== null && savedTop !== null) {
      panel.style.left = savedLeft;
      panel.style.top = savedTop;
      panel.style.bottom = 'auto';
      panel.style.right = 'auto';
    }

    const toggleOpponent = document.getElementById('auto-toggle-opponent');
    S.migrateStorage('auto-allow-opponent', 'allow-opponent');
    const savedOpponent = localStorage.getItem(sk('allow-opponent'));
    if (toggleOpponent && savedOpponent !== null) toggleOpponent.checked = savedOpponent === 'true';

    const togglePlay = document.getElementById('auto-toggle-play');
    S.migrateStorage('auto-autoplay', 'autoplay');
    const savedPlay = localStorage.getItem(sk('autoplay'));
    if (togglePlay && savedPlay !== null) togglePlay.checked = savedPlay === 'true';

    const minEl = document.getElementById('auto-delay-min');
    const maxEl = document.getElementById('auto-delay-max');
    S.migrateStorage('auto-delay-min', 'delay-min');
    S.migrateStorage('auto-delay-max', 'delay-max');
    const savedMin = localStorage.getItem(sk('delay-min'));
    const savedMax = localStorage.getItem(sk('delay-max'));
    if (minEl && savedMin) minEl.value = savedMin;
    if (maxEl && savedMax) maxEl.value = savedMax;

    const promoEl = document.getElementById('auto-promotion-piece');
    S.migrateStorage('auto-promotion-piece', 'promotion-piece');
    const savedPromo = localStorage.getItem(sk('promotion-piece'));
    if (promoEl) {
      if (savedPromo && PROMO_CHARS[savedPromo]) promoEl.value = savedPromo;
      promoEl.addEventListener('change', () => {
        localStorage.setItem(sk('promotion-piece'), promoEl.value);
        addLog('Terfi taşı: ' + (PROMO_LABEL[promoEl.value] || promoEl.value));
        if (lastBestMoveUCI && lastSentFEN && isPromotionMove(lastBestMoveUCI, lastSentFEN)) {
          lastBestMoveUCI = applyPromotionPreference(lastBestMoveUCI, lastSentFEN);
          txt('auto-move', 'Öneri: ' + formatMoveLabel(lastBestMoveUCI, lastSentFEN));
          showSuggestion(lastBestMoveUCI);
        }
      });
    }

    let isDragging = false;
    let offsetX = 0;
    let offsetY = 0;
    const header = document.getElementById('auto-header');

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
      localStorage.setItem(sk('panel-left'), leftVal);
      localStorage.setItem(sk('panel-top'), topVal);
    });

    document.addEventListener('mouseup', () => { isDragging = false; });

    const persistDelay = () => {
      if (minEl) localStorage.setItem(sk('delay-min'), minEl.value);
      if (maxEl) localStorage.setItem(sk('delay-max'), maxEl.value);
    };

    if (toggleOpponent) {
      toggleOpponent.addEventListener('change', () => {
        localStorage.setItem(sk('allow-opponent'), toggleOpponent.checked);
        addLog('Rakip önerileri: ' + (toggleOpponent.checked ? 'Açık' : 'Kapalı'));
        lastCompletedFEN = null;
        if (lastSentFEN) {
          lastCompletedFEN = null;
          analyzeFen(lastSentFEN);
        }
      });
    }

    if (togglePlay) {
      togglePlay.addEventListener('change', () => {
        localStorage.setItem(sk('autoplay'), togglePlay.checked);
        addLog('Otomatik oyna: ' + (togglePlay.checked ? 'Açık' : 'Kapalı'));
        if (!togglePlay.checked) cancelAutoplay();
        else if (lastBestMoveUCI && isUsersTurn(lastSentFEN)) scheduleAutoplay(lastBestMoveUCI);
      });
    }

    if (minEl) minEl.addEventListener('change', persistDelay);
    if (maxEl) maxEl.addEventListener('change', persistDelay);

    const copyBtn = document.getElementById('auto-copy-logs');
    if (copyBtn) {
      copyBtn.addEventListener('click', () => {
        navigator.clipboard.writeText(ChessPanelUI.logsToText(logs)).then(() => {
          const oldText = copyBtn.textContent;
          copyBtn.textContent = 'Kopyalandı!';
          setTimeout(() => { copyBtn.textContent = oldText; }, 1500);
        });
      });
    }
  }

  function txt(id, s) {
    const e = document.getElementById(id);
    if (!e) return;
    if (id === 'auto-move' && window.ChessPanelUI) {
      e.textContent = ChessPanelUI.formatMoveDisplay(s);
    } else {
      e.textContent = s;
    }
    if (id === 'auto-status' || id === 'auto-move') broadcastState();
  }

  function updateUserColorDisplay() {
    const c = getUserColor();
    txt('auto-user-color', 'Renk: ' + (c === 'b' ? '♟ Siyah' : '♙ Beyaz'));
  }

  function shouldSkipAnalysis(fen) {
    if (fen === lastSentFEN && isAnalyzing) return true;
    const active = (fen.split(' ')[1] || 'w');
    if (fen !== lastCompletedFEN) return false;
    if (active !== lastActiveColor) return false;
    if (getUserColor() !== lastEvaluatedColor) return false;
    return true;
  }

  async function analyzeFen(fen) {
    if (!fen) return;
    if (!engine) {
      await startEngine();
      if (!engine) return;
    }

    updateUserColorDisplay();

    if (!lastGameLive) {
      cancelAutoplay();
      clearOverlay();
      txt('auto-status', 'Oyun başlangıcı bekleniyor...');
      txt('auto-move', 'Oyun henüz başlamadı');
      return;
    }

    if (shouldSkipAnalysis(fen)) {
      return;
    }

    const userColor = getUserColor();
    const activeColor = getActiveColor(fen);
    lastActiveColor = activeColor;
    const isOpponentTurn = activeColor !== userColor;
    const fenChanged = fen !== lastSentFEN;

    const toggleOpponent = document.getElementById('auto-toggle-opponent');
    const allowOpponent = toggleOpponent ? toggleOpponent.checked : false;

    if (fenChanged) cancelAutoplay();

    if (isOpponentTurn && !allowOpponent) {
      clearOverlay();
      txt('auto-move', 'Rakip sırası');
      txt('auto-status', 'Rakip bekleniyor...');
      addLog('Rakip sırası (' + activeColor.toUpperCase() + ')');
      cancelAutoplay();
      lastSentFEN = fen;
      lastActiveColor = activeColor;
      if (isAnalyzing && engine) engine.postMessage('stop');
      isAnalyzing = false;
      queuedFEN = null;
      lastCompletedFEN = fen;
      lastEvaluatedColor = userColor;
      return;
    }

    if (isAnalyzing) {
      if (fen === lastSentFEN || fen === queuedFEN) return;
      queuedFEN = fen;
      engine.postMessage('stop');
      txt('auto-debug', 'Yeni hamle kuyruğa alındı...');
      return;
    }

    lastSentFEN = fen;
    txt('auto-fen', 'FEN: ' + fen);
    txt('auto-debug', 'Analiz ediliyor...');
    txt('auto-status', 'Analiz ediliyor...');
    addLog('Analiz (' + activeColor.toUpperCase() + ', sen: ' + userColor.toUpperCase() + ')');

    try {
      _pvLines = [];   // yeni analiz turu, eski satırları temizle
      _pvDepth = 0;
      engine.postMessage('position fen ' + fen);
      // MultiPV 3: top 3 hamleyi al; depth 16 yeterli ve daha hızlı
      engine.postMessage('setoption name MultiPV value 3');
      engine.postMessage('go depth 16 movetime 2500');
      isAnalyzing = true;
      lastEvaluatedColor = userColor;
    } catch (e) {
      isAnalyzing = false;
    }
  }

  function getChessBoard() {
    return document.getElementById('board-play-computer') ||
           document.querySelector('wc-chess-board, chess-board');
  }

  function boardRect() {
    const el = getChessBoard() ||
               document.querySelector('#board-single, #game-board') ||
               document.querySelector('.board-board, [class*="board-board"]') ||
               document.querySelector('#board-layout-chessboard');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return (r.width > 100 && r.height > 100) ? { el, rect: r } : null;
  }

  function algToSquareClass(sq) {
    const file = sq.charCodeAt(0) - 97 + 1;
    const rank = parseInt(sq[1], 10);
    return 'square-' + file + rank;
  }

  function walkShadowRoots(node, out, depth) {
    if (!node || depth > 8) return;
    if (node.shadowRoot) {
      out.push(node.shadowRoot);
      const kids = node.shadowRoot.querySelectorAll('*');
      for (let i = 0; i < kids.length; i++) walkShadowRoots(kids[i], out, depth + 1);
    }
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
    const piecesHost = document.querySelector('#pieces, .pieces, [class*="pieces"]');
    if (piecesHost) {
      walkShadowRoots(piecesHost, roots, 0);
      roots.push(piecesHost);
    }
    roots.push(document);
    return roots;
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
    document.querySelectorAll('.' + ov('arrow') + ', .' + ov('hl-from') + ', .' + ov('hl-to') + ', .' + ov('label')).forEach(e => e.remove());
  }

  const PIECE_SYMS = { 'wk':'♔','wq':'♕','wr':'♖','wb':'♗','wn':'♘','wp':'♙','bk':'♚','bq':'♛','br':'♜','bb':'♝','bn':'♞','bp':'♟' };

  function algToNumeric(alg) {
    if (!alg || alg.length !== 2) return null;
    const file = alg.charCodeAt(0) - 97 + 1;
    const rank = parseInt(alg[1], 10);
    if (file >= 1 && file <= 8 && rank >= 1 && rank <= 8) return file + '' + rank;
    return null;
  }

  function getPieceElement(sq) {
    const cls = algToSquareClass(sq);
    const board = getChessBoard();
    if (board) {
      const onBoard = board.querySelector('.piece.' + cls);
      if (onBoard) return onBoard;
      const pieces = board.querySelectorAll('.piece');
      for (let i = 0; i < pieces.length; i++) {
        if (squareFromClassList(pieces[i].className, sq)) return pieces[i];
      }
    }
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

  function getPieceCode(el) {
    if (!el || !el.classList) return null;
    for (const cls of el.classList) {
      if (cls.length === 2 && (cls.startsWith('w') || cls.startsWith('b'))) return cls;
    }
    const dp = el.getAttribute && el.getAttribute('data-piece');
    if (dp && dp.length === 2) return dp;
    return null;
  }

  function isMoveAccepted(fenBefore, from, to) {
    const userColor = getUserColor();
    const clockNow = getActiveColorFromClocks();
    if (clockNow && clockNow !== userColor) return true;

    const fenNow = lastSentFEN || '';
    if (fenNow && fenBefore && fenNow !== fenBefore) {
      const activeBefore = getActiveColor(fenBefore);
      const activeNow = getActiveColor(fenNow);
      if (activeNow !== activeBefore && activeNow !== userColor) return true;
    }

    const fromNow = getPieceElement(from);
    const toNow = getPieceElement(to);
    const toCode = getPieceCode(toNow);
    if (!fromNow && toCode && toCode.charAt(0) === userColor) return true;
    return false;
  }

  function getSquareElement(sq) {
    return getPieceElement(sq);
  }

  function dispatchPointerChain(target, x, y, phase) {
    const opts = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX: x,
      clientY: y,
      screenX: x,
      screenY: y,
      button: 0,
      buttons: phase === 'down' ? 1 : 0,
      pointerId: 1,
      pointerType: 'mouse',
      isPrimary: true
    };
    const el = target || document.elementFromPoint(x, y);
    if (!el) return false;
    const types = phase === 'down'
      ? ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'pointerdown', 'mousedown']
      : ['pointerup', 'mouseup', 'click'];
    for (let i = 0; i < types.length; i++) {
      const t = types[i];
      const Ctor = t.indexOf('pointer') === 0 ? PointerEvent : MouseEvent;
      el.dispatchEvent(new Ctor(t, opts));
    }
    return true;
  }

  function playMoveViaPageApi(from, to, promo) {
    let ok = false;
    const onResult = function (e) {
      ok = !!(e.detail && e.detail.ok);
    };
    document.addEventListener(EVT.playMoveResult, onResult);
    S.dispatch(EVT.playMove, { from: from, to: to, promo: promo || null });
    document.removeEventListener(EVT.playMoveResult, onResult);
    return ok;
  }

  function playMoveViaInjectSynthetic(from, to, synthMode, cb) {
    let settled = false;
    const onResult = function (e) {
      if (settled) return;
      settled = true;
      document.removeEventListener(EVT.playMoveResult, onResult);
      const ok = !!(e.detail && e.detail.ok);
      const reason = (e.detail && e.detail.reason) || '';
      if (!ok && reason) addLog('Sentetik (' + synthMode + '): ' + reason);
      if (cb) cb(ok);
    };
    document.addEventListener(EVT.playMoveResult, onResult);
    S.dispatch(EVT.playMove, { from: from, to: to, synth: synthMode || 'drag' });
    setTimeout(function () {
      if (settled) return;
      settled = true;
      document.removeEventListener(EVT.playMoveResult, onResult);
      addLog('Sentetik (' + synthMode + '): timeout');
      if (cb) cb(false);
    }, 1200);
  }

  function playMoveViaPageApiRetry(from, to, promo, maxAttempts, cb) {
    let attempt = 0;
    function run() {
      if (playMoveViaPageApi(from, to, promo)) {
        cb(true);
        return;
      }
      attempt++;
      if (attempt < maxAttempts) {
        setTimeout(run, 100 + attempt * 80);
        return;
      }
      cb(false);
    }
    run();
  }

  function fireBoardPointer(board, type, x, y, buttons) {
    if (!board) return false;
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
      buttons: buttons,
      pointerId: 1,
      pointerType: 'mouse',
      isPrimary: true
    };
    if (type.indexOf('pointer') === 0) {
      board.dispatchEvent(new PointerEvent(type, opts));
    }
    const mouseType = type.replace('pointer', 'mouse');
    if (mouseType !== type) {
      board.dispatchEvent(new MouseEvent(mouseType, opts));
    }
    return true;
  }

  function releaseDragState() {
    const board = getChessBoard();
    const targets = [board, document.body, document.documentElement];
    const opts = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX: 0,
      clientY: 0,
      button: 0,
      buttons: 0,
      pointerId: 1,
      pointerType: 'mouse',
      isPrimary: true
    };
    for (let i = 0; i < targets.length; i++) {
      const t = targets[i];
      if (!t) continue;
      try {
        t.dispatchEvent(new PointerEvent('pointercancel', opts));
        t.dispatchEvent(new PointerEvent('pointerup', opts));
        t.dispatchEvent(new MouseEvent('mouseup', opts));
      } catch (e) {}
    }
  }

  // Koordinat/timing jitter yardımcıları (content script tarafı)
  function _jitter(range) {
    return (Math.random() + Math.random() - 1) * range;
  }
  function _randInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
  }
  function _easeInOut(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  function playMoveByDrag(from, to) {
    const piece = getPieceElement(from);
    const board = getChessBoard();
    const tp = sqPos(to);
    if (!piece || !board || !tp) return false;

    const fr = piece.getBoundingClientRect();
    const sqW = tp.w;
    const sqH = tp.h;

    // Başlangıç: tam merkez değil, taşın iç bölgesinde rastgele nokta
    const sx = fr.left + fr.width  * (0.3 + Math.random() * 0.4);
    const sy = fr.top  + fr.height * (0.2 + Math.random() * 0.35);

    // Hedef: kare merkezinden ±%18 sapma
    const tx = tp.x + _jitter(sqW * 0.18);
    const ty = tp.y + _jitter(sqH * 0.18);

    const steps  = _randInt(10, 18);
    const stepMs = _randInt(12, 24);
    const arcH   = _jitter(sqH * 0.12);

    try {
      fireBoardPointer(board, 'pointerdown', sx, sy, 1);
      fireBoardPointer(board, 'mousedown',   sx, sy, 1);

      for (let step = 1; step <= steps; step++) {
        const raw = step / steps;
        const t   = _easeInOut(raw);
        const x   = sx + (tx - sx) * t + _jitter(1.5);
        const arc = arcH * Math.sin(Math.PI * raw);
        const y   = sy + (ty - sy) * t + arc + _jitter(1.5);
        fireBoardPointer(board, 'pointermove', x, y, 1);
        fireBoardPointer(board, 'mousemove',   x, y, 1);
      }

      fireBoardPointer(board, 'pointerup', tx, ty, 0);
      fireBoardPointer(board, 'mouseup',   tx, ty, 0);
    } finally {
      releaseDragState();
    }
    return true;
  }

  function playMoveByClickDrop(from, to) {
    const piece = getPieceElement(from);
    const tp = sqPos(to);
    const board = getChessBoard();
    if (!piece || !tp || !board) return false;

    const fr = piece.getBoundingClientRect();
    const sx = fr.left + fr.width  * (0.3 + Math.random() * 0.4);
    const sy = fr.top  + fr.height * (0.2 + Math.random() * 0.35);
    const tx = tp.x + _jitter(tp.w * 0.18);
    const ty = tp.y + _jitter(tp.h * 0.18);

    try {
      fireBoardPointer(board, 'pointerdown', sx, sy, 1);
      fireBoardPointer(board, 'pointerup',   tx, ty, 0);
    } finally {
      releaseDragState();
    }
    return true;
  }

  function clickPromotionPiece(promoChar) {
    const map = {
      q: ['queen', 'q', 'Queen'],
      r: ['rook', 'r', 'Rook'],
      b: ['bishop', 'b', 'Bishop'],
      n: ['knight', 'n', 'Knight']
    };
    const keys = map[(promoChar || 'q').toLowerCase()] || map.q;

    function tryRoot(root) {
      if (!root) return false;
      for (let i = 0; i < keys.length; i++) {
        const name = keys[i];
        const selectors = [
          '[data-piece-choice="' + name + '"]',
          '[data-promotion="' + name + '"]',
          '.promotion-piece-' + name,
          '.promotion-' + name,
          '.piece-' + name,
          'button[class*="' + name + '"]',
          '[class*="promotion-piece"][class*="' + name + '"]',
          'div[class*="promotion"] [class*="' + name + '"]'
        ];
        for (let s = 0; s < selectors.length; s++) {
          const el = root.querySelector(selectors[s]);
          if (el) {
            el.click();
            return true;
          }
        }
      }
      const pieces = root.querySelectorAll('[class*="promotion"], [class*="promote"], .promotion-piece, .promotion-modal button, .promotion-modal div');
      for (let j = 0; j < pieces.length; j++) {
        const el = pieces[j];
        const cn = (el.className || '') + ' ' + (el.getAttribute('data-piece') || '') + ' ' + (el.getAttribute('aria-label') || '');
        for (let k = 0; k < keys.length; k++) {
          if (new RegExp(keys[k], 'i').test(cn)) {
            el.click();
            return true;
          }
        }
      }
      return false;
    }

    if (tryRoot(document)) return true;
    const cb = document.querySelector('chess-board, wc-chess-board');
    if (cb && cb.shadowRoot && tryRoot(cb.shadowRoot)) return true;
    const modal = document.querySelector('.promotion-modal, [class*="promotion-modal"], [class*="promotion-dialog"]');
    if (modal && tryRoot(modal)) return true;
    return false;
  }

  function handlePromotion(promoChar) {
    const piece = (promoChar || getPreferredPromotion()).toLowerCase();
    const delays = [80, 200, 400];
    for (let i = 0; i < delays.length; i++) {
      setTimeout(() => {
        if (clickPromotionPiece(piece)) {
          addLog('Terfi: ' + (PROMO_LABEL[piece] || piece));
        }
      }, delays[i]);
    }
  }

  function verifyMoveAccepted(fenBefore, normalized, method, retryCtx) {
    const start = Date.now();
    const maxWaitMs = 2600;

    function check() {
      const from = normalized.substring(0, 2);
      const to = normalized.substring(2, 4);
      const accepted = isMoveAccepted(fenBefore, from, to);
      if (accepted) {
        _userMoveCount++;
        addLog('Hamle onaylandi (' + method + '): ' + normalized + ' [hamle #' + _userMoveCount + ']');
        cancelAutoplay();
        lastBestMoveUCI = null;
        lastCompletedFEN = lastSentFEN || fenBefore;
        return;
      }

      if (Date.now() - start < maxWaitMs) {
        setTimeout(check, 180);
        return;
      }

      if (retryCtx && !retryCtx.used) {
        retryCtx.used = true;
        requestFreshState();
        setTimeout(function () {
          if (!isUsersTurn(lastSentFEN)) {
            addLog('Yedek deneme iptal: sıra sende değil');
            addLog('Hamle reddedildi veya bekliyor (' + method + '): ' + normalized);
            txt('auto-status', 'Hamle onaylanmadı — elle dene');
            return;
          }
          addLog('Yedek hamle deneniyor (' + retryCtx.method + '): ' + normalized);
          if (retryCtx.fn()) {
            if (retryCtx.promo) handlePromotion(retryCtx.promo);
            verifyMoveAccepted(fenBefore, normalized, retryCtx.method);
          } else {
            addLog('Hamle reddedildi veya bekliyor (' + method + '): ' + normalized);
            txt('auto-status', 'Hamle onaylanmadı — elle dene');
          }
        }, 180);
        return;
      }

      addLog('Hamle reddedildi veya bekliyor (' + method + '): ' + normalized);
      txt('auto-status', 'Hamle onaylanmadı — elle dene');
    }

    setTimeout(check, 260);
  }

  function playMoveUci(uci) {
    if (!uci || uci.length < 4) return false;
    if (!lastGameLive) {
      addLog('Oyun başlamadan hamle gönderilmez');
      return false;
    }
    clearOverlay();

    const normalized = applyPromotionPreference(uci, lastSentFEN);
    const from = normalized.substring(0, 2);
    const to = normalized.substring(2, 4);
    const isPromo = isPromotionMove(normalized, lastSentFEN);
    const promo = isPromo ? getPreferredPromotion() : null;
    const fromPiece = getPieceElement(from);
    const fenBefore = lastSentFEN;

    if (!fromPiece) {
      addLog('Kaynak taş yok: ' + from + ' (.' + algToSquareClass(from) + ')');
      return false;
    }

    if (!isUsersTurn(fenBefore)) {
      addLog('Sıra sende değil, hamle iptal');
      return false;
    }

    function afterAttempt(method, ok) {
      if (!ok) return false;
      if (isPromo) handlePromotion(promo);
      verifyMoveAccepted(fenBefore, normalized, method, {
        used: false,
        method: method === 'API' ? 'tıkla' : (method === 'tıkla' ? 'sürükle' : null),
        promo: promo,
        fn: method === 'API' ? function () { return playMoveByClickDrop(from, to); }
          : (method === 'tıkla' ? function () { return playMoveByDrag(from, to); } : null)
      });
      return true;
    }

    function tryApiFallback() {
      if (!canStillPlayMove(fenBefore, from)) {
        addLog('Sıra sende değil, hamle iptal');
        return;
      }
      addLog('Sentetik başarısız, API deneniyor...');
      if (playMoveViaPageApi(from, to, promo)) {
        afterAttempt('API', true);
        return;
      }
      playMoveViaPageApiRetry(from, to, promo, 4, function (apiOk) {
        if (!canStillPlayMove(fenBefore, from)) {
          addLog('Sıra sende değil, hamle iptal');
          return;
        }
        if (apiOk) {
          afterAttempt('API', true);
          return;
        }
        addLog('Hamle oynanamadı: ' + from + ' -> ' + to);
        txt('auto-status', 'Hamle oynanamadı');
      });
    }

    playMoveViaInjectSynthetic(from, to, 'click', function (clickOk) {
      if (clickOk) {
        afterAttempt('tıkla', true);
        return;
      }
      playMoveViaInjectSynthetic(from, to, 'drag', function (dragOk) {
        if (dragOk) {
          afterAttempt('sürükle', true);
          return;
        }
        tryApiFallback();
      });
    });
    return false;
  }

  function scheduleAutoplay(uci, delayMs) {
    if (!getAutoplayEnabled()) return;
    if (!lastGameLive) return;
    if (!isUsersTurn(lastSentFEN)) return;
    const userColor = getUserColor();
    if (getActiveColor(lastSentFEN) !== userColor) return;
    const normalized = applyPromotionPreference(uci, lastSentFEN);
    if (autoplayTimer && scheduledAutoplayUci === normalized) return;
    cancelAutoplay();
    const gen = autoplayGen;
    scheduledAutoplayUci = normalized;

    if (typeof delayMs !== 'number' || delayMs < 0) {
      const range = getDelayRangeSec();
      delayMs = Math.round((range.min + Math.random() * (range.max - range.min)) * 1000);
    }

    if (delayMs <= 500) {
      addLog('Hizli hamle (' + delayMs + 'ms)');
      const fastGen = gen;
      autoplayTimer = setTimeout(function () {
        if (fastGen !== autoplayGen) return;
        scheduledAutoplayUci = null;
        clearAutoplayTimersOnly();
        if (isUsersTurn(lastSentFEN) && getActiveColor(lastSentFEN) === getUserColor()) {
          playMoveUci(normalized);
          clearOverlay();
          txt('auto-status', 'Hamle gonderiliyor...');
          lastBestMoveUCI = null;
        } else {
          addLog('Yon degisti, hamle iptal edildi');
        }
      }, delayMs);
      return;
    }

    autoplayDeadline = Date.now() + delayMs;
    addLog('Otomatik hamle ' + Math.ceil(delayMs / 1000) + ' sn sonra');

    autoplayCountdownTimer = setInterval(() => {
      if (gen !== autoplayGen) return;
      const left = Math.max(0, Math.ceil((autoplayDeadline - Date.now()) / 1000));
      if (left > 0) txt('auto-status', 'Otomatik: ' + left + ' sn');
    }, 400);

    autoplayTimer = setTimeout(() => {
      if (gen !== autoplayGen) return;
      const moveUci = scheduledAutoplayUci;
      const myGen = gen;
      clearAutoplayTimersOnly();
      scheduledAutoplayUci = null;

      function attemptPlay(tries) {
        if (myGen !== autoplayGen) return;
        requestFreshState();
        setTimeout(function () {
          if (myGen !== autoplayGen) return;
          if (isUsersTurn(lastSentFEN)) {
            const played = playMoveUci(moveUci);
            if (played) {
              clearOverlay();
              txt('auto-status', 'Hamle gonderiliyor...');
              lastBestMoveUCI = null;
            }
            return;
          }
          if (tries < 10) {
            attemptPlay(tries + 1);
            return;
          }
          addLog('Sira degisti, otomatik iptal');
          txt('auto-status', 'Sira rakipte');
        }, 100);
      }
      attemptPlay(0);
    }, delayMs);
  }

  function showSuggestion(uci) {
    clearOverlay();
    if (!uci || uci === '(none)') return;
    const from = uci.substring(0, 2);
    const to = uci.substring(2, 4);
    const fp = sqPos(from);
    const tp = sqPos(to);
    if (!fp || !tp) return;

    [fp, tp].forEach((p, i) => {
      const d = document.createElement('div');
      d.className = i === 0 ? ov('hl-from') : ov('hl-to');
      Object.assign(d.style, {
        left: (p.x - p.w / 2) + 'px',
        top: (p.y - p.h / 2) + 'px',
        width: p.w + 'px',
        height: p.h + 'px'
      });
      document.body.appendChild(d);
    });

    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', ov('arrow'));
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', '100%');
    svg.style.cssText = 'position:fixed;top:0;left:0;pointer-events:none;z-index:100';
    const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
    const markerId = 'cfx-' + S.ns + '-ah';
    defs.innerHTML = '<marker id="' + markerId + '" markerWidth="14" markerHeight="10" refX="14" refY="5" orient="auto"><polygon points="0 0,14 5,0 10" fill="#4ecca3" opacity="0.9"/></marker>';
    svg.appendChild(defs);
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    Object.entries({
      x1: fp.x, y1: fp.y, x2: tp.x, y2: tp.y,
      stroke: '#4ecca3', 'stroke-width': '5', 'stroke-linecap': 'round',
      'stroke-dasharray': '8,4', 'marker-end': 'url(#' + markerId + ')', opacity: '0.9'
    }).forEach(([k, v]) => line.setAttribute(k, v));
    svg.appendChild(line);
    document.body.appendChild(svg);

    let sym = '?';
    try {
      const e2 = getSquareElement(from);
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
    } catch (e) {}

    const label = document.createElement('div');
    label.className = ov('label');
    label.innerHTML = '<span style="font-size:18px">' + sym + '</span><span class="label-arrow">→</span><span>' + to + '</span>';
    label.style.left = (tp.x + tp.w / 2 + 8) + 'px';
    label.style.top = (tp.y - tp.h / 2 - 6) + 'px';
    document.body.appendChild(label);
  }

  async function startEngine() {
    if (engine) return;
    if (!S.claimEngineLock(EXT_ID)) {
      addLog('Motor başka eklenti tarafından kullanılıyor');
      txt('auto-status', 'Motor paylaşımlı mod');
      return;
    }
    txt('auto-status', 'Stockfish yükleniyor...');
    addLog('Stockfish yükleniyor...');
    try {
      engine = new Worker(STOCKFISH_URL);

      engine.onmessage = (e) => {
        const msg = e.data;
        if (msg === 'readyok') {
          txt('auto-status', 'Motor hazır');
          addLog('Motor hazır');
          return;
        }

        // ── info satırları: MultiPV çıktısını biriktir ──────────────────
        if (typeof msg === 'string' && msg.includes('info depth')) {
          const d    = msg.match(/depth (\d+)/);
          const mpv  = msg.match(/multipv (\d+)/);
          const cp   = msg.match(/\bscore cp (-?\d+)/);
          const mate = msg.match(/\bscore mate (-?\d+)/);
          const pv   = msg.match(/ pv (\S+)/);   // ilk hamle (pv'nin başı)

          const depth = d ? parseInt(d[1], 10) : 0;

          // depth göstergesi güncelle
          if (depth > 3) {
            let s = 'D' + depth;
            if (cp)   s += ' ' + ((+cp[1] > 0 ? '+' : '') + cp[1]);
            if (mate) s += ' Mate ' + Math.abs(mate[1]);
            txt('auto-status', s);
          }
          if (pv) txt('auto-pv', 'PV: ' + pv[1]);

          // MultiPV satırlarını biriktir (her depth'te güncelle)
          if (pv && depth >= 6) {
            const pvIdx = mpv ? (parseInt(mpv[1], 10) - 1) : 0;
            const entry = {
              uci:  pv[1],
              cp:   cp   ? parseInt(cp[1], 10)   : null,
              mate: mate ? parseInt(mate[1], 10) : null
            };
            // Aynı rank'a gelirse güncelle (daha derin analiz)
            if (depth >= _pvDepth || !_pvLines[pvIdx]) {
              _pvLines[pvIdx] = entry;
              if (pvIdx === 0) _pvDepth = depth;
            }
          }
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
          const userColor   = getUserColor();
          const isOpponentTurn = activeColor !== userColor;
          const toggleOpponent = document.getElementById('auto-toggle-opponent');
          const allowOpponent  = toggleOpponent ? toggleOpponent.checked : false;

          if (isOpponentTurn && !allowOpponent) {
            clearOverlay();
            return;
          }

          const rawBest = msg.split(' ')[1];
          if (rawBest && rawBest !== '(none)' && _pvLines.length === 0) {
            _pvLines = [{ uci: rawBest, cp: 0, mate: null }];
          }

          const bookMove = getOpeningMove(lastSentFEN, userColor);
          let bm;
          let reasonLabel;
          if (bookMove) {
            bm = bookMove;
            reasonLabel = 'kitaplik';
          } else {
            const pick = pickHumanMove(_pvLines, lastSentFEN);
            bm = pick ? pick.uci : rawBest;
            reasonLabel = pick ? pick.reason : 'en iyi';
          }

          if (!bm || bm === '(none)') {
            clearOverlay();
            txt('auto-move', 'Oneri: -');
            addLog('Hamle yok');
            lastCompletedFEN = lastSentFEN;
            txt('auto-status', '✓ Hazir');
            return;
          }

          bm = applyPromotionPreference(bm, lastSentFEN);
          const sameMove = bm === lastBestMoveUCI && lastSentFEN === lastCompletedFEN;

          if (!sameMove) {
            const diffLabel = (!bookMove && reasonLabel !== 'en iyi') ? '' : '';
            txt('auto-move', 'Oneri: ' + formatMoveLabel(bm, lastSentFEN));
            addLog('Oneri: ' + bm + ' [' + reasonLabel + ']' +
              (isPromotionMove(bm, lastSentFEN) ? ' (' + PROMO_LABEL[getPreferredPromotion()] + ')' : ''));
            showSuggestion(bm);
          }

          lastBestMoveUCI = bm;
          if (!isOpponentTurn && isUsersTurn(lastSentFEN)) {
            scheduleAutoplay(bm, humanDelay(lastSentFEN));
          }

          lastCompletedFEN = lastSentFEN;
          txt('auto-status', '✓ Hazir');
          txt('auto-debug', 'Yeni hamle bekleniyor...');
        }
      };
      engine.onerror = () => {
        txt('auto-status', 'Motor hatası');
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
      txt('auto-status', 'Motor hatası: ' + e.message);
    }
  }

  S.on(EVT.state, (e) => {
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
        _currentOpeningLine = null;
        _openingSelectedForColor = null;
        _userMoveCount = 0;
        _bookDisabled = false;
        _lastGameId++;
        addLog('Oyun basladi, yon bekleniyor...');
        txt('auto-status', 'Oyun basladi');
        lastCompletedFEN = null;
      } else {
        cancelAutoplay();
        clearOverlay();
        _currentOpeningLine = null;
        _openingSelectedForColor = null;
        _userMoveCount = 0;
        _bookDisabled = false;
        txt('auto-status', 'Oyun baslangici bekleniyor...');
        txt('auto-move', 'Oyun henuz baslamadi');
        addLog('Oyun baslangici bekleniyor');
      }
    }

    if (orientation === 'b' || orientation === 'w') {
      if (cachedBoardOrientation !== orientation) {
        cachedBoardOrientation = orientation;
        addLog('Tahta yönü (inject): ' + (orientation === 'b' ? 'Siyah' : 'Beyaz'));
        updateUserColorDisplay();
      }
    }
    if (!fen || !fen.includes('/')) return;
    if (!lastGameLive) return;
    const active = fen.split(' ')[1] || 'w';
    const userColor = getUserColor();
    if (force && fen === lastCompletedFEN && active === lastActiveColor && userColor === lastEvaluatedColor) {
      return;
    }
    const needAnalyze = fen !== lastCompletedFEN ||
      active !== lastActiveColor ||
      userColor !== lastEvaluatedColor;
    if (needAnalyze) {
      const isFirstAnalysis = lastCompletedFEN === null;
      if (isFirstAnalysis && gameLive) {
        const stableGameId = _lastGameId;
        setTimeout(function () {
          if (_lastGameId !== stableGameId) return;
          if (!lastGameLive) return;
          watchBoard();
          addLog('Yon oturdu, analiz basliyor (' + getUserColor().toUpperCase() + ')');
          analyzeFen(fen);
        }, 600);
      } else {
        watchBoard();
        analyzeFen(fen);
      }
    }
  });

  S.on(EVT.debug, (e) => {
    if (e.detail && e.detail.msg) txt('auto-debug', e.detail.msg);
  });

  function watchManualPlay() {
    const board = getChessBoard();
    if (!board || board.__cfxManualWatch) return;
    board.__cfxManualWatch = true;
    board.addEventListener('pointerdown', function (e) {
      if (e.isTrusted) {
        cancelAutoplay();
        scheduledAutoplayUci = null;
      }
    }, true);
  }

  function init() {
    if (!S.isPrimaryExtension(EXT_ID)) return;
    S.forceEngineLock(EXT_ID);
    window.addEventListener('pagehide', function () {
      S.releaseEngineLock(EXT_ID);
    });
    createPanel();
    txt('auto-status', 'Başlatılıyor...');
    S.injectPageScript(function () { return chrome.runtime.getURL('inject.js'); })
      .then(function () { requestFreshState(); })
      .catch(function () { addLog('Sayfa köprüsü yüklenemedi'); });
    startEngine();
    broadcastState();
    watchBoard();
    watchManualPlay();
    setInterval(watchManualPlay, 3000);
    updateUserColorDisplay();

    let colorChecks = 0;
    const colorInterval = setInterval(() => {
      colorChecks++;
      const prev = cachedBoardOrientation;
      const detected = getUserColorFromBoardFlip();
      if (detected && detected !== prev) {
        cachedBoardOrientation = detected;
        updateUserColorDisplay();
        if (lastSentFEN && getUserColor() !== lastEvaluatedColor) {
          lastCompletedFEN = null;
          analyzeFen(lastSentFEN);
        }
      }
      if (colorChecks >= 30) clearInterval(colorInterval);
    }, 2000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
