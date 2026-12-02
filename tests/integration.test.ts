import { describe, expect, it } from 'vitest';
import Redis from 'ioredis';
import { consume } from '../src/limiter';

const enabled = Boolean(process.env.REDIS_URL);
describe.skipIf(!enabled)('Redis sliding-window integration', () => {
  const redis = new Redis(process.env.REDIS_URL || 'redis://localhost:6379');
  const prefix = `ara200:test:${Date.now()}`;
  it('enforces the exact quota under concurrent requests across a shared key', async () => {
    const results = await Promise.all(Array.from({ length: 80 }, () => consume(redis, `${prefix}:burst`, 12, 10_000)));
    expect(results.filter(result => result.allowed)).toHaveLength(12);
    expect(results.filter(result => !result.allowed)).toHaveLength(68);
    expect(results.filter(result => result.remaining === 0)).toHaveLength(68);
  });
  it('keeps quotas isolated by key', async () => {
    const [a, b] = await Promise.all([consume(redis, `${prefix}:a`, 1, 10_000), consume(redis, `${prefix}:b`, 1, 10_000)]);
    expect(a.allowed).toBe(true);
    expect(b.allowed).toBe(true);
  });
  it('expires old events and allows traffic after the window', async () => {
    const key = `${prefix}:expiry`;
    const first = await consume(redis, key, 1, 120);
    expect(first.allowed).toBe(true);
    await new Promise(resolve => setTimeout(resolve, 180));
    expect((await consume(redis, key, 1, 120)).allowed).toBe(true);
  });
  it('cleans up its test keys', async () => {
    const keys = await redis.keys(`${prefix}:*`);
    if (keys.length) await redis.del(...keys);
  });
  it('closes the Redis client', async () => { await redis.quit(); });
});
