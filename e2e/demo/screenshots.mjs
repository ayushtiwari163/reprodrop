// Captures product screenshots (2× resolution) of every screen, from the real product.
// Output: media/screenshots/*.png
// Prerequisites: same as record.mjs. Run: node e2e/demo/screenshots.mjs
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import {
  APP_HOST,
  APP_URL,
  ROOT,
  SHOP_HOST,
  SHOP_URL,
  launchBrowser,
  setupWorkspace,
  sleep,
  startApp,
  startShop,
  tabIdFor,
} from "./lib.mjs";

const OUT = path.join(ROOT, "media/screenshots");
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const saved = [];
async function shot(page, name, options = {}) {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.evaluate(() => document.fonts.ready);
  await sleep(250);
  await page.screenshot({
    path: path.join(OUT, `${name}.png`),
    animations: "disabled",
    ...options,
  });
  saved.push(name);
}

const app = await startApp();
const shop = await startShop();
const browser = await launchBrowser({ width: 1440, height: 900, scale: 2 });
const { context, worker, extensionId } = browser;

try {
  const { page: dashboard, csrf } = await setupWorkspace(browser);

  // ── Extension: a real recording of the checkout bug ───────────────────────
  const store = await context.newPage();
  await store.goto(`${SHOP_URL}/checkout`);
  await store.locator("#first").fill("Jordan");
  await store.locator("#last").fill("Rivera");
  await store.locator("#address").fill("221 Harbor Street, Portland, ME");
  await store.getByLabel("Name on card").fill("Jordan Rivera");
  await store.getByLabel("Expiry").fill("08 / 29");
  await store.getByLabel("CVC").fill("123");
  const tabId = await tabIdFor(worker, `${SHOP_URL}/checkout`);

  const popup = await context.newPage();
  await popup.setViewportSize({ width: 360, height: 640 });
  await popup.goto(`chrome-extension://${extensionId}/popup.html?tabId=${tabId}`);
  await popup.getByRole("button", { name: "I understand" }).waitFor();
  await shot(popup, "extension-consent", { fullPage: true });
  await popup.getByRole("button", { name: "I understand" }).click();
  await popup.getByLabel("Project").selectOption({ label: "Storefront" });
  await shot(popup, "extension-start", { fullPage: true });
  await popup.getByRole("button", { name: "Start recording" }).click();
  await popup.getByText("Recording", { exact: true }).waitFor();

  await store.bringToFront();
  await sleep(500);
  await store.getByLabel("Email").pressSequentially("jordan.rivera@example.com", { delay: 10 });
  await store.getByLabel("Card number").pressSequentially("4242 4242 4242 4242", { delay: 10 });
  await store.locator("#pay").click();
  await sleep(1500);
  await shot(store, "store-recording-indicator");
  const capture = await popup.evaluate(() => chrome.runtime.sendMessage({ type: "rd/screenshot" }));
  if (!capture.ok) throw new Error(`Screenshot failed: ${capture.error}`);
  await sleep(600);
  await shot(popup, "extension-recording", { fullPage: true });

  const reviewOpened = context.waitForEvent("page");
  await popup.evaluate(() => chrome.runtime.sendMessage({ type: "rd/stop" }));
  const review = await reviewOpened;
  await review.setViewportSize({ width: 1440, height: 900 });
  await review.getByLabel("Title").fill("Pay button does nothing at checkout");
  await review
    .getByLabel("Description")
    .fill("Clicking Pay spins briefly, then resets. No error is shown and the order isn't placed.");
  await review
    .getByLabel("Expected result")
    .fill("The payment goes through and the confirmation page opens.");
  await shot(review, "extension-review", { fullPage: true });
  await review.getByRole("button", { name: "Submit report" }).click();
  await review.getByRole("heading", { name: "Report sent" }).waitFor({ timeout: 20_000 });
  await shot(review, "extension-sent");
  const reportUrl = await review
    .getByRole("link", { name: /^Open RD-\d+ in ReproDrop$/ })
    .getAttribute("href");

  const options = await context.newPage();
  await options.setViewportSize({ width: 1100, height: 900 });
  await options.goto(`chrome-extension://${extensionId}/options.html`);
  await options.getByRole("button", { name: "Test connection" }).click();
  await options.getByText(/Connected to Northwind Outfitters/).waitFor();
  await shot(options, "extension-settings", { fullPage: true });

  // ── Dashboard ─────────────────────────────────────────────────────────────
  const page = dashboard;
  await page.bringToFront();
  await page.goto(`${APP_URL}/dashboard`);
  await shot(page, "dashboard");
  await page.goto(`${APP_URL}/reports`);
  await shot(page, "reports");
  await page.goto(reportUrl);
  await page.getByRole("group", { name: /Specimen label/ }).waitFor();
  await shot(page, "report-detail");
  await shot(page, "report-detail-full", { fullPage: true });
  await page.getByRole("button", { name: "Create Jira issue" }).click();
  const issue = page.getByRole("link", { name: /WEB-\d+/ }).first();
  await issue.waitFor();
  await page.getByRole("button", { name: "Generate draft" }).click();
  await page.getByText("Draft, not verified", { exact: false }).waitFor();
  await page
    .getByRole("heading", { name: /Playwright test draft/ })
    .evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 24));
  await page
    .locator(".toast")
    .first()
    .waitFor({ state: "detached", timeout: 10_000 })
    .catch(() => undefined);
  await shot(page, "report-playwright-draft");
  await page.goto(new URL((await issue.getAttribute("href")) ?? "", APP_URL).toString());
  await page.locator(".adf").waitFor();
  await shot(page, "jira-issue-preview");
  await page.goto(`${APP_URL}/integrations`);
  await page.getByRole("heading", { name: "Defaults for new issues" }).waitFor();
  await shot(page, "integrations-jira");
  await page.goto(`${APP_URL}/settings/privacy`);
  await shot(page, "privacy");
  await page.goto(`${APP_URL}/settings`);
  await shot(page, "settings");

  // Dark theme and phone width.
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto(`${APP_URL}/dashboard`);
  await shot(page, "dashboard-dark");
  await page.goto(reportUrl);
  await page.getByRole("group", { name: /Specimen label/ }).waitFor();
  await shot(page, "report-detail-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${APP_URL}/dashboard`);
  await shot(page, "dashboard-mobile");
  await page.goto(reportUrl);
  await page.getByRole("group", { name: /Specimen label/ }).waitFor();
  await shot(page, "report-detail-mobile");
  await page.setViewportSize({ width: 1440, height: 900 });

  // Public pages: share link (no session), the instance home and sign-in.
  const reportId = reportUrl.split("/").pop();
  const share = await page.evaluate(
    async ({ reportId, csrf }) => {
      const res = await fetch(`/api/reports/${reportId}/share-links`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...csrf },
        body: JSON.stringify({ expiresInHours: 24 }),
      });
      return res.json();
    },
    { reportId, csrf },
  );
  const anonymous = await chromium.launch({
    channel: "chromium",
    args: [`--host-resolver-rules=MAP ${APP_HOST} 127.0.0.1:3000, MAP ${SHOP_HOST} 127.0.0.1:4400`],
  });
  const guest = await anonymous.newPage({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    locale: "en-US",
    timezoneId: "America/New_York",
  });
  await guest.goto(share.url);
  await guest.getByRole("heading", { name: "Pay button does nothing at checkout" }).waitFor();
  await shot(guest, "share-link-public");
  await guest.goto(`${APP_URL}/`);
  await guest.getByRole("heading", { name: "This is a ReproDrop server" }).waitFor();
  await shot(guest, "instance-home");
  await guest.goto(`${APP_URL}/login`);
  await shot(guest, "sign-in");
  await anonymous.close();

  console.info(
    `Saved ${saved.length} screenshots to ${path.relative(ROOT, OUT)}: ${saved.join(", ")}`,
  );
} finally {
  await context.close().catch(() => undefined);
  shop.close();
  app.kill("SIGTERM");
}
