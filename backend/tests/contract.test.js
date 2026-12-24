// End-to-end Contract Test + 50-Client Realtime WebSocket Latency & Replay Test
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createAppServer } from '../src/server.js';
import { config } from '../src/config.js';

async function jsonFetch(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

function connectWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages = [];
    ws.on('message', (data) => {
      messages.push(JSON.parse(data.toString()));
    });
    ws.on('open', () => resolve({ ws, messages }));
    ws.on('error', reject);
  });
}

async function waitFor(predicate, timeoutMs = 3000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return true;
    await new Promise((r) => setTimeout(r, 15));
  }
  return false;
}

async function run() {
  const appServer = createAppServer({ dbPath: ':memory:', disableAutoSim: true });
  const port = await appServer.start(0);
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsUrl = `ws://127.0.0.1:${port}/ws`;

  try {
    console.log('1) GET /api/health');
    const health = await jsonFetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 200);
    assert.equal(health.body.status, 'ok');

    console.log('2) Auth signup/login + role enforcement');
    const signup = await jsonFetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      body: JSON.stringify({ name: 'Fan One', email: 'fan1@test.com', password: 'Password123' }),
    });
    assert.equal(signup.status, 201);
    assert.ok(signup.body.token);
    assert.equal(signup.body.user.role, 'fan');
    const fanToken = signup.body.token;

    const fanLogin = await jsonFetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ email: 'fan1@test.com', password: 'Password123' }),
    });
    assert.equal(fanLogin.status, 200);
    assert.ok(fanLogin.body.token);

    // Fan MUST be blocked from /simulate (403)
    const fanSim = await jsonFetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ count: 1 }),
    });
    assert.equal(fanSim.status, 403);

    // Unauthenticated MUST be blocked from /simulate (401)
    const anonSim = await jsonFetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      body: JSON.stringify({ count: 1 }),
    });
    assert.equal(anonSim.status, 401);

    // Admin login succeeds and can simulate
    const adminLogin = await jsonFetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ email: config.adminEmail, password: config.adminPassword }),
    });
    assert.equal(adminLogin.status, 200);
    assert.equal(adminLogin.body.user.role, 'admin');
    const adminToken = adminLogin.body.token;

    console.log('3) Predictions: submit before over starts, reject duplicate, lock once started');
    const pred1 = await jsonFetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '6-10' }),
    });
    assert.equal(pred1.status, 201);

    // Duplicate prediction rejected
    const predDup = await jsonFetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '0-5' }),
    });
    assert.equal(predDup.status, 409);

    // Simulate 1 ball of Over 1 (2 runs) -> Over 1 is now locked!
    const sim1 = await jsonFetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ runs: 2 }),
    });
    assert.equal(sim1.status, 201);
    assert.equal(sim1.body.ball.seq, 1);

    // Create fan2 and verify locking for Over 1
    const signup2 = await jsonFetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      body: JSON.stringify({ name: 'Fan Two', email: 'fan2@test.com', password: 'Password123' }),
    });
    const fan2Token = signup2.body.token;
    const lockedPred = await jsonFetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fan2Token}` },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '6-10' }),
    });
    assert.equal(lockedPred.status, 409);

    // Simulate remaining 5 balls of Over 1 (total: 2 + 5*1 = 7 runs -> bucket '6-10' -> +10 pts!)
    for (let i = 0; i < 5; i += 1) {
      const r = await jsonFetch(`${baseUrl}/api/matches/demo/simulate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ runs: 1 }),
      });
      assert.equal(r.status, 201);
    }

    const lb = await jsonFetch(`${baseUrl}/api/matches/demo/leaderboard`);
    assert.equal(lb.status, 200);
    assert.equal(lb.body.leaderboard.length, 1);
    assert.equal(lb.body.leaderboard[0].points, 10);

    console.log('4) GET /api/matches & /api/matches/:id/balls?since=<seq>');
    const matches = await jsonFetch(`${baseUrl}/api/matches`);
    assert.equal(matches.status, 200);
    assert.ok(matches.body.matches.some((m) => m.matchId === 'demo'));

    const since3 = await jsonFetch(`${baseUrl}/api/matches/demo/balls?since=3`);
    assert.equal(since3.status, 200);
    assert.deepEqual(
      since3.body.balls.map((b) => b.seq),
      [4, 5, 6]
    );

    console.log('5) 50-Client WebSocket Fan-out Latency (<1s) test');
    const clients = await Promise.all(
      Array.from({ length: 50 }, () => connectWs(`${wsUrl}?matchId=demo&since=6`))
    );
    const t0 = Date.now();
    const fanoutSim = await jsonFetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ runs: 6 }),
    });
    assert.equal(fanoutSim.status, 201);
    const targetSeq = fanoutSim.body.ball.seq;
    assert.equal(targetSeq, 7);

    const allGotBall = await waitFor(
      () => clients.every((c) => c.messages.some((m) => m.type === 'ball' && m.seq === targetSeq)),
      1000
    );
    const elapsedMs = Date.now() - t0;
    assert.equal(allGotBall, true, 'Not all 50 WS clients received the ball within 1000ms!');
    console.log(`   PASS: All 50 clients received seq=${targetSeq} in ${elapsedMs}ms`);

    clients.forEach((c) => c.ws.close());

    console.log('6) WebSocket Reconnect Replay (since=2 -> gets 3,4,5,6,7 in exact order before live ball 8)');
    const reconnecting = await connectWs(`${wsUrl}?matchId=demo&since=2`);
    const replayOk = await waitFor(
      () => reconnecting.messages.some((m) => m.type === 'replay_complete'),
      1500
    );
    assert.equal(replayOk, true);
    const replayedSeqs = reconnecting.messages.filter((m) => m.type === 'ball').map((m) => m.seq);
    assert.deepEqual(replayedSeqs, [3, 4, 5, 6, 7]);

    await jsonFetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ runs: 4 }),
    });
    const gotLive8 = await waitFor(
      () => reconnecting.messages.some((m) => m.type === 'ball' && m.seq === 8),
      1000
    );
    assert.equal(gotLive8, true);
    reconnecting.ws.close();

    console.log('7) Fan chat moderation (HTTP 422) & rate limit (5/10s -> HTTP 429)');
    const abusive = await jsonFetch(`${baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ text: 'shut up you stupid idiot' }),
    });
    assert.equal(abusive.status, 422);

    // 5 valid messages allowed (note: blocked message counted toward attempt check? Wait: in server.js limiter runs before moderation so 1+4=5th ok, 6th 429)
    for (let i = 0; i < 4; i += 1) {
      const ok = await jsonFetch(`${baseUrl}/api/matches/demo/chat`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${fanToken}` },
        body: JSON.stringify({ text: `Great shot #${i + 1}!` }),
      });
      assert.equal(ok.status, 201);
    }
    const rateLimited = await jsonFetch(`${baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ text: 'Message 6 should be rate limited' }),
    });
    assert.equal(rateLimited.status, 429);

    console.log('8) Ask the match (grounded stat + refusal)');
    const askTop = await jsonFetch(`${baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      body: JSON.stringify({ question: 'Who is the top scorer?' }),
    });
    assert.equal(askTop.status, 200);
    assert.ok(askTop.body.answer.length > 5);

    const askUnknown = await jsonFetch(`${baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      body: JSON.stringify({ question: 'What is the weather in Chennai tomorrow?' }),
    });
    assert.equal(askUnknown.status, 200);
    assert.match(askUnknown.body.answer, /not available|isn't available/i);

    console.log('\nALL CONTRACT TESTS PASSED!');
  } finally {
    await appServer.stop();
  }
}

run().catch((err) => {
  console.error('CONTRACT TEST FAILED:', err);
  process.exit(1);
});
