(function (global) {
  'use strict';

  const POC_THEME = {
    accent: '#a78bfa',
    accentDim: '#7c3aed',
    glow: 'rgba(167, 139, 250, 0.35)',
    title: 'Hamle Önerisi',
    badge: 'Manuel mod'
  };

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function panelId() {
    if (global.ChessStealth) return global.ChessStealth.panelId('poc');
    return 'chess-poc-panel';
  }

  function injectStyles() {
    const p = 'poc';
    const t = POC_THEME;
    const id = p + '-ui-styles';
    if (document.getElementById(id)) return;
    const pid = panelId();
    const ov = global.ChessStealth
      ? function (k) { return global.ChessStealth.overlayClass(k); }
      : function (k) { return 'chess-poc-' + k; };
    const style = document.createElement('style');
    style.id = id;
    style.textContent = `
      #${pid}.chess-ui-panel {
        position: fixed; bottom: 20px; right: 20px; width: 280px; max-width: calc(100vw - 24px);
        background: #111827;
        color: #f3f4f6;
        font-family: 'Segoe UI', system-ui, sans-serif;
        font-size: 13px; line-height: 1.4;
        z-index: 999999;
        border: 1px solid rgba(167, 139, 250, 0.25);
        border-radius: 16px;
        padding: 0;
        box-shadow: 0 16px 40px rgba(0, 0, 0, 0.45);
        overflow: hidden;
      }
      #${pid} .chess-ui-header {
        display: flex; align-items: center; gap: 10px;
        padding: 12px 14px; cursor: move; user-select: none;
        background: linear-gradient(135deg, ${t.accentDim}33, transparent);
        border-bottom: 1px solid rgba(255,255,255,0.06);
      }
      #${pid} .chess-ui-logo {
        width: 32px; height: 32px; border-radius: 8px;
        background: linear-gradient(135deg, ${t.accent}, ${t.accentDim});
        display: flex; align-items: center; justify-content: center;
        font-size: 17px;
      }
      #${pid} .chess-ui-title { font-size: 14px; font-weight: 700; color: #fff; }
      #${pid} .chess-ui-badge { font-size: 10px; color: ${t.accent}; margin-top: 1px; }
      #${pid} .chess-ui-body { padding: 12px 14px 14px; }
      #${pid} #${p}-status {
        font-size: 12px; color: #9ca3af; margin-bottom: 10px; min-height: 18px;
      }
      #${pid} .chess-ui-move-hero {
        text-align: center; padding: 16px 12px; margin-bottom: 10px;
        background: rgba(124, 58, 237, 0.12);
        border: 1px solid rgba(167, 139, 250, 0.2);
        border-radius: 12px;
      }
      #${pid} #${p}-move {
        font-size: 32px; font-weight: 800; color: ${t.accent};
        letter-spacing: 0.04em; min-height: 40px; line-height: 1.1;
        font-variant-numeric: tabular-nums;
      }
      #${pid} #${p}-eval {
        font-size: 13px; color: #d1d5db; margin-top: 6px; min-height: 18px;
      }
      #${pid} #${p}-turn-line {
        font-size: 12px; color: #9ca3af; text-align: center; margin-bottom: 12px;
      }
      #${pid} .chess-ui-row {
        display: flex; align-items: center; justify-content: space-between;
        gap: 10px; padding: 6px 0;
      }
      #${pid} .chess-ui-row-label { font-size: 12px; color: #d1d5db; }
      #${pid} .${p}-switch {
        position: relative; display: inline-block; width: 40px; height: 22px; flex-shrink: 0;
      }
      #${pid} .${p}-switch input { opacity: 0; width: 0; height: 0; }
      #${pid} .${p}-slider {
        position: absolute; cursor: pointer; inset: 0;
        background: #374151; transition: 0.2s; border-radius: 22px;
      }
      #${pid} .${p}-slider:before {
        position: absolute; content: ""; height: 16px; width: 16px;
        left: 3px; bottom: 3px; background: #fff; transition: 0.2s; border-radius: 50%;
      }
      #${pid} .${p}-switch input:checked + .${p}-slider { background: ${t.accentDim}; }
      #${pid} .${p}-switch input:checked + .${p}-slider:before { transform: translateX(18px); }
      #${pid} details.poc-logs {
        margin-top: 10px; border-top: 1px solid rgba(255,255,255,0.06); padding-top: 8px;
      }
      #${pid} details.poc-logs summary {
        cursor: pointer; font-size: 11px; color: #6b7280; font-weight: 600;
        list-style: none; user-select: none;
      }
      #${pid} details.poc-logs summary::-webkit-details-marker { display: none; }
      #${pid} #${p}-logs {
        max-height: 100px; overflow-y: auto; margin-top: 8px;
        font-size: 11px; color: #9ca3af;
      }
      #${pid} .chess-ui-log-line { padding: 4px 0; border-bottom: 1px solid rgba(255,255,255,0.04); }
      #${pid} .chess-ui-log-time { color: #6b7280; margin-right: 6px; }
      #${pid} #${p}-fen, #${pid} #${p}-debug { display: none; }
      .${ov('hl-from')} {
        position: fixed; pointer-events: none; z-index: 99;
        border-radius: 50%; background: rgba(167, 139, 250, 0.45);
        box-shadow: 0 0 18px ${t.glow};
        animation: poc-hl-from 1.2s ease-in-out infinite;
      }
      .${ov('hl-to')} {
        position: fixed; pointer-events: none; z-index: 99;
        border-radius: 50%; background: rgba(248, 113, 113, 0.45);
        box-shadow: 0 0 20px rgba(248, 113, 113, 0.4);
        animation: poc-hl-to 1.2s ease-in-out infinite;
      }
      .${ov('label')} {
        position: fixed; pointer-events: none; z-index: 101;
        background: rgba(17, 24, 39, 0.95); border: 1px solid ${t.accent};
        border-radius: 8px; padding: 5px 10px; color: ${t.accent};
        font-size: 14px; font-weight: 700;
      }
      .${ov('label')} .label-arrow { color: #f87171; margin: 0 5px; }
      @keyframes poc-hl-from { 0%,100% { opacity: 0.7; transform: scale(1); } 50% { opacity: 1; transform: scale(1.1); } }
      @keyframes poc-hl-to { 0%,100% { opacity: 0.7; transform: scale(1); } 50% { opacity: 1; transform: scale(1.12); } }
    `;
    document.head.appendChild(style);
  }

  function buildPanelHtml() {
    const p = 'poc';
    const t = POC_THEME;
    return (
      '<div class="chess-ui-header" id="' + p + '-header">' +
        '<div class="chess-ui-logo">♟</div>' +
        '<div>' +
          '<div class="chess-ui-title">' + t.title + '</div>' +
          '<div class="chess-ui-badge">' + t.badge + '</div>' +
        '</div>' +
      '</div>' +
      '<div class="chess-ui-body">' +
        '<div id="' + p + '-status">Başlatılıyor…</div>' +
        '<div class="chess-ui-move-hero">' +
          '<div id="' + p + '-move">—</div>' +
          '<div id="' + p + '-eval"></div>' +
        '</div>' +
        '<div id="' + p + '-turn-line">Renk algılanıyor…</div>' +
        '<div class="chess-ui-row">' +
          '<span class="chess-ui-row-label">Rakip hamleleri göster</span>' +
          '<label class="' + p + '-switch">' +
            '<input type="checkbox" id="' + p + '-toggle-opponent">' +
            '<span class="' + p + '-slider"></span>' +
          '</label>' +
        '</div>' +
        '<details class="poc-logs">' +
          '<summary>Günlük</summary>' +
          '<div id="' + p + '-logs"></div>' +
        '</details>' +
        '<div id="' + p + '-fen"></div>' +
        '<div id="' + p + '-debug"></div>' +
      '</div>'
    );
  }

  function renderLogs(logs) {
    const logEl = document.getElementById('poc-logs');
    if (!logEl) return;
    const html = logs.map(function (entry) {
      const time = escapeHtml(entry.time || '');
      const msg = escapeHtml(entry.msg || entry);
      return '<div class="chess-ui-log-line"><span class="chess-ui-log-time">' + time + '</span>' + msg + '</div>';
    }).join('');
    logEl.innerHTML = html || '<div class="chess-ui-log-line">Henüz kayıt yok</div>';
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
    const s = String(text).replace(/^Öneri:\s*/i, '').trim();
    if (!s || s === '-' || s === '—') return '—';
    if (s.length >= 4 && s.indexOf('-') === -1) {
      return s.substring(0, 2) + '→' + s.substring(2, 4);
    }
    return s.replace('-', '→');
  }

  global.ChessPanelUI = {
    injectStyles: injectStyles,
    buildPanelHtml: buildPanelHtml,
    renderLogs: renderLogs,
    logsToText: logsToText,
    formatMoveDisplay: formatMoveDisplay,
    panelId: panelId
  };
})(typeof window !== 'undefined' ? window : self);
