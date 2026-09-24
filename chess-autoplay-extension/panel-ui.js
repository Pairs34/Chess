(function (global) {
  'use strict';

  // DOM tespit sistemine karşı session prefix
  const _SESSION = Math.random().toString(36).slice(2, 8);
  window.__caSession = _SESSION; // content.js okuyacak

  const THEMES = {
    poc: {
      accent: '#818cf8',
      accentDim: '#6366f1',
      glow: 'rgba(129, 140, 248, 0.4)',
      title: 'Chess PoC',
      badge: 'Araştırma'
    },
    auto: {
      accent: '#34d399',
      accentDim: '#10b981',
      glow: 'rgba(52, 211, 153, 0.4)',
      title: 'Chess Auto Play',
      badge: 'Otomatik'
    }
  };

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function panelId(themeKey) {
    return '_p' + _SESSION + (themeKey === 'poc' ? '0' : '1');
  }

  function prefix(themeKey) {
    return '_' + _SESSION + (themeKey === 'poc' ? '0' : '1');
  }

  function injectStyles(themeKey) {
    const p = prefix(themeKey);
    const t = THEMES[themeKey];
    const id = p + '-ui-styles';
    if (document.getElementById(id)) return;
    const pid = panelId(themeKey);
    const style = document.createElement('style');
    style.id = id;
    style.textContent = `
      #${pid}.chess-ui-panel {
        position: fixed; bottom: 16px; right: 16px; width: 380px; max-width: calc(100vw - 24px);
        background: linear-gradient(165deg, #1e293b 0%, #0f172a 55%, #020617 100%);
        color: #f1f5f9;
        font-family: 'Segoe UI', system-ui, -apple-system, sans-serif;
        font-size: 14px; line-height: 1.45;
        z-index: 999999;
        border: 1px solid rgba(148, 163, 184, 0.2);
        border-radius: 14px;
        padding: 0;
        box-shadow: 0 20px 50px rgba(0, 0, 0, 0.55), 0 0 0 1px rgba(255,255,255,0.04) inset;
        overflow: hidden;
      }
      #${pid} .chess-ui-header {
        display: flex; align-items: center; gap: 10px;
        padding: 14px 16px; cursor: move; user-select: none;
        background: linear-gradient(90deg, ${t.accentDim}22, transparent);
        border-bottom: 1px solid rgba(148, 163, 184, 0.15);
      }
      #${pid} .chess-ui-logo {
        width: 36px; height: 36px; border-radius: 10px;
        background: linear-gradient(135deg, ${t.accent}, ${t.accentDim});
        display: flex; align-items: center; justify-content: center;
        font-size: 20px; box-shadow: 0 4px 14px ${t.glow};
      }
      #${pid} .chess-ui-title-wrap { flex: 1; min-width: 0; }
      #${pid} .chess-ui-title { font-size: 16px; font-weight: 700; color: #f8fafc; margin: 0; }
      #${pid} .chess-ui-badge {
        font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em;
        color: ${t.accent}; margin-top: 2px;
      }
      #${pid} .chess-ui-body { padding: 14px 16px 16px; }
      #${pid} .chess-ui-status {
        display: inline-flex; align-items: center; gap: 6px;
        font-size: 13px; font-weight: 600; color: #fbbf24;
        padding: 6px 12px; border-radius: 999px;
        background: rgba(251, 191, 36, 0.12); margin-bottom: 12px;
      }
      #${pid} .chess-ui-status::before {
        content: ''; width: 8px; height: 8px; border-radius: 50%;
        background: #fbbf24; animation: ${p}-pulse 1.5s ease infinite;
      }
      @keyframes ${p}-pulse { 0%,100% { opacity: 1; } 50% { opacity: 0.35; } }
      #${pid} .chess-ui-move-card {
        background: rgba(15, 23, 42, 0.85);
        border: 1px solid rgba(148, 163, 184, 0.2);
        border-radius: 12px; padding: 14px 16px; margin-bottom: 12px;
        box-shadow: 0 4px 16px rgba(0,0,0,0.25);
      }
      #${pid} .chess-ui-move-label {
        font-size: 11px; font-weight: 700; text-transform: uppercase;
        letter-spacing: 0.08em; color: #94a3b8; margin-bottom: 6px;
      }
      #${pid} #${p}-move {
        font-size: 26px; font-weight: 800; color: ${t.accent};
        letter-spacing: 0.02em; min-height: 34px; line-height: 1.2;
        font-variant-numeric: tabular-nums;
      }
      #${pid} .chess-ui-meta {
        display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px;
      }
      #${pid} .chess-ui-meta-item {
        font-size: 13px; color: #cbd5e1;
        padding: 6px 10px; border-radius: 8px;
        background: rgba(30, 41, 59, 0.8);
      }
      #${pid} .chess-ui-section {
        margin-top: 14px; padding-top: 14px;
        border-top: 1px solid rgba(148, 163, 184, 0.15);
      }
      #${pid} .chess-ui-section-title {
        font-size: 12px; font-weight: 700; text-transform: uppercase;
        letter-spacing: 0.06em; color: #94a3b8; margin-bottom: 10px;
      }
      #${pid} .chess-ui-row {
        display: flex; align-items: center; justify-content: space-between;
        gap: 12px; padding: 8px 0;
      }
      #${pid} .chess-ui-row-label { font-size: 14px; color: #e2e8f0; font-weight: 500; }
      #${pid} .${p}-switch {
        position: relative; display: inline-block; width: 44px; height: 26px; flex-shrink: 0;
      }
      #${pid} .${p}-switch input { opacity: 0; width: 0; height: 0; }
      #${pid} .${p}-slider {
        position: absolute; cursor: pointer; inset: 0;
        background: #475569; transition: 0.25s; border-radius: 26px;
      }
      #${pid} .${p}-slider:before {
        position: absolute; content: ""; height: 20px; width: 20px;
        left: 3px; bottom: 3px; background: #fff; transition: 0.25s; border-radius: 50%;
      }
      #${pid} .${p}-switch input:checked + .${p}-slider { background: ${t.accentDim}; }
      #${pid} .${p}-switch input:checked + .${p}-slider:before { transform: translateX(18px); }
      #${pid} .chess-ui-fields { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 8px; }
      #${pid} .chess-ui-field { display: flex; flex-direction: column; gap: 4px; }
      #${pid} .chess-ui-field label { font-size: 12px; color: #94a3b8; font-weight: 600; }
      #${pid} .chess-ui-field input,
      #${pid} .chess-ui-field select {
        font-size: 14px; padding: 8px 10px; border-radius: 8px;
        border: 1px solid rgba(148, 163, 184, 0.25);
        background: #0f172a; color: #f1f5f9;
        font-family: inherit;
      }
      #${pid} .chess-ui-field-full { grid-column: 1 / -1; }
      #${pid} .chess-ui-tech {
        margin-top: 10px; font-size: 12px; color: #64748b;
      }
      #${pid} .chess-ui-tech summary {
        cursor: pointer; color: #94a3b8; font-weight: 600; font-size: 12px;
        padding: 6px 0; list-style: none;
      }
      #${pid} .chess-ui-tech summary::-webkit-details-marker { display: none; }
      #${pid} .chess-ui-tech-body { padding-top: 8px; word-break: break-all; line-height: 1.5; }
      #${pid} #${p}-fen, #${pid} #${p}-debug, #${pid} #${p}-pv { margin-top: 6px; font-size: 11px; }
      #${pid} .chess-ui-log-header {
        display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;
      }
      #${pid} #${p}-copy-logs {
        font-size: 12px; font-weight: 600; padding: 6px 12px; border: none; border-radius: 8px;
        cursor: pointer; background: ${t.accentDim}; color: #fff;
      }
      #${pid} #${p}-copy-logs:hover { filter: brightness(1.1); }
      #${pid} #${p}-logs {
        height: 140px; overflow-y: auto; padding: 10px 12px;
        background: #020617; border-radius: 10px;
        border: 1px solid rgba(148, 163, 184, 0.12);
      }
      #${pid} .chess-ui-log-line {
        display: flex; gap: 10px; padding: 8px 0;
        border-bottom: 1px solid rgba(148, 163, 184, 0.08);
      }
      #${pid} .chess-ui-log-line:last-child { border-bottom: none; }
      #${pid} .chess-ui-log-time {
        flex: 0 0 68px; font-size: 12px; color: #64748b;
        font-variant-numeric: tabular-nums;
      }
      #${pid} .chess-ui-log-msg { flex: 1; font-size: 13px; color: #e2e8f0; line-height: 1.45; }
      .chess-${p}-highlight-from {
        position: fixed; pointer-events: none; z-index: 99;
        border-radius: 50%; background: rgba(52, 211, 153, 0.4);
        box-shadow: 0 0 20px rgba(52, 211, 153, 0.5);
        animation: ${p}-hl-from 1.2s ease-in-out infinite;
      }
      .chess-${p}-highlight-to {
        position: fixed; pointer-events: none; z-index: 99;
        border-radius: 50%; background: rgba(248, 113, 113, 0.45);
        box-shadow: 0 0 25px rgba(248, 113, 113, 0.55);
        animation: ${p}-hl-to 1.2s ease-in-out infinite;
      }
      .chess-${p}-label {
        position: fixed; pointer-events: none; z-index: 101;
        background: rgba(15, 23, 42, 0.95); border: 1px solid ${t.accent};
        border-radius: 8px; padding: 6px 12px; color: ${t.accent};
        font-size: 15px; font-weight: 700;
        box-shadow: 0 4px 16px rgba(0,0,0,0.4);
      }
      .chess-${p}-label .label-arrow { color: #f87171; margin: 0 6px; }
      @keyframes ${p}-hl-from { 0%,100% { transform: scale(1); opacity: 0.75; } 50% { transform: scale(1.12); opacity: 1; } }
      @keyframes ${p}-hl-to { 0%,100% { transform: scale(1); opacity: 0.75; } 50% { transform: scale(1.15); opacity: 1; } }
      #${pid} .chess-ui-outcome {
        display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 12px;
      }
      #${pid} .chess-ui-outcome-btn {
        padding: 10px 0; border: 2px solid transparent; border-radius: 10px;
        font-size: 14px; font-weight: 700; cursor: pointer;
        transition: all 0.2s; background: rgba(30,41,59,0.8); color: #94a3b8;
        letter-spacing: 0.02em;
      }
      #${pid} .chess-ui-outcome-btn.win-btn { border-color: rgba(52,211,153,0.3); }
      #${pid} .chess-ui-outcome-btn.lose-btn { border-color: rgba(248,113,113,0.3); }
      #${pid} .chess-ui-outcome-btn.win-btn.active {
        background: rgba(52,211,153,0.2); color: #34d399;
        border-color: #34d399; box-shadow: 0 0 14px rgba(52,211,153,0.3);
      }
      #${pid} .chess-ui-outcome-btn.lose-btn.active {
        background: rgba(248,113,113,0.2); color: #f87171;
        border-color: #f87171; box-shadow: 0 0 14px rgba(248,113,113,0.3);
      }
      #${pid} .chess-ui-elo-badge {
        font-size: 11px; color: #64748b; text-align: right;
        padding: 2px 0 8px;
      }
    `;
    document.head.appendChild(style);
  }

  function buildPanelHtml(themeKey, options) {
    const p = prefix(themeKey);
    const t = THEMES[themeKey];
    const logo = themeKey === 'poc' ? '♜' : '♞';
    const userColorRow = options.showUserColor
      ? '<div class="chess-ui-meta-item" id="' + p + '-user-color">Renk: algılanıyor…</div>'
      : '';
    const settingsExtra = options.settingsHtml || '';

    return (
      '<div class="chess-ui-header" id="' + p + '-header">' +
        '<div class="chess-ui-logo">' + logo + '</div>' +
        '<div class="chess-ui-title-wrap">' +
          '<div class="chess-ui-title">' + t.title + '</div>' +
          '<div class="chess-ui-badge">' + t.badge + '</div>' +
        '</div>' +
      '</div>' +
      '<div class="chess-ui-body">' +
        '<div class="chess-ui-status" id="' + p + '-status">Bekleniyor…</div>' +
        '<div class="chess-ui-move-card">' +
          '<div class="chess-ui-move-label">Önerilen hamle</div>' +
          '<div id="' + p + '-move">—</div>' +
        '</div>' +
        '<div class="chess-ui-meta">' + userColorRow + '</div>' +
        '<div class="chess-ui-outcome">' +
          '<button type="button" class="chess-ui-outcome-btn win-btn active" id="' + p + '-btn-win">🏆 Kazan</button>' +
          '<button type="button" class="chess-ui-outcome-btn lose-btn" id="' + p + '-btn-lose">🏳️ Kaybet</button>' +
        '</div>' +
        '<div class="chess-ui-elo-badge" id="' + p + '-elo-badge">ELO: —</div>' +
        '<details class="chess-ui-tech">' +
          '<summary>Teknik bilgi</summary>' +
          '<div class="chess-ui-tech-body">' +
            '<div id="' + p + '-debug"></div>' +
            '<div id="' + p + '-pv"></div>' +
            '<div id="' + p + '-fen"></div>' +
          '</div>' +
        '</details>' +
        '<div class="chess-ui-section">' +
          '<div class="chess-ui-section-title">Ayarlar</div>' +
          '<div class="chess-ui-row">' +
            '<span class="chess-ui-row-label">Rakip önerileri</span>' +
            '<label class="' + p + '-switch">' +
              '<input type="checkbox" id="' + p + '-toggle-opponent" checked>' +
              '<span class="' + p + '-slider"></span>' +
            '</label>' +
          '</div>' +
          settingsExtra +
        '</div>' +
        '<div class="chess-ui-section">' +
          '<div class="chess-ui-log-header">' +
            '<div class="chess-ui-section-title" style="margin:0">Günlük</div>' +
            '<button type="button" id="' + p + '-copy-logs">Kopyala</button>' +
          '</div>' +
          '<div id="' + p + '-logs"></div>' +
        '</div>' +
      '</div>'
    );
  }

  function buildAutoplaySettingsHtml() {
    const p = prefix('auto');
    return (
      '<div class="chess-ui-row" style="margin-top:4px">' +
        '<span class="chess-ui-row-label">Otomatik oyna</span>' +
        '<label class="' + p + '-switch">' +
          '<input type="checkbox" id="' + p + '-toggle-play">' +
          '<span class="' + p + '-slider"></span>' +
        '</label>' +
      '</div>' +
      '<div class="chess-ui-fields">' +
        '<div class="chess-ui-field">' +
          '<label for="' + p + '-delay-min">Min (sn)</label>' +
          '<input type="number" id="' + p + '-delay-min" min="1" max="600" value="10">' +
        '</div>' +
        '<div class="chess-ui-field">' +
          '<label for="' + p + '-delay-max">Maks (sn)</label>' +
          '<input type="number" id="' + p + '-delay-max" min="1" max="600" value="30">' +
        '</div>' +
        '<div class="chess-ui-field chess-ui-field-full">' +
          '<label for="' + p + '-skill-level">Oynama seviyesi</label>' +
          '<select id="' + p + '-skill-level">' +
            '<option value="auto">🎯 Otomatik (ELO\'dan)</option>' +
            '<option value="0">🟤 Yeni Başlayan (0-800)</option>' +
            '<option value="800">🟠 Acemi (800-1200)</option>' +
            '<option value="1200">🟡 Orta (1200-1600)</option>' +
            '<option value="1600">🟢 İyi (1600-2000)</option>' +
            '<option value="2000">🔵 Uzman (2000-2500)</option>' +
            '<option value="2500">🟣 Usta (2500+)</option>' +
          '</select>' +
        '</div>' +
        '<div class="chess-ui-field chess-ui-field-full">' +
          '<label for="' + p + '-promotion-piece">Terfi taşı</label>' +
          '<select id="' + p + '-promotion-piece">' +
            '<option value="q">♕ Vezir</option>' +
            '<option value="r">♖ Kale</option>' +
            '<option value="b">♗ Fil</option>' +
            '<option value="n">♘ At</option>' +
          '</select>' +
        '</div>' +
      '</div>'
    );
  }



  function renderLogs(themeKey, logs) {
    const p = prefix(themeKey);
    const logEl = document.getElementById(p + '-logs');
    if (!logEl) return;
    const html = logs.map(function (entry) {
      const time = entry.time || '';
      const msg = escapeHtml(entry.msg || entry);
      return (
        '<div class="chess-ui-log-line">' +
          '<span class="chess-ui-log-time">' + escapeHtml(time) + '</span>' +
          '<span class="chess-ui-log-msg">' + msg + '</span>' +
        '</div>'
      );
    }).join('');
    logEl.innerHTML = html || '<div class="chess-ui-log-msg" style="opacity:0.5;padding:8px 0">Henüz kayıt yok</div>';
    logEl.scrollTop = logEl.scrollHeight;
  }

  function logsToText(logs) {
    return logs.map(function (e) {
      if (typeof e === 'string') return e;
      return '[' + e.time + '] ' + e.msg;
    }).join('\n');
  }

  function formatMoveDisplay(text) {
    if (!text) return '—';
    return String(text).replace(/^Öneri:\s*/i, '').trim() || '—';
  }

  global.ChessPanelUI = {
    THEMES: THEMES,
    escapeHtml: escapeHtml,
    injectStyles: injectStyles,
    buildPanelHtml: buildPanelHtml,
    buildAutoplaySettingsHtml: buildAutoplaySettingsHtml,
    renderLogs: renderLogs,
    logsToText: logsToText,
    formatMoveDisplay: formatMoveDisplay,
    panelId: panelId,
    prefix: prefix,
    session: _SESSION
  };
})(typeof window !== 'undefined' ? window : self);
