# Krikbuzz Live — Architecture

This document describes the system design, data model, real-time delivery flow, AI guardrails, and engineering trade-offs behind **Krikbuzz Live**.

---

## 1. High-Level System Diagram

```mermaid
flowchart TB
    subgraph Client["Mobile-First Web Client (React + Vite + PWA)"]
        UI["Scoreboard / Feed / Predict / Chat / Ask AI"]
        WSClient["useMatchSocket (lastSeq + jittered backoff)"]
        SW["Service Worker (sw.js) + localStorage Cache"]
    end

    subgraph Server["Node.js Backend (Express + ws)"]
        API["REST API (/api/*)"]
        Auth["Auth & Role Middleware (JWT: fan | admin)"]
        Sim["Demo Ball Simulator (2.5s loop)"]
        Svc["Match Service (recordBall + transitions)"]
        Hub["WebSocket Hub (/ws?matchId=...&since=...)"]
        Mod["Rate Limiter (5/10s) + Moderation"]
        Cricket["Cricket Engine (pure stats calc)"]
        AI["AI Adapter (Groq / Gemini / Local Fallback)"]
    end

    DB[("SQLite (WAL mode)")]

    UI --> API
    WSClient <--> Hub
    UI <--> SW
    Sim --> Svc
    API --> Auth
    Auth --> Svc
    Auth --> Mod
    API --> Cricket
    API --> AI
    Svc --> DB
    Svc --> Cricket
    Svc --> Hub
    Svc -. "async queueMicrotask (non-blocking)" .-> AI
    AI -. "commentary / innings_summary" .-> Hub
    Hub --> DB
```

---

## 2. Core Real-Time Flow (Zero Gaps, Zero Duplicates)

```mermaid
sequenceDiagram
    participant C as Reconnecting Client
    participant H as WS Hub (/ws)
    participant D as SQLite DB
    participant S as Ball Simulator

    C->>H: Connect /ws?matchId=demo&since=10
    Note over H: state.replaying = true
    H->>D: SELECT * FROM balls WHERE seq > 10 ORDER BY seq ASC
    D-->>H: Balls [11, 12, 13]
    H-->>C: Send [11, 12, 13] in order
    S->>H: Live ball seq=14 arrives mid-replay
    Note over H: Buffered in state.buffer (not sent early)
    H->>H: Flush state.buffer (skip seq <= lastSentSeq)
    H-->>C: Send live ball seq=14
    Note over H: state.replaying = false
    H-->>C: Send replay_complete (lastSeq=14)
```

- **Why this matters:** A fan on flaky mobile data never misses a ball and never sees duplicates, even if a live delivery lands mid-replay.
- **Reconnect storm protection:** `useMatchSocket.js` uses **exponential backoff with random jitter** so thousands of fans dropping together don't slam the server at the exact same millisecond.
- **Non-blocking AI:** Every ball is persisted and broadcast over WebSocket in `<10ms` (`50` concurrent clients tested at `7ms`). AI commentary runs asynchronously afterward and updates clients via a separate `{ type: "commentary", seq, commentary }` event.

---

## 3. Data Model

All state is stored persistently in SQLite (`WAL` mode enabled for concurrent reads during writes).

```mermaid
erDiagram
    users ||--o{ predictions : submits
    users ||--o{ chat_messages : posts
    matches ||--o{ balls : records
    matches ||--o{ predictions : tracks
    matches ||--o{ chat_messages : hosts
    matches ||--o{ innings_summaries : generates

    users {
        int id PK
        text name
        text email UK
        text password_hash
        text role "fan | admin"
        text created_at
    }

    matches {
        text id PK "e.g. demo"
        text title
        text team_a
        text team_b
        int overs_per_innings
        text status "upcoming | live | completed"
        int current_cycle "increments on forever loop"
        int current_innings "1 | 2"
        int target
        text result_text
    }

    balls {
        int id PK
        text match_id FK
        int seq "UNIQUE per match, strictly increasing"
        int cycle
        int innings
        int over_num
        int ball_in_over
        text batsman
        text non_striker
        text bowler
        int runs_off_bat
        int extras
        text extra_type "WD | NB | B | LB | null"
        int total_runs
        int is_legal "0 or 1"
        int is_wicket "0 or 1"
        text commentary "populated async"
    }

    predictions {
        int id PK
        int user_id FK
        text match_id FK
        int cycle
        int innings
        int over_num
        text bucket "0-5 | 6-10 | 11+"
        int actual_runs
        text actual_bucket
        int points "10 | 3 | 0"
        text status "pending | scored"
    }

    chat_messages {
        int id PK
        text match_id FK
        int user_id FK
        text user_name
        text text
        text created_at
    }

    innings_summaries {
        int id PK
        text match_id FK
        int cycle
        int innings
        text summary
        text highlights_json
    }
```

### Key Integrity Constraints
- `UNIQUE(match_id, seq)` on `balls` guarantees monotonic, collision-free delivery ordering even across infinite `demo` match loops (`cycle` increments while `seq` never resets).
- `UNIQUE(user_id, match_id, cycle, innings, over_num)` on `predictions` enforces **one prediction per fan per over** at the database level.
- `CHECK(role IN ('fan', 'admin'))` and server-side forced `role = 'fan'` on public signup prevent privilege escalation.

---

## 4. AI Grounding & Safety Design

1. **Zero LLM arithmetic:** `cricket.js` deterministically computes runs, wickets, legal-ball overs, run rate, required run rate, batter strike rates, bowler economy, boundaries, and leaderboards directly from persisted balls.
2. **Strict Q&A grounding (`POST /api/matches/:id/ask`):** Passes only the pre-computed JSON snapshot with `temperature: 0` and an explicit refusal instruction for out-of-scope questions (weather, player bio, future winner, etc.).
3. **Single-ball commentary:** Generates 1 sentence per delivery using only that delivery's fields — executed asynchronously via `queueMicrotask` so LLM latency or outages never stall live scores.
4. **Dual-layer chat moderation (`POST /api/matches/:id/chat`):** Instant local profanity/slur regex filter + optional LLM moderation check (`safe: true|false`) returning **HTTP `422`** and never storing or broadcasting flagged messages.
5. **Graceful fallback:** If no `GROQ_API_KEY` or `GEMINI_API_KEY` is set (or an upstream API times out), a strictly grounded local fallback keeps every feature working safely.

---

## 5. Key Trade-Offs & Scaling Path (100,000 Fans)

| Decision | Trade-Off Made | Why for This Build | Production Upgrade Path |
|---|---|---|---|
| **SQLite (`node:sqlite`, WAL)** | Single-node writer; ephemeral disk on free hosting | Zero external DB setup, zero native compilation, ACID constraints, fast local reads | Managed **PostgreSQL** (primary + read replicas) for durable multi-node writes |
| **Native `ws` WebSocket Hub** | Single-instance in-memory room map (`Set`) | Tiny overhead (`50` clients fanned out in `7ms`), exact `/ws?matchId=...&since=...` contract | Multiple stateless WS pods behind an L7 load balancer + **Redis Pub/Sub** (G1) |
| **In-memory sliding-window rate limiter** | Resets on restart; per-instance | Fast, zero dependency for single node (`5 msgs / 10s -> 429`) | **Redis** sorted-set / token-bucket limiter shared across pods |
| **Single-service deploy (Express serves Vite `dist/`)** | Couples static & WS deploy | Simplifies free hosting (Render) and eliminates CORS/WS proxy issues | CDN (Cloudflare/Vercel) for frontend + dedicated autoscaled WS tier |
| **Async per-ball commentary (once per ball)** | Commentary arrives a moment after the ball chip | Avoids blocking the live score and eliminates per-fan LLM costs | Keep identical pattern; push commentary events via message queue / Redis |

### What Breaks First at 100,000 Concurrent Fans?
1. **Single-node WebSocket fan-out:** Memory, file descriptors, and single-threaded CPU broadcast loop saturating on one Node process.
2. **Reconnect thundering herd:** Thousands of dropped mobile clients querying replay rows directly against the database simultaneously.
3. **Synchronous external API calls:** Any LLM call on the hot path would immediately hit provider rate limits and stall live scores (already prevented by our async per-ball architecture).

**Mitigation:** Horizontal WS pods behind a load balancer + **Redis Pub/Sub** fan-out + **Redis cache** for the last N balls and leaderboard + jittered exponential backoff (already implemented on the client).
