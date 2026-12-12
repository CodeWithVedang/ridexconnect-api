import { getConnInfo } from '@hono/node-server/conninfo';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { secureHeaders } from 'hono/secure-headers';
import { env } from './env';
import { ApiError } from './lib/http';
import { sendSignInCode, type SendCode } from './lib/mailer';
import { authRoutes } from './routes/auth';
import { meRoutes, notificationRoutes, reportRoutes, userRoutes } from './routes/account';
import { adminRoutes } from './routes/admin';
import { communityRoutes } from './routes/communities';
import { MAX_IMAGE, mediaRoutes } from './routes/media';
import { rideRoutes } from './routes/rides';

export function createApp({ sendCode = sendSignInCode }: { sendCode?: SendCode } = {}) {
  const app = new Hono();
  const hits = new Map<string, { n: number; reset: number }>();

  app.use(secureHeaders());
  app.use(cors({ origin: env.ALLOWED_ORIGINS, credentials: true }));
  const tooLarge = () => { throw new ApiError(413, 'too_large', 'That upload is too large'); };
  const small = bodyLimit({ maxSize: 32 * 1024, onError: tooLarge });
  const upload = bodyLimit({ maxSize: MAX_IMAGE, onError: tooLarge });
  app.use((c, next) => (c.req.path === '/v1/media' ? upload(c, next) : small(c, next)));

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
    // behind a hosting proxy every request has the proxy's address, so read the forwarded one
    if (process.env.TRUST_PROXY === 'on') ip = c.req.header('x-forwarded-for')?.split(',')[0].trim() || ip;
    const now = Date.now();
    let h = hits.get(ip);
    if (!h || h.reset < now) hits.set(ip, (h = { n: 0, reset: now + 10 * 60_000 }));
    if (++h.n > 50) throw new ApiError(429, 'too_many_requests', 'Too many requests, try again later');
    await next();
  });

  app.get('/health', (c) => c.json({ ok: true }));
  app.route('/v1/auth', authRoutes(sendCode));
  app.route('/v1/me', meRoutes);
  app.route('/v1/rides', rideRoutes);
  app.route('/v1/communities', communityRoutes);
  app.route('/v1/notifications', notificationRoutes);
  app.route('/v1/reports', reportRoutes);
  app.route('/v1/users', userRoutes);
  app.route('/v1/media', mediaRoutes);
  app.route('/v1/admin', adminRoutes);

  app.notFound((c) => c.json({ error: { code: 'not_found', message: 'Not found' } }, 404));
  app.onError((error, c) => {
    if (error instanceof ApiError) return c.json({ error: { code: error.code, message: error.message } }, error.status);
    console.error(error);
    return c.json({ error: { code: 'server_error', message: 'Something went wrong' } }, 500);
  });
  return app;
}
