# Krikbuzz Live — Real-Time Cricket Match Centre

A mobile-first, real-time cricket match centre featuring sub-second WebSocket fan-out, ordered reconnect replay, over-run predictions with live leaderboard, rate-limited & AI-moderated fan chat, non-blocking ball-by-ball commentary, grounded "Ask the match" Q&A, AI innings highlights, PWA offline scorecard cache, and voice search.

---

## Architecture

```mermaid
flowchart LR
    Sim["Ball Simulator (every 2.5s, loops forever)"] --> Svc["Match Service"]
    Svc --> DB["SQLite (WAL mode)"]
    Svc --> WS["WebSocket Hub (/ws?matchId=...&since=...)"]
    Svc -. "async non-blocking" .-> AI["AI Layer (Gemini / Groq / Grounded Fallback)"]
    WS --> Client["React Mobile-First PWA"]
    Client --> API["Express REST API (/api/*)"]
    API --> DB
    API --> AI
```

---

## Quick Start (Zero External DB Setup Required!)

### 1. Backend
```bash
cd backend
cp .env.example .env      # Optional: add GEMINI_API_KEY or GROQ_API_KEY
npm install
npm start
```
Runs at `http://localhost:4000` with WebSocket at `ws://localhost:4000/ws?matchId=demo&since=0`.

- **Default Seeded Admin Account:** `admin@krikbuzz.live` / `Admin@123`
- **Public Signup:** always creates a `fan` account (enforced server-side).
- **AI Keys:** optional. Leave blank to run the strictly grounded local engine; add `GEMINI_API_KEY` or `GROQ_API_KEY` in `backend/.env` to enable live LLM responses.

### 2. Frontend
```bash
cd frontend
npm install
npm run dev
```
Runs at `http://localhost:5173` (proxies `/api` and `/ws` to backend `:4000`).

### 3. Production Build (Single Port)
```bash
cd frontend && npm run build
cd ../backend && npm start
```
Express automatically serves `frontend/dist` and `/api` + `/ws` from `http://localhost:4000`.

---

## Run Tests

```bash
cd backend
npm test              # Unit tests: overs, run rate, predictions, rate limiter, moderation, grounding
npm run test:contract # Full API contract + 50-client WS <1s fan-out + reconnect replay test
```

---

## Required API & WebSocket Contract

| Endpoint | Auth | Notes |
|---|---|---|
| `GET /api/health` | Public | `{ "status": "ok", ... }` |
| `POST /api/auth/signup` | Public | `{ email, password, name }` → `{ token, user }` (role: `fan`) |
| `POST /api/auth/login` | Public | `{ email, password }` → `{ token, user }` |
| `GET /api/matches` | Public | Lists matches including always-live `demo` |
| `GET /api/matches/:id/balls?since=<seq>` | Public | `{ balls: [...] }` strictly after `seq` |
| `WS /ws?matchId=<id>&since=<seq>` | Public | Messages with `"type": "ball"` & increasing integer `"seq"`, ordered replay before live |
| `POST /api/matches/:id/predictions` | Bearer | `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`), locked on over start, unique per fan/over |
| `GET /api/matches/:id/leaderboard` | Public | Exact: **10 pts**, Adjacent: **3 pts**, live updates via WS |
| `POST /api/matches/:id/chat` | Bearer | Rate limit: **5 msgs / 10s** (`429`), AI moderation blocks abuse (`422`) |
| `POST /api/matches/:id/ask` | Optional | `{ question }` → `{ answer }` strictly grounded in DB stats |
| `POST /api/matches/:id/simulate` | **Admin only** | `401` unauthenticated, `403` for fans |

---

## Bonus & Good-to-Have Included
- **G2:** AI Innings Summary with 3 highlights broadcast automatically at innings end.
- **Bonus:** Offline-capable **PWA** (`manifest.json` + `sw.js` + `localStorage` scorecard cache).
- **Bonus:** **Wicket Push Notifications** toggle (`Notification` API).
- **Bonus:** **Voice "Ask the match"** button (`SpeechRecognition` API).

---

## Walkthrough Talking Points

### 1. How does a reconnecting fan get missed balls?
- Each client tracks `lastSeq` from every ball received.
- On reconnect, it opens `/ws?matchId=demo&since=<lastSeq>`.
- In `backend/src/wsHub.js`, the server sets `state.replaying = true`, queries `WHERE match_id = ? AND seq > ? ORDER BY seq ASC`, sends every missed ball in order, buffers any concurrent live balls arriving during replay, deduplicates by `seq <= state.lastSentSeq`, flushes the buffer, and then switches to live streaming. Result: **zero gaps, zero duplicates**.
- Exponential backoff with jitter prevents thundering-herd reconnect storms.

### 2. How do you stop the AI from inventing stats?
- **No math in the LLM:** SQLite + `cricket.js` compute exact runs, wickets, legal-ball overs, run rate, strike rates, boundaries, and leaderboards.
- **Strict Grounding:** `ai.js` passes only the pre-computed JSON snapshot (`temperature: 0`) with strict instructions to refuse anything missing from the data.
- **Non-blocking commentary:** Ball delivery happens first over WS (`<10ms`); AI commentary runs in `queueMicrotask` using only that single ball's fields and broadcasts a separate `commentary` update event.

### 3. What breaks first at 100,000 concurrent fans?
- **First bottleneck:** Single-instance memory/file descriptors/event loop CPU fanning out 100k WebSocket frames, plus DB read spikes if thousands reconnect simultaneously (thundering herd).
- **Second bottleneck:** Synchronous LLM rate limits (already mitigated by async per-ball commentary generated once and broadcast to all fans).
- **Production scale-out plan:**
  1. Run stateless WebSocket pods behind an L7 load balancer (nginx / ALB).
  2. Use **Redis Pub/Sub** (or NATS/Kafka) to fan out ball/chat events across instances (G1 architecture).
  3. Move SQLite → **PostgreSQL** (with read replicas) and cache recent balls + leaderboard in **Redis** so reconnect replays never overwhelm the primary DB.
  4. Apply jittered exponential backoff and CDN edge caching for static/REST endpoints.
