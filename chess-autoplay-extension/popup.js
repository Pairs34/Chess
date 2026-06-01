// Popup - content script ile iletişim
let port = null;

try {
  port = chrome.runtime.connect({ name: 'popup' });
} catch (e) {}

function updateUI(data) {
  const statusEl = document.getElementById('status-display');
  const engineEl = document.getElementById('engine-status');
  const moveEl = document.getElementById('last-move');
  const fenEl = document.getElementById('current-fen');

  if (data) {
    if (!statusEl || !engineEl || !moveEl || !fenEl) return;

    statusEl.textContent = data.status || 'Bilinmiyor';
    statusEl.className = 'status';
    if (data.status === 'Analiz yapılıyor...' || data.status === 'Motor hazır') {
      statusEl.classList.add('status-active');
    } else {
      statusEl.classList.add('status-waiting');
    }

    engineEl.textContent = data.engine || 'Bilinmiyor';
    moveEl.textContent = data.bestMove || '-';
    fenEl.textContent = data.fen || '-';
  }
}

// Message channel
if (port) {
  port.onMessage.addListener(updateUI);
  port.postMessage({ action: 'getStatus' });
}

// Fallback: localStorage üzerinden oku
setInterval(() => {
  try {
    const data = JSON.parse(localStorage.getItem('__chessAutoState') || 'null');
    if (data) updateUI(data);
  } catch (e) {}
}, 2000);

// content script'ten gelen mesajları dinle
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'pocState') updateUI(msg.data);
});
