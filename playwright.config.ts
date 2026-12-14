import { defineConfig } from '@playwright/test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const port = 4379;
export default defineConfig({
  testDir: './tests', testMatch: '**/*.spec.ts', workers: 1, timeout: 90000,
  use: { baseURL: `http://127.0.0.1:${port}`, screenshot: 'only-on-failure', launchOptions: { args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader'] } },
  webServer: { command: 'node server/main.ts --production', url: `http://127.0.0.1:${port}`, reuseExistingServer: false, env: { PORT: String(port), OFFICE_DATA_DIR: join(tmpdir(), `lantai-browser-${process.pid}`) } },
});