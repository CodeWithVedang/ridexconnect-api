import 'dotenv/config';
import { z } from 'zod';

export const env = z
  .object({
    DATABASE_URL: z.string().startsWith('mysql://'),
    APP_SECRET: z.string().min(32),
    ALLOWED_ORIGINS: z.string().transform((s) => s.split(',').map((o) => o.trim()).filter(Boolean)),
    PORT: z.coerce.number().default(8787),
    NODE_ENV: z.string().default('development'),
  })
  .parse(process.env);
