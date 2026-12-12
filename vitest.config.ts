import 'dotenv/config';
import { defineConfig } from 'vitest/config';

// Tests always use their own database: <name>_test
const url = new URL(process.env.DATABASE_URL!);
url.pathname = `${url.pathname.replace(/_test$/, '')}_test`;

export default defineConfig({
  test: { env: { DATABASE_URL: url.toString(), ALLOWED_ORIGINS: 'http://localhost:5173', ROUTING: 'off' }, globalSetup: './test/setup.ts', fileParallelism: false, testTimeout: 30_000 },
});
