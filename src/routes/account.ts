import { and, count, desc, eq, gt, inArray, isNull, ne } from 'drizzle-orm';
import { Hono } from 'hono';
import { deleteCookie } from 'hono/cookie';
import { z } from 'zod';
import { profileInput, reportInput } from '../contracts';
import { db } from '../db/client';
import { communities, communityMembers, mediaAssets, notifications, reports, rideAnnouncements, rideMembers, rides, sessions, userProfiles, users } from '../db/schema';
import { cloudinaryOn, deleteImage } from '../lib/cloudinary';
import { canViewRide, communityRole, loadRide } from '../lib/access';
import { ApiError, body, isDuplicate, optionalUser, page, requireUser, SESSION_COOKIE, uuidParam, type Auth } from '../lib/http';
import { track } from '../lib/notify';
import { cancelRide, cards } from './rides';

async function me(userId: string, email: string, isAdmin: boolean) {
  const [p] = await db.select().from(userProfiles).where(eq(userProfiles.userId, userId));
  const [u] = await db.select({ muted: users.mutedNotifications }).from(users).where(eq(users.id, userId));
  const [unread] = await db.select({ n: count() }).from(notifications).where(and(eq(notifications.recipientUserId, userId), isNull(notifications.readAt)));
  const profile = p
    ? { displayName: p.displayName, username: p.username, homeCity: p.homeCity, homeRegion: p.homeRegion ?? '', preferredRideTypes: p.preferredRideTypes, bio: p.bio ?? '', avatarAssetId: p.avatarAssetId, profileVisibility: p.profileVisibility, showHistory: p.showHistory }
    : null;
  return { id: userId, email, isAdmin, profile, unread: unread.n, muted: u?.muted ?? [] };
}
const current = (c: { get: (k: any) => any }) => me(c.get('userId'), c.get('email'), c.get('isAdmin'));

export const meRoutes = new Hono<Auth>()
  .use(requireUser)
  .get('/', async (c) => c.json(await current(c)))
  // creates the profile during onboarding, updates it afterwards
  .put('/profile', async (c) => {
    const input = await body(c, profileInput);
    const userId = c.get('userId');
    const values = { ...input, homeRegion: input.homeRegion || null, bio: input.bio || null };
    try {
      const [mine] = await db.select({ id: userProfiles.userId }).from(userProfiles).where(eq(userProfiles.userId, userId));
      if (mine) await db.update(userProfiles).set(values).where(eq(userProfiles.userId, userId));
      else await db.insert(userProfiles).values({ userId, ...values });
      await track(mine ? 'profile_updated' : 'onboarding_completed', userId);
    } catch (error) {
      if (isDuplicate(error)) throw new ApiError(409, 'username_taken', 'That username is taken');
      throw error;
    }
    return c.json(await current(c));
  })
  .put('/avatar', async (c) => {
    const { assetId } = await body(c, z.object({ assetId: z.string().uuid().nullable() }));
    if (assetId) {
      const [a] = await db.select({ owner: mediaAssets.ownerUserId }).from(mediaAssets).where(eq(mediaAssets.id, assetId));
      if (a?.owner !== c.get('userId')) throw new ApiError(400, 'invalid_input', 'Unknown image');
    }
    await db.update(userProfiles).set({ avatarAssetId: assetId }).where(eq(userProfiles.userId, c.get('userId')));
    return c.json(await current(c));
  })
  .put('/privacy', async (c) => {
    const input = await body(c, z.object({ profileVisibility: z.enum(['public', 'private']), showHistory: z.boolean() }));
    await db.update(userProfiles).set(input).where(eq(userProfiles.userId, c.get('userId')));
    return c.json(await current(c));
  })
  .put('/notification-preferences', async (c) => {
    const { muted } = await body(c, z.object({ muted: z.array(z.enum(['rides', 'announcements', 'communities'])) }));
    await db.update(users).set({ mutedNotifications: muted }).where(eq(users.id, c.get('userId')));
    return c.json(await current(c));
  })
  .get('/sessions', async (c) => {
    const rows = await db.select({ id: sessions.id, createdAt: sessions.createdAt }).from(sessions)
      .where(and(eq(sessions.userId, c.get('userId')), isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date()))).orderBy(desc(sessions.createdAt));
    return c.json(rows.map((s) => ({ ...s, current: s.id === c.get('sessionId') })));
  })
  .post('/sessions/revoke-others', async (c) => {
    await db.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.userId, c.get('userId')), ne(sessions.id, c.get('sessionId')), isNull(sessions.revokedAt)));
    return c.json({ ok: true });
  })
  .delete('/', async (c) => {
    const userId = c.get('userId');
    const owned = await db.select({ id: communities.id }).from(communities).where(and(eq(communities.ownerUserId, userId), eq(communities.status, 'active')));
    for (const club of owned) {
      const [others] = await db.select({ n: count() }).from(communityMembers).where(and(eq(communityMembers.communityId, club.id), ne(communityMembers.userId, userId), eq(communityMembers.status, 'accepted')));
      if (others.n) throw new ApiError(409, 'owns_community', 'First make someone else the owner of your communities');
    }
    for (const club of owned) await db.update(communities).set({ status: 'deleted' }).where(eq(communities.id, club.id));
    const upcoming = await db.select().from(rides).where(and(eq(rides.organiserUserId, userId), inArray(rides.status, ['draft', 'published', 'in_progress'])));
    for (const ride of upcoming) await cancelRide(ride);
    // remove hosted photos first: if that fails, the account stays and the rider can try again
    if (cloudinaryOn()) {
      const photos = await db.select({ id: mediaAssets.id, data: mediaAssets.data }).from(mediaAssets).where(and(eq(mediaAssets.ownerUserId, userId), isNull(mediaAssets.deletedAt)));
      for (const photo of photos) if (!photo.data.length) await deleteImage(photo.id);
    }
    await db.transaction(async (tx) => {
      await tx.delete(userProfiles).where(eq(userProfiles.userId, userId));
      await tx.update(mediaAssets).set({ deletedAt: new Date(), data: Buffer.alloc(0) }).where(eq(mediaAssets.ownerUserId, userId));
      await tx.update(rideMembers).set({ status: 'left', leftAt: new Date() }).where(and(eq(rideMembers.userId, userId), inArray(rideMembers.status, ['pending', 'accepted']), eq(rideMembers.role, 'rider')));
      await tx.update(communityMembers).set({ status: 'left', role: 'member' }).where(eq(communityMembers.userId, userId));
      await tx.delete(notifications).where(eq(notifications.recipientUserId, userId));
      await tx.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.userId, userId));
      // the row stays so that ride counts and reports remain consistent; the email is removed
      await tx.update(users).set({ email: `deleted-${userId}@invalid`, status: 'deleted', isAdmin: false }).where(eq(users.id, userId));
    });
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return c.json({ ok: true });
  });

export const userRoutes = new Hono<Auth>().get('/:username', optionalUser, async (c) => {
  const [p] = await db.select().from(userProfiles).where(eq(userProfiles.username, c.req.param('username').toLowerCase()));
  const viewerId = c.get('userId');
  const self = p && p.userId === viewerId;
  if (!p || (!self && p.profileVisibility !== 'public')) throw new ApiError(404, 'not_found', 'This profile is private or does not exist');
  let history: Awaited<ReturnType<typeof cards>> = [];
  if (p.showHistory) {
    const rows = await db.select().from(rideMembers).innerJoin(rides, eq(rides.id, rideMembers.rideId))
      .where(and(eq(rideMembers.userId, p.userId), inArray(rideMembers.status, ['accepted', 'attended']), eq(rides.status, 'completed'))).orderBy(desc(rides.startsAt)).limit(20);
    const visible = [];
    // only rides this viewer could open anyway
    for (const r of rows) if (r.rides.visibility === 'public' && (await canViewRide(r.rides, { userId: viewerId }))) visible.push(r.rides);
    history = await cards(visible);
  }
  return c.json({ id: p.userId, username: p.username, displayName: p.displayName, homeCity: p.homeCity, bio: p.bio, preferredRideTypes: p.preferredRideTypes, avatarAssetId: p.avatarAssetId, history });
});

export const notificationRoutes = new Hono<Auth>()
  .use(requireUser)
  .get('/', async (c) => {
    const p = page(c, 30);
    const rows = await db.select().from(notifications).where(eq(notifications.recipientUserId, c.get('userId'))).orderBy(desc(notifications.createdAt)).limit(p.limit + 1).offset(p.offset);
    return c.json({ items: rows.slice(0, p.limit), more: rows.length > p.limit });
  })
  .post('/read-all', async (c) => {
    await db.update(notifications).set({ readAt: new Date() }).where(and(eq(notifications.recipientUserId, c.get('userId')), isNull(notifications.readAt)));
    return c.json({ ok: true });
  })
  .post('/:id/read', async (c) => {
    await db.update(notifications).set({ readAt: new Date() }).where(and(eq(notifications.id, uuidParam(c)), eq(notifications.recipientUserId, c.get('userId'))));
    return c.json({ ok: true });
  });

export const reportRoutes = new Hono<Auth>()
  .use(requireUser)
  .post('/', async (c) => {
    const input = await body(c, reportInput);
    const userId = c.get('userId');
    const missing = new ApiError(404, 'not_found', 'There is nothing to report at that address');
    // you can only report things you are able to see
    if (input.targetType === 'ride') await loadRide(input.targetId, { userId });
    else if (input.targetType === 'user') {
      const [u] = await db.select({ id: users.id }).from(users).where(eq(users.id, input.targetId));
      if (!u || u.id === userId) throw missing;
    } else if (input.targetType === 'community') {
      const [club] = await db.select().from(communities).where(eq(communities.id, input.targetId));
      if (!club || (club.visibility === 'private' && !(await communityRole(club.id, userId)))) throw missing;
    } else {
      const [a] = await db.select().from(rideAnnouncements).where(eq(rideAnnouncements.id, input.targetId));
      if (!a) throw missing;
      await loadRide(a.rideId, { userId });
    }
    const [recent] = await db.select({ n: count() }).from(reports).where(and(eq(reports.reporterUserId, userId), gt(reports.createdAt, new Date(Date.now() - 3600_000))));
    if (recent.n >= 10) throw new ApiError(429, 'too_many_requests', 'You have sent many reports. Please try again later.');
    await db.insert(reports).values({ ...input, reporterUserId: userId });
    await track('report_submitted', userId, input.targetId);
    return c.json({ ok: true }, 201);
  })
  .get('/mine', async (c) =>
    c.json(await db.select({ id: reports.id, targetType: reports.targetType, category: reports.category, status: reports.status, createdAt: reports.createdAt, resolutionNote: reports.resolutionNote })
      .from(reports).where(eq(reports.reporterUserId, c.get('userId'))).orderBy(desc(reports.createdAt)).limit(100)));
