import { getTableName } from 'drizzle-orm';
import { pool } from '../src/db/client';
import * as s from '../src/db/schema';

const tables = [s.events, s.auditLogs, s.reports, s.notifications, s.rideAnnouncements, s.rideInvitations, s.rideMembers, s.rides, s.communityMembers, s.communities, s.sessions, s.authOtps, s.userProfiles, s.mediaAssets, s.users];

/** Empties every table, but only ever in the test database. */
export async function wipe() {
  if (!process.env.DATABASE_URL!.endsWith('_test')) throw new Error('refusing to wipe a non-test database');
  for (const table of tables) await pool.query(`DELETE FROM \`${getTableName(table)}\``);
}
