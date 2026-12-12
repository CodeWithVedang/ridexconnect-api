import { and, count, desc, eq, gte, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { db } from '../db/client';
import { auditLogs, communities, events, reports, rideAnnouncements, rides, sessions, userProfiles, users } from '../db/schema';
import { ApiError, body, requireAdmin, requireUser, uuidParam, type Auth } from '../lib/http';
import { track } from '../lib/notify';
import { cancelRide } from './rides';

const audit = (actorUserId: string, action: string, resourceType: string, resourceId: string, metadata?: object) =>
  db.insert(auditLogs).values({ actorUserId, action, resourceType, resourceId, metadata });

export const adminRoutes = new Hono<Auth>()
  .use(requireUser, requireAdmin)
  .get('/reports', async (c) => {
    const status = c.req.query('status') === 'closed' ? null : 'open';
    const rows = await db.select().from(reports).orderBy(desc(reports.createdAt)).limit(200);
    const list = rows.filter((r) => (status ? r.status === 'open' || r.status === 'reviewing' : r.status === 'resolved' || r.status === 'dismissed'));
    const out = [];
    for (const r of list) {
      let label = '';
      if (r.targetType === 'ride') label = (await db.select({ t: rides.title }).from(rides).where(eq(rides.id, r.targetId)))[0]?.t ?? '';
      if (r.targetType === 'community') label = (await db.select({ t: communities.name }).from(communities).where(eq(communities.id, r.targetId)))[0]?.t ?? '';
      if (r.targetType === 'user') label = (await db.select({ t: userProfiles.username }).from(userProfiles).where(eq(userProfiles.userId, r.targetId)))[0]?.t ?? '';
      if (r.targetType === 'announcement') label = (await db.select({ t: rideAnnouncements.body }).from(rideAnnouncements).where(eq(rideAnnouncements.id, r.targetId)))[0]?.t ?? '';
      out.push({ ...r, targetLabel: label.slice(0, 200) });
    }
    return c.json(out);
  })
  .patch('/reports/:id', async (c) => {
    const id = uuidParam(c);
    const input = await body(c, z.object({ status: z.enum(['reviewing', 'resolved', 'dismissed']), resolutionNote: z.string().trim().max(1000).optional() }));
    const done = input.status !== 'reviewing';
    const [result] = await db.update(reports).set({ ...input, assignedAdminUserId: c.get('userId'), resolvedAt: done ? new Date() : null }).where(eq(reports.id, id));
    if (!result.affectedRows) throw new ApiError(404, 'not_found', 'Report not found');
    await audit(c.get('userId'), `report_${input.status}`, 'report', id);
    if (done) await track('report_resolved', c.get('userId'), id);
    return c.json({ ok: true });
  })
  // act on the thing that was reported
  .post('/reports/:id/act', async (c) => {
    const id = uuidParam(c);
    const [report] = await db.select().from(reports).where(eq(reports.id, id));
    if (!report) throw new ApiError(404, 'not_found', 'Report not found');
    const target = report.targetId;
    if (report.targetType === 'user') {
      if (target === c.get('userId')) throw new ApiError(409, 'wrong_state', 'You cannot restrict yourself');
      await db.update(users).set({ status: 'restricted' }).where(and(eq(users.id, target), eq(users.status, 'active')));
      await db.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.userId, target), isNull(sessions.revokedAt)));
    } else if (report.targetType === 'ride') {
      const [ride] = await db.select().from(rides).where(eq(rides.id, target));
      if (ride) {
        await cancelRide(ride);
        await db.update(rides).set({ visibility: 'private' }).where(eq(rides.id, target));
      }
    } else if (report.targetType === 'community') {
      await db.update(communities).set({ status: 'restricted' }).where(eq(communities.id, target));
    } else {
      await db.update(rideAnnouncements).set({ deletedAt: new Date() }).where(eq(rideAnnouncements.id, target));
    }
    await audit(c.get('userId'), 'moderation_action', report.targetType, target, { reportId: id });
    return c.json({ ok: true });
  })
  .post('/users/:id/restore', async (c) => {
    const id = uuidParam(c);
    await db.update(users).set({ status: 'active' }).where(and(eq(users.id, id), eq(users.status, 'restricted')));
    await audit(c.get('userId'), 'user_restored', 'user', id);
    return c.json({ ok: true });
  })
  .get('/audit', async (c) => c.json(await db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(100)))
  .get('/stats', async (c) => {
    const since = new Date(Date.now() - 30 * 86_400_000);
    return c.json(await db.select({ name: events.name, n: count() }).from(events).where(gte(events.occurredAt, since)).groupBy(events.name).orderBy(events.name));
  });
