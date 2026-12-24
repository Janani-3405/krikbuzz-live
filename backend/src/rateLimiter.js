// Sliding-window rate limiter: max 5 chat messages per 10 seconds per user.

export function createRateLimiter({ maxRequests = 5, windowMs = 10_000 } = {}) {
  const buckets = new Map();

  return {
    check(key) {
      const now = Date.now();
      const windowStart = now - windowMs;
      const existing = buckets.get(key) || [];
      const recent = existing.filter((ts) => ts > windowStart);

      if (recent.length >= maxRequests) {
        const retryAfterMs = Math.max(250, recent[0] + windowMs - now);
        buckets.set(key, recent);
        return { allowed: false, retryAfterSec: Math.ceil(retryAfterMs / 1000) };
      }

      recent.push(now);
      buckets.set(key, recent);
      return { allowed: true, remaining: maxRequests - recent.length };
    },
    reset() {
      buckets.clear();
    },
  };
}
