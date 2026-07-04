let popupPort = null;
let currentState = { status: 'Bekleniyor', engine: 'Yükleniyor...', bestMove: '-', fen: '-' };

chrome.runtime.onConnect.addListener((port) => {
  if (port.name === 'popup') {
    popupPort = port;
    port.onMessage.addListener((msg) => {
      if (msg.action === 'getStatus') {
        port.postMessage(currentState);
      }
    });
    port.onDisconnect.addListener(() => {
      popupPort = null;
    });
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'pocState' && sender.tab) {
    currentState = msg.data;
    if (popupPort) {
      try { popupPort.postMessage(currentState); } catch (e) {}
    }
    sendResponse({ ok: true });
    return false;
  }

  // Content script'in doğrudan fetch yapamadığı URL'leri background üzerinden çeker.
  // Blob URL'yi content script tarafında oluşturmak için ham text döndürür.
  if (msg.type === 'fetchText') {
    fetch(msg.url, { credentials: 'omit' })
      .then((resp) => {
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        return resp.text();
      })
      .then((text) => sendResponse({ ok: true, text }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true; // async sendResponse için gerekli
  }

  sendResponse({ ok: true });
  return false;
});
