import { and, asc, count, desc, eq, gt, gte, inArray, isNull, like, lt, or, sql, type SQL } from 'drizzle-orm';
import { Hono } from 'hono';
import { announcementInput, locationInput, rideInput, usernameInput, alertInput } from '../contracts';
import { db } from '../db/client';
import { communities, communityMembers, mediaAssets, rideAnnouncements, rideInvitations, rideMembers, rides, userProfiles } from '../db/schema';
import { canViewRide, communityRole, loadRide, membership, ON_RIDE, organisedRide, userByUsername, type Ride, type Viewer } from '../lib/access';
import { route } from '../lib/geo';
import { ApiError, body, likeTerm, optionalUser, page, requireUser, uuidParam, type Auth } from '../lib/http';
import { notify, track } from '../lib/notify';

const viewer = (c: { get: (k: any) => any }): Viewer => ({ userId: c.get('userId'), isAdmin: c.get('isAdmin') });
const riders = (rideId: string) => and(eq(rideMembers.rideId, rideId), eq(rideMembers.role, 'rider'));
const riderIds = async (rideId: string, ...statuses: ('accepted' | 'pending')[]) =>
  (await db.select({ id: rideMembers.userId }).from(rideMembers).where(and(riders(rideId), inArray(rideMembers.status, statuses)))).map((r) => r.id);

/** Card shape: broad location only, safe for anyone allowed to see the ride. */
export async function cards(list: Ride[]) {
  if (!list.length) return [];
  const counted = await db
    .select({ id: rideMembers.rideId, n: count() })
    .from(rideMembers)
    .where(and(inArray(rideMembers.rideId, list.map((r) => r.id)), eq(rideMembers.role, 'rider'), inArray(rideMembers.status, ['accepted', 'attended', 'no_show'])))
    .groupBy(rideMembers.rideId);
  const counts = new Map(counted.map((r) => [r.id, r.n]));
  const names = new Map((await db.select().from(userProfiles).where(inArray(userProfiles.userId, list.map((r) => r.organiserUserId)))).map((p) => [p.userId, p.displayName]));
  const clubIds = list.map((r) => r.communityId).filter((x): x is string => !!x);
  const clubs = new Map(clubIds.length ? (await db.select().from(communities).where(inArray(communities.id, clubIds))).map((x) => [x.id, x.name]) : []);
  return list.map((r) => {
    const n = counts.get(r.id) ?? 0;
    return {
      id: r.id, title: r.title, rideType: r.rideType, status: r.status, visibility: r.visibility, joinPolicy: r.joinPolicy,
      startsAt: r.startsAt, timezone: r.timezone, area: r.area, coverAssetId: r.coverAssetId,
      organiser: names.get(r.organiserUserId) ?? 'Rider', community: r.communityId ? (clubs.get(r.communityId) ?? null) : null,
      participants: n, capacity: r.capacity, full: r.capacity != null && n >= r.capacity,
    };
  });
}

// a ride saved while the routing service was unreachable gets its road route when it is next opened
const routeTried = new Map<string, number>();
async function fillRoute(ride: Ride) {
  const { meetingPointLat: a, meetingPointLng: b, destinationLat: c, destinationLng: d } = ride;
  if (ride.routeGeometry || a == null || b == null || c == null || d == null) return;
  if (Date.now() - (routeTried.get(ride.id) ?? 0) < 60_000) return;
  routeTried.set(ride.id, Date.now());
  const path = await route([b, a], [d, c], ride.rideType);
  if (!path.routeGeometry) return;
  await db.update(rides).set(path).where(eq(rides.id, ride.id));
  Object.assign(ride, path);
}

async function detail(ride: Ride, v: Viewer) {
  const [card] = await cards([ride]);
  const mine = await membership(ride.id, v.userId);
  const organiser = v.userId === ride.organiserUserId;
  const onRide = organiser || (!!mine && ON_RIDE.includes(mine.status));
  const [p] = await db.select({ username: userProfiles.username }).from(userProfiles).where(eq(userProfiles.userId, ride.organiserUserId));
  if (onRide) await fillRoute(ride);
  // exact meeting point and destination are for the organiser and accepted riders only
  const exact = onRide
    ? {
        meetingPointName: ride.meetingPointName, meetingPointLat: ride.meetingPointLat, meetingPointLng: ride.meetingPointLng,
        meetingPointInstructions: ride.meetingPointInstructions, destinationLat: ride.destinationLat, destinationLng: ride.destinationLng,
        routeGeometry: ride.routeGeometry,
      }
    : null;
  return {
    ...card,
    description: ride.description, requirements: ride.requirements, destinationName: ride.destinationName,
    routeDistanceM: ride.routeDistanceM, estimatedDurationS: ride.estimatedDurationS,
    communityId: ride.communityId, organiserUsername: p?.username ?? null, organiserId: ride.organiserUserId,
    locationSharingEnabled: ride.locationSharingEnabled,
    liveAvailable: ride.status === 'in_progress' && onRide,
    isOrganiser: organiser, membership: mine?.status ?? null, exact,
  };
}

async function rideValues(input: ReturnType<typeof rideInput.parse>, userId: string) {
  if (input.startsAt.getTime() < Date.now()) throw new ApiError(400, 'invalid_input', 'The start time must be in the future');
  if (input.communityId) {
    const role = await communityRole(input.communityId, userId);
    if (role !== 'owner' && role !== 'admin') throw new ApiError(403, 'forbidden', 'Only community admins can create rides for it');
  } else if (input.visibility === 'community') throw new ApiError(400, 'invalid_input', 'Choose a community for a community ride');
  if (input.coverAssetId) {
    const [a] = await db.select({ owner: mediaAssets.ownerUserId }).from(mediaAssets).where(eq(mediaAssets.id, input.coverAssetId));
    if (a?.owner !== userId) throw new ApiError(400, 'invalid_input', 'Unknown cover image');
  }
  const { meetingPointLat: a, meetingPointLng: b, destinationLat: c, destinationLng: d } = input;
  const path = a != null && b != null && c != null && d != null ? await route([b, a], [d, c], input.rideType) : { routeGeometry: null, routeDistanceM: null, estimatedDurationS: null };
  return { ...input, ...path, capacity: input.capacity ?? null, communityId: input.communityId ?? null };
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Runs a membership change while holding a lock on the ride, so capacity cannot be exceeded. */
async function withRideLock<T>(rideId: string, fn: (tx: Tx, ride: Ride, accepted: number) => Promise<T>) {
  return db.transaction(async (tx) => {
    const [ride] = await tx.select().from(rides).where(eq(rides.id, rideId)).for('update');
    if (!ride) throw new ApiError(404, 'not_found', 'Ride not found');
    // locking read: sees rows committed by whoever held the lock before us
    const rows = await tx.select({ id: rideMembers.id }).from(rideMembers).where(and(riders(rideId), eq(rideMembers.status, 'accepted'))).for('update');
    return fn(tx, ride, rows.length);
  });
}
const isFull = (ride: Ride, accepted: number) => ride.capacity != null && accepted >= ride.capacity;

// live positions are held in memory only and never stored
const live = new Map<string, Map<string, { lat: number; lng: number; accuracy?: number; at: number }>>();
const LIVE_TTL = 10 * 60_000;

// quick alerts between riders (fuel, wait, emergency): one per rider, also in memory only
const alerts = new Map<string, Map<string, { id: string; kind: string; lat?: number; lng?: number; at: number }>>();
const ALERT_TTL = 10 * 60_000, EMERGENCY_TTL = 60 * 60_000;

export const clearLive = (rideId: string, userId?: string) => {
  for (const map of [live, alerts] as Map<string, Map<string, unknown>>[]) {
    if (userId) map.get(rideId)?.delete(userId);
    else map.delete(rideId);
  }
};

async function rideAlerts(rideId: string, viewerId: string) {
  const sent = alerts.get(rideId) ?? new Map();
  for (const [u, a] of sent) if (Date.now() - a.at > (a.kind === 'emergency' ? EMERGENCY_TTL : ALERT_TTL)) sent.delete(u);
  const ids = [...sent.keys()];
  const names = new Map(ids.length ? (await db.select().from(userProfiles).where(inArray(userProfiles.userId, ids))).map((p) => [p.userId, p.displayName]) : []);
  return ids.map((u) => {
    const { at, ...a } = sent.get(u)!;
    return { ...a, name: names.get(u) ?? 'Rider', ageSeconds: Math.round((Date.now() - at) / 1000), me: u === viewerId };
  });
}

async function riderPositions(rideId: string, viewerId: string) {
  const positions = live.get(rideId) ?? new Map();
  for (const [u, p] of positions) if (Date.now() - p.at > LIVE_TTL) positions.delete(u);
  const ids = [...positions.keys()];
  const names = new Map(ids.length ? (await db.select().from(userProfiles).where(inArray(userProfiles.userId, ids))).map((p) => [p.userId, p.displayName]) : []);
  return ids.map((u) => {
    const p = positions.get(u)!;
    return { userId: u, name: names.get(u) ?? 'Rider', lat: p.lat, lng: p.lng, accuracy: p.accuracy, ageSeconds: Math.round((Date.now() - p.at) / 1000), me: u === viewerId };
  });
}

async function liveRide(rideId: string, v: Viewer) {
  const ride = await loadRide(rideId, v);
  const mine = await membership(ride.id, v.userId);
  if (ride.organiserUserId !== v.userId && mine?.status !== 'accepted') throw new ApiError(403, 'forbidden', 'Only riders on this ride can see locations');
  // positions exist only while the ride is on the road
  if (ride.status !== 'in_progress') throw new ApiError(409, 'not_live', 'This ride is not on the road');
  return ride;
}

export async function cancelRide(ride: Ride) {
  const [result] = await db.update(rides).set({ status: 'cancelled', cancelledAt: new Date() }).where(and(eq(rides.id, ride.id), inArray(rides.status, ['draft', 'published', 'in_progress'])));
  if (!result.affectedRows) return false;
  clearLive(ride.id);
  await notify(await riderIds(ride.id, 'accepted', 'pending'), 'ride_cancelled', 'ride', ride.id, ride.title);
  return true;
}

export const rideRoutes = new Hono<Auth>()
  // ---- discovery (also for visitors) ----
  .get('/', optionalUser, async (c) => {
    const q = c.req.query();
    const userId = c.get('userId');
    const clubIds = userId
      ? (await db.select({ id: communityMembers.communityId }).from(communityMembers).where(and(eq(communityMembers.userId, userId), eq(communityMembers.status, 'accepted')))).map((x) => x.id)
      : [];
    const where: (SQL | undefined)[] = [
      eq(rides.status, 'published'),
      gt(rides.startsAt, new Date()),
      clubIds.length ? or(eq(rides.visibility, 'public'), and(eq(rides.visibility, 'community'), inArray(rides.communityId, clubIds))) : eq(rides.visibility, 'public'),
    ];
    if (q.search) where.push(or(like(rides.title, likeTerm(q.search)), like(rides.description, likeTerm(q.search))));
    if (q.type) where.push(eq(rides.rideType, q.type));
    if (q.area) where.push(like(rides.area, likeTerm(q.area)));
    if (q.community && /^[0-9a-f-]{36}$/i.test(q.community)) where.push(eq(rides.communityId, q.community));
    if (q.from && !isNaN(Date.parse(q.from))) where.push(gte(rides.startsAt, new Date(q.from)));
    if (q.to && !isNaN(Date.parse(q.to))) where.push(lt(rides.startsAt, new Date(Date.parse(q.to) + 86_400_000)));
    if (q.available === '1') where.push(sql`(${rides.capacity} is null or ${rides.capacity} > (select count(*) from ride_members m where m.ride_id = rides.id and m.role = 'rider' and m.status = 'accepted'))`);
    // "near me": compared on the server, exact points are never returned
    const lat = Number(q.lat), lng = Number(q.lng), km = Math.min(Math.max(Number(q.km) || 100, 10), 1000);
    if (q.lat && q.lng && Number.isFinite(lat) && Number.isFinite(lng)) {
      where.push(sql`${rides.meetingPointLat} is not null and 6371 * acos(least(1, cos(radians(${lat})) * cos(radians(round(${rides.meetingPointLat}, 2))) * cos(radians(round(${rides.meetingPointLng}, 2)) - radians(${lng})) + sin(radians(${lat})) * sin(radians(round(${rides.meetingPointLat}, 2))))) <= ${km}`);
    }
    const p = page(c, 12);
    const found = await db.select().from(rides).where(and(...where)).orderBy(asc(rides.startsAt)).limit(p.limit + 1).offset(p.offset);
    const list = found.slice(0, p.limit);
    // map pins are rounded to about 1 km
    const pins = list.flatMap((r) => (r.meetingPointLat != null && r.meetingPointLng != null ? [{ id: r.id, title: r.title, lat: Math.round(r.meetingPointLat * 100) / 100, lng: Math.round(r.meetingPointLng * 100) / 100 }] : []));
    return c.json({ items: await cards(list), pins, page: p.page, more: found.length > p.limit });
  })
  .get('/mine', requireUser, async (c) => {
    const userId = c.get('userId');
    const memberships = await db.select().from(rideMembers).where(eq(rideMembers.userId, userId));
    const ids = memberships.map((m) => m.rideId);
    const list = await db.select().from(rides).where(ids.length ? or(eq(rides.organiserUserId, userId), inArray(rides.id, ids)) : eq(rides.organiserUserId, userId)).orderBy(desc(rides.startsAt)).limit(200);
    const state = new Map(memberships.map((m) => [m.rideId, m.status]));
    const visible: Ride[] = [];
    for (const r of list) {
      if (r.organiserUserId === userId || ([...ON_RIDE, 'pending'].includes(state.get(r.id) ?? '') && (await canViewRide(r, { userId })))) visible.push(r);
    }
    const items = (await cards(visible)).map((card, i) => ({ ...card, mine: visible[i].organiserUserId === userId, membership: state.get(card.id) ?? null }));
    const invited = await db
      .select()
      .from(rideInvitations)
      .innerJoin(rides, eq(rides.id, rideInvitations.rideId))
      .where(and(eq(rideInvitations.invitedUserId, userId), eq(rideInvitations.status, 'pending'), eq(rides.status, 'published'), gt(rides.startsAt, new Date())));
    const pendingRequests = await db
      .select({ id: rides.id, title: rides.title, n: count() })
      .from(rideMembers)
      .innerJoin(rides, eq(rides.id, rideMembers.rideId))
      .where(and(eq(rides.organiserUserId, userId), eq(rideMembers.status, 'pending'), eq(rides.status, 'published')))
      .groupBy(rides.id, rides.title);
    return c.json({ items, invitations: await cards(invited.map((i) => i.rides)), pendingRequests });
  })

  // ---- create and lifecycle ----
  .post('/', requireUser, async (c) => {
    const userId = c.get('userId');
    const values = await rideValues(await body(c, rideInput), userId);
    const id = crypto.randomUUID();
    await db.transaction(async (tx) => {
      await tx.insert(rides).values({ ...values, id, organiserUserId: userId });
      await tx.insert(rideMembers).values({ rideId: id, userId, role: 'organiser', status: 'accepted', joinedAt: new Date() });
    });
    await track('ride_created', userId, id);
    return c.json({ id }, 201);
  })
  .get('/:id', optionalUser, async (c) => c.json(await detail(await loadRide(uuidParam(c), viewer(c)), viewer(c))))
  // the full stored values, for the organiser's edit form
  .get('/:id/edit', requireUser, async (c) => c.json(await organisedRide(uuidParam(c), viewer(c))))
  .patch('/:id', requireUser, async (c) => {
    const userId = c.get('userId');
    const ride = await organisedRide(uuidParam(c), viewer(c));
    if (ride.status !== 'draft' && ride.status !== 'published') throw new ApiError(409, 'locked', 'This ride can no longer be edited');
    const values = await rideValues(await body(c, rideInput), userId);
    await withRideLock(ride.id, async (tx, _locked, accepted) => {
      if (values.capacity != null && values.capacity < accepted) throw new ApiError(409, 'capacity_too_low', `${accepted} riders are already accepted`);
      await tx.update(rides).set(values).where(eq(rides.id, ride.id));
    });
    if (ride.status === 'published') await notify(await riderIds(ride.id, 'accepted'), 'ride_updated', 'ride', ride.id, values.title);
    await track('ride_updated', userId, ride.id);
    return c.json({ id: ride.id });
  })
  .post('/:id/publish', requireUser, async (c) => transition(c, ['draft'], 'published', 'ride_published'))
  .post('/:id/start', requireUser, async (c) => transition(c, ['published'], 'in_progress', 'ride_started'))
  .post('/:id/complete', requireUser, async (c) => transition(c, ['published', 'in_progress'], 'completed', 'ride_completed'))
  .post('/:id/cancel', requireUser, async (c) => {
    const ride = await organisedRide(uuidParam(c), viewer(c));
    if (!(await cancelRide(ride))) throw new ApiError(409, 'wrong_state', 'This ride can no longer be cancelled');
    await track('ride_cancelled', c.get('userId'), ride.id);
    return c.json({ status: 'cancelled' });
  })

  // ---- joining ----
  .post('/:id/join', requireUser, async (c) => {
    const userId = c.get('userId');
    const seen = await loadRide(uuidParam(c), viewer(c));
    const status = await withRideLock(seen.id, async (tx, ride, accepted) => {
      if (ride.organiserUserId === userId) throw new ApiError(409, 'already_member', 'You organise this ride');
      if (ride.status !== 'published' || ride.startsAt <= new Date()) throw new ApiError(409, 'closed', 'This ride is not open for joining');
      const [mine] = await tx.select().from(rideMembers).where(and(eq(rideMembers.rideId, ride.id), eq(rideMembers.userId, userId))).for('update');
      if (mine && (mine.status === 'accepted' || mine.status === 'pending')) throw new ApiError(409, 'already_member', 'You already asked to join');
      if (mine && (mine.status === 'removed' || mine.status === 'rejected')) throw new ApiError(403, 'forbidden', 'The organiser has not allowed you on this ride');
      if (isFull(ride, accepted)) throw new ApiError(409, 'full', 'This ride is full');
      const [invite] = await tx.select().from(rideInvitations).where(and(eq(rideInvitations.rideId, ride.id), eq(rideInvitations.invitedUserId, userId), eq(rideInvitations.status, 'pending')));
      const next: 'accepted' | 'pending' = ride.joinPolicy === 'instant' || invite ? 'accepted' : 'pending';
      const set = { status: next, joinedAt: next === 'accepted' ? new Date() : null, leftAt: null, decidedAt: null, decidedByUserId: null };
      if (mine) await tx.update(rideMembers).set(set).where(eq(rideMembers.id, mine.id));
      else await tx.insert(rideMembers).values({ rideId: ride.id, userId, ...set });
      if (invite) await tx.update(rideInvitations).set({ status: 'accepted' }).where(eq(rideInvitations.id, invite.id));
      return next;
    });
    await notify([seen.organiserUserId], status === 'pending' ? 'join_requested' : 'participant_joined', 'ride', seen.id, seen.title);
    await track('ride_join_requested', userId, seen.id);
    return c.json({ status });
  })
  .delete('/:id/membership', requireUser, async (c) => {
    const userId = c.get('userId');
    const rideId = uuidParam(c);
    const mine = await membership(rideId, userId);
    const [ride] = await db.select().from(rides).where(eq(rides.id, rideId));
    if (!ride || !mine || mine.role === 'organiser' || (mine.status !== 'pending' && mine.status !== 'accepted')) throw new ApiError(409, 'not_member', 'You are not on this ride');
    if (ride.status === 'completed') throw new ApiError(409, 'closed', 'This ride is already completed');
    const status: 'withdrawn' | 'left' = mine.status === 'pending' ? 'withdrawn' : 'left';
    await db.update(rideMembers).set({ status, leftAt: new Date() }).where(eq(rideMembers.id, mine.id));
    clearLive(rideId, userId);
    await track('ride_left', userId, rideId);
    return c.json({ status });
  })
  .get('/:id/participants', requireUser, async (c) => {
    const ride = await loadRide(uuidParam(c), viewer(c));
    const organiser = ride.organiserUserId === c.get('userId');
    const mine = await membership(ride.id, c.get('userId'));
    if (!organiser && !(mine && ON_RIDE.includes(mine.status))) throw new ApiError(403, 'forbidden', 'Only riders on this ride can see participants');
    const rows = await db
      .select({ userId: rideMembers.userId, status: rideMembers.status, role: rideMembers.role, username: userProfiles.username, displayName: userProfiles.displayName })
      .from(rideMembers)
      .leftJoin(userProfiles, eq(userProfiles.userId, rideMembers.userId))
      .where(eq(rideMembers.rideId, ride.id))
      .orderBy(asc(rideMembers.requestedAt));
    return c.json(organiser ? rows : rows.filter((r) => r.status === 'accepted' || r.status === 'attended'));
  })
  .post('/:id/participants/:userId/:decision', requireUser, async (c) => {
    const ride = await organisedRide(uuidParam(c), viewer(c));
    const target = uuidParam(c, 'userId');
    const decisions = { approve: 'accepted', reject: 'rejected', remove: 'removed', attended: 'attended', 'no-show': 'no_show' } as const;
    const decision = c.req.param('decision') as keyof typeof decisions;
    const next = decisions[decision];
    if (!next) throw new ApiError(404, 'not_found', 'Not found');
    const attendance = decision === 'attended' || decision === 'no-show';
    await withRideLock(ride.id, async (tx, locked, accepted) => {
      const [m] = await tx.select().from(rideMembers).where(and(eq(rideMembers.rideId, ride.id), eq(rideMembers.userId, target))).for('update');
      const from = attendance ? ON_RIDE : decision === 'remove' ? ['accepted'] : ['pending'];
      if (!m || m.role === 'organiser' || !from.includes(m.status)) throw new ApiError(409, 'wrong_state', 'That rider cannot be changed this way');
      if (attendance !== (locked.status === 'completed') || locked.status === 'cancelled') throw new ApiError(409, 'wrong_state', 'Not possible at this stage of the ride');
      if (decision === 'approve' && isFull(locked, accepted)) throw new ApiError(409, 'full', 'This ride is full');
      await tx.update(rideMembers).set({ status: next, decidedAt: new Date(), decidedByUserId: c.get('userId'), joinedAt: decision === 'approve' ? new Date() : m.joinedAt }).where(eq(rideMembers.id, m.id));
    });
    if (decision === 'remove') clearLive(ride.id, target);
    const notice = { approve: 'join_approved', reject: 'join_rejected', remove: 'participant_removed' } as Record<string, string>;
    if (notice[decision]) await notify([target], notice[decision], 'ride', ride.id, ride.title);
    if (decision === 'approve') await track('ride_join_approved', c.get('userId'), ride.id);
    if (decision === 'reject') await track('ride_join_rejected', c.get('userId'), ride.id);
    return c.json({ status: next });
  })
  .post('/:id/invitations', requireUser, async (c) => {
    const ride = await organisedRide(uuidParam(c), viewer(c));
    if (ride.status === 'completed' || ride.status === 'cancelled') throw new ApiError(409, 'closed', 'This ride is over');
    const { username } = await body(c, usernameInput);
    const invited = await userByUsername(username);
    if (invited === c.get('userId')) throw new ApiError(409, 'already_member', 'You organise this ride');
    const [old] = await db.select().from(rideInvitations).where(and(eq(rideInvitations.rideId, ride.id), eq(rideInvitations.invitedUserId, invited), eq(rideInvitations.status, 'pending')));
    if (old) throw new ApiError(409, 'already_invited', 'Already invited');
    await db.insert(rideInvitations).values({ rideId: ride.id, invitedByUserId: c.get('userId'), invitedUserId: invited, expiresAt: ride.startsAt });
    // an explicit invitation lifts an earlier rejection or removal
    await db.update(rideMembers).set({ status: 'withdrawn' }).where(and(eq(rideMembers.rideId, ride.id), eq(rideMembers.userId, invited), inArray(rideMembers.status, ['rejected', 'removed'])));
    await notify([invited], 'ride_invitation', 'ride', ride.id, ride.title);
    return c.json({ invited: true });
  })

  // ---- announcements ----
  .get('/:id/announcements', requireUser, async (c) => {
    const ride = await loadRide(uuidParam(c), viewer(c));
    const mine = await membership(ride.id, c.get('userId'));
    if (ride.organiserUserId !== c.get('userId') && !c.get('isAdmin') && !(mine && ON_RIDE.includes(mine.status))) return c.json([]);
    return c.json(await db.select().from(rideAnnouncements).where(and(eq(rideAnnouncements.rideId, ride.id), isNull(rideAnnouncements.deletedAt))).orderBy(desc(rideAnnouncements.createdAt)).limit(50));
  })
  .post('/:id/announcements', requireUser, async (c) => {
    const ride = await organisedRide(uuidParam(c), viewer(c));
    if (ride.status === 'draft' || ride.status === 'cancelled') throw new ApiError(409, 'wrong_state', 'Publish the ride before posting updates');
    const input = await body(c, announcementInput);
    await db.insert(rideAnnouncements).values({ ...input, rideId: ride.id, authorUserId: c.get('userId') });
    await notify(await riderIds(ride.id, 'accepted'), 'announcement_published', 'ride', ride.id, ride.title);
    await track('announcement_published', c.get('userId'), ride.id);
    return c.json({ ok: true }, 201);
  })

  // ---- rider alerts: same access rule as live location ----
  .post('/:id/alerts', requireUser, async (c) => {
    const ride = await liveRide(uuidParam(c), viewer(c));
    const alert = await body(c, alertInput);
    const userId = c.get('userId');
    const sent = alerts.get(ride.id) ?? new Map();
    // an emergency also goes to notifications, once, for riders who do not have ride mode open
    if (alert.kind === 'emergency' && sent.get(userId)?.kind !== 'emergency') {
      const everyone = [ride.organiserUserId, ...(await riderIds(ride.id, 'accepted'))].filter((id) => id !== userId);
      await notify(everyone, 'ride_emergency', 'ride', ride.id, ride.title);
    }
    sent.set(userId, { id: crypto.randomUUID(), ...alert, at: Date.now() });
    alerts.set(ride.id, sent);
    return c.json(await rideAlerts(ride.id, userId), 201);
  })
  .get('/:id/alerts', requireUser, async (c) => {
    const ride = await liveRide(uuidParam(c), viewer(c));
    return c.json(await rideAlerts(ride.id, c.get('userId')));
  })
  .delete('/:id/alerts', requireUser, async (c) => {
    alerts.get(uuidParam(c))?.delete(c.get('userId'));
    return c.json({ ok: true });
  })

  // ---- live location: riders on an active ride only ----
  .put('/:id/live', requireUser, async (c) => {
    const ride = await liveRide(uuidParam(c), viewer(c));
    const point = await body(c, locationInput);
    const positions = live.get(ride.id) ?? new Map();
    if (!positions.has(c.get('userId'))) await track('location_sharing_started', c.get('userId'), ride.id);
    positions.set(c.get('userId'), { ...point, at: Date.now() });
    live.set(ride.id, positions);
    // one request both reports this rider and returns everyone, so maps update together
    return c.json(await riderPositions(ride.id, c.get('userId')));
  })
  .delete('/:id/live', requireUser, async (c) => {
    const rideId = uuidParam(c);
    if (live.get(rideId)?.delete(c.get('userId'))) await track('location_sharing_stopped', c.get('userId'), rideId);
    return c.json({ ok: true });
  })
  .get('/:id/live', requireUser, async (c) => {
    const ride = await liveRide(uuidParam(c), viewer(c));
    return c.json(await riderPositions(ride.id, c.get('userId')));
  });

async function transition(c: any, from: Ride['status'][], to: 'published' | 'in_progress' | 'completed', event: string) {
  const ride = await organisedRide(uuidParam(c), viewer(c));
  const now = new Date();
  if (!from.includes(ride.status)) throw new ApiError(409, 'wrong_state', `A ${ride.status.replace('_', ' ')} ride cannot do that`);
  if (to === 'published' && ride.startsAt <= now) throw new ApiError(409, 'wrong_state', 'Set a future start time before publishing');
  if (to === 'completed' && ride.status === 'published' && ride.startsAt > now) throw new ApiError(409, 'wrong_state', 'The ride has not started yet');
  const extra = to === 'published' ? { publishedAt: now } : to === 'completed' ? { completedAt: now } : {};
  const [result] = await db.update(rides).set({ status: to, ...extra }).where(and(eq(rides.id, ride.id), eq(rides.status, ride.status)));
  if (!result.affectedRows) throw new ApiError(409, 'wrong_state', 'The ride changed, please reload');
  if (to === 'completed') clearLive(ride.id);
  await track(event, c.get('userId'), ride.id);
  return c.json({ status: to });
}
