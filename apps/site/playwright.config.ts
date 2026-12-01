import { defineConfig, devices } from "@playwright/test";

// Tests the built site (run `pnpm build` first), served the way GitHub Pages serves it: under /reprodrop/.
const port = 4330;

export default defineConfig({
  testDir: "./tests",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://127.0.0.1:${port}/reprodrop/`,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
  webServer: {
    command: `pnpm exec astro preview --host 127.0.0.1 --port ${port}`,
    url: `http://127.0.0.1:${port}/reprodrop/`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
