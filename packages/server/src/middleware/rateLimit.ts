import { Request, Response, NextFunction } from "express";
import { DEFAULTS } from "@playplay/shared";

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const store = new Map<string, RateLimitEntry>();

// Clean up expired entries every 5 minutes
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of store) {
    if (now > entry.resetAt) {
      store.delete(key);
    }
  }
}, 5 * 60_000);

export function getClientIp(req: Request): string {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string") return forwarded.split(",")[0].trim();
  return req.ip || req.socket.remoteAddress || "unknown";
}

interface RateLimitOptions {
  /** Max requests allowed per bucket within the window. */
  max?: number;
  /** Window length in milliseconds. */
  windowMs?: number;
  /**
   * Derive the bucket key from the request. Defaults to the client IP.
   * Returning undefined skips this limiter for the request (e.g. when the
   * key field — like a deviceId — isn't present in the body).
   */
  keyBy?: (req: Request) => string | undefined;
  /**
   * Namespace prepended to the bucket key so independent limiters sharing
   * the same store never collide (e.g. per-IP vs per-device on one route).
   */
  namespace?: string;
  /** Message returned with the 429 response. */
  message?: string;
}

export function rateLimit(options: RateLimitOptions = {}) {
  const {
    max = DEFAULTS.RATE_LIMIT_REGISTER_PER_IP,
    windowMs = DEFAULTS.RATE_LIMIT_WINDOW_MS,
    keyBy = getClientIp,
    namespace = "ip",
    message = "Too many requests. Try again later.",
  } = options;

  return (req: Request, res: Response, next: NextFunction): void => {
    const rawKey = keyBy(req);
    // No key to bucket by — let the request through and rely on other limiters.
    if (!rawKey) {
      next();
      return;
    }

    const key = `${namespace}:${rawKey}`;
    const now = Date.now();

    const entry = store.get(key);
    if (!entry || now > entry.resetAt) {
      store.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }

    if (entry.count >= max) {
      const retryAfterSec = Math.ceil((entry.resetAt - now) / 1000);
      res.set("Retry-After", String(retryAfterSec));
      res.status(429).json({ error: "RATE_LIMITED", message });
      return;
    }

    entry.count++;
    next();
  };
}
