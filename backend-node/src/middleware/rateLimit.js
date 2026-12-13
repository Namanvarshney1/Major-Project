import { config } from '../config.js';

/**
 * Lightweight fixed-window rate limiter middleware for authentication endpoints.
 */
export function createRateLimiter({ windowMs = 60_000, max, keyPrefix = 'auth' } = {}) {
  const buckets = new Map();

  return (req, res, next) => {
    const limit = typeof max === 'function' ? max() : (max ?? config.rateLimitPerMinute);
    if (!Number.isFinite(limit) || limit <= 0) {
      return next();
    }

    const now = Date.now();
    const clientIp = req.ip || req.socket?.remoteAddress || 'unknown';
    const key = `${keyPrefix}:${clientIp}`;

    let entry = buckets.get(key);
    if (!entry || now >= entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
      buckets.set(key, entry);
    }

    entry.count += 1;
    const remaining = Math.max(0, limit - entry.count);
    res.setHeader('X-RateLimit-Limit', String(limit));
    res.setHeader('X-RateLimit-Remaining', String(remaining));

    if (entry.count > limit) {
      const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        detail: 'Too many authentication requests. Please wait and try again.',
      });
    }

    // Periodic cleanup to bound memory growth
    if (buckets.size > 5000) {
      for (const [bKey, bVal] of buckets.entries()) {
        if (now >= bVal.resetAt) buckets.delete(bKey);
      }
    }

    next();
  };
}
