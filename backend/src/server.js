import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import cors from 'cors';
import { config } from './config.js';
import { createDatabase, hashPassword, verifyPassword } from './db.js';
import { optionalAuth, requireAdmin, requireAuth, sanitizeUser, signToken } from './auth.js';
import { createMatchService } from './matchService.js';
import { createWsHub } from './wsHub.js';
import { startDemoSimulator } from './simulator.js';
import {
  VALID_BUCKETS,
  getLeaderboard,
  getUserPredictions,
  isOverLocked,
} from './predictions.js';
import { createRateLimiter } from './rateLimiter.js';
import { moderateMessage } from './moderation.js';
import { askMatchAI, getActiveAIProvider } from './ai.js';
import { serializeBall } from './cricket.js';

export function createAppServer({ dbPath = config.dbPath, disableAutoSim = config.disableAutoSim, simIntervalMs = config.simIntervalMs } = {}) {
  const db = createDatabase(dbPath);
  const app = express();
  const server = http.createServer(app);

  let wsHub = null;
  const matchService = createMatchService({
    db,
    getWsHub: () => wsHub,
  });

  wsHub = createWsHub({
    server,
    db,
    getScorecard: (matchId) => matchService.getScorecard(matchId),
  });

  const chatLimiter = createRateLimiter({ maxRequests: 5, windowMs: 10_000 });

  app.use(
    cors({
      origin: config.corsOrigin === '*' ? true : config.corsOrigin.split(',').map((s) => s.trim()),
      credentials: true,
    })
  );
  app.use(express.json({ limit: '1mb' }));

  // ---------------------------------------------------------------------------
  // 1. Health check (required contract)
  // ---------------------------------------------------------------------------
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      aiProvider: getActiveAIProvider(),
      ws: wsHub.getStats(),
      uptimeSec: Math.floor(process.uptime()),
    });
  });

  // ---------------------------------------------------------------------------
  // 2. Auth & Roles (M1)
  // ---------------------------------------------------------------------------
  app.post('/api/auth/signup', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const name = String(req.body?.name || '').trim();

    if (!name || name.length < 2) {
      return res.status(400).json({ error: 'Name must be at least 2 characters.' });
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'Please provide a valid email address.' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    // Security: public signup ALWAYS creates a `fan` role (never allows self-promoting to admin)
    const result = db
      .prepare('INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)')
      .run(name, email, hashPassword(password), 'fan');

    const userRow = db.prepare('SELECT id, name, email, role FROM users WHERE id = ?').get(result.lastInsertRowid);
    const user = sanitizeUser(userRow);
    const token = signToken(user);

    return res.status(201).json({ token, user });
  });

  app.post('/api/auth/login', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const row = db
      .prepare('SELECT id, name, email, password_hash, role FROM users WHERE email = ?')
      .get(email);

    if (!row || !verifyPassword(password, row.password_hash)) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const user = sanitizeUser(row);
    const token = signToken(user);
    return res.json({ token, user });
  });

  app.get('/api/auth/me', requireAuth, (req, res) => {
    return res.json({ user: req.user });
  });

  // ---------------------------------------------------------------------------
  // 3. Matches & Balls Feed (M2, M3)
  // ---------------------------------------------------------------------------
  app.get('/api/matches', (_req, res) => {
    const rows = db.prepare('SELECT id FROM matches ORDER BY created_at ASC').all();
    const matches = rows.map((r) => {
      const sc = matchService.getScorecard(r.id);
      return sc;
    });
    res.json({ matches });
  });

  app.get('/api/matches/:id', (req, res) => {
    const matchId = req.params.id;
    const scorecard = matchService.getScorecard(matchId);
    if (!scorecard) {
      return res.status(404).json({ error: 'Match not found.' });
    }
    const summaries = matchService.getInningsSummaries(matchId, scorecard.cycle);
    res.json({ match: scorecard, summaries });
  });

  app.get('/api/matches/:id/balls', (req, res) => {
    const matchId = req.params.id;
    if (!matchService.getMatchRow(matchId)) {
      return res.status(404).json({ error: 'Match not found.' });
    }

    const rawSince = req.query.since;
    const parsedSince = rawSince !== undefined ? Number(rawSince) : 0;
    const since = Number.isFinite(parsedSince) && parsedSince >= 0 ? Math.floor(parsedSince) : 0;

    const balls = matchService.getBallsSince(matchId, since);
    res.json({ balls, since, latestSeq: balls.length ? balls[balls.length - 1].seq : since });
  });

  // ---------------------------------------------------------------------------
  // 4. Predictions & Leaderboard (M4)
  // ---------------------------------------------------------------------------
  app.get('/api/matches/:id/predictions/me', requireAuth, (req, res) => {
    const match = matchService.getMatchRow(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found.' });
    const predictions = getUserPredictions(db, match.id, req.user.id, match.current_cycle);
    res.json({ predictions });
  });

  app.post('/api/matches/:id/predictions', requireAuth, (req, res) => {
    const matchId = req.params.id;
    const match = matchService.getMatchRow(matchId);
    if (!match) {
      return res.status(404).json({ error: 'Match not found.' });
    }

    const innings = Number(req.body?.innings);
    const over = Number(req.body?.over);
    const bucket = String(req.body?.bucket || '').trim();

    if (![1, 2].includes(innings)) {
      return res.status(400).json({ error: 'innings must be 1 or 2.' });
    }
    if (!Number.isInteger(over) || over < 1 || over > match.overs_per_innings) {
      return res.status(400).json({
        error: `over must be an integer between 1 and ${match.overs_per_innings}.`,
      });
    }
    if (!VALID_BUCKETS.includes(bucket)) {
      return res.status(400).json({
        error: `bucket must be one of: ${VALID_BUCKETS.join(', ')}.`,
      });
    }

    const lock = isOverLocked(db, matchId, match.current_cycle, innings, over);
    if (lock.locked) {
      return res.status(409).json({ error: lock.reason });
    }

    try {
      const insertRes = db
        .prepare(
          `INSERT INTO predictions (user_id, match_id, cycle, innings, over_num, bucket, status)
           VALUES (?, ?, ?, ?, ?, ?, 'pending')`
        )
        .run(req.user.id, matchId, match.current_cycle, innings, over, bucket);

      const saved = {
        id: insertRes.lastInsertRowid,
        matchId,
        cycle: match.current_cycle,
        innings,
        over,
        bucket,
        status: 'pending',
        points: null,
      };
      return res.status(201).json({ prediction: saved });
    } catch (err) {
      if (String(err.message).includes('UNIQUE')) {
        return res.status(409).json({
          error: `You have already submitted a prediction for Innings ${innings}, Over ${over}.`,
        });
      }
      throw err;
    }
  });

  app.get('/api/matches/:id/leaderboard', (req, res) => {
    const matchId = req.params.id;
    if (!matchService.getMatchRow(matchId)) {
      return res.status(404).json({ error: 'Match not found.' });
    }
    const leaderboard = getLeaderboard(db, matchId);
    res.json({ leaderboard });
  });

  // ---------------------------------------------------------------------------
  // 5. Fan Chat with Rate Limit (5/10s) & AI Moderation (HTTP 422) (M5)
  // ---------------------------------------------------------------------------
  app.get('/api/matches/:id/chat', (req, res) => {
    const matchId = req.params.id;
    if (!matchService.getMatchRow(matchId)) {
      return res.status(404).json({ error: 'Match not found.' });
    }
    const rows = db
      .prepare(
        `SELECT id, match_id, user_id, user_name, text, created_at
         FROM (
           SELECT * FROM chat_messages WHERE match_id = ? ORDER BY id DESC LIMIT 50
         ) ORDER BY id ASC`
      )
      .all(matchId);

    const messages = rows.map((r) => ({
      id: r.id,
      matchId: r.match_id,
      userId: r.user_id,
      userName: r.user_name,
      text: r.text,
      createdAt: r.created_at,
    }));
    res.json({ messages });
  });

  app.post('/api/matches/:id/chat', requireAuth, async (req, res) => {
    const matchId = req.params.id;
    if (!matchService.getMatchRow(matchId)) {
      return res.status(404).json({ error: 'Match not found.' });
    }

    const text = String(req.body?.text || '').trim();
    if (!text) {
      return res.status(400).json({ error: 'Chat message cannot be empty.' });
    }
    if (text.length > 280) {
      return res.status(400).json({ error: 'Message too long (max 280 characters).' });
    }

    // Rate limit: max 5 messages per 10 seconds per user
    const limit = chatLimiter.check(`user:${req.user.id}`);
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSec));
      return res.status(429).json({
        error: `Rate limit exceeded: max 5 messages per 10 seconds. Try again in ${limit.retryAfterSec}s.`,
      });
    }

    // AI / local moderation: blocks abusive content with HTTP 422
    const mod = await moderateMessage(text);
    if (!mod.allowed) {
      return res.status(mod.status || 422).json({
        error: mod.reason || 'Message blocked by moderation.',
        moderated: true,
        provider: mod.provider,
      });
    }

    const insertRes = db
      .prepare(
        `INSERT INTO chat_messages (match_id, user_id, user_name, text)
         VALUES (?, ?, ?, ?)`
      )
      .run(matchId, req.user.id, req.user.name, text);

    const row = db
      .prepare('SELECT id, match_id, user_id, user_name, text, created_at FROM chat_messages WHERE id = ?')
      .get(insertRes.lastInsertRowid);

    const message = {
      id: row.id,
      matchId: row.match_id,
      userId: row.user_id,
      userName: row.user_name,
      text: row.text,
      createdAt: row.created_at,
    };

    wsHub.broadcast(matchId, {
      type: 'chat',
      matchId,
      message,
    });

    return res.status(201).json({ message });
  });

  // ---------------------------------------------------------------------------
  // 6. Ask the Match (Grounded AI Q&A) (M6b)
  // ---------------------------------------------------------------------------
  app.post('/api/matches/:id/ask', optionalAuth, async (req, res) => {
    const matchId = req.params.id;
    const scorecard = matchService.getScorecard(matchId);
    if (!scorecard) {
      return res.status(404).json({ error: 'Match not found.' });
    }

    const question = String(req.body?.question || '').trim();
    if (!question) {
      return res.status(400).json({ error: 'Question is required.' });
    }

    const cycleBalls = matchService
      .getCycleBalls(matchId, scorecard.cycle)
      .map(serializeBall);

    const result = await askMatchAI(question, scorecard, cycleBalls);
    return res.json(result);
  });

  // ---------------------------------------------------------------------------
  // 7. Admin-only Ball Simulator Trigger (required contract)
  // ---------------------------------------------------------------------------
  app.post('/api/matches/:id/simulate', requireAuth, requireAdmin, (req, res) => {
    const matchId = req.params.id;
    if (!matchService.getMatchRow(matchId)) {
      return res.status(404).json({ error: 'Match not found.' });
    }

    const count = Math.min(30, Math.max(1, Number(req.body?.count || 1)));
    const override =
      req.body &&
      (req.body.runs !== undefined ||
        req.body.runsOffBat !== undefined ||
        req.body.isWicket !== undefined ||
        req.body.extraType !== undefined)
        ? req.body
        : null;

    const results = [];
    for (let i = 0; i < count; i += 1) {
      results.push(matchService.recordBall(matchId, override));
    }

    const last = results[results.length - 1];
    return res.status(201).json({
      ball: last.ball,
      balls: results.map((r) => r.ball),
      scorecard: last.scorecard,
    });
  });

  // Serve built frontend in production if present
  if (fs.existsSync(config.frontendDistDir)) {
    app.use(express.static(config.frontendDistDir));
    app.get(/^(?!\/api|\/ws).*/, (_req, res) => {
      res.sendFile(path.join(config.frontendDistDir, 'index.html'));
    });
  }

  // Error handler
  app.use((err, _req, res, _next) => {
    console.error('[server] unhandled error:', err);
    res.status(500).json({ error: 'Internal server error.' });
  });

  let simulator = null;

  function start(port = config.port) {
    return new Promise((resolve) => {
      server.listen(port, () => {
        const addr = server.address();
        const actualPort = typeof addr === 'object' && addr ? addr.port : port;
        if (!disableAutoSim) {
          simulator = startDemoSimulator({
            matchService,
            matchId: 'demo',
            intervalMs: simIntervalMs,
          });
        }
        resolve(actualPort);
      });
    });
  }

  function stop() {
    simulator?.stop();
    wsHub?.close();
    return new Promise((resolve) => {
      server.close(() => {
        try {
          db.close();
        } catch {
          // ignore
        }
        resolve();
      });
    });
  }

  return { app, server, db, wsHub, matchService, start, stop };
}

// Start directly when executed as main entry point
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
if (isMain) {
  const instance = createAppServer();
  instance.start(config.port).then((port) => {
    console.log(`Krikbuzz Live backend listening on http://localhost:${port}`);
    console.log(`WebSocket endpoint: ws://localhost:${port}/ws?matchId=demo&since=0`);
    console.log(`AI Provider: ${getActiveAIProvider()}`);
  });

  const shutdown = () => {
    instance.stop().then(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
