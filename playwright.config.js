import { defineConfig } from '@playwright/test';

// Chrome is the browser already on the computer. To try the others: npx playwright install firefox webkit, then
// BROWSERS=chrome,firefox,webkit npm test
const wanted = (process.env.BROWSERS || 'chrome').split(',');
export default defineConfig({
  testDir: 'tests',
  testMatch: '*.spec.js',
  fullyParallel: true,
  workers: 3, // leaves room for other work on the computer
  reporter: 'list',
  projects: wanted.map((name) => ({ name, use: name === 'chrome' ? { channel: 'chrome' } : { browserName: name } })),
});
