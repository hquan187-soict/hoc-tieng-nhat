import { defineConfig } from '@playwright/test'

const catalog = !!process.env.HTN_CATALOG_TEST
const workerFixture = catalog || !!process.env.HTN_P09_WEB_DB
const port = workerFixture ? 5173 : 5197
const baseURL = `http://127.0.0.1:${port}`

export default defineConfig({
  testDir: 'e2e',
  testMatch: catalog ? '**/catalog.browser.ts' : workerFixture ? '**/worker-sync.browser.ts' : '**/*.pw.ts',
  outputDir: workerFixture ? '../../build/p09-playwright/results' : '../../build/p07-playwright/results',
  workers: 1,
  reporter: 'list',
  use: { baseURL, trace: 'retain-on-failure' },
  webServer: {
    command: `pnpm exec vite --host 127.0.0.1 --port ${port} --strictPort`,
    url: baseURL,
    reuseExistingServer: false,
  },
})
