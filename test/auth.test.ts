import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { db, pool } from '../src/db/client';
import { authOtps, sessions, userProfiles, users } from '../src/db/schema';

const codes = new Map<string, string>();
let app = createApp({ sendCode: async (e, c) => void codes.set(e, c) });

const call = (path: string, { method = 'POST', body, cookie, origin = 'http://localhost:5173' }: { method?: string; body?: unknown; cookie?: string; origin?: string } = {}) =>
  app.request(path, { method, headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });

async function signIn(email: string) {
  await call('/v1/auth/request-code', { body: { email } });
  const res = await call('/v1/auth/verify', { body: { email, code: codes.get(email) } });
  return res.headers.get('set-cookie')!.split(';')[0];
}
const profile = { displayName: 'Asha', username: 'asha_r', homeCity: 'Ratnagiri', preferredRideTypes: ['motorcycle'] };
const wrong = (code: string) => (code === '000000' ? '000001' : '000000');

beforeEach(async () => {
  // only ever wipe the test database
  if (!process.env.DATABASE_URL!.endsWith('_test')) throw new Error('refusing to wipe a non-test database');
  for (const t of [sessions, authOtps, userProfiles, users]) await db.delete(t);
  codes.clear();
  app = createApp({ sendCode: async (e, c) => void codes.set(e, c) });
});
afterAll(() => pool.end());

describe('sign in', () => {
  it('signs in with the emailed code and keeps the code out of the database', async () => {
    const cookie = await signIn('a@example.com');
    const me = await call('/v1/me', { method: 'GET', cookie });
    expect(await me.json()).toMatchObject({ email: 'a@example.com', profile: null });
    const [otp] = await db.select().from(authOtps);
    expect(otp.otpHash).not.toContain(codes.get('a@example.com'));
  });

  it('rejects a wrong code, a reused code and an expired code', async () => {
    const email = 'a@example.com';
    await call('/v1/auth/request-code', { body: { email } });
    const code = codes.get(email)!;
    expect((await call('/v1/auth/verify', { body: { email, code: wrong(code) } })).status).toBe(401);
    expect((await call('/v1/auth/verify', { body: { email, code } })).status).toBe(200);
    expect((await call('/v1/auth/verify', { body: { email, code } })).status).toBe(401);

    await db.update(authOtps).set({ createdAt: new Date(Date.now() - 120_000) });
    await call('/v1/auth/request-code', { body: { email } });
    await db.update(authOtps).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(authOtps.email, email));
    expect((await call('/v1/auth/verify', { body: { email, code: codes.get(email) } })).status).toBe(401);
  });

  it('locks a code after five wrong tries', async () => {
    const email = 'a@example.com';
    await call('/v1/auth/request-code', { body: { email } });
    const code = codes.get(email)!;
    for (let i = 0; i < 5; i++) await call('/v1/auth/verify', { body: { email, code: wrong(code) } });
    expect((await call('/v1/auth/verify', { body: { email, code } })).status).toBe(401);
  });

  it('limits how often a code can be requested', async () => {
    await call('/v1/auth/request-code', { body: { email: 'a@example.com' } });
    expect((await call('/v1/auth/request-code', { body: { email: 'a@example.com' } })).status).toBe(429);
  });

  it('refuses requests from another origin', async () => {
    const res = await call('/v1/auth/request-code', { body: { email: 'a@example.com' }, origin: 'https://evil.example' });
    expect(res.status).toBe(403);
  });

  it('logout revokes the session', async () => {
    const cookie = await signIn('a@example.com');
    await call('/v1/auth/logout', { cookie });
    expect((await call('/v1/me', { method: 'GET', cookie })).status).toBe(401);
  });
});

describe('profile', () => {
  it('needs a session', async () => {
    expect((await call('/v1/me/profile', { method: 'PUT', body: profile })).status).toBe(401);
  });

  it('saves, validates and keeps usernames unique', async () => {
    const a = await signIn('a@example.com');
    const b = await signIn('b@example.com');
    const saved = await call('/v1/me/profile', { method: 'PUT', body: profile, cookie: a });
    expect(await saved.json()).toMatchObject({ profile: { username: 'asha_r' } });
    expect((await call('/v1/me/profile', { method: 'PUT', body: { ...profile, username: 'no spaces' }, cookie: a })).status).toBe(400);
    expect((await call('/v1/me/profile', { method: 'PUT', body: { ...profile, username: 'ASHA_R' }, cookie: b })).status).toBe(409);
  });
});
