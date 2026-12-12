import { getConnInfo } from '@hono/node-server/conninfo';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { secureHeaders } from 'hono/secure-headers';
import { env } from './env';
import { ApiError } from './lib/http';
import { consoleMailer, type SendCode } from './lib/mailer';
import { authRoutes } from './routes/auth';
import { meRoutes } from './routes/me';

export function createApp({ sendCode = consoleMailer }: { sendCode?: SendCode } = {}) {
  const app = new Hono();
  const hits = new Map<string, { n: number; reset: number }>();

  app.use(secureHeaders());
  app.use(cors({ origin: env.ALLOWED_ORIGINS, credentials: true }));
  app.use(bodyLimit({ maxSize: 32 * 1024 }));

  // CSRF: a state changing request must come from an allowed web origin
  app.use(async (c, next) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method) && !env.ALLOWED_ORIGINS.includes(c.req.header('origin') ?? '')) {
      throw new ApiError(403, 'bad_origin', 'Request not allowed');
    }
    await next();
  });

  // Per-address limit on sign-in routes. In memory, so it is per server instance.
  app.use('/v1/auth/*', async (c, next) => {
    let ip = 'local';
    try { ip = getConnInfo(c).remote.address ?? ip; } catch { /* no socket in tests */ }
    const now = Date.now();
    let h = hits.get(ip);
    if (!h || h.reset < now) hits.set(ip, (h = { n: 0, reset: now + 10 * 60_000 }));
    if (++h.n > 50) throw new ApiError(429, 'too_many_requests', 'Too many requests, try again later');
    await next();
  });

  app.get('/health', (c) => c.json({ ok: true }));
  app.route('/v1/auth', authRoutes(sendCode));
  app.route('/v1/me', meRoutes);

  app.notFound((c) => c.json({ error: { code: 'not_found', message: 'Not found' } }, 404));
  app.onError((error, c) => {
    if (error instanceof ApiError) return c.json({ error: { code: error.code, message: error.message } }, error.status);
    console.error(error);
    return c.json({ error: { code: 'server_error', message: 'Something went wrong' } }, 500);
  });
  return app;
}
