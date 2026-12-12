import { and, asc, count, eq, gt, inArray, like, or, type SQL } from 'drizzle-orm';
import { Hono } from 'hono';
import { communityInput, usernameInput } from '../contracts';
import { db } from '../db/client';
import { communities, communityMembers, mediaAssets, rides, userProfiles } from '../db/schema';
import { communityRole, userByUsername } from '../lib/access';
import { ApiError, body, isDuplicate, likeTerm, optionalUser, page, requireUser, uuidParam, type Auth } from '../lib/http';
import { notify, track } from '../lib/notify';
import { cards } from './rides';

type Community = typeof communities.$inferSelect;

async function load(id: string) {
  const [club] = await db.select().from(communities).where(eq(communities.id, id));
  if (!club || club.status !== 'active') throw new ApiError(404, 'not_found', 'Community not found');
  return club;
}

async function managed(id: string, userId: string) {
  const club = await load(id);
  const role = await communityRole(id, userId);
  if (role !== 'owner' && role !== 'admin') throw new ApiError(403, 'forbidden', 'Only community admins can do this');
  return { club, role };
}

const adminIds = async (id: string) =>
  (await db.select({ id: communityMembers.userId }).from(communityMembers).where(and(eq(communityMembers.communityId, id), inArray(communityMembers.role, ['owner', 'admin']), eq(communityMembers.status, 'accepted')))).map((m) => m.id);

async function summaries(list: Community[]) {
  if (!list.length) return [];
  const counts = new Map(
    (await db.select({ id: communityMembers.communityId, n: count() }).from(communityMembers).where(and(inArray(communityMembers.communityId, list.map((x) => x.id)), eq(communityMembers.status, 'accepted'))).groupBy(communityMembers.communityId)).map((r) => [r.id, r.n]),
  );
  return list.map((x) => ({ id: x.id, name: x.name, slug: x.slug, description: x.description, homeRegion: x.homeRegion, rideTypes: x.rideTypes ?? [], visibility: x.visibility, coverAssetId: x.coverAssetId, members: counts.get(x.id) ?? 0 }));
}

async function checkCover(assetId: string | null | undefined, userId: string) {
  if (!assetId) return;
  const [a] = await db.select({ owner: mediaAssets.ownerUserId }).from(mediaAssets).where(eq(mediaAssets.id, assetId));
  if (a?.owner !== userId) throw new ApiError(400, 'invalid_input', 'Unknown cover image');
}

const memberRow = (id: string, userId: string) => and(eq(communityMembers.communityId, id), eq(communityMembers.userId, userId));

export const communityRoutes = new Hono<Auth>()
  .get('/', optionalUser, async (c) => {
    const where: (SQL | undefined)[] = [eq(communities.status, 'active'), eq(communities.visibility, 'public')];
    const { search } = c.req.query();
    if (search) where.push(or(like(communities.name, likeTerm(search)), like(communities.homeRegion, likeTerm(search))));
    const p = page(c, 12);
    const found = await db.select().from(communities).where(and(...where)).orderBy(asc(communities.name)).limit(p.limit + 1).offset(p.offset);
    return c.json({ items: await summaries(found.slice(0, p.limit)), page: p.page, more: found.length > p.limit });
  })
  .get('/mine', requireUser, async (c) => {
    const rows = await db.select().from(communityMembers).innerJoin(communities, eq(communities.id, communityMembers.communityId))
      .where(and(eq(communityMembers.userId, c.get('userId')), inArray(communityMembers.status, ['accepted', 'pending', 'invited']), eq(communities.status, 'active')));
    const list = await summaries(rows.map((r) => r.communities));
    return c.json(list.map((s, i) => ({ ...s, role: rows[i].community_members.role, status: rows[i].community_members.status })));
  })
  .post('/', requireUser, async (c) => {
    const userId = c.get('userId');
    const input = await body(c, communityInput);
    await checkCover(input.coverAssetId, userId);
    const id = crypto.randomUUID();
    try {
      await db.transaction(async (tx) => {
        await tx.insert(communities).values({ ...input, id, ownerUserId: userId });
        await tx.insert(communityMembers).values({ communityId: id, userId, role: 'owner', status: 'accepted', joinedAt: new Date() });
      });
    } catch (error) {
      if (isDuplicate(error)) throw new ApiError(409, 'slug_taken', 'That web address is taken');
      throw error;
    }
    await track('community_created', userId, id);
    return c.json({ id }, 201);
  })
  .get('/:id', optionalUser, async (c) => {
    const club = await load(uuidParam(c));
    const userId = c.get('userId');
    const [mine] = userId ? await db.select().from(communityMembers).where(memberRow(club.id, userId)) : [];
    const member = mine?.status === 'accepted';
    const [summary] = await summaries([club]);
    // a private community shows its name and description only, so people can ask to join
    const upcoming = member || club.visibility === 'public'
      ? await db.select().from(rides).where(and(eq(rides.communityId, club.id), eq(rides.status, 'published'), gt(rides.startsAt, new Date()), member ? inArray(rides.visibility, ['public', 'community']) : eq(rides.visibility, 'public'))).orderBy(asc(rides.startsAt)).limit(20)
      : [];
    const members = member
      ? await db.select({ userId: communityMembers.userId, role: communityMembers.role, username: userProfiles.username, displayName: userProfiles.displayName })
          .from(communityMembers).leftJoin(userProfiles, eq(userProfiles.userId, communityMembers.userId))
          .where(and(eq(communityMembers.communityId, club.id), eq(communityMembers.status, 'accepted'))).orderBy(asc(communityMembers.joinedAt))
      : [];
    return c.json({ ...summary, role: member ? mine.role : null, status: mine?.status ?? null, upcoming: await cards(upcoming), memberList: members });
  })
  .patch('/:id', requireUser, async (c) => {
    const { club } = await managed(uuidParam(c), c.get('userId'));
    const input = await body(c, communityInput);
    if (input.coverAssetId !== club.coverAssetId) await checkCover(input.coverAssetId, c.get('userId'));
    try {
      await db.update(communities).set(input).where(eq(communities.id, club.id));
    } catch (error) {
      if (isDuplicate(error)) throw new ApiError(409, 'slug_taken', 'That web address is taken');
      throw error;
    }
    return c.json({ id: club.id });
  })
  .post('/:id/join', requireUser, async (c) => {
    const club = await load(uuidParam(c));
    const userId = c.get('userId');
    const [mine] = await db.select().from(communityMembers).where(memberRow(club.id, userId));
    if (mine && (mine.status === 'accepted' || mine.status === 'pending')) throw new ApiError(409, 'already_member', 'You already joined or asked to join');
    if (mine?.status === 'removed') throw new ApiError(403, 'forbidden', 'You were removed from this community');
    const status: 'accepted' | 'pending' = club.visibility === 'public' || mine?.status === 'invited' ? 'accepted' : 'pending';
    const set = { status, role: 'member' as const, joinedAt: status === 'accepted' ? new Date() : null };
    await db.insert(communityMembers).values({ communityId: club.id, userId, ...set }).onDuplicateKeyUpdate({ set });
    if (status === 'pending') await notify(await adminIds(club.id), 'community_request', 'community', club.id, club.name);
    await track('community_join_requested', userId, club.id);
    return c.json({ status });
  })
  // leave, withdraw a request or decline an invitation
  .delete('/:id/membership', requireUser, async (c) => {
    const id = uuidParam(c);
    const userId = c.get('userId');
    const [mine] = await db.select().from(communityMembers).where(memberRow(id, userId));
    if (!mine || !['accepted', 'pending', 'invited'].includes(mine.status)) throw new ApiError(409, 'not_member', 'You are not in this community');
    if (mine.role === 'owner' && mine.status === 'accepted') throw new ApiError(409, 'owner', 'Make someone else the owner before leaving');
    await db.update(communityMembers).set({ status: 'left', role: 'member' }).where(eq(communityMembers.id, mine.id));
    return c.json({ status: 'left' });
  })
  .get('/:id/requests', requireUser, async (c) => {
    const { club } = await managed(uuidParam(c), c.get('userId'));
    return c.json(await db.select({ userId: communityMembers.userId, username: userProfiles.username, displayName: userProfiles.displayName })
      .from(communityMembers).leftJoin(userProfiles, eq(userProfiles.userId, communityMembers.userId))
      .where(and(eq(communityMembers.communityId, club.id), eq(communityMembers.status, 'pending'))));
  })
  .post('/:id/members/:userId/:action', requireUser, async (c) => {
    const actor = c.get('userId');
    const { club, role } = await managed(uuidParam(c), actor);
    const target = uuidParam(c, 'userId');
    const action = c.req.param('action');
    const [m] = await db.select().from(communityMembers).where(memberRow(club.id, target));
    const wrong = new ApiError(409, 'wrong_state', 'That member cannot be changed this way');
    const ownerOnly = () => { if (role !== 'owner') throw new ApiError(403, 'forbidden', 'Only the owner can do this'); };
    if (!m || target === actor) throw wrong;
    const set = (values: Partial<typeof communityMembers.$inferInsert>) => db.update(communityMembers).set(values).where(eq(communityMembers.id, m.id));

    if (action === 'approve' || action === 'reject') {
      if (m.status !== 'pending') throw wrong;
      await set(action === 'approve' ? { status: 'accepted', joinedAt: new Date() } : { status: 'rejected' });
      await notify([target], action === 'approve' ? 'community_approved' : 'community_rejected', 'community', club.id, club.name);
      if (action === 'approve') await track('community_join_approved', actor, club.id);
    } else if (action === 'remove') {
      if (m.status !== 'accepted' || m.role === 'owner') throw wrong;
      if (m.role === 'admin') ownerOnly();
      await set({ status: 'removed', role: 'member' });
    } else if (action === 'make-admin' || action === 'make-member') {
      ownerOnly();
      if (m.status !== 'accepted') throw wrong;
      await set({ role: action === 'make-admin' ? 'admin' : 'member' });
    } else if (action === 'make-owner') {
      ownerOnly();
      if (m.status !== 'accepted') throw wrong;
      await db.transaction(async (tx) => {
        await tx.update(communityMembers).set({ role: 'admin' }).where(memberRow(club.id, actor));
        await tx.update(communityMembers).set({ role: 'owner' }).where(eq(communityMembers.id, m.id));
        await tx.update(communities).set({ ownerUserId: target }).where(eq(communities.id, club.id));
      });
    } else throw new ApiError(404, 'not_found', 'Not found');
    return c.json({ ok: true });
  })
  .post('/:id/invitations', requireUser, async (c) => {
    const { club } = await managed(uuidParam(c), c.get('userId'));
    const { username } = await body(c, usernameInput);
    const invited = await userByUsername(username);
    const [mine] = await db.select().from(communityMembers).where(memberRow(club.id, invited));
    if (mine && (mine.status === 'accepted' || mine.status === 'invited')) throw new ApiError(409, 'already_member', 'Already a member or invited');
    await db.insert(communityMembers).values({ communityId: club.id, userId: invited, status: 'invited' }).onDuplicateKeyUpdate({ set: { status: 'invited', role: 'member' } });
    await notify([invited], 'community_invitation', 'community', club.id, club.name);
    return c.json({ invited: true });
  });

