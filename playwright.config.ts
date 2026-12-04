import { resolve } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

// `pnpm e2e` deletes this file first (e2e/reset-db.mjs); the seed runs after the server creates the tables.
// Workers load this config too, so it must not touch the file system.
export const DB_PATH = resolve(import.meta.dirname, 'e2e/.tmp/e2e.db');

export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.spec.ts',
  globalSetup: './e2e/global-setup.ts',
  // One shared server and database: specs create their own users and leagues, but run one at a time.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  reporter: [['list']],
  // The built app served by the API, as in production: this also exercises the CSP and the service worker.
  use: { baseURL: 'http://localhost:3000', trace: 'retain-on-failure' },
  projects: [
    { name: 'mobile', use: { ...devices['iPhone 13'], browserName: 'chromium' } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
  ],
  webServer: {
    command: 'pnpm --filter @ffp/web build && pnpm --filter @ffp/server start',
    url: 'http://localhost:3000/api/health',
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      DATABASE_PATH: DB_PATH,
      NODE_ENV: 'test',
      PORT: '3000',
      HOST: '127.0.0.1',
      WEB_DIST_PATH: resolve(import.meta.dirname, 'apps/web/dist'),
      ADMIN_USERNAMES: 'e2e_admin',
    },
  },
});
