import 'dotenv/config';
import path from 'node:path';
import express from 'express';
import Redis from 'ioredis';
import { rateLimit } from './limiter';

const app = express();
const port = Number(process.env.PORT || 3000);
const redis = new Redis(process.env.REDIS_URL || 'redis://localhost:6379', { maxRetriesPerRequest: 2, retryStrategy: (attempt) => Math.min(attempt * 200, 2000) });
redis.on('error', (error) => console.error('[redis]', error.message));
if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1);
app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

const max = Number(process.env.RATE_LIMIT_MAX || 10);
const windowMs = Number(process.env.RATE_LIMIT_WINDOW_MS || 60_000);
const clientLimit = rateLimit(redis, { limit: max, windowMs, keyPrefix: 'ara200:ip' });
app.get('/api/health', async (_req, res) => {
  try { await redis.ping(); res.json({ status: 'ok', service: 'ara-200', redis: 'connected', algorithm: 'sliding-window-log' }); }
  catch { res.status(503).json({ status: 'degraded', service: 'ara-200', redis: 'unavailable' }); }
});
app.get('/api/demo', clientLimit, (req, res) => res.json({ ok: true, message: 'Request accepted', client: req.ip, timestamp: new Date().toISOString() }));
app.get('/api/key-demo', rateLimit(redis, { limit: 5, windowMs: 30_000, keyPrefix: 'ara200:token', keyGenerator: req => req.header('x-api-key') || req.ip }), (_req, res) => res.json({ ok: true, policy: '5 requests / 30 seconds' }));
app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('[request]', error);
  res.status(500).json({ error: 'Internal server error' });
});
const server = app.listen(port, () => console.log(`ARA 200 listening on http://localhost:${port}`));
const shutdown = async () => { server.close(); await redis.quit(); process.exit(0); };
process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
