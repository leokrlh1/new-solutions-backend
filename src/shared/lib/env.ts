import 'dotenv/config';

import { z } from 'zod';

const envSchema = z.object({
  PORT: z.coerce.number().default(3333),
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(10),
  APP_TIMEZONE: z.string().default('America/Sao_Paulo')
});

export const env = envSchema.parse(process.env);
