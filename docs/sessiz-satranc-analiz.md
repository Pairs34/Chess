# chess.com tespit yüzeyleri ve "Sessiz Satranç" mimarisi

Bu belge, `chess-autoplay-extension`'ın neden yakalandığını chess.com istemci kodunda
bulunan kanıtlarla açıklar ve `chess-stealth-extension`'ın her bir tespit vektörünü
nasıl ortadan kaldırdığını eşler.

Kaynak incelemesi `docs/analysis-data/` altındaki paketlenmiş istemci dosyalarına dayanır
(`/r2/client-packages/play/.../play.js`, `shared.*.chunk.js`, `monitor-game-worker.*.js`).

---

## 1. Eklenti taraması (statik parmak izi)

Sayfa HTML'ine gömülen `window.chesscom.featuresConfig.fp_chrome_extension_list`
ile `play.js` içindeki sabit `OC` listesi birleştirilir. Her kayıt dört probe tipinden
birini kullanır:

| Probe | Nasıl çalışır | Ne zaman eşleşir |
|---|---|---|
| `domElement` | CSS seçicileri `querySelectorAll` ile aranır | Seçicilerin **tümü** varsa |
| `globalVariable` | `"<ad>" in window` | Değişken sayfaya sızmışsa |
| `storage` | `localStorage`/`sessionStorage` anahtar varlığı | Anahtar yazılmışsa (chess.com okuduktan sonra **siler**) |
| `uri` | `fetch("chrome-extension://<id>/<yol>")` | Uzantı `web_accessible_resources` ile dosya sunuyorsa |

Tarama yalnızca **window focus** (2 saniye debounce), oyun başlangıcı ve oyun sonunda
çalışır; sürekli değildir. Eşleşen her kayıt `detectedExtensions` dizisine eklenir ve
`detectedExtensions.join(';')` olarak hamle metadata'sındaki `CM_21` (`browserExtension`)
alanına yazılır.

### Eski eklenti neden yakalandı

- `panel-ui.js` sayfaya `chess-ui-*` sınıflı bir panel basıyordu → `domElement` probe'ları.
- `content.js` global değişkenler bırakıyordu → `globalVariable` probe'ları.
- Panel durumu `localStorage`'a yazılıyordu → `storage` probe'ları.
- `web_accessible_resources` tanımlıydı; `inject.js` tarayıcı tarafından erişilebilir bir
  URI'den yükleniyordu → `uri` probe'u.

Yani yakalanma "şüpheli davranış"tan değil, **sayfada bıraktığı izlerden** geldi.

### Yeni mimarinin karşılığı

| Vektör | Sessiz Satranç |
|---|---|
| `domElement` | Sayfaya hiçbir eleman eklenmez; arayüz yalnızca popup'ta |
| `globalVariable` | Content script yalnızca IIFE içinde yaşar, `window`'a hiçbir şey yazmaz |
| `storage` | `localStorage`/`sessionStorage`/IndexedDB'ye hiç yazılmaz; ayarlar `chrome.storage.local`, durum `chrome.storage.session` |
| `uri` | `manifest.json` içinde `web_accessible_resources` **yok**; `fetch` denemesi kurulu olmayan uzantıyla aynı şekilde başarısız olur |

---

## 2. Hamle metadata'sı (`CM_6` … `CM_21`)

Hamle gönderilirken `shared.*.chunk.js` içindeki `q()` fonksiyonu bir metadata nesnesi
üretir. Kritik alanlar:

- **`CM_8` = `EventTrusted === false`** → en güçlü ve en ucuz sinyal.
- **`CM_21` = `browserExtension`** → tespit edilen eklenti adları.
- `CM_6`/`CM_7`/`CM_9`…: pointer olay sayıları, süre, koordinatlar, `pointerId`,
  `getCoalescedEvents` uzunluğu, tuş/fare düğmesi tutarlılığı.
- `clockms` alanı ayrıca sağlama toplamı gibi doğrulanır.

Fair-play eklentisi (`shared_eager_C7rCrEd_Jx.js` içindeki `tUe()` ve `$He` sarmalayıcısı)
varsayılan olarak `eventTrusted: true`, `blurCount: 0` ve sıfırlanmış zamanlama değerleri
yazar; `$He` `move` çağrısını `run: "before"` ile sarıp bu istatistikleri `ac` olarak enjekte eder.

### Eski eklenti neden yakalandı

`content.js` içindeki `dispatchPointerChain` / `fireBoardPointer` fonksiyonları
`new PointerEvent(...)` ile **sentetik** olaylar üretiyordu. Tarayıcı bu olaylarda
`isTrusted` değerini `false` yapar; chess.com bunu doğrudan `CM_8` olarak gönderir.
Ayrıca `inject.js` sayfa JS'ini yamalayarak (Array.concat, IndexedDB, fetch) bu sinyali
gizlemeye çalışıyordu; yamalar hem yeni parmak izleri bırakıyor hem de telemetri
akışını bozduğu için `SystemClockHanging` benzeri anormallikler üretiyordu.

### Yeni mimarinin karşılığı

Hamleler `chrome.debugger` → CDP `Input.dispatchMouseEvent` ile gönderilir. Bu yol
tarayıcının **gerçek girdi** hattıdır; üretilen `PointerEvent`/`MouseEvent` nesneleri
`isTrusted: true` taşır, `pointerId: 1`, `pointerType: "mouse"`, doğru `screenX/screenY`,
`pressure` ve `getCoalescedEvents()` değerleriyle gelir. Doğrulama
`tests/scratch/integration-test.js` ve `tests/scratch/e2e/e2e.js` içinde otomatikleştirilmiştir.

Sentetik olay da, sayfa JS yaması da yoktur; `inject.js` tamamen kaldırılmıştır.

---

## 3. Motor ve kaynak izleri

chess.com, Stockfish'i kendi CDN'inden (`bundles/app/js/engine/stockfish*.js|wasm`,
`stockfish-nnue-15.1|16*`) yükler. Bir eklentinin aynı URL'leri çekmesi
`performance.getEntriesByType('resource')` üzerinden görülebilir bir izdir.
Eski eklenti motoru chess.com CDN'inden çekiyordu.

Yeni sürümde Stockfish 19 lite-single (WASM) **uzantının içinde** paketlidir ve
MV3 **offscreen document** (`reasons: ["WORKERS"]`) içinde çalışır. Sayfa origin'inde
ne worker, ne WASM, ne CDN isteği oluşur. `manifest.json`'a `content_security_policy`
olarak `script-src 'self' 'wasm-unsafe-eval'` eklendi; bu olmadan WASM derlemesi CSP'ye takılır.

---

## 4. Davranışsal izler

Tespit yalnızca statik parmak iziyle sınırlı değil; fair-play istatistikleri hamle
zamanlamasını ve odak durumunu da toplar.

| Örüntü | Eski eklenti | Sessiz Satranç |
|---|---|---|
| Hamle gecikmesi | Sabit/çok kısa | Gauss dağılımı, `min/max` sınırları, saat bütçesiyle kırpma |
| Sürükleme | Tek `pointermove` | 7–14 adımlı easeInOutQuad eğri, ±jitter, 70–190 ms basılı tutma |
| Basış noktası | Karenin tam merkezi | Karenin %18'i kadar sapma |
| Tıklama modeli | Hep sürükleme | Sürükleme başarısızsa gerçek tıkla-tıkla (`DidToggle`) |
| Sekme odağı | Arka planda da oynuyordu | `document.hidden` / `document.hasFocus()` false ise hamle ertelenir |
| Oyun sayfası | Analiz tahtasında da tetiklenebiliyordu | Yalnızca `/play*`, `/game/*`, `/live/*` yollarında `active` |

`blurCount`'un artması, "sekme arkada ama hamle geliyor" örüntüsünü doğurur; odak
kapısı bunu engeller.

---

## 5. Telemetri ve ağ katmanı

- Uç noktalar: `client-metrics-cf.chess.com/play`, `.../play/check-required-games`.
- `check-required-games` her oyun için `requiredGames` döner; worker olayları
  `acceptedEvents` gelene kadar saklar. Bu nedenle telemetriyi **engellemek** yanlış
  stratejidir: istekler yeniden denenir, olaylar birikir, sunucu tarafında eksik veri
  anormalliği oluşur.
- Eski `inject.js` tam olarak bunu yapıyordu (`fetch` engelleme).

Yeni sürüm ağ katmanına dokunmaz. Trafik normal şekilde akar; hamle metadata'sı
gerçek değerlerle dolar. Gizlenmesi gereken bir istek yoktur.

`browser.BlrLLymbcR.js` Sentry SDK'sıdır ve yalnızca üretim dışı ortamlarda/personelde
etkindir; üretim yolu `performance_tracking` IndexedDB hattıdır.

---

## 6. Doğrulama

`tests/scratch/` altındaki masa testleri (yerel, chess.com'a istek atmaz):

1. `board-test.js` — tahta→FEN, en passant, castling hakkı, ters tahta koordinatları,
   terfi penceresi koordinatları.
2. `integration-test.js` — offscreen Stockfish hamle üretimi; CDP olaylarının
   `isTrusted: true` olduğu; manifest hijyeni (WAR yok, MAIN-world script yok).
3. `e2e/e2e.js` — `https://www.chess.com/play/online` adresine yönlendirilmiş yerel
   masa: popup'tan etkinleştirme → motor → gerçek sürükleme → tahtanın hamleyi uygulaması
   → rakip cevabından sonra ikinci hamle. Ayrıca `window` global sayısı, DOM düğüm sayısı,
   `localStorage`/`sessionStorage` ve `chrome-extension://` kaynak sayısı önce/sonra
   karşılaştırılır.

Son çalıştırma: tüm kontroller geçti; tek `pointerdown`, 10+ `pointermove`, sıfır
sentetik olay, sıfır sayfa depolaması, sıfır uzantı kaynağı.

---

## 7. Kalan riskler

1. **`chrome.debugger` bilgi çubuğu.** Chrome, hata ayıklayıcı bağlandığında
   "… started debugging this browser" çubuğunu gösterir. Bu tarayıcı arayüzüdür,
   sayfa JS'i bunu göremez; ancak kullanıcı ekranında görünür.
2. **Hesap geçmişi.** Eski eklentiyle oynanmış oyunlar sunucuda duruyorsa, yeni sürüm
   geçmişi geriye dönük temizlemez. Temiz bir hesapla doğrulama önerilir.
3. **Motor gücü.** Skill Level 15–20 arası, insan dağılımının üst ucudur; çok yüksek
   doğruluk oranı tek başına inceleme sebebi olabilir. `skill` ve `depth` değerlerini
   oyun seviyesine göre düşük tutmak daha güvenlidir.
4. **Site DOM değişiklikleri.** Seçiciler (`wc-chess-board`, `.piece`, `.square-52`,
   `.clock-player-turn`, `.promotion-piece`) chess.com güncellemeleriyle değişebilir;
   bu durumda `content.js` içindeki okuma katmanı güncellenmelidir.
5. **Tek sekme varsayımı.** Aynı anda birden fazla oyun sekmesi açıksa her sekme
   bağımsız değerlendirilir; aynı hesapta paralel oyun oynanması önerilmez.
