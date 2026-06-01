# Chess.com Security Research - Responsible Disclosure

## Researcher
- **Username**: PairsX (chess.com)
- **Research Date**: June 1, 2026

---

## Summary
During security research on chess.com, multiple client-side vulnerabilities were identified that could allow unauthorized game state access and engine-assisted play.

## Vulnerabilities Found

### 1. TCN (Traveling Chess Notation) Reversible Encoding
**Severity**: Medium  
**File**: Client-side JavaScript bundle (all pages)

The `moveText` field sent to the server uses a simple substitution cipher (84-char alphabet) that is trivially reversible:

**Alphabet**: `abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!?{~}(^)[_]@#$,./&-*++=`

The `encodeTCN` and `decodeTCN` functions are exposed in the client-side chess library:
```javascript
F.encodeTCN=m, F.decodeTCN=p
```

- **PoC**: TCN decoder/enconder written in < 20 lines of JS
- **Impact**: Game moves can be extracted from network traffic without accessing chess.com's servers

### 2. Stockfish Engine Loaded Client-Side
**Severity**: High  
**File**: `https://www.chess.com/r2/assets-chess-engine/Stockfish/stockfish-18-lite-single-7a33f10.js`

Stockfish 18 (full-strength chess engine) is loaded as a WebWorker on all chess.com pages. Any browser extension or injected script can:

1. Access the existing Stockfish engine
2. Load a new Worker from the same URL
3. Analyze any FEN position at full strength

**PoC**: Browser extension loads `new Worker(stockfishUrl)` and sends `position fen <FEN>` for analysis.

### 3. Game State Readable from Page Context
**Severity**: High  
**File**: All game pages (`/live/game/*`, `/play/computer`, etc.)

The game state (FEN, PGN, legal moves) is accessible through:
- `chess-board` Web Component properties and shadow DOM
- Vue.js/Pinia state stores
- Page text content (FEN pattern matching)

A browser extension running in the page context can read the current board position at any time without any API calls.

**PoC**: Injecting a `<script>` tag into the page allows reading `document.querySelector('chess-board')` properties.

### 4. WebSocket Game State Exposure
**File**: `wss://www.chess.com/pubsub`

Live game moves are transmitted via WebSocket. The WebSocket frames contain the game state including TCN-encoded moves. A browser extension with WebSocket interception can capture all game moves in real-time.

---

## Proof-of-Concept Extension
A Chrome/MV3 browser extension has been developed that demonstrates all vulnerabilities:

1. **Injects** into page context to read `chess-board` internal state
2. **Decodes** TCN move format
3. **Loads** Stockfish 18 from chess.com's own CDN
4. **Analyzes** the position and displays the best move
5. **Overlays** the suggested move as an arrow on the board

### Files
```
chess-poc-extension/
├── manifest.json
├── content.js         # Main injection + Stockfish analysis
├── inject.js          # Page-context game state reader
├── background.js      # Service worker
├── popup.html / .js   # Status popup
├── tcn.js             # TCN codec
└── tcn-demo.html      # Standalone TCN decoder
```

---

## Recommendation
1. **Move Stockfish to server-side** - Do not load a full-strength engine on the client
2. **Obfuscate TCN** - Use a cryptographic encoding instead of a simple substitution cipher
3. **Secure game state** - Do not expose FEN/PGN in DOM attributes or page context
4. **WebSocket encryption** - Encrypt game frames end-to-end

---

## Contact
- Reported via security@chess.com
- HackerOne bug bounty program
