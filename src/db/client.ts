import { drizzle } from 'drizzle-orm/mysql2';
import mysql from 'mysql2/promise';
import { env } from '../env';
import * as schema from './schema';

export const pool = mysql.createPool({ uri: env.DATABASE_URL, timezone: 'Z', connectionLimit: 10 });
// keep CURRENT_TIMESTAMP defaults in UTC too
pool.pool.on('connection', (c) => c.query("SET time_zone = '+00:00'"));
export const db = drizzle(pool, { schema, mode: 'default' });
