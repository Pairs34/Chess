/* Popup — yalnızca ayar ve durum. Sayfaya hiçbir şey enjekte etmez. */

const $ = (id) => document.getElementById(id);

const FIELDS = {
  enabled: { el: 'enabled', type: 'bool' },
  suggestOnly: { el: 'suggestOnly', type: 'bool' },
  skill: { el: 'skill', type: 'int', suffix: '' },
  depth: { el: 'depth', type: 'int' },
  minDelayMs: { el: 'minDelay', type: 'int', label: 'minV', fmt: (v) => (v / 1000).toFixed(1) + ' sn' },
  maxDelayMs: { el: 'maxDelay', type: 'int', label: 'maxV', fmt: (v) => (v / 1000).toFixed(1) + ' sn' },
  promotion: { el: 'promotion', type: 'str' }
};

function paint(key, v) {
  const f = FIELDS[key];
  if (!f) return;
  const el = $(f.el);
  if (!el) return;
  if (f.type === 'bool') el.checked = !!v;
  else el.value = v;
  const lbl = f.label ? $(f.label) : $(f.el + 'V');
  if (lbl) lbl.textContent = f.fmt ? f.fmt(v) : String(v) + (f.suffix || '');}

async function load() {
  const s = await chrome.storage.local.get(null);
  for (const key of Object.keys(FIELDS)) {
    if (s[key] !== undefined) paint(key, s[key]);
  }
  // min > max olmasın
  const min = $('minDelay').value, max = $('maxDelay').value;
  if (+min >= +max) {
    $('maxDelay').value = String(Math.min(30000, +min + 1000));
    paint('maxDelayMs', +$('maxDelay').value);
  }
  refreshStatus();
}

async function refreshStatus() {
  try {
    const r = await chrome.runtime.sendMessage({ type: 'getStatus' });
    if (!r || !r.ok) return;
    const st = r.status || {};
    $('st-text').textContent = st.text || '-';
    $('st-move').textContent = st.move || '-';
    $('st-fen').textContent = st.fen && st.fen !== '-' ? st.fen.split(' ')[0] : '-';
    $('dot').classList.toggle('on', !!r.enabled);
  } catch (e) { /* worker uyanırken */ }
}

function wire() {
  for (const key of Object.keys(FIELDS)) {
    const f = FIELDS[key];
    const el = $(f.el);
    if (!el) continue;
    el.addEventListener('input', () => {
      let v;
      if (f.type === 'bool') v = el.checked;
      else if (f.type === 'int') v = parseInt(el.value, 10);
      else v = el.value;
      paint(key, v);
      const patch = {};
      patch[key] = v;
      chrome.storage.local.set(patch);
      chrome.runtime.sendMessage({ type: 'settings', patch }).catch(() => {});
      if (key === 'enabled') {
        chrome.runtime.sendMessage({ type: 'enable', value: v }).catch(() => {});
        $('dot').classList.toggle('on', !!v);
      }
    });
  }
}

wire();
load();
setInterval(refreshStatus, 1000);
