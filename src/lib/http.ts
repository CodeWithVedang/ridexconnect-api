import { and, eq, gt, isNull } from 'drizzle-orm';
import { getCookie } from 'hono/cookie';
import { createMiddleware } from 'hono/factory';
import type { Context } from 'hono';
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

export type Auth = { Variables: { userId: string; sessionId: string; email: string } };

export const requireUser = createMiddleware<Auth>(async (c, next) => {
  const token = getCookie(c, SESSION_COOKIE);
  const [row] = token
    ? await db
        .select({ sessionId: sessions.id, userId: users.id, email: users.email })
        .from(sessions)
        .innerJoin(users, eq(users.id, sessions.userId))
        .where(and(eq(sessions.sessionTokenHash, hashToken(token)), isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date()), eq(users.status, 'active')))
    : [];
  if (!row) throw new ApiError(401, 'unauthenticated', 'Please sign in');
  c.set('userId', row.userId);
  c.set('sessionId', row.sessionId);
  c.set('email', row.email);
  await next();
});
