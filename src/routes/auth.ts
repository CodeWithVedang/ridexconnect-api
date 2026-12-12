import { and, desc, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { deleteCookie, setCookie } from 'hono/cookie';
import { emailInput, verifyInput } from '../contracts';
import { db } from '../db/client';
import { authOtps, sessions, users } from '../db/schema';
import { env } from '../env';
import { hashCode, hashToken, newCode, newToken } from '../lib/crypto';
import { ApiError, body, requireUser, SESSION_COOKIE, type Auth } from '../lib/http';
import type { SendCode } from '../lib/mailer';

const CODE_TTL_MS = 5 * 60_000;
const RESEND_MS = 60_000;
const CODES_PER_HOUR = 5;
const MAX_ATTEMPTS = 5;
const SESSION_MS = 30 * 24 * 60 * 60_000;

export function authRoutes(sendCode: SendCode) {
  const auth = new Hono<Auth>();

  // One flow for new and existing users, so the response never reveals who has an account.
  auth.post('/request-code', async (c) => {
    const { email } = await body(c, emailInput);
    const recent = await db
      .select({ createdAt: authOtps.createdAt })
      .from(authOtps)
      .where(and(eq(authOtps.email, email), gt(authOtps.createdAt, new Date(Date.now() - 3600_000))))
      .orderBy(desc(authOtps.createdAt));
    if (recent.length >= CODES_PER_HOUR || (recent[0] && Date.now() - recent[0].createdAt.getTime() < RESEND_MS)) {
      throw new ApiError(429, 'too_many_requests', 'Please wait a little before asking for another code');
    }
    const code = newCode();
    // a new code replaces any earlier unused one
    await db.update(authOtps).set({ consumedAt: new Date() }).where(and(eq(authOtps.email, email), isNull(authOtps.consumedAt)));
    await db.insert(authOtps).values({ email, otpHash: hashCode(email, code), createdAt: new Date(), expiresAt: new Date(Date.now() + CODE_TTL_MS) });
    await sendCode(email, code);
    return c.json({ sent: true });
  });

  auth.post('/verify', async (c) => {
    const { email, code } = await body(c, verifyInput);
    const invalid = new ApiError(401, 'invalid_code', 'That code is wrong or has expired');
    const [otp] = await db
      .select()
      .from(authOtps)
      .where(and(eq(authOtps.email, email), isNull(authOtps.consumedAt), gt(authOtps.expiresAt, new Date())))
      .orderBy(desc(authOtps.createdAt))
      .limit(1);
    if (!otp) throw invalid;
    // count the attempt before comparing, so parallel guesses cannot exceed the limit
    const [attempt] = await db.update(authOtps).set({ attemptCount: sql`${authOtps.attemptCount} + 1` }).where(and(eq(authOtps.id, otp.id), lt(authOtps.attemptCount, MAX_ATTEMPTS)));
    if (!attempt.affectedRows || otp.otpHash !== hashCode(email, code)) throw invalid;
    const [used] = await db.update(authOtps).set({ consumedAt: new Date() }).where(and(eq(authOtps.id, otp.id), isNull(authOtps.consumedAt)));
    if (!used.affectedRows) throw invalid;

    await db.insert(users).values({ email, emailVerifiedAt: new Date() }).onDuplicateKeyUpdate({ set: { email } });
    const [user] = await db.select().from(users).where(eq(users.email, email));
    if (user.status !== 'active') throw new ApiError(403, 'account_unavailable', 'This account cannot sign in');

    const token = newToken();
    await db.insert(sessions).values({ userId: user.id, sessionTokenHash: hashToken(token), expiresAt: new Date(Date.now() + SESSION_MS) });
    setCookie(c, SESSION_COOKIE, token, { httpOnly: true, secure: env.NODE_ENV === 'production', sameSite: 'Lax', path: '/', maxAge: SESSION_MS / 1000 });
    return c.json({ ok: true });
  });

  auth.post('/logout', requireUser, async (c) => {
    await db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, c.get('sessionId')));
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return c.json({ ok: true });
  });

  return auth;
}
