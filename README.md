# Krikbuzz Live — Real-Time Cricket Match Centre

A mobile-first, real-time cricket match centre built for low-latency live scoring, reliable reconnect catch-up, over-by-over predictions, moderated fan chat, and strictly grounded AI commentary & Q&A.

- **Architecture & Trade-Offs:** See [ARCHITECTURE.md](./ARCHITECTURE.md)
- **Environment Template:** See [backend/.env.example](./backend/.env.example)

---

## Feature Status

| Requirement | Status | Implementation |
|---|---|---|
| **M1** Auth & Roles (`fan` / `admin`) | ✅ Done | Scrypt password hashing, JWT Bearer auth, public signup forced to `fan`, `/simulate` strictly admin-only (`401`/`403`) |
| **M2** Live Feed & Scorecard | ✅ Done | Monotonic `seq` per ball, legal-balls-only overs (`WD`/`NB` excluded), exact run rate, batters & bowlers scorecard |
| **M3** Realtime & Reconnect Replay | ✅ Done | Native `ws` at `/ws?matchId=<id>&since=<seq>`, race-free replay buffer + dedupe, **50 clients in 7ms** (`<1s` requirement) |
| **M4** Predictions & Leaderboard | ✅ Done | Buckets `0-5`, `6-10`, `11+`, locked on over start (`409`), DB unique constraint against double picks, `+10` exact / `+3` adjacent, live WS leaderboard |
| **M5** Fan Chat & Moderation | ✅ Done | Realtime chat per match, sliding-window rate limit (`5 / 10s` → `429`), local + LLM moderation blocking abuse (`422`) |
| **M6** Grounded AI Commentary & Q&A | ✅ Done | Non-blocking async 1-line ball commentary (`queueMicrotask`), grounded `Ask the match` (`temperature: 0`, refuses missing/out-of-scope info) |
| **M7** Product Quality & UX | ✅ Done | Mobile-first React + Tailwind UI, loading/empty/error states, `aria-live` scoreboard, keyboard focus styles, unit & contract tests |
| **G1** Redis Pub/Sub Multi-Instance | 📋 Documented | Design & scale-out architecture documented in [ARCHITECTURE.md](./ARCHITECTURE.md) |
| **G2** AI Innings Summary (3 Highlights) | ✅ Done | Generated asynchronously on innings end, stored & broadcast via WS, shown in Live tab |
| **Bonus** Offline PWA Scorecard | ✅ Done | `manifest.json`, `sw.js` caching shell + API responses, `localStorage` last-scorecard fallback |
| **Bonus** Wicket Push Notifications | ✅ Done | Browser `Notification` API toggle in scoreboard header |
| **Bonus** Voice "Ask the Match" | ✅ Done | Web Speech API (`SpeechRecognition`) mic button in Ask AI tab |

---

## Test Logins & Demo Accounts

| Role | Email | Password | Notes |
|---|---|---|---|
| **Admin** (seeded automatically) | `admin@krikbuzz.live` | `Admin@123` | Allowed to trigger `POST /api/matches/demo/simulate` and sees the admin **+Ball** button |
| **Fan** | Sign up in UI or via `POST /api/auth/signup` | Any (min 6 chars) | Public signup always creates role `fan` |

*(You can override admin credentials via `ADMIN_EMAIL` and `ADMIN_PASSWORD` in `backend/.env`.)*

---

## Quick Start

### 1. Configure Environment (Optional AI Key)
Copy [`backend/.env.example`](./backend/.env.example) to `backend/.env` (`.env` is gitignored — **never commit secrets!**):

```bash
cd backend
cp .env.example .env
```

Key variables:
- `PORT` (default `4000`)
- `JWT_SECRET` (set a strong random string in production)
- `SIM_INTERVAL_MS` (default `2500`, must be `<= 3000`)
- `GROQ_API_KEY` *(recommended free fast LLM)* or `GEMINI_API_KEY` *(if left empty, a grounded local engine runs automatically)*

### 2. Install & Run (Development — 2 Terminals)
```bash
# Terminal 1 — Backend + Always-Live Simulator + WebSocket Hub
cd backend
npm install
npm start
# -> http://localhost:4000 | ws://localhost:4000/ws?matchId=demo&since=0

# Terminal 2 — Mobile-First React Frontend (proxies /api and /ws)
cd frontend
npm install
npm run dev
# -> http://localhost:5173
```

### 3. Single-Port Production Build (Used on Render)
- **Node version:** `>= 22.5.0` (built-in `node:sqlite`)
- **Build Command:** `cd frontend && npm install && npm run build && cd ../backend && npm install`
- **Start Command:** `node backend/src/server.js`

---

## Run Tests

```bash
cd backend
npm test              # 8 unit tests (legal balls, run rate, scoring, rate limit, moderation, grounding)
npm run test:contract # End-to-end API contract + 50-client WS <1s fan-out + reconnect replay test
```

Latest verified output:
- Unit tests: **8 / 8 passing**
- Contract test: **All 8 suites passing** (`50` concurrent WS clients received ball `seq=7` in **`7ms`**)

---

## Required API & WebSocket Contract

| Endpoint | Auth | Response / Notes |
|---|---|---|
| `GET /api/health` | Public | `{ "status": "ok", ... }` |
| `POST /api/auth/signup` | Public | `{ email, password, name }` → `{ token, user }` (forced role: `fan`) |
| `POST /api/auth/login` | Public | `{ email, password }` → `{ token, user }` |
| `GET /api/matches` | Public | Includes always-live `demo` match |
| `GET /api/matches/:id/balls?since=<seq>` | Public | `{ balls: [...] }` every ball strictly after `seq` |
| `WS /ws?matchId=<id>&since=<seq>` | Public | JSON frames with `"type": "ball"` and increasing integer `"seq"`, ordered replay before live |
| `POST /api/matches/:id/predictions` | Bearer | `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`), locked on over start, unique per fan/over |
| `GET /api/matches/:id/leaderboard` | Public | Sorted by points (`10` exact, `3` adjacent) |
| `POST /api/matches/:id/chat` | Bearer | `{ text }`; rate limit `5/10s` (`429`), moderation blocks abuse (`422`) |
| `POST /api/matches/:id/ask` | Optional | `{ question }` → `{ answer }` strictly grounded in DB stats |
| `POST /api/matches/:id/simulate` | **Admin only** | `401` if unauthenticated, `403` for fans |

---

## AI Usage Log

### Runtime AI Inside Krikbuzz Live
- **Provider:** Groq (`llama-3.1-8b-instant`) configured via `GROQ_API_KEY` (also supports Gemini `gemini-2.0-flash` via `GEMINI_API_KEY`), with a deterministic grounded fallback when keys are absent.
- **Used for:**
  1. One-line live ball commentary (`generateBallCommentary`, async/non-blocking, single-ball JSON only).
  2. Grounded match Q&A (`askMatchAI`, `temperature: 0`, pre-computed stats JSON only, refuses unanswerable questions).
  3. Chat moderation layer (`moderateMessage`, blocks abuse with HTTP `422` alongside a fast local filter).
  4. Innings summary with 3 highlights (`generateInningsSummary`, async on innings end).

### Development AI Assistance
- Used an AI coding assistant (Antigravity) during development to scaffold boilerplate modules, structure unit/contract tests, draft Tailwind UI components, and refine documentation. All logic, endpoints, security rules (server-side role checks, `.env` gitignore safety, database constraints), and walkthrough answers were reviewed, tested live, and verified directly against the evaluation contract.
