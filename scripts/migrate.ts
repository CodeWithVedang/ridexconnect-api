import { migrate } from 'drizzle-orm/mysql2/migrator';
import { db, pool } from '../src/db/client';

await migrate(db, { migrationsFolder: './migrations' });
await pool.end();
console.log('Migrations applied');
