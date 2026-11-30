# chess.com tespit yüzeyleri ve "Sessiz Satranç" mimarisi

Bu belge, `chess-autoplay-extension`'ın neden yakalandığını chess.com istemci kodunda
bulunan kanıtlarla açıklar ve `chess-stealth-extension`'ın her bir tespit vektörünü
nasıl ortadan kaldırdığını eşler.

Kaynak incelemesi `docs/analysis-data/` altındaki eski paketlere ve 2026-11-28'de
canlı chess.com'dan indirilen `play 2026.11.7` dosyalarına dayanır (`play.js`,
`shared.eager.*.chunk.js`, `fair-play.*.chunk.js`, `client-events.*.chunk.js`,
`monitor-game-worker.*.chunk.js`).

---

## 1. Eklenti taraması (statik parmak izi)

Sayfa HTML'ine gömülen `window.chesscom.featuresConfig.fp_chrome_extension_list`
ile `play.js` içindeki yerleşik `Nw()` listesi birleştirilir. Her kayıt altı probe
tipinden birini kullanır:

| Probe | Nasıl çalışır | Ne zaman eşleşir |
|---|---|---|
| `domElement` | CSS seçicileri `querySelectorAll` ile aranır; `shadowHost` verilirse gölge kökünde | Seçicilerin **tümü** varsa |
| `globalVariable` | `"<ad>" in window` | Değişken sayfaya sızmışsa |
| `storage` | `localStorage`/`sessionStorage` anahtar varlığı | Anahtar yazılmışsa (chess.com okuduktan sonra **siler**) |
| `uri` | `fetch("chrome-extension://<id>/<yol>")` | Uzantı `web_accessible_resources` ile dosya sunuyorsa |
| `computedStyle` | Seçiciyle eşleşen elemanların hesaplanmış CSS değeri | Değer boş değilse veya `contains` alt dizesini içeriyorsa |
| `fontFace` | `document.fonts` içinde aile/ağırlık eşleşmesi | Sayfaya o font eklenmişse |

Canlı `play.js` (2026.11.7) ile doğrulananlar:

- Yerleşik `Nw()` listesi 23 kayıt (`CE_1`…`CE_32`).
- `fp_chrome_extension_list` 20 kayıt (`FX_3`…`FX_29`); hepsi `domElement`.
- `computedStyle` ve `fontFace` yürütücüleri mevcut; bu listelerde henüz kullanılmıyor.

Tarama yalnızca **window focus** (2 saniye debounce), oyun başlangıcı ve oyun sonunda
çalışır; sürekli değildir. Eşleşen her kayıt `detectedExtensions` dizisine eklenir;
ardından `web_play_session_events` açıksa `client-events` `SessionService.Report`
(`id`, `code`, `kind`, `gameId`), değilse fair-play `RecordMetric`
(`extensionId`, `name`, `type`, `gameId`) çağrısıyla sunucuya bildirilir.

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

## 2. Hamle ve olay metadata'sı

Canlı istemcide fair-play ve client-events servisleri protobuf ile çalışır
(`fair-play.9baeb7cd.DEDIUYhaTE.chunk.js`, `client-events.9d02144d.NKHJ_upU9i.chunk.js`):

- `RecordMetricRequest`: `extension_id`, `name`, `type`, `game_id`.
- `ReportRequest`: `id`, `code`, `kind`, `game_id`.
- `RecordAMRequest`: `game_id`, `ply`, `time_control`, `fen`, `untrusted_event_name`,
  `user_rating`, `is_rated`, `tournament_id`, `move_number`.
- `TrackRequest`: aynı alanlar + `event`.

`untrusted_event_name`, board bileşeninin `monitorUntrustedEvents` prop'u açıkken
`!event.isTrusted` olan pointer olaylarını `FairPlay.UntrustedUserEvent` olarak
yayınlamasıyla dolar. Eski `CM_8` / `EventTrusted` ve `CM_21` / `browserExtension`
adlandırması bu protobuf alanlarına karşılık gelir; canlı kodda string olarak geçmez.

### Eski eklenti neden yakalandı

`content.js` içindeki `dispatchPointerChain` / `fireBoardPointer` fonksiyonları
`new PointerEvent(...)` ile **sentetik** olaylar üretiyordu. Tarayıcı bu olaylarda
`isTrusted` değerini `false` yapar; chess.com bunu `untrusted_event_name` olarak gönderir.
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

## 4. Tahta okuma ve kullanıcı rengi

`content.js` tahtayı DOM'dan okur: taşlar `.piece` elemanlarıdır, kare sınıfı
`square-<dosya><sıra>` biçimindedir ve bu sınıf **mutlak** koordinattır
(`square-11` = a1, `square-88` = h8); tahta çevrildiğinde bile değişmez
(`shared.eager` içindeki `TR()`: `square-${file}${rank}`). FEN üretimi bu
yüzden tahta yönünden bağımsızdır.

Sıra (`turn`), `clock-player-turn` sınıflı saatin `clock-white`/`clock-black`
renginden okunur.

### Kullanıcı rengi ve "üstte oynama" hatası

Canlı istemcide (`play.js`, `cN` bileşeni) oyuncu panelinin rengi şöyle türetilir:

```js
renk = konum === 'top' ? (flipped ? beyaz : siyah) : (flipped ? siyah : beyaz)
```

Yani panel konumu + tahta yönü rengi belirler; paneller tahta çevrildiğinde
**yer değiştirir**. Ayrıca `Uzt()` içindeki `board.white_always_on_bottom` ayarı
tahtayı hiç çevirmez; bu ayar açıkken siyahla oynayan kullanıcı **üstte**,
tahta **çevrilmemiş** olur.

Eski mantık kimliği okuyamadığında "chess.com tahtayı oyuncunun rengine çevirir"
varsayımıyla `flipped ? 'b' : 'w'` dönüyordu; bu, üstte oynayan kullanıcıda
**alttaki oyuncunun (rakibin) rengini** veriyordu → öneriler rakip için
üretiliyordu ("sanki rakip benmişim gibi hamle öneriyor" belirtisi).

Yeni mantık:

1. **Kimlik** (`loggedUser`): sunucunun gömdüğü satır içi script taranır. ISOLATED
   world sayfa globalini göremez ama script'in metnini DOM'dan okuyabilir. Çözülen
   formlar: `context.user = {...}`, `window.context = {...}`, gerçek sayfadaki
   bütünsel `context = {...}` ve kaçışlı `context.user = JSON.parse('\u007B...')`.
   Kullanıcı adı `[A-Za-z0-9_.-]{2,50}` ile doğrulanır. DOM yedekleri (nav linkleri)
   yalnızca oyuncu panelleri **dışındaki** linklerden okunur; yeni istemcide panel
   kullanıcı adları da `user-username-component` sınıfı taşıdığından ilk panel linki
   (üstteki oyuncu) yanlışlıkla kimlik sanılıyordu.
2. **Panel eşleşmesi** (`playerNameFrom`): `[data-user-block-part="username"]`,
   `[data-test-element="user-tagline-username"]`, `a[href*="/member/"]`,
   `[data-username]`, `.user-username-component`, `.player-username`.
3. **Renk**: önce panel içindeki saatin `clock-white`/`clock-black` sınıfı
   (theatre modunda `clock-arrow … white/black`), yoksa chess.com'un kendi
   formülü (konum + yön).
4. Kimlik belli ama hiçbir panele eşleşmezse **tahmin yürütülmez** (`null`);
   `myTurn` false kalır, rozet gösterilmez. Kimliğin hiç okunamadığı misafir
   oyunlarında eski varsayım (tahta oyuncuya çevrilir) korunur.

### Çoklu oyun sekmesi sızıntısı

chess.com oyunları **sekme** olarak tutar; biten maçın tahtası ve oyuncu panelleri
DOM'da gizli kalır. `querySelector` ilk eşleşmeyi döndürdüğü için önceki maçın
(kullanıcının üstte olduğu) panelleri ve çevrilmiş tahtası sonraki maça sızıyordu:
"önceki maç üstte oynadıysam, sonraki maçta beni hâlâ üstte sanıyor" belirtisi.

Düzeltme: **tüm okumalar görünür oyuna kapsamlandı** — `boardEl()` görünür
tahtayı seçer; `userColor`, `turnFromClock`, `clockMs`, `turnFromMoveList` ve
`gameOver` görünür olmayan (0×0 dikdörtgen) elemanları yok sayar. Böylece
gizli sekmelerdeki eski oyunların yönü, saati ve panelleri aktif oyunun tespitine
karışmaz.

Doğrulama: `tests/scratch/board-orientation-test.js` — üstte siyah / düz tahta,
üstte beyaz / çevrili tahta, misafir fallback, eşleşmeyen kimlik, gizli eski maç +
görünür yeni maç, kaçışlı ve bütünsel context formları, panel linklerinin kimlik
sayılmaması senaryoları.

---

## 5. Davranışsal izler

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

### Sadece öner modu (varsayılan)

Uzantı tahtaya hiçbir olay göndermez; yalnızca okur ve en iyi hamleyi araç çubuğu
rozetine yazar. `chrome.debugger` bağlanmaz, sentetik olay üretilmez. Bu nedenle
zamanlama, sürükleme ve odak örüntüleri **kullanıcının kendi girdisidir**; fair-play
istatistikleri gerçek insan verisiyle dolar. Rozet tarayıcı arayüzüdür, sayfa DOM'u
değildir; hiçbir probe tarafından görülemez.

---

## 6. Telemetri ve ağ katmanı

- Uç noktalar: `client-metrics-cf.chess.com/play`, `.../play/check-required-games`.
- `play_game_monitor` (canlı feature listesinde açık) IndexedDB + worker üzerinden
  oyun olaylarını (`GameStart`, `PublishMove`, `ConfirmMove`, `OpponentMove`,
  `GameOver`…) toplar; `play_game_monitor_send_metrics_*` feature'ları veya rastgele
  örnekleme açıksa `client-metrics-cf.chess.com/play` adresine gönderir.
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

## 7. Doğrulama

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

## 8. Kalan riskler

1. **`chrome.debugger` bilgi çubuğu.** Yalnızca otomatik oynatma modunda, hata
   ayıklayıcı bağlandığında "… started debugging this browser" çubuğu görünür.
   Bu tarayıcı arayüzüdür, sayfa JS'i bunu göremez; sadece öner modunda hiç bağlanmaz.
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
