import { and, eq, gt, isNull } from 'drizzle-orm';
import type { Context } from 'hono';
import { getCookie } from 'hono/cookie';
import { createMiddleware } from 'hono/factory';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { z } from 'zod';
import { db } from '../db/client';
import { sessions, users } from '../db/schema';
import { hashToken } from './crypto';

export const SESSION_COOKIE = 'rx_session';

export class ApiError extends Error {
  constructor(public status: ContentfulStatusCode, public code: string, message: string) {
    super(message);
  }
}

export async function body<T extends z.ZodTypeAny>(c: Context, schema: T): Promise<z.infer<T>> {
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new ApiError(400, 'invalid_input', `${issue.path.join('.') || 'body'}: ${issue.message}`);
  }
  return parsed.data;
}

export type Auth = { Variables: { userId: string; sessionId: string; email: string; isAdmin: boolean } };

async function authenticate(c: Context<Auth>) {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return false;
  const [row] = await db
    .select({ sessionId: sessions.id, userId: users.id, email: users.email, isAdmin: users.isAdmin })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.sessionTokenHash, hashToken(token)), isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date()), eq(users.status, 'active')));
  if (!row) return false;
  c.set('userId', row.userId);
  c.set('sessionId', row.sessionId);
  c.set('email', row.email);
  c.set('isAdmin', row.isAdmin);
  return true;
}

export const requireUser = createMiddleware<Auth>(async (c, next) => {
  if (!(await authenticate(c))) throw new ApiError(401, 'unauthenticated', 'Please sign in');
  await next();
});

/** Sets the user when there is a valid session, and lets anonymous visitors through. */
export const optionalUser = createMiddleware<Auth>(async (c, next) => {
  await authenticate(c);
  await next();
});

export const requireAdmin = createMiddleware<Auth>(async (c, next) => {
  if (!c.get('isAdmin')) throw new ApiError(403, 'forbidden', 'Administrators only');
  await next();
});

export const uuidParam = (c: Context, name = 'id') => {
  const value = c.req.param(name) ?? '';
  if (!/^[0-9a-f-]{36}$/i.test(value)) throw new ApiError(404, 'not_found', 'Not found');
  return value;
};

export function page(c: Context, size = 20) {
  const n = Math.min(Math.max(parseInt(c.req.query('page') ?? '1', 10) || 1, 1), 500);
  return { limit: size, offset: (n - 1) * size, page: n };
}

export const isDuplicate = (error: unknown) => {
  const e = error as { code?: string; cause?: { code?: string } };
  return (e.cause?.code ?? e.code) === 'ER_DUP_ENTRY';
};
export const likeTerm = (s: string) => `%${s.slice(0, 80).replace(/[\\%_]/g, '\\$&')}%`;
