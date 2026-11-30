/*
 * Stockfish'ı sayfa dışında tutan offscreen belge.
 *
 * Motor dosyaları uzantının kendi içinde (engine/) durur; chess.com'un
 * CDN'inden hiçbir kaynak yüklenmez, sayfanın resource timing kaydına
 * hiçbir iz düşmez.
 */

const worker = new Worker('engine/stockfish-19-lite-single.js');

let ready = false;
let busy = false;
let pending = null;
const queue = [];

worker.onmessage = (ev) => {
  const line = typeof ev.data === 'string' ? ev.data : '';
  if (!line) return;

  if (line === 'readyok') { ready = true; drain(); return; }
  if (!pending) return;

  if (line.startsWith('bestmove')) {
    const move = line.split(/\s+/)[1] || '(none)';
    const p = pending;
    pending = null;
    busy = false;
    clearTimeout(p.timer);
    p.resolve({ ok: true, move });
    drain();
  }
};

worker.onerror = (e) => {
  if (pending) {
    const p = pending;
    pending = null;
    busy = false;
    clearTimeout(p.timer);
    p.resolve({ ok: false, error: 'worker: ' + (e.message || 'hata') });
  }
  drain();
};

worker.postMessage('uci');
worker.postMessage('isready');
worker.postMessage('ucinewgame');

function drain() {
  if (!ready || busy || !queue.length) return;
  const job = queue.shift();
  busy = true;

  worker.postMessage('setoption name Skill Level value ' + job.skill);
  worker.postMessage('setoption name Hash value 32');
  worker.postMessage('position fen ' + job.fen);
  worker.postMessage('go depth ' + job.depth);

  const timer = setTimeout(() => {
    if (!pending) return;
    pending = null;
    busy = false;
    worker.postMessage('stop');
    job.resolve({ ok: false, error: 'zaman aşımı' });
    drain();
  }, 20000);

  pending = { resolve: job.resolve, timer };
}

function analyze(job) {
  return new Promise((resolve) => {
    queue.push({ ...job, resolve });
    drain();
  });
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg || msg.target !== 'engine' || msg.cmd !== 'analyze') return;
  if (!msg.fen) { reply({ ok: false, error: 'fen yok' }); return true; }

  analyze({
    fen: msg.fen,
    depth: Math.max(1, Math.min(24, msg.depth || 13)),
    skill: Math.max(0, Math.min(20, msg.skill == null ? 15 : msg.skill))
  }).then(reply);

  return true; // async yanıt
});
