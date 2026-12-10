import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.js',
  out: './drizzle',
  // drizzle-kit is only used to generate and check migration files. Apply them with `npm run db:migrate`.
  dbCredentials: { url: process.env.DATABASE_URL ?? 'postgres://app:app@localhost:5432/app' },
});
