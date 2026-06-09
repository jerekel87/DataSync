import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './db/schema.ts',
  out: './db/migrations',
  dialect: 'postgresql',
  dbCredentials: {
    url: process.env.CONTROL_PLANE_DATABASE_URL || 'postgresql://datasync:datasync@localhost:5433/datasync_control',
  },
  verbose: true,
  strict: true,
});
