// Captures dashboard screenshots for design review and docs.
// Usage: node scripts/screenshots.mjs <baseUrl> <outDir> [light|dark] [width]
import { mkdirSync } from "node:fs";
import { chromium } from "@playwright/test";

const [base = "http://127.0.0.1:5180", out = "./screenshots", scheme = "light", width = "1440"] =
  process.argv.slice(2);
mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: Number(width), height: 900 },
  colorScheme: scheme,
  deviceScaleFactor: 1,
});
const page = await context.newPage();
const shot = async (name) => {
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${out}/${name}-${scheme}-${width}.png`, fullPage: true });
};

await page.goto(`${base}/`);
await shot("instance-home");
await page.goto(`${base}/login`);
await shot("login");
await page.getByLabel("Email").fill(process.env.DEMO_EMAIL ?? "demo@reprodrop.dev");
await page.getByLabel("Password").fill(process.env.DEMO_PASSWORD ?? "reprodrop-demo");
await page.getByRole("button", { name: "Sign in" }).click();
await page.waitForURL("**/dashboard");
await shot("dashboard");
await page.goto(`${base}/reports`);
await shot("reports");
await page.locator(".report-table__title").first().click();
await page.waitForURL("**/reports/*");
await shot("report-detail");
await page.goto(`${base}/integrations`);
await shot("integrations");
await page.goto(`${base}/settings/privacy`);
await shot("privacy");
await page.goto(`${base}/settings`);
await shot("settings");
await browser.close();
console.log(`Saved screenshots to ${out}`);
