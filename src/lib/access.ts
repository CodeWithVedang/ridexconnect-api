import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../db/client';
import { communityMembers, rideInvitations, rideMembers, rides, userProfiles } from '../db/schema';
import { ApiError } from './http';

export type Ride = typeof rides.$inferSelect;
export type Viewer = { userId?: string; isAdmin?: boolean };
export const ON_RIDE = ['accepted', 'attended', 'no_show'];

export async function communityRole(communityId: string, userId?: string) {
  if (!userId) return null;
  const [m] = await db.select().from(communityMembers).where(and(eq(communityMembers.communityId, communityId), eq(communityMembers.userId, userId)));
  return m?.status === 'accepted' ? m.role : null;
}

export async function membership(rideId: string, userId?: string) {
  if (!userId) return null;
  const [m] = await db.select().from(rideMembers).where(and(eq(rideMembers.rideId, rideId), eq(rideMembers.userId, userId)));
  return m ?? null;
}

export async function canViewRide(ride: Ride, v: Viewer) {
  if (v.userId === ride.organiserUserId || v.isAdmin) return true;
  if (ride.status === 'draft') return false;
  if (ride.visibility === 'public' || ride.visibility === 'unlisted') return true;
  if (!v.userId) return false;
  const mine = await membership(ride.id, v.userId);
  if (mine?.status === 'removed') return false;
  if (mine && ON_RIDE.includes(mine.status)) return true;
  if (ride.visibility === 'community') return !!ride.communityId && !!(await communityRole(ride.communityId, v.userId));
  const [invite] = await db
    .select({ id: rideInvitations.id })
    .from(rideInvitations)
    .where(and(eq(rideInvitations.rideId, ride.id), eq(rideInvitations.invitedUserId, v.userId), inArray(rideInvitations.status, ['pending', 'accepted'])));
  return !!invite;
}

/** Loads a ride the viewer may see. Hidden rides look exactly like missing ones. */
export async function loadRide(id: string, v: Viewer) {
  const [ride] = await db.select().from(rides).where(eq(rides.id, id));
  if (!ride || !(await canViewRide(ride, v))) throw new ApiError(404, 'not_found', 'Ride not found');
  return ride;
}

export async function organisedRide(id: string, v: Viewer) {
  const ride = await loadRide(id, v);
  if (ride.organiserUserId !== v.userId) throw new ApiError(403, 'forbidden', 'Only the organiser can do this');
  return ride;
}

export async function userByUsername(username: string) {
  const [p] = await db.select({ userId: userProfiles.userId }).from(userProfiles).where(eq(userProfiles.username, username));
  if (!p) throw new ApiError(404, 'not_found', 'No rider with that username');
  return p.userId;
}
