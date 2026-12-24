import { WebSocketServer, WebSocket } from 'ws';
import { serializeBall } from './cricket.js';

export function createWsHub({ server, db, getScorecard }) {
  const wss = new WebSocketServer({ noServer: true });
  // Map<matchId, Set<clientState>>
  const rooms = new Map();

  function addClient(state) {
    if (!rooms.has(state.matchId)) {
      rooms.set(state.matchId, new Set());
    }
    rooms.get(state.matchId).add(state);
  }

  function removeClient(state) {
    const room = rooms.get(state.matchId);
    if (!room) return;
    room.delete(state);
    if (room.size === 0) {
      rooms.delete(state.matchId);
    }
  }

  function safeSend(ws, payloadStr) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(payloadStr);
    }
  }

  // Handle HTTP -> WS upgrade strictly for /ws?matchId=<id>&since=<seq>
  server.on('upgrade', (req, socket, head) => {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      if (url.pathname !== '/ws') {
        socket.destroy();
        return;
      }

      const matchId = (url.searchParams.get('matchId') || 'demo').trim();
      const sinceParam = url.searchParams.get('since');
      const parsedSince = sinceParam !== null ? Number(sinceParam) : 0;
      const since = Number.isFinite(parsedSince) && parsedSince >= 0 ? Math.floor(parsedSince) : 0;

      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, { matchId, since, hadSinceParam: sinceParam !== null });
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', (ws, { matchId, since, hadSinceParam }) => {
    const state = {
      ws,
      matchId,
      isAlive: true,
      replaying: true,
      buffer: [],
      lastSentSeq: since,
    };

    addClient(state);

    ws.on('pong', () => {
      state.isAlive = true;
    });

    ws.on('close', () => {
      removeClient(state);
    });

    ws.on('error', () => {
      removeClient(state);
    });

    // Optional client message support (e.g. client asks to sync again with { type: 'sync', since })
    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg?.type === 'ping') {
          safeSend(ws, JSON.stringify({ type: 'pong', ts: Date.now() }));
        }
      } catch {
        // ignore malformed client frames
      }
    });

    // 1. Send initial snapshot metadata + current scorecard
    const scorecard = getScorecard(matchId);
    if (scorecard) {
      safeSend(
        ws,
        JSON.stringify({
          type: 'snapshot',
          matchId,
          since,
          scorecard,
        })
      );
    }

    // 2. Ordered Replay: send EVERY missed ball strictly after `since`, in ascending seq order,
    //    BEFORE flushing any live balls buffered during replay.
    const replayRows = hadSinceParam
      ? db
          .prepare('SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC')
          .all(matchId, since)
      : db
          .prepare(
            `SELECT * FROM (
               SELECT * FROM balls WHERE match_id = ? ORDER BY seq DESC LIMIT 60
             ) ORDER BY seq ASC`
          )
          .all(matchId);

    for (const row of replayRows) {
      const ball = serializeBall(row);
      const frame = JSON.stringify({
        type: 'ball',
        replayed: true,
        ...ball,
      });
      safeSend(ws, frame);
      if (ball.seq > state.lastSentSeq) {
        state.lastSentSeq = ball.seq;
      }
    }

    // 3. Flush any live messages buffered during replay, deduplicating by seq
    for (const item of state.buffer) {
      if (item.seq !== null && item.seq <= state.lastSentSeq) {
        continue;
      }
      safeSend(ws, item.payloadStr);
      if (item.seq !== null && item.seq > state.lastSentSeq) {
        state.lastSentSeq = item.seq;
      }
    }
    state.buffer = [];
    state.replaying = false;

    safeSend(
      ws,
      JSON.stringify({
        type: 'replay_complete',
        matchId,
        lastSeq: state.lastSentSeq,
        replayedCount: replayRows.length,
      })
    );
  });

  // Periodic heartbeat to drop dead sockets cleanly
  const heartbeat = setInterval(() => {
    for (const room of rooms.values()) {
      for (const state of room) {
        if (!state.isAlive) {
          state.ws.terminate();
          removeClient(state);
          continue;
        }
        state.isAlive = false;
        if (state.ws.readyState === WebSocket.OPEN) {
          state.ws.ping();
        }
      }
    }
  }, 30_000);
  heartbeat.unref?.();

  function broadcast(matchId, messageObj) {
    const room = rooms.get(matchId);
    if (!room || room.size === 0) return;

    const payloadStr = JSON.stringify(messageObj);
    const seq = messageObj.type === 'ball' && Number.isInteger(messageObj.seq) ? messageObj.seq : null;

    for (const state of room) {
      if (state.replaying) {
        state.buffer.push({ seq, payloadStr });
        continue;
      }
      if (seq !== null && seq <= state.lastSentSeq) {
        continue;
      }
      safeSend(state.ws, payloadStr);
      if (seq !== null && seq > state.lastSentSeq) {
        state.lastSentSeq = seq;
      }
    }
  }

  function getStats() {
    let totalClients = 0;
    const byMatch = {};
    for (const [matchId, room] of rooms.entries()) {
      byMatch[matchId] = room.size;
      totalClients += room.size;
    }
    return { totalClients, byMatch };
  }

  function close() {
    clearInterval(heartbeat);
    for (const room of rooms.values()) {
      for (const state of room) {
        try {
          state.ws.close();
        } catch {
          // ignore
        }
      }
    }
    rooms.clear();
    wss.close();
  }

  return { broadcast, getStats, close };
}
