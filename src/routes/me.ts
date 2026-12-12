import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { profileInput } from '../contracts';
import { db } from '../db/client';
import { userProfiles } from '../db/schema';
import { ApiError, body, requireUser, type Auth } from '../lib/http';

async function me(userId: string, email: string) {
  const [p] = await db.select().from(userProfiles).where(eq(userProfiles.userId, userId));
  const profile = p
    ? { displayName: p.displayName, username: p.username, homeCity: p.homeCity, homeRegion: p.homeRegion ?? '', preferredRideTypes: p.preferredRideTypes, bio: p.bio ?? '' }
    : null;
  return { id: userId, email, profile };
}

export const meRoutes = new Hono<Auth>()
  .use(requireUser)
  .get('/', async (c) => c.json(await me(c.get('userId'), c.get('email'))))
  // creates the profile during onboarding, updates it afterwards
  .put('/profile', async (c) => {
    const input = await body(c, profileInput);
    const userId = c.get('userId');
    const values = { ...input, homeRegion: input.homeRegion || null, bio: input.bio || null };
    try {
      const [mine] = await db.select({ id: userProfiles.userId }).from(userProfiles).where(eq(userProfiles.userId, userId));
      if (mine) await db.update(userProfiles).set(values).where(eq(userProfiles.userId, userId));
      else await db.insert(userProfiles).values({ userId, ...values });
    } catch (error) {
      const e = error as { code?: string; cause?: { code?: string } };
      if ((e.cause?.code ?? e.code) === 'ER_DUP_ENTRY') throw new ApiError(409, 'username_taken', 'That username is taken');
      throw error;
    }
    return c.json(await me(userId, c.get('email')));
  });
