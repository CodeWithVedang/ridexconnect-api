import mysql from 'mysql2/promise';
import { connection } from '../src/db/connection';
import { env } from '../src/env';

const url = new URL(env.DATABASE_URL);
const name = url.pathname.slice(1);
if (!/^\w+$/.test(name)) throw new Error(`Unsafe database name: ${name}`);
url.pathname = '/';
const conn = await mysql.createConnection(connection(url.toString()));
await conn.query(`CREATE DATABASE IF NOT EXISTS \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
await conn.end();
console.log(`Database ${name} is ready`);
