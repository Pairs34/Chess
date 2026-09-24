(function () {
  'use strict';

  if (window.__chessAutoContentInjected) return;
  window.__chessAutoContentInjected = true;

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
  let observer = null;
  let lastGameLive = false;
  let detectedElo = null;        // sayfadan okunur
  let wantLose = false;          // true = kasitli kaybet modu

  // ── ELO seviye tablosu ──────────────────────────────────────
  // minElo: bu seviyenin alt siniri
  // depthRange: [min, max] — rastgele secilir
  // errorRate: 0-1 arasi — kasitli hata yapma olasiligi
  // movetime: [min, max] ms
  const SKILL_TABLE = [
    { minElo: 0,    depthRange: [1,  4],  errorRate: 0.60, movetime: [400,  1200] },
    { minElo: 800,  depthRange: [5,  8],  errorRate: 0.40, movetime: [600,  1800] },
    { minElo: 1200, depthRange: [9,  12], errorRate: 0.25, movetime: [800,  2200] },
    { minElo: 1600, depthRange: [13, 16], errorRate: 0.15, movetime: [1000, 2800] },
    { minElo: 2000, depthRange: [17, 19], errorRate: 0.08, movetime: [1200, 3500] },
    { minElo: 2500, depthRange: [20, 20], errorRate: 0.03, movetime: [1500, 4000] },
  ];

  function getSkillProfile() {
    // Skill level dropdown: 'auto' veya ELO alt siniri
    const el = document.getElementById(_pid('skill-level'));
    const val = el ? el.value : 'auto';
    let elo;
    if (val === 'auto') {
      elo = detectedElo !== null ? detectedElo : 1200;
    } else {
      elo = parseInt(val, 10);
    }
    // Tablodan eslesen en yuksek minElo'yu bul
    let profile = SKILL_TABLE[0];
    for (const row of SKILL_TABLE) {
      if (elo >= row.minElo) profile = row;
    }
    return { elo, profile };
  }

  function readEloFromPage() {
    try {
      // 1. DOM — alt oyuncu blogu (.player-bottom) icindeki rating
      const bottomPlayer = document.querySelector('.player-bottom');
      if (bottomPlayer) {
        const ratingEl = bottomPlayer.querySelector('[class*="cc-user-rating"]');
        if (ratingEl) {
          const m = ratingEl.textContent.match(/\((\d+)\)/);
          if (m) { detectedElo = parseInt(m[1], 10); return; }
        }
      }
      // 2. Fallback: tum rating elementleri, son olan genelde alt oyuncu
      const allRatings = document.querySelectorAll('[class*="cc-user-rating"]');
      if (allRatings.length > 0) {
        const last = allRatings[allRatings.length - 1];
        const m = last.textContent.match(/\((\d+)\)/);
        if (m) { detectedElo = parseInt(m[1], 10); return; }
      }
      // 3. Script tag fallback
      const scripts = document.querySelectorAll('script:not([src])');
      for (const s of scripts) {
        const m = s.textContent.match(/"rating"\s*:\s*(\d+)/);
        if (m) { detectedElo = parseInt(m[1], 10); return; }
      }
    } catch(e) {}
  }

  function addLog(msg) {
    const time = new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    logs.push({ time: time, msg: msg });
    if (window.ChessPanelUI) ChessPanelUI.renderLogs('auto', logs);
  }

  function getAutoplayEnabled() {
    const el = document.getElementById(_pid('toggle-play'));
    return el ? el.checked : false;
  }

  function getDelayRangeSec() {
    const minEl = document.getElementById(_pid('delay-min'));
    const maxEl = document.getElementById(_pid('delay-max'));
    let min = parseInt(minEl && minEl.value, 10);
    let max = parseInt(maxEl && maxEl.value, 10);
    if (isNaN(min) || min < 1) min = 10;
    if (isNaN(max) || max < 1) max = 30;
    if (max < min) max = min;
    return { min, max };
  }

  // Gaussian (normal) dağılım — Box-Muller dönüşümü
  // Uniform random'dan daha insan gibi davranır
  function gaussianMs(meanMs, stdMs) {
    const u1 = Math.random() || 1e-10;
    const u2 = Math.random();
    const z  = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    return Math.max(meanMs * 0.25, meanMs + z * stdMs);
  }

  const PROMO_CHARS = { q: true, r: true, b: true, n: true };
  const PROMO_SYM = { q: '♕', r: '♖', b: '♗', n: '♘' };
  const PROMO_LABEL = { q: 'Vezir', r: 'Kale', b: 'Fil', n: 'At' };

  function getPreferredPromotion() {
    const el = document.getElementById(_pid('promotion-piece'));
    const v = el ? el.value : localStorage.getItem('auto-promotion-piece');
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

  function cancelAutoplay() {
    if (autoplayTimer) {
      clearTimeout(autoplayTimer);
      autoplayTimer = null;
    }
    if (autoplayCountdownTimer) {
      clearInterval(autoplayCountdownTimer);
      autoplayCountdownTimer = null;
    }
    autoplayDeadline = 0;
    scheduledAutoplayUci = null;
  }

  // MAIN world'e postMessage gönder — CustomEvent ISOLATED→MAIN geçmez
  const MSG_NS = '__ca'; // inject.js ile aynı sabit namespace

  function sendToMain(type, detail) {
    window.postMessage({ [MSG_NS]: true, type, detail }, '*');
  }

  function requestFreshState() {
    sendToMain('requestState', {});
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
    if (cachedBoardOrientation === 'b' || cachedBoardOrientation === 'w') {
      return cachedBoardOrientation;
    }
    const fromPlayers = getUserColorFromPlayers();
    if (fromPlayers) return fromPlayers;
    return getUserColorFromBoardFlip() || 'w';
  }

  function isUsersTurn(fen) {
    if (!fen) return false;
    const active = (fen.split(' ')[1] || 'w');
    return active === getUserColor();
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
    const PANEL_ID = ChessPanelUI.panelId('auto');
    if (document.getElementById(PANEL_ID)) return;
    ChessPanelUI.injectStyles('auto');

    const panel = document.createElement('div');
    panel.id = PANEL_ID;
    panel.className = 'chess-ui-panel';
    panel.innerHTML = ChessPanelUI.buildPanelHtml('auto', {
      showUserColor: true,
      settingsHtml: ChessPanelUI.buildAutoplaySettingsHtml()
    });
    document.body.appendChild(panel);

    const savedLeft = localStorage.getItem('auto-panel-left');
    const savedTop = localStorage.getItem('auto-panel-top');
    if (savedLeft !== null && savedTop !== null) {
      panel.style.left = savedLeft;
      panel.style.top = savedTop;
      panel.style.bottom = 'auto';
      panel.style.right = 'auto';
    }

    const toggleOpponent = document.getElementById(_pid('toggle-opponent'));
    const savedOpponent = localStorage.getItem('auto-allow-opponent');
    if (toggleOpponent && savedOpponent !== null) toggleOpponent.checked = savedOpponent === 'true';

    const togglePlay = document.getElementById(_pid('toggle-play'));
    const savedPlay = localStorage.getItem('auto-autoplay');
    // Varsayılan: açık (ilk kez açıldığında otomatik oynasın)
    if (togglePlay) togglePlay.checked = savedPlay !== null ? savedPlay === 'true' : true;

    const minEl = document.getElementById(_pid('delay-min'));
    const maxEl = document.getElementById(_pid('delay-max'));
    const savedMin = localStorage.getItem('auto-delay-min');
    const savedMax = localStorage.getItem('auto-delay-max');
    if (minEl && savedMin) minEl.value = savedMin;
    if (maxEl && savedMax) maxEl.value = savedMax;

    const promoEl = document.getElementById(_pid('promotion-piece'));
    const savedPromo = localStorage.getItem('auto-promotion-piece');
    if (promoEl) {
      if (savedPromo && PROMO_CHARS[savedPromo]) promoEl.value = savedPromo;
      promoEl.addEventListener('change', () => {
        localStorage.setItem('auto-promotion-piece', promoEl.value);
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
    const header = document.getElementById(_pid('header'));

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
      localStorage.setItem('auto-panel-left', leftVal);
      localStorage.setItem('auto-panel-top', topVal);
    });

    document.addEventListener('mouseup', () => { isDragging = false; });

    const persistDelay = () => {
      if (minEl) localStorage.setItem('auto-delay-min', minEl.value);
      if (maxEl) localStorage.setItem('auto-delay-max', maxEl.value);
    };

    if (toggleOpponent) {
      toggleOpponent.addEventListener('change', () => {
        localStorage.setItem('auto-allow-opponent', toggleOpponent.checked);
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
        localStorage.setItem('auto-autoplay', togglePlay.checked);
        addLog('Otomatik oyna: ' + (togglePlay.checked ? 'Açık' : 'Kapalı'));
        if (!togglePlay.checked) cancelAutoplay();
        else if (lastBestMoveUCI && isUsersTurn(lastSentFEN)) scheduleAutoplay(lastBestMoveUCI);
      });
    }

    if (minEl) minEl.addEventListener('change', persistDelay);
    if (maxEl) maxEl.addEventListener('change', persistDelay);

    const copyBtn = document.getElementById(_pid('copy-logs'));
    if (copyBtn) {
      copyBtn.addEventListener('click', () => {
        navigator.clipboard.writeText(ChessPanelUI.logsToText(logs)).then(() => {
          const oldText = copyBtn.textContent;
          copyBtn.textContent = 'Kopyalandı!';
          setTimeout(() => { copyBtn.textContent = oldText; }, 1500);
        });
      });
    }

    // ── Kazan / Kaybet toggle ──────────────────────────────────
    const btnWin  = document.getElementById(_pid('btn-win'));
    const btnLose = document.getElementById(_pid('btn-lose'));

    function setOutcome(lose, save) {
      wantLose = lose;
      if (btnWin)  btnWin.classList.toggle('active',  !lose);
      if (btnLose) btnLose.classList.toggle('active',  lose);
      if (save) localStorage.setItem('auto-outcome', lose ? 'lose' : 'win');
      addLog(lose ? '🏳️ Kaybet modu aktif' : '🏆 Kazan modu aktif');
      // Mevcut analizi iptal et — yeni mod ile yeniden analiz
      if (engine && isAnalyzing) engine.postMessage('stop');
      lastCompletedFEN = null;
    }

    // Kaydedilmiş tercih yükle
    const savedOutcome = localStorage.getItem('auto-outcome');
    if (savedOutcome === 'lose') setOutcome(true, false);

    if (btnWin)  btnWin.addEventListener('click',  () => setOutcome(false, true));
    if (btnLose) btnLose.addEventListener('click', () => setOutcome(true,  true));

    // ── Skill level dropdown ───────────────────────────────────
    const skillEl = document.getElementById(_pid('skill-level'));
    const savedSkill = localStorage.getItem('auto-skill-level');
    if (skillEl && savedSkill) skillEl.value = savedSkill;
    if (skillEl) skillEl.addEventListener('change', () => {
      localStorage.setItem('auto-skill-level', skillEl.value);
      addLog('Seviye: ' + skillEl.options[skillEl.selectedIndex].text);
      // Yeniden analiz için son FEN'i sıfırla
      lastCompletedFEN = null;
    });

    // ── ELO okuma — birden fazla gecikme ile dene ─────────────
    // Oyun yüklenince .player-bottom DOM'a ekleniyor, hemen hazır olmayabilir
    function tryReadElo() {
      readEloFromPage();
      const badge = document.getElementById(_pid('elo-badge'));
      if (badge && detectedElo !== null) {
        badge.textContent = 'ELO: ' + detectedElo;
        return true;
      }
      return false;
    }
    [300, 800, 1500, 3000, 6000].forEach(ms =>
      setTimeout(tryReadElo, ms)
    );

  }

  // txt() — 'auto-X' ID'lerini session prefix ile resolve eder
  function _pid(shortId) {
    if (!window.ChessPanelUI) return shortId;
    const p = ChessPanelUI.prefix('auto');
    return p + '-' + shortId;
  }
  function txt(id, s) {
    // 'auto-X' → prefix('auto') + '-X' (her oturumda farklı)
    const resolvedId = id.startsWith('auto-') ? _pid(id.slice(5)) : id;
    const e = document.getElementById(resolvedId);
    if (!e) return;
    if (id === 'auto-move' && window.ChessPanelUI) {
      e.textContent = ChessPanelUI.formatMoveDisplay(s);
    } else {
      e.textContent = s;
    }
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
    const parts = fen.split(' ');
    const activeColor = parts[1] || 'w';
    lastActiveColor = activeColor;
    const isOpponentTurn = activeColor !== userColor;
    const fenChanged = fen !== lastSentFEN;

    const toggleOpponent = document.getElementById(_pid('toggle-opponent'));
    const allowOpponent = toggleOpponent ? toggleOpponent.checked : true;

    if (fenChanged) cancelAutoplay();

    if (isOpponentTurn && !allowOpponent) {
      clearOverlay();
      txt('auto-move', 'Rakip sırası');
      txt('auto-status', 'Rakip bekleniyor...');
      addLog('Rakip sırası (' + activeColor.toUpperCase() + ')');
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
      engine.postMessage('position fen ' + fen);

      if (wantLose) {
        // Kaybet modu: cok dusuk depth, rastgele hamle veya en kotu secim
        // Depth 1 = Stockfish neredeyse rastgele oynar
        const loseDepth = Math.random() < 0.4 ? 1 : 2;
        engine.postMessage('go depth ' + loseDepth + ' movetime 300');
        addLog('Kaybet modu (depth ' + loseDepth + ')');
      } else {
        // Kazan modu: seviyeye gore depth/hata
        const { elo, profile } = getSkillProfile();
        const isError = Math.random() < profile.errorRate;
        const [dMin, dMax] = isError
          ? [Math.max(1, profile.depthRange[0] - 4), Math.max(1, profile.depthRange[0] - 2)]
          : profile.depthRange;
        const depth    = dMin + Math.floor(Math.random() * (dMax - dMin + 1));
        const [mtMin, mtMax] = profile.movetime;
        const movetime = Math.floor(mtMin + Math.random() * (mtMax - mtMin));
        engine.postMessage('go depth ' + depth + ' movetime ' + movetime);
        // ELO badge guncelle
        const badge = document.getElementById(_pid('elo-badge'));
        if (badge) badge.textContent = 'ELO: ' + elo + ' • Depth: ' + depth + (isError ? ' (hata)' : '');
      }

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
    (function() {
    const p = window.ChessPanelUI ? ChessPanelUI.prefix('auto') : 'auto';
    document.querySelectorAll('.' + p + '-arrow, .' + p + '-highlight-from, .' + p + '-highlight-to, .' + p + '-label').forEach(e => e.remove());
  })();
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

  function appearsAcceptedOnBoard(from, to, fenBefore) {
    const mover = (fenBefore && fenBefore.split(' ')[1]) || 'w';
    const fromNow = getPieceElement(from);
    const toNow = getPieceElement(to);
    const fromCode = getPieceCode(fromNow);
    const toCode = getPieceCode(toNow);

    if (!fromNow) return true;
    if (fromCode && fromCode.charAt(0) !== mover) return true;
    if (toCode && toCode.charAt(0) === mover) return true;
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
    // postMessage ile MAIN world'e gönder (CustomEvent geçmez)
    sendToMain('playMove', { from, to, promo: promo || null });
    // Sonuç asenkron gelir — verifyMoveAccepted zaten board durumunu kontrol eder
    return true;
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

  function playMoveByDrag(from, to) {
    const piece = getPieceElement(from);
    const board = getChessBoard();
    const tp = sqPos(to);
    if (!piece || !board || !tp) return false;

    const fr = piece.getBoundingClientRect();
    const sx = fr.left + fr.width / 2;
    const sy = fr.top + fr.height / 2;
    const tx = tp.x;
    const ty = tp.y;

    try {
      fireBoardPointer(board, 'pointerdown', sx, sy, 1);
      fireBoardPointer(board, 'mousedown', sx, sy, 1);
      const steps = 14;
      for (let step = 1; step <= steps; step++) {
        const t = step / steps;
        const x = sx + (tx - sx) * t;
        const y = sy + (ty - sy) * t;
        fireBoardPointer(board, 'pointermove', x, y, 1);
        fireBoardPointer(board, 'mousemove', x, y, 1);
      }
      fireBoardPointer(board, 'pointerup', tx, ty, 0);
      fireBoardPointer(board, 'mouseup', tx, ty, 0);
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
    const sx = fr.left + fr.width / 2;
    const sy = fr.top + fr.height / 2;
    try {
      fireBoardPointer(board, 'pointerdown', sx, sy, 1);
      fireBoardPointer(board, 'pointerup', tp.x, tp.y, 0);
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
      releaseDragState();
      const fenNow = lastSentFEN || '';
      const accepted = (fenNow && fenNow !== fenBefore) || appearsAcceptedOnBoard(normalized.substring(0, 2), normalized.substring(2, 4), fenBefore);
      if (accepted) {
        addLog('Hamle onaylandı (' + method + '): ' + normalized);
        lastCompletedFEN = null;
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
    releaseDragState();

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

    if (playMoveByClickDrop(from, to)) {
      if (isPromo) handlePromotion(promo);
      releaseDragState();
      verifyMoveAccepted(fenBefore, normalized, 'tıkla', {
        used: false,
        method: 'API',
        promo: promo,
        fn: function () {
          return playMoveViaPageApi(from, to, promo);
        }
      });
      return true;
    }

    if (playMoveByDrag(from, to)) {
      if (isPromo) handlePromotion(promo);
      verifyMoveAccepted(fenBefore, normalized, 'sürükle', {
        used: false,
        method: 'API',
        promo: promo,
        fn: function () {
          return playMoveViaPageApi(from, to, promo);
        }
      });
      return true;
    }

    if (playMoveViaPageApi(from, to, promo)) {
      if (isPromo) handlePromotion(promo);
      verifyMoveAccepted(fenBefore, normalized, 'API');
      return true;
    }

    releaseDragState();
    addLog('Hamle oynanamadı: ' + from + ' -> ' + to);
    return false;
  }

  function scheduleAutoplay(uci) {
    if (!getAutoplayEnabled()) return;
    if (!lastGameLive) return;
    if (!isUsersTurn(lastSentFEN)) return;
    const normalized = applyPromotionPreference(uci, lastSentFEN);
    if (autoplayTimer && scheduledAutoplayUci === normalized) return;
    cancelAutoplay();
    scheduledAutoplayUci = normalized;
    const range = getDelayRangeSec();
    // Gaussian dağılım: orta nokta mean, std = range/4 — daha insan davranışı
    const meanMs  = (range.min + range.max) / 2 * 1000;
    const stdMs   = (range.max - range.min) / 4 * 1000;
    const delayMs = gaussianMs(meanMs, stdMs);
    autoplayDeadline = Date.now() + delayMs;
    addLog('Otomatik hamle ' + Math.ceil(delayMs / 1000) + ' sn sonra');

    autoplayCountdownTimer = setInterval(() => {
      const left = Math.max(0, Math.ceil((autoplayDeadline - Date.now()) / 1000));
      if (left > 0) txt('auto-status', 'Otomatik: ' + left + ' sn');
    }, 500);

    autoplayTimer = setTimeout(() => {
      const moveUci = scheduledAutoplayUci;
      cancelAutoplay();
      requestFreshState();
      setTimeout(() => {
        if (!isUsersTurn(lastSentFEN)) {
          addLog('Sıra değişti, otomatik iptal');
          return;
        }
        if (playMoveUci(moveUci)) {
          clearOverlay();
          txt('auto-status', 'Hamle gönderiliyor...');
          lastBestMoveUCI = null;
          scheduledAutoplayUci = null;
        } else {
          txt('auto-status', 'Hamle oynanamadı');
          releaseDragState();
        }
      }, 180);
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
      const _hp = window.ChessPanelUI ? ChessPanelUI.prefix('auto') : 'auto';
      d.className = i === 0 ? _hp + '-highlight-from' : _hp + '-highlight-to';
      Object.assign(d.style, {
        left: (p.x - p.w / 2) + 'px',
        top: (p.y - p.h / 2) + 'px',
        width: p.w + 'px',
        height: p.h + 'px'
      });
      document.body.appendChild(d);
    });

    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', (window.ChessPanelUI ? ChessPanelUI.prefix('auto') : 'auto') + '-arrow');
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', '100%');
    svg.style.cssText = 'position:fixed;top:0;left:0;pointer-events:none;z-index:100';
    const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
    defs.innerHTML = '<marker id="auto-ah" markerWidth="14" markerHeight="10" refX="14" refY="5" orient="auto"><polygon points="0 0,14 5,0 10" fill="#4ecca3" opacity="0.9"/></marker>';
    svg.appendChild(defs);
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    Object.entries({
      x1: fp.x, y1: fp.y, x2: tp.x, y2: tp.y,
      stroke: '#4ecca3', 'stroke-width': '5', 'stroke-linecap': 'round',
      'stroke-dasharray': '8,4', 'marker-end': 'url(#auto-ah)', opacity: '0.9'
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
    label.className = (window.ChessPanelUI ? ChessPanelUI.prefix('auto') : 'auto') + '-label';
    label.innerHTML = '<span style="font-size:18px">' + sym + '</span><span class="label-arrow">→</span><span>' + to + '</span>';
    label.style.left = (tp.x + tp.w / 2 + 8) + 'px';
    label.style.top = (tp.y - tp.h / 2 - 6) + 'px';
    document.body.appendChild(label);
  }

  async function startEngine() {
    if (engine) return;
    txt('auto-status', 'Stockfish yükleniyor...');
    addLog('Stockfish yükleniyor...');
    try {
      // Önce Blob URL dene — URL parmakizini gizler
      // Başarısız olursa (cert hatası, CSP vb.) doğrudan Worker fallback
      engine = new Worker(STOCKFISH_URL);

      engine.onmessage = (e) => {
        const msg = e.data;
        if (msg === 'readyok') {
          txt('auto-status', 'Motor hazır');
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
          const parts = lastSentFEN ? lastSentFEN.split(' ') : [];
          const activeColor = parts[1] || 'w';
          const userColor = getUserColor();
          const isOpponentTurn = activeColor !== userColor;
          const toggleOpponent = document.getElementById(_pid('toggle-opponent'));
          const allowOpponent = toggleOpponent ? toggleOpponent.checked : true;
          if (isOpponentTurn && !allowOpponent) {
            clearOverlay();
            return;
          }
          let bm = msg.split(' ')[1];
          if (bm && bm !== '(none)') {
            bm = applyPromotionPreference(bm, lastSentFEN);
            const sameMove = bm === lastBestMoveUCI && lastSentFEN === lastCompletedFEN;
            if (!sameMove) {
              txt('auto-move', 'Öneri: ' + formatMoveLabel(bm, lastSentFEN));
              addLog('Öneri: ' + bm + (isPromotionMove(bm, lastSentFEN) ? ' (' + PROMO_LABEL[getPreferredPromotion()] + ')' : ''));
              showSuggestion(bm);
            }
            lastBestMoveUCI = bm;
            if (!isOpponentTurn) scheduleAutoplay(bm);
          } else {
            clearOverlay();
            txt('auto-move', 'Öneri: -');
            addLog('Hamle yok');
          }
          lastCompletedFEN = lastSentFEN;
          txt('auto-status', '✓ Hazır');
          txt('auto-debug', 'Yeni hamle bekleniyor...');
        }
        if (typeof msg === 'string' && msg.includes('info depth')) {
          const d = msg.match(/depth (\d+)/);
          const cp = msg.match(/cp (-?\d+)/);
          const mate = msg.match(/mate (-?\d+)/);
          const pv = msg.match(/pv (.+)/);
          let s = '';
          if (d) s += 'D' + d[1];
          if (cp) s += ' ' + ((+cp[1] > 0 ? '+' : '') + cp[1]);
          if (mate) s += ' Mate ' + Math.abs(mate[1]);
          if (d && parseInt(d[1], 10) > 3) txt('auto-status', s);
          if (pv) txt('auto-pv', 'PV: ' + pv[1].substring(0, 60));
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

  window.addEventListener('message', (rawMsg) => {
    if (!rawMsg.data || !rawMsg.data[MSG_NS] || rawMsg.data.type !== 'state') return;
    const e = { detail: rawMsg.data.detail };
    const fen = e.detail && e.detail.fen;
    const orientation = e.detail && e.detail.orientation;
    const force = e.detail && e.detail.force;
    const gameLive = !!(e.detail && e.detail.gameLive);

    if (gameLive !== lastGameLive) {
      lastGameLive = gameLive;
      if (lastGameLive) {
        addLog('Oyun başladı, analiz aktif');
        txt('auto-status', 'Oyun başladı');
        lastCompletedFEN = null;
      } else {
        cancelAutoplay();
        clearOverlay();
        txt('auto-status', 'Oyun başlangıcı bekleniyor...');
        txt('auto-move', 'Oyun henüz başlamadı');
        addLog('Oyun başlangıcı bekleniyor');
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
      watchBoard();
      analyzeFen(fen);
    }
  });

  window.addEventListener('message', (e) => {
    if (!e.data || !e.data[MSG_NS] || e.data.type !== 'debug') return;
    if (e.data.detail && e.data.detail.msg) txt('auto-debug', e.data.detail.msg);
  });

  // injectScript() kaldırıldı — inject.js artık manifest world:MAIN content_script
  // olarak document_start'ta çalışıyor; <script src> CSP raporu üretiyordu

  function init() {
    createPanel();
    txt('auto-status', 'Başlatılıyor...');
    startEngine();
    watchBoard();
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
