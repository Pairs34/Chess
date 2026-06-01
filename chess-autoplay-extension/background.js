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
  }
  sendResponse({ ok: true });
});
