# Sessiz Satranç

chess.com üzerinde hamleleri **gerçek fare girdisi** olarak oynayabilen veya yalnızca
**araç çubuğu rozetinde öneren**, sayfada iz bırakmayan MV3 uzantısı. Varsayılan mod
"sadece öner"dir.

## Neden bu yapı

chess.com'un canlı istemcisi (play `2026.11.7`) eklentileri altı probe ile arar: sayfaya
basılan DOM elemanları (`domElement`, shadow DOM dahil), `window` üzerindeki global
değişkenler, `localStorage`/`sessionStorage` anahtarları, `chrome-extension://<id>/...`
URI'leri, hesaplanmış CSS değerleri (`computedStyle`) ve sayfaya eklenen fontlar
(`fontFace`). Ayrıca eklenti tespitleri `detectedExtensions` üzerinden `client-events`
veya fair-play servisine `Report` / `RecordMetric` olarak bildirilir; gerçek olmayan
pointer olayları `RecordAMRequest.untrusted_event_name` alanına yazılır.

Bu uzantı sayfaya **hiçbir şey yazmaz**:

- DOM elemanı yok, panel yok, global yok, `postMessage` yok, enjekte edilen CSS/font yok.
- `web_accessible_resources` yok → URI probe'u kurulu olmayan uzantı gibi davranır.
- Ayarlar `chrome.storage.local`, durum `chrome.storage.session`.
- Sadece öner modunda tahtaya hiçbir olay gitmez; `chrome.debugger` bağlanmaz.
- Otomatik oynatma modunda hamleler `chrome.debugger` → CDP
  `Input.dispatchMouseEvent` ile gider; olaylar `isTrusted: true` olur.
- Motor (Stockfish 19 lite-single WASM) uzantının içinde paketlidir ve **offscreen
  document** içinde çalışır; sayfa origin'inde worker/CDN izi oluşmaz.
- Otomatik oynatma yalnızca sekme görünür ve odaktayken çalışır; sadece öner modu
  arka planda da analiz edebilir. Her iki mod da `/play*`, `/game/*`, `/live/*`
  dışında çalışmaz.
- Kullanıcı rengi, sunucunun gömdüğü `window.context.user` script'inden okunur ve
  oyuncu paneline eşleştirilir; renk saatten, yoksa chess.com'un kendi
  konum+yön formülünden türetilir. `board.white_always_on_bottom` ayarı veya elle
  çevrilmiş tahtayla üstte oynarken de doğru renk bulunur; kimlik belli olup panele
  eşleşmezse tahmin yürütülmez (rozet gösterilmez).
- Tüm okumalar **görünür** oyuna kapsamlıdır: chess.com oyunları sekme olarak
  tuttuğu için biten maçın panelleri/tahtası DOM'da gizli kalabilir; bu eski
  maçların yönü ve rengi aktif oyunun tespitine karışmaz.

### Canlı tespit listesi (play `2026.11.7`)

- Yerleşik `Nw()` listesi: 23 kayıt (`CE_1`…`CE_32`).
- Sunucudan gelen `fp_chrome_extension_list`: 20 kayıt (`FX_3`…`FX_29`); hepsi
  `domElement`.
- `computedStyle` ve `fontFace` probe'ları kodda var; mevcut listelerde kullanılmıyor.
- Tarama window focus (2 sn debounce), oyun başlangıcı ve oyun sonunda çalışır.
- Bu uzantı hiçbir probe'a takılmaz: sayfada DOM/global/storage/CSS/font/URI izi yok.

Ayrıntılı analiz: [`../docs/sessiz-satranc-analiz.md`](../docs/sessiz-satranc-analiz.md)

## Kurulum

1. `chrome://extensions` → Geliştirici modu.
2. "Paketlenmemiş öğe yükle" → bu klasörü seç.
3. chess.com'da bir oyun aç, araç çubuğundaki uzantı simgesine tıkla.
4. "Etkin" anahtarını aç. "Sadece öner" varsayılan olarak açıktır; en iyi hamle
   araç çubuğu rozetinde görünür (ör. `E2E4`).

> Chrome 137+ sürümlerinde `--load-extension` komut satırı anahtarı markalı Chrome'da
> kısıtlanmıştır; normal kurulum için yukarıdaki geliştirici modu adımlarını kullanın.

## Ayarlar

| Ayar | Aralık | Not |
|---|---|---|
| Etkin | açık/kapalı | Ana anahtar |
| Sadece öner | açık/kapalı | Açıkken tahtaya girdi gitmez; öneri rozette görünür |
| Güç (Skill Level) | 1–20 | Düşük tutmak insan dağılımına daha yakındır |
| Derinlik | 6–20 | 12–14 çoğu oyun için yeterli |
| Min/Maks düşünme | 0.4–30 sn | Gauss dağılımı; saat bütçesiyle kırpılır |
| Terfi | Vezir/Kale/Filer/At | Terfi penceresi gerçek tıklamayla seçilir |

### Sadece öner modu

`Sadece öner` açıkken (varsayılan) uzantı yalnızca analiz yapar ve en iyi hamleyi
tarayıcı araç çubuğundaki rozete yazar (ör. `E2E4`). Sayfaya hiçbir DOM elemanı,
global, depolama kaydı veya fare olayı gitmez; `chrome.debugger` bağlanmaz.
Hamleyi kullanıcı kendi faresiyle oynar. Rozet, sıra değişince temizlenir.

Otomatik oynatma için `Sadece öner` kapatılır; bu durumda hamleler CDP
`Input.dispatchMouseEvent` ile gerçek (`isTrusted: true`) girdi olarak gönderilir.

## Dosyalar

| Dosya | Görev |
|---|---|
| `manifest.json` | MV3, izinler: `storage`, `debugger`, `offscreen`; WAR yok |
| `content.js` | Salt-okunur sensör: tahta → FEN, sıra/rengi/saat tespiti, koordinatlar |
| `background.js` | Orkestratör: analiz, rozet (sadece öner), CDP bağlama, insan benzeri sürükleme, zamanlama, mesajlar |
| `offscreen.html/js` | Stockfish UCI sarmalayıcı (sayfa dışı) |
| `popup.html/js` | Arayüz ve ayarlar |
| `engine/` | Stockfish 19 lite-single (GPLv3, `Copying.txt`) |

## Geliştirme

```bash
node --check content.js background.js offscreen.js popup.js
```

Yerel testler (bu klasörün dışında, `tests/scratch/`):

```bash
node tests/scratch/suggest-only-test.js        # sadece öner: rozet, 0 debugger/CDP
node tests/scratch/suggest-queue-test.js       # analiz kuyruğu + UCI doğrulama
node tests/scratch/board-orientation-test.js   # üstte oynama / tahta yönü / renk tespiti
node tests/scratch/autoplay-test.js            # otomatik oynatma: CDP isTrusted yolu
```

Canlı istemci analizi için kullanılan kazı dosyaları `tests/scratch/live/` altındadır
(play `2026.11.7` paketi, chunk'ları ve HTML örnekleri).

## Sınırlar

- Chrome'un hata ayıklayıcı bilgi çubuğu yalnızca otomatik oynatma modunda görünür;
  sadece öner modunda `chrome.debugger` hiç bağlanmaz.
- `debugger` izni Chrome'da opsiyonel yapılamaz; kurulum uyarısı kalır ama sadece
  öner modunda kullanılmaz.
- Site DOM'u değişirse okuma seçicileri güncellenmelidir; `window.context.user`
  script formatı değişirse kimlik okunamaz ve eklenti yanlış renk tahmini yerine
  öneri üretmemeyi seçer.
- Geçmiş oyunlar geriye dönük temizlenmez.
