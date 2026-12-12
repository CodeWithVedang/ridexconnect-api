import { createHash, createHmac, randomBytes, randomInt } from 'node:crypto';
import { env } from '../env';

export const newCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0');
export const hashCode = (email: string, code: string) => createHmac('sha256', env.APP_SECRET).update(`${email}:${code}`).digest('hex');
export const newToken = () => randomBytes(32).toString('base64url');
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
