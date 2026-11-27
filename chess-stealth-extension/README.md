# Sessiz Satranç

chess.com üzerinde hamleleri **gerçek fare girdisi** olarak oynayan, sayfada iz bırakmayan
MV3 uzantısı.

## Neden bu yapı

chess.com, eklentileri dört yolla arar: sayfaya basılan DOM elemanları, `window` üzerindeki
global değişkenler, `localStorage`/`sessionStorage` anahtarları ve
`chrome-extension://<id>/...` URI'leri. Ayrıca her hamlenin metadata'sında
`EventTrusted` (`CM_8`) ve tespit edilen eklenti adları (`CM_21`) gönderilir.

Bu uzantı sayfaya **hiçbir şey yazmaz**:

- DOM elemanı yok, panel yok, global yok, `postMessage` yok.
- `web_accessible_resources` yok → URI probe'u kurulu olmayan uzantı gibi davranır.
- Ayarlar `chrome.storage.local`, durum `chrome.storage.session`.
- Hamleler `chrome.debugger` → CDP `Input.dispatchMouseEvent` ile gider; olaylar
  `isTrusted: true` olur.
- Motor (Stockfish 19 lite-single WASM) uzantının içinde paketlidir ve **offscreen
  document** içinde çalışır; sayfa origin'inde worker/CDN izi oluşmaz.
- Yalnızca sekme görünür ve odaktayken oynar; `/play*`, `/game/*`, `/live/*` dışında çalışmaz.

Ayrıntılı analiz: [`../docs/sessiz-satranc-analiz.md`](../docs/sessiz-satranc-analiz.md)

## Kurulum

1. `chrome://extensions` → Geliştirici modu.
2. "Paketlenmemiş öğe yükle" → bu klasörü seç.
3. chess.com'da bir oyun aç, araç çubuğundaki uzantı simgesine tıkla.
4. "Otomatik oyna" anahtarını aç.

> Chrome 137+ sürümlerinde `--load-extension` komut satırı anahtarı markalı Chrome'da
> kısıtlanmıştır; normal kurulum için yukarıdaki geliştirici modu adımlarını kullanın.

## Ayarlar

| Ayar | Aralık | Not |
|---|---|---|
| Güç (Skill Level) | 1–20 | Düşük tutmak insan dağılımına daha yakındır |
| Derinlik | 6–20 | 12–14 çoğu oyun için yeterli |
| Min/Maks düşünme | 0.4–30 sn | Gauss dağılımı; saat bütçesiyle kırpılır |
| Terfi | Vezir/Kale/Filer/At | Terfi penceresi gerçek tıklamayla seçilir |

## Dosyalar

| Dosya | Görev |
|---|---|
| `manifest.json` | MV3, izinler: `storage`, `debugger`, `offscreen`; WAR yok |
| `content.js` | Salt-okunur sensör: tahta → FEN, sıra/rengi/saat tespiti, koordinatlar |
| `background.js` | Orkestratör: CDP bağlama, insan benzeri sürükleme, zamanlama, mesajlar |
| `offscreen.html/js` | Stockfish UCI sarmalayıcı (sayfa dışı) |
| `popup.html/js` | Arayüz ve ayarlar |
| `engine/` | Stockfish 19 lite-single (GPLv3, `Copying.txt`) |

## Geliştirme

```bash
node --check content.js background.js offscreen.js popup.js
```

Yerel testler (bu klasörün dışında, `tests/scratch/`):

```bash
node tests/scratch/board-test.js        # tahta okuma, FEN, koordinat, terfi
node tests/scratch/integration-test.js  # offscreen motor + CDP isTrusted + manifest hijyeni
node tests/scratch/e2e/e2e.js           # popup → motor → gerçek sürükleme → hamle
```

`e2e` testi `www.chess.com` alan adını yerel HTTPS sunucusuna yönlendirir; gerçek siteye
istek gitmez.

## Sınırlar

- Chrome'un hata ayıklayıcı bilgi çubuğu görünür (tarayıcı arayüzü, sayfa göremez).
- Site DOM'u değişirse okuma seçicileri güncellenmelidir.
- Geçmiş oyunlar geriye dönük temizlenmez.
