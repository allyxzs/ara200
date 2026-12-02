import { randomUUID } from 'node:crypto';
import type { Request, Response, NextFunction, RequestHandler } from 'express';
import type Redis from 'ioredis';

export interface RateLimitOptions {
  /** Maximum accepted requests in the rolling window. */
  limit: number;
  /** Rolling window duration in milliseconds. */
  windowMs: number;
  /** Namespace prevents key collisions between policies. */
  keyPrefix?: string;
  /** Choose the identity used to create a Redis key. */
  keyGenerator?: (req: Request) => string;
  /** Optional per-request policy override. */
  skip?: (req: Request) => boolean;
  /** Called when the request is rejected. */
  handler?: (req: Request, res: Response, retryAfterSeconds: number) => void;
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
  retryAfterSeconds: number;
}

// One Redis Lua execution makes pruning, counting, and insertion atomic across instances.
const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local max = tonumber(ARGV[3])
local member = ARGV[4]
local cutoff = now - window
redis.call('ZREMRANGEBYSCORE', key, '-inf', cutoff)
local count = redis.call('ZCARD', key)
local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
local allowed = 0
if count < max then
  redis.call('ZADD', key, now, member)
  count = count + 1
  allowed = 1
end
redis.call('PEXPIRE', key, window + 1000)
local resetAt = now + window
if allowed == 0 and #oldest == 2 then
  resetAt = tonumber(oldest[2]) + window
end
return {allowed, math.max(0, max - count), resetAt}
`;

export async function consume(redis: Redis, key: string, limit: number, windowMs: number, now = Date.now()): Promise<RateLimitResult> {
  if (!Number.isInteger(limit) || limit < 1) throw new Error('limit must be a positive integer');
  if (!Number.isFinite(windowMs) || windowMs < 1) throw new Error('windowMs must be positive');
  const response = await redis.eval(SLIDING_WINDOW_LUA, 1, key, now, windowMs, limit, `${now}:${randomUUID()}`) as [number, number, number];
  const resetAt = Number(response[2]);
  return { allowed: Number(response[0]) === 1, limit, remaining: Number(response[1]), resetAt, retryAfterSeconds: Math.max(1, Math.ceil((resetAt - now) / 1000)) };
}

export function rateLimit(redis: Redis, options: RateLimitOptions): RequestHandler {
  const { limit, windowMs, keyPrefix = 'ara200', keyGenerator = (req) => req.ip || req.socket.remoteAddress || 'unknown', skip = () => false } = options;
  if (!Number.isInteger(limit) || limit < 1 || !Number.isFinite(windowMs) || windowMs < 1) throw new Error('Invalid rate limit configuration');
  return async (req: Request, res: Response, next: NextFunction) => {
    if (skip(req)) return next();
    try {
      const identity = keyGenerator(req).trim();
      if (!identity) return res.status(400).json({ error: 'Rate limit identity is empty' });
      const result = await consume(redis, `${keyPrefix}:${identity}`, limit, windowMs);
      const resetEpochSeconds = Math.ceil(result.resetAt / 1000);
      res.setHeader('X-RateLimit-Limit', String(result.limit));
      res.setHeader('X-RateLimit-Remaining', String(result.remaining));
      res.setHeader('X-RateLimit-Reset', String(resetEpochSeconds));
      res.setHeader('RateLimit-Limit', String(result.limit));
      res.setHeader('RateLimit-Remaining', String(result.remaining));
      res.setHeader('RateLimit-Reset', String(Math.max(0, Math.ceil((result.resetAt - Date.now()) / 1000))));
      res.setHeader('RateLimit-Policy', `${limit};w=${Math.ceil(windowMs / 1000)}`);
      if (!result.allowed) {
        res.setHeader('Retry-After', String(result.retryAfterSeconds));
        if (options.handler) return options.handler(req, res, result.retryAfterSeconds);
        return res.status(429).json({ error: 'Too many requests', message: 'Request limit exceeded. Try again later.', retryAfter: result.retryAfterSeconds });
      }
      return next();
    } catch (error) { return next(error); }
  };
}
