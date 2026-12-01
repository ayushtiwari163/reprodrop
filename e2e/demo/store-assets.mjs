// Generates Chrome Web Store images from the real product: four 1280×800 screenshots and the
// 440×280 small promo tile. Output: media/store/*.png
// Prerequisites: same as record.mjs. Run: node e2e/demo/store-assets.mjs
import fs from "node:fs";
import path from "node:path";
import {
  ROOT,
  SHOP_URL,
  launchBrowser,
  setupWorkspace,
  sleep,
  startApp,
  startShop,
  tabIdFor,
} from "./lib.mjs";

const OUT = path.join(ROOT, "media/store");
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

/** Shows the real extension popup over the page, the way the toolbar popup appears. */
async function showPopup(page, extensionId, tabId) {
  await page.evaluate(
    ({ src }) => {
      document.getElementById("__store_popup")?.remove();
      const wrap = document.createElement("div");
      wrap.id = "__store_popup";
      Object.assign(wrap.style, {
        position: "fixed",
        top: "8px",
        right: "16px",
        zIndex: "2147483646",
        borderRadius: "12px",
        overflow: "hidden",
        background: "#fff",
        boxShadow: "0 22px 50px -12px rgba(0,0,0,.45), 0 0 0 1px rgba(0,0,0,.08)",
      });
      const iframe = document.createElement("iframe");
      iframe.src = src;
      Object.assign(iframe.style, {
        width: "360px",
        height: "600px",
        border: "0",
        display: "block",
      });
      wrap.append(iframe);
      document.body.append(wrap);
    },
    { src: `chrome-extension://${extensionId}/popup.html?tabId=${tabId}` },
  );
  const popup = page.frameLocator("#__store_popup iframe");
  const fit = async () => {
    const frame = page.frames().find((f) => f.url().includes("popup.html"));
    const height = await frame.evaluate(() => document.documentElement.scrollHeight);
    await page.evaluate((h) => {
      document.querySelector("#__store_popup iframe").style.height = `${Math.min(760, h)}px`;
    }, height);
  };
  return { popup, fit };
}

async function shot(page, name) {
  await page.evaluate(() => document.fonts.ready);
  await sleep(300);
  await page.screenshot({ path: path.join(OUT, `${name}.png`), animations: "disabled" });
}

const app = await startApp();
const shop = await startShop();
const browser = await launchBrowser({ width: 1280, height: 800, scale: 1 });
const { context, worker, extensionId } = browser;

try {
  await setupWorkspace(browser);

  const store = await context.newPage();
  await store.goto(`${SHOP_URL}/checkout`);
  await store.locator("#first").fill("Jordan");
  await store.locator("#last").fill("Rivera");
  await store.locator("#address").fill("221 Harbor Street, Portland, ME");
  await store.getByLabel("Name on card").fill("Jordan Rivera");
  await store.getByLabel("Expiry").fill("08 / 29");
  await store.getByLabel("CVC").fill("123");
  const tabId = await tabIdFor(worker, `${SHOP_URL}/checkout`);

  // 1. Consent before anything is recorded.
  let { popup, fit } = await showPopup(store, extensionId, tabId);
  await popup.getByRole("button", { name: "I understand" }).waitFor();
  await fit();
  await shot(store, "screenshot-1-consent");

  // 2. Recording, with the on-page indicator.
  await popup.getByRole("button", { name: "I understand" }).click();
  await popup.getByLabel("Project").selectOption({ label: "Storefront" });
  await popup.getByRole("button", { name: "Start recording" }).click();
  await popup.getByText("Recording", { exact: true }).waitFor();
  await store.evaluate(() => document.getElementById("__store_popup").remove());
  await store.getByLabel("Email").pressSequentially("qa+checkout@northwind.test", { delay: 10 });
  await store.getByLabel("Card number").pressSequentially("4242 4242 4242 4242", { delay: 10 });
  await store.locator("#pay").click();
  await sleep(1500);
  ({ popup, fit } = await showPopup(store, extensionId, tabId));
  await popup.getByText("Recording", { exact: true }).waitFor();
  await fit();
  await store.evaluate(
    () => (document.getElementById("__store_popup").style.visibility = "hidden"),
  );
  const frame = store.frames().find((f) => f.url().includes("popup.html"));
  const result = await frame.evaluate(() => chrome.runtime.sendMessage({ type: "rd/screenshot" }));
  if (!result.ok) throw new Error(`Screenshot failed: ${result.error}`);
  await store.evaluate(
    () => (document.getElementById("__store_popup").style.visibility = "visible"),
  );
  await sleep(600);
  await fit();
  await shot(store, "screenshot-2-recording");

  // 3. Review before sending.
  await store.evaluate(
    () => (document.getElementById("__store_popup").style.visibility = "hidden"),
  );
  const reviewOpened = context.waitForEvent("page");
  await frame.evaluate(() => chrome.runtime.sendMessage({ type: "rd/stop" }));
  const review = await reviewOpened;
  await review.setViewportSize({ width: 1280, height: 800 });
  await review.getByLabel("Title").fill("Pay button does nothing at checkout");
  await review
    .getByLabel("Description")
    .fill("Clicking Pay spins briefly, then resets. No error is shown and the order isn't placed.");
  await review
    .getByLabel("Expected result")
    .fill("The payment goes through and the confirmation page opens.");
  await shot(review, "screenshot-3-review");

  // 4. The report developers receive.
  await review.getByRole("button", { name: "Submit report" }).click();
  await review.getByRole("heading", { name: "Report sent" }).waitFor({ timeout: 20_000 });
  const href = await review
    .getByRole("link", { name: /^Open RD-\d+ in ReproDrop$/ })
    .getAttribute("href");
  const report = await context.newPage();
  await report.setViewportSize({ width: 1280, height: 800 });
  await report.goto(href);
  await report.getByRole("group", { name: /Specimen label/ }).waitFor();
  await report.waitForLoadState("networkidle");
  await shot(report, "screenshot-4-report");

  // Small promo tile.
  const tile = await context.newPage();
  await tile.setViewportSize({ width: 440, height: 280 });
  await tile.goto(`${SHOP_URL}/cards/promo.html`);
  await shot(tile, "promo-small");

  // Social sharing card for the website (Open Graph / Twitter), 1200×630.
  const og = await context.newPage();
  await og.setViewportSize({ width: 1200, height: 630 });
  await og.goto(`${SHOP_URL}/cards/og.html`);
  await og.evaluate(() => document.fonts.ready);
  await sleep(300);
  await og.screenshot({ path: path.join(ROOT, "media/og.png"), animations: "disabled" });

  console.info(
    `Saved store images to ${path.relative(ROOT, OUT)}: ${fs.readdirSync(OUT).join(", ")}`,
  );
} finally {
  await context.close().catch(() => undefined);
  shop.close();
  app.kill("SIGTERM");
}
