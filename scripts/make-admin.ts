import { eq } from 'drizzle-orm';
import { db, pool } from '../src/db/client';
import { users } from '../src/db/schema';

const email = process.argv[2]?.trim().toLowerCase();
if (!email) throw new Error('Usage: npm run make-admin -- you@example.com');
const [result] = await db.update(users).set({ isAdmin: true }).where(eq(users.email, email));
console.log(result.affectedRows ? `${email} is now an administrator` : 'No such user: sign in once first');
await pool.end();
