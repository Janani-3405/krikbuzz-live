// Always-live ball simulator for the `demo` match.
// Emits one delivery every `intervalMs` (default 2500ms, <= 3000ms required) and loops forever.

export function startDemoSimulator({ matchService, matchId = 'demo', intervalMs = 2500 }) {
  let timer = null;
  let running = false;

  // Seed a couple of balls immediately if DB is empty so first-time visitors see live stats right away
  try {
    const existing = matchService.getScorecard(matchId);
    if (existing && existing.lastSeq === 0) {
      matchService.recordBall(matchId);
      matchService.recordBall(matchId);
    }
  } catch (err) {
    console.error('[simulator] seed error:', err.message);
  }

  function tick() {
    if (!running) return;
    try {
      matchService.recordBall(matchId);
    } catch (err) {
      console.error('[simulator] tick error:', err.message);
    }
  }

  running = true;
  timer = setInterval(tick, intervalMs);
  timer.unref?.();

  console.log(`[simulator] Always-live "${matchId}" running every ${intervalMs}ms`);

  return {
    stop() {
      running = false;
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    },
  };
}
