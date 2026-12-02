import { describe, expect, it, vi } from 'vitest';
import { consume } from '../src/limiter';
import type Redis from 'ioredis';

describe('consume result mapping', () => {
  it('maps an allowed atomic Redis result and calculates remaining quota', async () => {
    const evalMock = vi.fn().mockResolvedValue([1, 2, 1700000060000]);
    const redis = { eval: evalMock } as unknown as Redis;
    const result = await consume(redis, 'test:user-1', 3, 60_000, 1700000000000);
    expect(result).toEqual({ allowed: true, limit: 3, remaining: 2, resetAt: 1700000060000, retryAfterSeconds: 60 });
    expect(evalMock).toHaveBeenCalledOnce();
    expect(evalMock.mock.calls[0][0]).toContain('ZREMRANGEBYSCORE');
  });

  it('maps a rejection and computes retry time from the oldest active event', async () => {
    const evalMock = vi.fn().mockResolvedValue([0, 0, 1700000002750]);
    const redis = { eval: evalMock } as unknown as Redis;
    const result = await consume(redis, 'test:user-1', 2, 10_000, 1700000000000);
    expect(result.allowed).toBe(false);
    expect(result.remaining).toBe(0);
    expect(result.retryAfterSeconds).toBe(3);
  });

  it('rejects invalid policy values before calling Redis', async () => {
    const evalMock = vi.fn();
    const redis = { eval: evalMock } as unknown as Redis;
    await expect(consume(redis, 'k', 0, 1000)).rejects.toThrow('limit must be a positive integer');
    await expect(consume(redis, 'k', 1, 0)).rejects.toThrow('windowMs must be positive');
    expect(evalMock).not.toHaveBeenCalled();
  });
});
