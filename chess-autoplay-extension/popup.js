let port = null;

try {
  port = chrome.runtime.connect({ name: 'popup' });
} catch (e) {}

function updateUI(data) {
  const statusEl = document.getElementById('status-display');
  const engineEl = document.getElementById('engine-status');
  const moveEl = document.getElementById('last-move');

  if (!data || !statusEl || !engineEl || !moveEl) return;

  statusEl.textContent = data.status || 'Bilinmiyor';
  statusEl.className = 'status';
  if (data.status && (data.status.indexOf('Hazır') >= 0 || data.status.indexOf('Analiz') >= 0)) {
    statusEl.classList.add('status-active');
  } else {
    statusEl.classList.add('status-waiting');
  }

  engineEl.textContent = data.engine || 'Bilinmiyor';
  moveEl.textContent = data.bestMove || '—';
}

if (port) {
  port.onMessage.addListener(updateUI);
  port.postMessage({ action: 'getStatus' });
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'pocState') updateUI(msg.data);
});
