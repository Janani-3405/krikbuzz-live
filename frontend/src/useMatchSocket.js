import { useEffect, useRef, useState } from 'react';
import { cacheScorecard } from './api.js';

export function useMatchSocket({
  matchId,
  onBall,
  onCommentary,
  onScorecard,
  onChat,
  onLeaderboard,
  onInningsSummary,
  onMatchCycle,
}) {
  const [status, setStatus] = useState('connecting'); // connecting | live | reconnecting | offline
  const [lastSeq, setLastSeq] = useState(0);
  const [replayedCount, setReplayedCount] = useState(0);

  const lastSeqRef = useRef(0);
  const callbacksRef = useRef({});
  callbacksRef.current = {
    onBall,
    onCommentary,
    onScorecard,
    onChat,
    onLeaderboard,
    onInningsSummary,
    onMatchCycle,
  };

  useEffect(() => {
    let cancelled = false;
    let ws = null;
    let retryTimer = null;
    let attempt = 0;

    function connect() {
      if (cancelled) return;
      if (!navigator.onLine) {
        setStatus('offline');
        retryTimer = setTimeout(connect, 2000);
        return;
      }

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const host = window.location.host;
      const since = lastSeqRef.current;
      const url = `${protocol}//${host}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;

      setStatus(since > 0 ? 'reconnecting' : 'connecting');
      ws = new WebSocket(url);

      ws.onopen = () => {
        attempt = 0;
        setStatus('live');
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          const cb = callbacksRef.current;

          if (msg.type === 'snapshot' && msg.scorecard) {
            cacheScorecard(matchId, msg.scorecard);
            cb.onScorecard?.(msg.scorecard);
            return;
          }

          if (msg.type === 'ball') {
            if (Number.isInteger(msg.seq) && msg.seq > lastSeqRef.current) {
              lastSeqRef.current = msg.seq;
              setLastSeq(msg.seq);
            }
            if (msg.scorecard) {
              cacheScorecard(matchId, msg.scorecard);
              cb.onScorecard?.(msg.scorecard);
            }
            cb.onBall?.(msg);
            return;
          }

          if (msg.type === 'replay_complete') {
            if (Number.isInteger(msg.lastSeq) && msg.lastSeq > lastSeqRef.current) {
              lastSeqRef.current = msg.lastSeq;
              setLastSeq(msg.lastSeq);
            }
            if (msg.replayedCount > 0) {
              setReplayedCount(msg.replayedCount);
            }
            return;
          }

          if (msg.type === 'commentary') {
            cb.onCommentary?.(msg.seq, msg.commentary);
            return;
          }

          if (msg.type === 'chat' && msg.message) {
            cb.onChat?.(msg.message);
            return;
          }

          if (msg.type === 'leaderboard') {
            cb.onLeaderboard?.(msg);
            return;
          }

          if (msg.type === 'innings_summary') {
            cb.onInningsSummary?.(msg);
            return;
          }

          if (msg.type === 'match_cycle') {
            cb.onMatchCycle?.(msg);
          }
        } catch {
          // ignore malformed frames
        }
      };

      ws.onclose = () => {
        if (cancelled) return;
        setStatus(navigator.onLine ? 'reconnecting' : 'offline');
        attempt += 1;
        // Exponential backoff with small jitter (avoids thundering herd!)
        const delay = Math.min(8000, 600 * Math.pow(1.6, attempt)) + Math.random() * 400;
        retryTimer = setTimeout(connect, delay);
      };

      ws.onerror = () => {
        ws?.close();
      };
    }

    const handleOnline = () => {
      if (retryTimer) clearTimeout(retryTimer);
      connect();
    };
    const handleOffline = () => {
      setStatus('offline');
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    connect();

    return () => {
      cancelled = true;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (retryTimer) clearTimeout(retryTimer);
      ws?.close();
    };
  }, [matchId]);

  return { status, lastSeq, replayedCount };
}
