import { drizzle } from 'drizzle-orm/mysql2';
import mysql from 'mysql2/promise';
import { env } from '../env';
import * as schema from './schema';

// Hosted MySQL needs an encrypted connection. DATABASE_CA is the provider's CA certificate.
const url = new URL(env.DATABASE_URL);
url.searchParams.delete('ssl-mode'); // Aiven adds it to its address; mysql2 does not understand it
const ca = process.env.DATABASE_CA;

export const pool = mysql.createPool({ uri: url.toString(), timezone: 'Z', connectionLimit: 10, ...(ca ? { ssl: { ca } } : {}) });
// keep CURRENT_TIMESTAMP defaults in UTC too
pool.pool.on('connection', (c) => c.query("SET time_zone = '+00:00'"));
export const db = drizzle(pool, { schema, mode: 'default' });
