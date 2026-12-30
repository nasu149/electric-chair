import { defineConfig, devices } from '@playwright/test';
const port = 39481;
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 90000,
  expect: { timeout: 10000 },
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: executablePath ? { executablePath } : undefined,
      },
    },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
  webServer: {
    command: 'node packages/server/dist/main.js',
    url: `http://127.0.0.1:${port}/api/health`,
    env: {
      NODE_ENV: 'test',
      TEST_MODE: 'true',
      BIND_HOST: '127.0.0.1',
      PORT: String(port),
      LOG_LEVEL: 'error',
    },
    reuseExistingServer: false,
    timeout: 15000,
  },
});
