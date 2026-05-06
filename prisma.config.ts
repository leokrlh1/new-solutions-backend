import "dotenv/config";
import { defineConfig, env } from "prisma/config";

type PrismaEnv = {
  DATABASE_URL: string;
};

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    seed: "tsx prisma/seed.ts",
  },
  datasource: {
    url: env<PrismaEnv>("DATABASE_URL"),
  },
});
