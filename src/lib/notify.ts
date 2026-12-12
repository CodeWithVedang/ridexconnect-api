import { inArray } from 'drizzle-orm';
import { db } from '../db/client';
import { events, notifications, users } from '../db/schema';

const groups = { rides: ['join_', 'participant_', 'ride_'], announcements: ['announcement'], communities: ['community_'] };

export async function notify(recipients: string[], type: string, resourceType: 'ride' | 'community', resourceId: string, title: string) {
  if (!recipients.length) return;
  const rows = await db.select({ id: users.id, muted: users.mutedNotifications }).from(users).where(inArray(users.id, [...new Set(recipients)]));
  const group = Object.entries(groups).find(([, prefixes]) => prefixes.some((p) => type.startsWith(p)))?.[0];
  const values = rows.filter((r) => !group || !r.muted?.includes(group)).map((r) => ({ recipientUserId: r.id, type, resourceType, resourceId, payload: { title } }));
  if (values.length) await db.insert(notifications).values(values);
}

/** First-party analytics: event name and ids only, never emails or coordinates. */
export async function track(name: string, userId: string | null, resourceId?: string) {
  await db.insert(events).values({ name, userId, resourceId }).catch((e) => console.error('analytics', e));
}
