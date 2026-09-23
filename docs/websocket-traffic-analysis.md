# Chess.com WebSocket Trafik Analizi — HAR İnceleme Notu

> **Kaynak:** `HTTPToolkit_2026-09-24_01-09.har` (21 MB, 885 HTTP kaydı)
> **Kayıt aralığı:** 00:00–01:09 yerel saat (UTC+3) = 22:00–22:08 UTC
> **İçerik:** Misafir `/play/online` oturumu — tek bir eşleşmiş oyunun iki WebSocket bağlantısındaki trafiğin tam tersine analizi.
> **Tarih:** 2026-09-24
> **Durum:** Doğrulanmış (python-chess ile 52 hamle replay, resmi sonuç uyumlu)

---

## 1. Özet

| Bağlantı | URL | Protokol | Frame sayısı | Rolü |
|---|---|---|---|---|
| **WS-1** | `wss://www.chess.com/pubsub?uid=<userId>&client_id=2hPxAFs0&web_version=20260923120346` | SockJS benzeri, metin JSON | 172 | Abonelik/kanal sistemi (eşleştirme, bildirimler) |
| **WS-2** | `wss://www.chess.com/service/play-4/rsocket` | RSocket (binary) | 1251 | Oyun durumu akışı + hamle gönderimi |

**Oyuncu kimliği:** `userId = cd21e4cc-da6b-11ef-9904-ed204decb0b1` = **Guest9804774716**
**Rakip:** `cb701f68-da6b-11ef-8e2c-b59e335b044b` = **Guest6075041197**

> **Tespit:** Kullanıcı `matcher/tickets/users/:me` kanalından gelen `accepted` mesajında `color:"white"` olarak atanmış. Yani kullanıcı **Beyaz**; rakip Siyah.

---

## 2. Mimari Akış

```mermaid
sequenceDiagram
    participant B as Tarayıcı (play-4 istemcisi)
    participant P as /pubsub (SockJS, JSON)
    participant R as play-4/rsocket (RSocket)
    participant S as Chess.com sunucuları

    Note over B,P: 0) Bağlantı el sıkışması (0["AdTMoJ0Xe",...])
    B->>P: 41["matcher/tickets/users/:me"] + 7 diğer kanal aboneliği
    P-->>B: 45[...] subscribe ack'leri
    Note over P: eşleşme
    P-->>B: 47[...] seek (color:"random")
    P-->>B: 47[...] accepted → color:"white", gameId, players, rsocket routes
    deactivate P

    Note over B,R: Oyun aktarımı
    B->>R: SETUP (composite-metadata mime + application/json)
    B->>R: REQUEST_STREAM routes=games.<gameId>.events  (stream 1)
    R-->>B: PAYLOAD (tam oyun durumu JSON)
    loop her hamlede
        B->>R: REQUEST_RESPONSE routes=games.<gameId>.moves  {"clock","gameId","index","move":"<TCN>"}
        R-->>B: PAYLOAD (güncel oyun durumu)
        B->>R: REQUEST_FNF routes=games.<gameId>.acknowledgments  {"eventUpdatedAt","receivedAt"}
    end
    B<->R: REQUEST_RESPONSE echo<ts> (canlılık testi, sürekli)
    B<->R: KEEPALIVE (sürekli, her iki yön)
```

### Akış adımları

1. **PubSub oturumu açılır** — SockJS benzeri el sıkışması (`0["AdTMoJ0Xe",20,45,{config}]`).
2. **8 kanala abone olunur** (`41[...]` → `45[...]` ack):
   - `tournaments/standings/users/:me`
   - `matcher/tickets/users/:me` ← eşleşme bilgisi (önemli)
   - `tournaments/games/users/:me`
   - `user-relationships/friends/cd21e4cc-...`
   - `toasts/tv/featured/tr_TR`
   - `toasts/users/cd21e4cc-.../notices`
   - `settings/users/cd21e4cc-.../updated`
   - `settings/users/cd21e4cc-.../reset`
3. **Matcher**: seek → `accepted` mesajı oyun detayını + taraf atamasını + **RSocket route'larını** taşır:
   - `watch: games.<gameId>.events`
   - `move: games.<gameId>.moves`
   - `action: games.<gameId>.actions`
   - `acknowledgement: games.<gameId>.acknowledgments`
   - `ping: games.<gameId>.pings`
4. **RSocket tüneline geçilir** — SETUP, ardından `REQUEST_STREAM` ile canlı oyun durumu akışı.
5. **Oyun sürer** — her kullanıcı (Beyaz) hamlesi `moves` üzerinden TCN kodlu gönderilir; sunucu her durumu `PAYLOAD` ile geri iter; istemci `acknowledgments` ile onaylar.
6. **Sürekli bakım** — echo ping'leri (stream 0) ve `KEEPALIVE` frame'leri.

---

## 3. WS-1 — `/pubsub` Detayları

### SockJS benzeri frame tipleri
| Frame | Anlam |
|---|---|
| `0["id",n,n,{config}]` | El sıkışma / oturum açma |
| `41["channel"]` | Subscribe |
| `45[n,"channel","subid"]` | Subscribe ack |
| `47[n,"channel","subid",{payload}]` | Kanal mesajı (gerçek içerik) |
| `43[n]` | Unsubscribe ack |
| `2[n]` / `3` | Heartbeat akışı (172 frame'in ~160'ı) |

### Gerçek içerik mesajı — `matcher/tickets/users/:me` (gzip+base64)
```json
// seek
{"id":"3da4e88e-...","userId":"cd21e4cc-...","timeControl":{"base":"PT10M","increment":"PT0S"},
 "state":"active","type":"seek","color":"random","variant":"chess","rated":false,"source":"rcn"}

// accepted  ←  kritik
{"id":"3da4e88e-...","state":"accepted","color":"white", "toUserId":"cb701f68-...",
 "game":{"id":"3df1331e-b79a-11f1-b596-8a56cc01000f","legacyId":184278315164,
         "variant":"chess","timeclass":"rapid","timeControl":{"base":"PT10M","increment":"PT0S"},
         "rated":false,
         "players":["cd21e4cc-...","cb701f68-..."],
         "playersDetails":[{"rating":200,"username":"Guest9804774716","userId":422377691,...},
                           {"rating":200,"username":"Guest6075041197","userId":422375565,...}],
         "transports":{"rsocket":{"url":"/service/play-4/rsocket","routes":{...}}}},
 "source":"rcn"}
```
> Kullanıcının tarafı buradan kesinleşir: `color:"white"`.

---

## 4. WS-2 — `play-4/rsocket` Detayları

### Frame dağılımı (1251 frame)
| Frame türü | Adet | Açıklama |
|---|---|---|
| `KEEPALIVE` | 980 (490 her yön) | Kalp atışı (çoğunluk) |
| `PAYLOAD` | 135 | Stream-1 üzerinde oyun durumu JSON |
| `REQUEST_RESPONSE` | 75 | 49 echo + 26 hamle gönderimi |
| `REQUEST_FNF` | 59 | `acknowledgments` (alındı onayı) |
| `SETUP` | 1 | Bağlantı kurulumu |
| `REQUEST_STREAM` | 1 | `games.<gameId>.events` izleme akışı |

### Frame biçimleri
```
SETUP           : message/x.rsocket.composite-metadata.v0 + application/json
                  (payload HAR'da kesik; istemci tanımı: LC6;chrome/154.0.0/browser;Linux;99kg9w6;2026.9.12)
REQUEST_STREAM  : route = games.3df1331e-b79a-11f1-b596-8a56cc01000f.events   (stream 1)
PAYLOAD         : {"id","clocks","moves":[[<TCN>,<ms>],...],"playersScores","actions",
                   "timeouts","createdAt","updatedAt","startedAt","finishedAt","results"}
REQUEST_RESPONSE(move): route = games.<gameId>.moves
                  data = {"clock":592318,"gameId":"3df1331e-...","index":N,"metadata":{...},"move":"mC"}
REQUEST_FNF     : route = games.<gameId>.acknowledgments
                  data = {"eventUpdatedAt":..., "receivedAt":...}
REQUEST_RESPONSE(echo): route = echo<zaman_damgası>   ör. echo1790200852106  (stream 0, veri yok)
```

### TCN hamle codec'i
- Kaynak: chess.com bundle `shared_eager_C7rCrEd_Jx.js` içinden ayıklanan `decodeTCN` (minify `function p`).
- Alfabe `d`:
  `abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!?{~}(^)[_]@#$,./&-*++=`
- Çözüm:
  - `i=d.index(c0)`, `a=d.index(c1)` (token çifti)
  - Normal: `from = d[i%8] + (i//8+1)`, `to = d[a%8] + (a//8+1)`
  - `a > 63` → terfi: `promotion = f[(a-64)//3]` (f=`qnrbkp`)
  - `i > 75` → drop (elle oynamalı varyant)
- Örnek: `mC` → `e2-e4`

---

## 5. Oyun Kaydı

- **Oyun ID:** `3df1331e-b79a-11f1-b596-8a56cc01000f`
- **Tempo:** 10 dk + 0 sn (rapid, `PT10M/PT0S`) — *"10dk+10sn" notu hatalıdır*
- **Tür:** dereceli değil (`rated:false`), standart satranç, misafir vs misafir
- **Başlangıç:** `2026-09-23T22:00:53.433Z` · **Bitiş:** `2026-09-23T22:08:52.931Z` (~8 dk)
- **Sonuç:** `results:["checkmated","win"]` = Beyaz şah mat → **0-1 (Siyah kazandı)**
- **Son saatler:** `clocks:[284783, 444477]` ms → Beyaz ~4:45, Siyah ~7:24 kalan
- **Bonus / parça sayısı:** kullanıcının a1 kalesi, fil, vezir (f4), g1 kalesi kaybı; şah avlandı
- **Yasal doğrulama:** python-chess 1.11.2 ile 52 hamle replay — hata yok, `is_checkmate=True`

### PGN (Lichess "Import from PGN" ile oynatılabilir)
```pgn
[Event "chess.com 10+0 rapid (guest vs guest)"]
[White "Guest9804774716 (user)"]
[Black "Guest6075041197"]
[Result "0-1"]

1. e4 e5 2. f4 exf4 3. Qe2 Nf6 4. e5 Nd5 5. c4 Nb4 6. Nc3 Nc2+ 7. Kd1 Nxa1
8. e6 dxe6 9. Ne4 Be7 10. Nf3 O-O 11. d4 Nc6 12. d5 exd5 13. cxd5 Nb4
14. Qd2 Nxd5 15. Ne5 Ne3+ 16. Ke2 Bg4+ 17. Ke1 Nac2+ 18. Kf2 Nxf1 19. Qxf4
Qd4+ 20. Be3 Ncxe3 21. Ke1 Nxg2+ 22. Kxf1 Nxf4 23. Rg1 Be2+ 24. Ke1 Qxg1+
25. Kd2 Bb4+ 26. Kc2 Qd1# 0-1
```

### 52 Hamle tablosu
| # | Kullanıcı (Beyaz) | Rakip (Siyah) | | # | Kullanıcı (Beyaz) | Rakip (Siyah) |
|---|---|---|---|---|---|---|
| 1 | e4 | e5 | | 14 | Qd2 | Nxd5 |
| 2 | f4 | exf4 | | 15 | Ne5 | Ne3+ |
| 3 | Qe2 | Nf6 | | 16 | Ke2 | Bg4+ |
| 4 | e5 | Nd5 | | 17 | Ke1 | Nac2+ |
| 5 | c4 | Nb4 | | 18 | Kf2 | Nxf1 |
| 6 | Nc3 | **Nc2+** | | 19 | Qxf4 | **Qd4+** |
| 7 | Kd1 | **Nxa1** | | 20 | Be3 | Ncxe3 |
| 8 | e6 | dxe6 | | 21 | Ke1 | Nxg2+ |
| 9 | Ne4 | Be7 | | 22 | Kxf1 | **Nxf4** |
| 10 | Nf3 | O-O | | 23 | Rg1 | Be2+ |
| 11 | d4 | Nc6 | | 24 | Ke1 | **Qxg1+** |
| 12 | d5 | exd5 | | 25 | Kd2 | Bb4+ |
| 13 | cxd5 | Nb4 | | 26 | Kc2 | **Qd1#** |

---

## 6. İlgili Artefaktlar (kalıcı konum)

> Hepsi bu repo içinde `docs/analysis-data/` altına taşınmıştır (2026-09-24).

| Dosya | Açıklama |
|---|---|
| `rsocket_decoded.json` | 1251 RSocket frame'i (tip, stream, hex, varsa text) |
| `rsocket.json` | Ham base64 WS mesajları (RSocket, 1251) |
| `pubsub.json` | PubSub 172 frame (SockJS) |
| `decoded_moves.json` | 52 hamlenin `{from,to[,promotion]}` listesi |
| `chess_module.js` | Ayıklanmış chess.com TCN codec modülü (`p`=decodeTCN, `m`=encodeTCN, `d`=alfabe) |
| `shared_eager_C7rCrEd_Jx.js` | İndirilen chess.com bundle (hamle codec'i) |
| `find_tcn.mjs` | TCN codec'i bundle'dan çıkaran yardımcı script (acorn ile) |
| `js/` | HAR'dan çıkarılan 493 JS bundle (ör. `client.0b618ad1...` = play istemcisi) |

---

## 7. Yeniden kullanım için notlar

- **Eşleşme/taraf tespiti:** Her zaman önce `matcher/tickets/users/:me` paketini çöz; `color` alanı + `playersDetails[].id` eşleştirmesiyle kimin hangi tarafta olduğu kesinleşir (tersine analizde anahtar kanıt).
- **Oyun içi veri:** RSocket `PAYLOAD`'larındaki `moves` dizisi TCN kodludur; `decodeTCN` ile çözülür. `clocks` ms cinsindendir.
- **Sonuç:**
  - `results:[beyazSonucu, siyahSonucu]` sıralı — `"checkmated"` = şah mat olan, `"win"` = kazanan.
  - Oyun bitişi `finishedAt` + `results` alanlarıyla gelir.
- **PubSub içeriği** gzip + base64 (`H4sI...` öneki) olduğundan önce çözülmeli.
- **Süre notu:** Kayıt `web_version=20260923120346` sürümüyle alınmıştır; codec/sürüm değişirse alfabe doğrulaması tekrar yapılmalıdır.
