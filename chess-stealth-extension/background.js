/*
 * Sessiz Satranç — orkestratör (MV3 service worker).
 *
 * Görev dağılımı:
 *   content.js  → sadece okur, durumu bildirir
 *   offscreen   → Stockfish WASM (sayfa dışında)
 *   burası      → zamanlama + chrome.debugger ile GERÇEK fare girdisi
 *
 * Kritik nokta: hamleler sentetik DOM event'i ile değil, CDP
 * Input.dispatchMouseEvent ile gönderilir. Üretilen PointerEvent'lerin
 * isTrusted değeri true olur; chess.com'un fair-play eklentisi bu değeri
 * CM_8 alanı olarak hamle metadata'sına yazıyor.
 */

const DEFAULTS = {
  enabled: false,
  suggestOnly: true,  // true: sadece rozette öner, tahtaya dokunma
  minDelayMs: 1400,
  maxDelayMs: 6500,
  skill: 15,          // Stockfish "Skill Level" 0..20
  depth: 13,
  promotion: 'q',
  retryOnFail: true,
  minThinkFloorMs: 700
};

const ATTACHED = new Set();
const TAB_STATE = new Map();
const IN_FLIGHT = new Set();
const MOVED_FEN = new Map();
const ATTEMPTS = new Map();
const PENDING = new Map();
const BADGE = new Map();

let settings = { ...DEFAULTS };
let lastStatus = { text: 'bekliyor', move: '-', fen: '-', at: 0 };

/* ------------------------------------------------------------------ */
/* Yardımcılar                                                         */
/* ------------------------------------------------------------------ */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function gaussian(mean, sd) {
  let u = 0, v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function log(msg, extra) {
  lastStatus = { text: msg, at: Date.now(), move: lastStatus.move, fen: lastStatus.fen, ...(extra || {}) };
  chrome.storage.session.set({ status: lastStatus }).catch(() => {});
}

async function loadSettings() {
  const got = await chrome.storage.local.get(null);
  settings = { ...DEFAULTS, ...got };
  return settings;
}

/* ------------------------------------------------------------------ */
/* Rozet (sadece öner modu)                                            */
/* ------------------------------------------------------------------ */

function badgeTextFor(uci) {
  if (!uci || uci === '(none)') return '';
  return String(uci).slice(0, 4).toUpperCase();
}

function setBadge(tabId, uci) {
  const text = badgeTextFor(uci);
  if (!text) { clearBadge(tabId); return; }
  if (BADGE.get(tabId) === text) return;
  BADGE.set(tabId, text);
  chrome.action.setBadgeBackgroundColor({ tabId, color: '#2563eb' }).catch(() => {});
  chrome.action.setBadgeText({ tabId, text }).catch(() => {});
}

function clearBadge(tabId) {
  // Servis çalışanı yeniden başlarsa BADGE boşalır; bu yüzden yalnızca bu
  // oturumda zaten temizlendiyse erken çık, aksi halde rozeti gerçekten sil.
  if (BADGE.get(tabId) === '') return;
  BADGE.set(tabId, '');
  chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
}

function chessTabs() {
  return chrome.tabs.query({ url: ['https://www.chess.com/*', 'https://*.chess.com/*'] });
}

function clearBadges() {
  chessTabs().then((tabs) => {
    for (const t of tabs) {
      if (t.id != null) clearBadge(t.id);
    }
  }).catch(() => {});
}

function nudgeTabs() {
  chessTabs().then((tabs) => {
    for (const t of tabs) {
      if (t.id == null) continue;
      chrome.tabs.sendMessage(t.id, { type: 'nudge' }).catch(() => {});
    }
  }).catch(() => {});
}

/* ------------------------------------------------------------------ */
/* Motor (offscreen belge)                                             */
/* ------------------------------------------------------------------ */

let offscreenReady = null;

async function ensureOffscreen() {
  if (offscreenReady) return offscreenReady;
  offscreenReady = (async () => {
    const has = await chrome.offscreen.hasDocument();
    if (!has) {
      await chrome.offscreen.createDocument({
        url: 'offscreen.html',
        reasons: ['WORKERS'],
        justification: 'Stockfish WASM motorunu chess.com sayfasının dışında çalıştırmak için'
      });
    }
    await sleep(150);
  })().catch((e) => {
    offscreenReady = null;
    throw e;
  });
  return offscreenReady;
}

async function analyze(fen, opts) {
  await ensureOffscreen();
  const res = await chrome.runtime.sendMessage({
    target: 'engine',
    cmd: 'analyze',
    fen,
    depth: opts.depth,
    skill: opts.skill
  });
  if (!res || !res.ok) throw new Error(res && res.error ? res.error : 'motor yanıt vermedi');
  return res;
}

/* ------------------------------------------------------------------ */
/* CDP                                                                 */
/* ------------------------------------------------------------------ */

async function attach(tabId) {
  if (ATTACHED.has(tabId)) return;
  try {
    await chrome.debugger.attach({ tabId }, '1.3');
  } catch (e) {
    const m = String((e && e.message) || e);
    if (!/already attached|Another debugger/i.test(m)) throw new Error('debugger: ' + m);
  }
  ATTACHED.add(tabId);
}

async function detach(tabId) {
  if (!ATTACHED.has(tabId)) return;
  try { await chrome.debugger.detach({ tabId }); } catch (e) { /* yoksay */ }
  ATTACHED.delete(tabId);
}

function cdp(tabId, method, params) {
  return chrome.debugger.sendCommand({ tabId }, method, params);
}

chrome.debugger.onDetach.addListener((source) => {
  if (source && source.tabId != null) ATTACHED.delete(source.tabId);
});

/* İnsan eli: basış noktası, eğrisel sürükleme, tutma süresi. */
async function humanDrag(tabId, from, to) {
  const jitter = (p) => ({
    x: p.x + rand(-p.w * 0.18, p.w * 0.18),
    y: p.y + rand(-p.h * 0.18, p.h * 0.18)
  });

  const start = jitter(from);
  const end = jitter(to);

  // 1) tahtaya yaklaşma
  await cdp(tabId, 'Input.dispatchMouseEvent', {
    type: 'mouseMoved', x: start.x + rand(-40, 40), y: start.y + rand(-40, 40),
    button: 'none', buttons: 0, pointerType: 'mouse'
  });
  await sleep(rand(35, 90));

  // 2) bas
  await cdp(tabId, 'Input.dispatchMouseEvent', {
    type: 'mouseMoved', x: start.x, y: start.y,
    button: 'none', buttons: 0, pointerType: 'mouse'
  });
  await sleep(rand(18, 55));
  await cdp(tabId, 'Input.dispatchMouseEvent', {
    type: 'mousePressed', x: start.x, y: start.y,
    button: 'left', buttons: 1, clickCount: 1, pointerType: 'mouse'
  });

  const hold = rand(70, 190);

  // 3) eğrisel yol (kontrol noktası hafif sapmalı)
  const steps = Math.round(rand(7, 14));
  const cx = (start.x + end.x) / 2 + rand(-26, 26);
  const cy = (start.y + end.y) / 2 + rand(-26, 26);

  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; // easeInOutQuad
    const x = (1 - e) * (1 - e) * start.x + 2 * (1 - e) * e * cx + e * e * end.x;
    const y = (1 - e) * (1 - e) * start.y + 2 * (1 - e) * e * cy + e * e * end.y;
    await cdp(tabId, 'Input.dispatchMouseEvent', {
      type: 'mouseMoved', x: x + rand(-0.7, 0.7), y: y + rand(-0.7, 0.7),
      button: 'left', buttons: 1, pointerType: 'mouse'
    });
    await sleep(rand(9, 24));
  }

  // 4) hedefte kısa bir duruş (tutma süresini tamamla)
  const elapsed = steps * 15;
  if (elapsed < hold) await sleep(hold - elapsed);

  // 5) bırak
  await cdp(tabId, 'Input.dispatchMouseEvent', {
    type: 'mouseReleased', x: end.x, y: end.y,
    button: 'left', buttons: 0, clickCount: 1, pointerType: 'mouse'
  });
}

/* Yedek plan: tıkla-tıkla. DidToggle=true üretir; insanlarda da yaygın. */
async function humanClickClick(tabId, from, to) {
  const tap = async (p) => {
    await cdp(tabId, 'Input.dispatchMouseEvent', {
      type: 'mouseMoved', x: p.x, y: p.y, button: 'none', buttons: 0, pointerType: 'mouse'
    });
    await sleep(rand(40, 110));
    await cdp(tabId, 'Input.dispatchMouseEvent', {
      type: 'mousePressed', x: p.x, y: p.y, button: 'left', buttons: 1, clickCount: 1, pointerType: 'mouse'
    });
    await sleep(rand(55, 140));
    await cdp(tabId, 'Input.dispatchMouseEvent', {
      type: 'mouseReleased', x: p.x, y: p.y, button: 'left', buttons: 0, clickCount: 1, pointerType: 'mouse'
    });
  };
  await tap(from);
  await sleep(rand(180, 420));
  await tap(to);
}

/* ------------------------------------------------------------------ */
/* Zamanlama modeli                                                    */
/* ------------------------------------------------------------------ */

function thinkTime(state) {
  const min = Math.max(settings.minThinkFloorMs, settings.minDelayMs);
  const max = Math.max(min + 200, settings.maxDelayMs);
  const mean = (min + max) / 2;
  const sd = Math.max(120, (max - min) / 4);

  let t = gaussian(mean, sd);

  // Erken hamleler biraz daha hızlı, tahta kalabalıkken biraz daha yavaş.
  if (state.pieces && state.pieces > 26) t *= 1.08;

  // Saat baskısı: kalan sürenin %12'sini geçme, en az 500 ms bırak.
  if (state.myClockMs && state.myClockMs > 0) {
    const budget = state.myClockMs * 0.12;
    t = Math.min(t, Math.max(450, budget));
    t = Math.min(t, Math.max(300, state.myClockMs - 600));
  }
  return clamp(Math.round(t), 350, 45000);
}

/* ------------------------------------------------------------------ */
/* Hamle akışı                                                         */
/* ------------------------------------------------------------------ */

function uciToSquares(uci) {
  if (typeof uci !== 'string') return null;
  // Stockfish "0000" veya "(none)" döndürebilir; bunlar geçerli hamle değildir.
  const m = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/.exec(uci);
  if (!m) return null;
  return { from: m[1], to: m[2], promo: m[3] || null };
}

async function askCoords(tabId, from, to) {
  const res = await chrome.tabs.sendMessage(tabId, { type: 'coords', from, to });
  if (!res || !res.ok || !res.coords) return null;
  return res.coords;
}

async function askState(tabId) {
  try {
    const res = await chrome.tabs.sendMessage(tabId, { type: 'ping' });
    return res && res.state ? res.state : null;
  } catch (e) {
    return null;
  }
}

async function handleMove(tabId, state) {
  const key = tabId + '|' + state.fen;
  if (IN_FLIGHT.has(tabId)) {
    // Analiz sürerken gelen en güncel durumu sakla; bitince işlenecek.
    PENDING.set(tabId, state);
    return;
  }
  IN_FLIGHT.add(tabId);
  try {
    if (MOVED_FEN.get(tabId) === state.fen) return;

    log('analiz ediliyor', { fen: state.fen });
    const t0 = Date.now();
    let best;
    try {
      best = await analyze(state.fen, settings);
    } catch (e) {
      log('motor hatası: ' + e.message);
      return;
    }
    const mv = uciToSquares(best.move);
    if (!mv || best.move === '(none)') {
      clearBadge(tabId);
      log('hamle yok');
      return;
    }

    // Sadece öner: tahtaya hiçbir girdi gönderilmez, debugger bağlanmaz.
    // Öneri tarayıcı rozetinde görünür; hamleyi kullanıcı kendi oynar.
    if (settings.suggestOnly) {
      setBadge(tabId, best.move);
      MOVED_FEN.set(tabId, state.fen);
      log('öneri: ' + best.move, { move: best.move, fen: state.fen });
      return;
    }

    await attach(tabId);

    // Düşünme süresi: analiz süresi de bu sürenin içinde sayılır.
    const think = thinkTime(state);
    const elapsed = Date.now() - t0;
    if (think > elapsed) await sleep(think - elapsed);

    // Bu arada sıra değiştiyse vazgeç.
    const fresh = await askState(tabId);
    if (!fresh || !fresh.myTurn || !fresh.active) { log('sıra değişti, iptal'); return; }
    if (!fresh.visible || !fresh.focused) { log('sekme odakta değil, iptal'); return; }
    if (fresh.fen !== state.fen) { log('tahta değişti, iptal'); return; }

    const co = await askCoords(tabId, mv.from, mv.to);
    if (!co) { log('koordinat yok'); return; }

    log('hamle gönderiliyor: ' + best.move, { move: best.move, fen: state.fen });
    await humanDrag(tabId, co.from, co.to);

    // Terfi penceresi çıktıysa gerçek tıklama ile seç.
    if (mv.promo) {
      await sleep(rand(180, 320));
      const promoSq = await chrome.tabs.sendMessage(tabId, {
        type: 'promo', color: state.myColor || state.userColor, piece: mv.promo
      }).catch(() => null);
      if (promoSq && promoSq.ok && promoSq.coords) {
        const p = promoSq.coords;
        await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y, button: 'none', buttons: 0, pointerType: 'mouse' });
        await sleep(rand(30, 80));
        await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', buttons: 1, clickCount: 1, pointerType: 'mouse' });
        await sleep(rand(60, 130));
        await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', buttons: 0, clickCount: 1, pointerType: 'mouse' });
      }
    }

    await sleep(rand(350, 650));
    const after = await askState(tabId);
    if (after && after.fen !== state.fen) {
      MOVED_FEN.set(tabId, after.fen);
      ATTEMPTS.delete(key);
      log('hamle kabul edildi: ' + best.move, { move: best.move });
    } else if (settings.retryOnFail) {
      log('hamle kabul edilmedi, tıkla-tıkla deneniyor');
      await humanClickClick(tabId, co.from, co.to);
      await sleep(rand(400, 700));
      const after2 = await askState(tabId);
      if (after2 && after2.fen !== state.fen) {
        MOVED_FEN.set(tabId, after2.fen);
        ATTEMPTS.delete(key);
        log('hamle kabul edildi (tıkla-tıkla): ' + best.move, { move: best.move });
      } else {
        const n = (ATTEMPTS.get(key) || 0) + 1;
        ATTEMPTS.set(key, n);
        if (n < 3) {
          log('hamle uygulanamadı, tekrar denenecek (' + n + '/3)');
          setTimeout(async () => {
            const st = await askState(tabId);
            if (st && st.myTurn && st.active && st.fen === state.fen) {
              handleMove(tabId, { ...st, myColor: st.userColor, changed: true })
                .catch((e) => log('hata: ' + e.message));
            }
          }, Math.round(rand(900, 1600)));
          return;
        }
        log('hamle uygulanamadı, bu pozisyon atlanıyor');
        MOVED_FEN.set(tabId, state.fen); // aynı pozisyonda sonsuz döngüye girme
      }
    }
  } finally {
    IN_FLIGHT.delete(tabId);
    const next = PENDING.get(tabId);
    if (next) {
      PENDING.delete(tabId);
      if (next.fen && next.fen !== MOVED_FEN.get(tabId)) {
        handleMove(tabId, next).catch((e) => log('hata: ' + e.message));
      }
    }
  }
}

/* ------------------------------------------------------------------ */
/* Mesajlar                                                            */
/* ------------------------------------------------------------------ */

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg || msg.target === 'engine') return;

  if (msg.type === 'state' && sender.tab && sender.tab.id != null) {
    const tabId = sender.tab.id;
    const s = msg.state || {};
    TAB_STATE.set(tabId, s);

    // Sıra bizde değilse, oyun bittiyse veya uzantı kapalıysa rozeti temizle.
    if (!settings.enabled || !s.active || !s.myTurn) clearBadge(tabId);

    if (s.active && s.myTurn && s.fen && (s.changed || s.forced)) {
      if (settings.enabled && MOVED_FEN.get(tabId) !== s.fen) {
        // Otomatik oynatma modunda odak kapısı korunur; sadece öner modunda
        // sayfaya girdi gitmediği için arka planda analiz zararsızdır.
        if (!settings.suggestOnly && (!s.visible || !s.focused)) {
          // Arka planda/odak dışında oynamak insan dışı bir örüntü; sıra
          // değişene kadar bekle (bir sonraki durum bildiriminde tekrar denenir).
          return true;
        }
        const snapshot = { ...s, myColor: s.userColor };
        handleMove(tabId, snapshot).catch((e) => log('hata: ' + e.message));
      }
    }
    if (!s.active || !s.myTurn) {
      // Sıra rakipteyken biriken FEN'i bırakma: tekrar eden pozisyonlarda
      // (üç kat tekrar) kullanıcı sırası geldiğinde yeniden analiz edilsin.
      MOVED_FEN.delete(tabId);
    }
    reply({ ok: true });
    return true;
  }

  if (msg.type === 'enable') {
    settings.enabled = !!msg.value;
    chrome.storage.local.set({ enabled: settings.enabled });
    if (!settings.enabled) {
      for (const id of Array.from(ATTACHED)) detach(id);
      MOVED_FEN.clear();
      ATTEMPTS.clear();
      clearBadges();
    } else {
      // Oyun ortasında açıldıysa mevcut pozisyon için hemen değerlendirme iste.
      nudgeTabs();
    }
    log(settings.enabled
      ? (settings.suggestOnly ? 'aktif (sadece öner)' : 'aktif (otomatik)')
      : 'kapalı');
    reply({ ok: true, enabled: settings.enabled });
    return true;
  }

  if (msg.type === 'getStatus') {
    reply({ ok: true, status: lastStatus, settings, enabled: settings.enabled });
    return true;
  }

  if (msg.type === 'settings') {
    const patch = msg.patch || {};
    const beforeSuggest = settings.suggestOnly;
    settings = { ...settings, ...patch };
    chrome.storage.local.set(settings);

    const modeChanged = Object.prototype.hasOwnProperty.call(patch, 'suggestOnly') &&
      settings.suggestOnly !== beforeSuggest;
    const engineChanged = ['skill', 'depth'].some((k) =>
      Object.prototype.hasOwnProperty.call(patch, k));

    if (modeChanged) {
      MOVED_FEN.clear();
      if (settings.suggestOnly) {
        for (const id of Array.from(ATTACHED)) detach(id);
      }
      clearBadges();
      nudgeTabs();
    } else if (engineChanged) {
      MOVED_FEN.clear();
      nudgeTabs();
    }
    reply({ ok: true, settings });
    return true;
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  ATTACHED.delete(tabId);
  TAB_STATE.delete(tabId);
  MOVED_FEN.delete(tabId);
  IN_FLIGHT.delete(tabId);
  PENDING.delete(tabId);
  BADGE.delete(tabId);
  for (const key of Array.from(ATTEMPTS.keys())) {
    if (key.startsWith(tabId + '|')) ATTEMPTS.delete(key);
  }
});

chrome.runtime.onInstalled.addListener(() => {
  loadSettings().then(() => log('kuruldu')).catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  loadSettings().then(() => log('başladı')).catch(() => {});
});

loadSettings().then(() => log('hazır')).catch(() => {});
