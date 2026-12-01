// Records the ReproDrop product demo: a real bug in a (fictional) shop, reported with
// the real extension, reviewed, submitted, inspected in the dashboard and filed in Jira
// (Jira's built-in mock). Output: media/reprodrop-demo.mp4 (1920×1080, 30 fps).
//
// Prerequisites: docker compose up -d db; pnpm --filter @reprodrop/e2e build;
// pnpm --filter @reprodrop/extension build:demo
// Run:           node e2e/demo/record.mjs
import path from "node:path";
import {
  Director,
  ROOT,
  SHOP_URL,
  ScreenRecorder,
  launchBrowser,
  setupWorkspace,
  sleep,
  startApp,
  startShop,
  tabIdFor,
} from "./lib.mjs";

const OUT = path.join(ROOT, "media/reprodrop-demo.mp4");
const FRAMES = path.join(ROOT, "media/video-frames");

const app = await startApp();
const shop = await startShop();
const browser = await launchBrowser();
const { context, worker, extensionId } = browser;

try {
  const { page: dashboard } = await setupWorkspace(browser);
  const recorder = new ScreenRecorder(context, FRAMES);

  // ── Title card ────────────────────────────────────────────────────────────
  const stage = await context.newPage();
  await stage.goto(`${SHOP_URL}/cards/title.html`);
  await stage.evaluate(() => document.fonts.ready);
  await recorder.attach(stage);
  recorder.mark("ReproDrop. Stop asking users to reproduce bugs. Get the evidence in one report.");
  await sleep(4200);

  // ── 1. The bug, as a customer meets it ────────────────────────────────────
  await stage.goto(`${SHOP_URL}/checkout`);
  const d = new Director(stage, recorder);
  await d.overlay();
  await d.parkCursor(820, 600, 0);
  await stage.locator("#first").fill("Jordan");
  await stage.locator("#last").fill("Rivera");
  await stage.locator("#address").fill("221 Harbor Street, Portland, ME");
  await d.caption("A customer tries to check out at Northwind Outfitters…");
  await d.type(stage.getByLabel("Email"), "jordan.rivera@example.com", { delay: 38 });
  await d.type(stage.getByLabel("Card number"), "4242 4242 4242 4242", { delay: 30 });
  await stage.getByLabel("Name on card").fill("Jordan Rivera");
  await stage.getByLabel("Expiry").fill("08 / 29");
  await stage.getByLabel("CVC").fill("123");
  await d.click(stage.locator("#pay"), { after: 1600 });
  await d.caption(
    "…and nothing happens. Support gets one message: “the pay button doesn’t work.”",
    3600,
  );

  // ── 2. Open ReproDrop: consent first ──────────────────────────────────────
  const tabId = await tabIdFor(worker, `${SHOP_URL}/checkout`);
  await d.caption(
    "Maya from support reproduces it with ReproDrop. It asks before recording anything.",
  );
  await stage.evaluate(
    ({ src }) => {
      const wrap = document.createElement("div");
      wrap.id = "__demo_popup";
      Object.assign(wrap.style, {
        position: "fixed",
        top: "10px",
        right: "16px",
        zIndex: "2147483646",
        borderRadius: "12px",
        overflow: "hidden",
        background: "#fff",
        boxShadow: "0 22px 50px -12px rgba(0,0,0,.45), 0 0 0 1px rgba(0,0,0,.08)",
        opacity: "0",
        transform: "translateY(-8px) scale(.98)",
        transformOrigin: "top right",
        transition: "opacity 200ms ease, transform 200ms ease",
      });
      const iframe = document.createElement("iframe");
      iframe.src = src;
      Object.assign(iframe.style, {
        width: "360px",
        height: "560px",
        border: "0",
        display: "block",
        transition: "height 220ms ease",
      });
      wrap.append(iframe);
      document.body.append(wrap);
      requestAnimationFrame(() => {
        wrap.style.opacity = "1";
        wrap.style.transform = "none";
      });
    },
    { src: `chrome-extension://${extensionId}/popup.html?tabId=${tabId}` },
  );
  const popup = stage.frameLocator("#__demo_popup iframe");
  const fitPopup = async () => {
    const frame = stage.frames().find((f) => f.url().includes("popup.html"));
    if (!frame) return;
    const h = await frame.evaluate(() => document.documentElement.scrollHeight).catch(() => 560);
    await stage.evaluate((h) => {
      const el = document.querySelector("#__demo_popup iframe");
      if (el) el.style.height = `${Math.min(680, Math.max(200, h))}px`;
    }, h);
  };
  await popup.getByRole("button", { name: "I understand" }).waitFor();
  await fitPopup();
  await sleep(1500);
  await d.caption("It lists exactly what is captured, and what never is.", 3800);
  await d.click(popup.getByRole("button", { name: "I understand" }), { after: 500 });
  await fitPopup();

  // ── 3. Start recording ────────────────────────────────────────────────────
  await d.caption("Pick a project and start recording.");
  await popup.getByLabel("Project").selectOption({ label: "Storefront" });
  await sleep(700);
  await d.click(popup.getByRole("button", { name: "Start recording" }), { after: 900 });
  await fitPopup();
  await sleep(1200);
  await stage.evaluate(() => {
    const wrap = document.getElementById("__demo_popup");
    if (wrap) wrap.style.opacity = "0";
  });
  await sleep(250);
  await d.caption("A visible indicator stays on the page while recording.", 2600);

  // ── 4. Reproduce ──────────────────────────────────────────────────────────
  await d.caption("Maya repeats the checkout. Card details and form values are never recorded.");
  const email = stage.getByLabel("Email");
  await email.fill("");
  await d.type(email, "qa+checkout@northwind.test", { delay: 34 });
  const card = stage.getByLabel("Card number");
  await card.fill("");
  await d.type(card, "4242 4242 4242 4242", { delay: 28 });
  await d.caption("Clicks, console errors and failed requests are captured as they happen.");
  await d.click(stage.locator("#pay"), { after: 1900 });

  // ── 5. Screenshot, then stop ──────────────────────────────────────────────
  await d.caption("Take a screenshot, then stop.");
  await stage.evaluate(() => {
    const wrap = document.getElementById("__demo_popup");
    if (wrap) wrap.style.opacity = "1";
  });
  await fitPopup();
  await sleep(700);
  const withOverlaysHidden = async (action) => {
    recorder.pause();
    await stage.evaluate(() => {
      window.__demo.visible(false);
      document.getElementById("__demo_popup").style.visibility = "hidden";
    });
    await action();
    await stage
      .evaluate(() => {
        window.__demo?.visible(true);
        const wrap = document.getElementById("__demo_popup");
        if (wrap) wrap.style.visibility = "visible";
      })
      .catch(() => undefined);
    recorder.resume();
  };
  const shotButton = popup.getByRole("button", { name: "Take screenshot" });
  await d.hover(shotButton);
  await stage.evaluate(() => window.__demo.ripple());
  await withOverlaysHidden(async () => {
    // The real popup is not part of the page, so it never appears in screenshots.
    const frame = stage.frames().find((f) => f.url().includes("popup.html"));
    await frame.evaluate(() => chrome.runtime.sendMessage({ type: "rd/screenshot" }));
    await sleep(500);
  });
  await sleep(1200);
  const stopButton = popup.getByRole("button", { name: "Stop and review" });
  await d.hover(stopButton);
  await stage.evaluate(() => window.__demo.ripple());
  const reviewOpened = context.waitForEvent("page");
  let review;
  await withOverlaysHidden(async () => {
    const frame = stage.frames().find((f) => f.url().includes("popup.html"));
    await frame.evaluate(() => chrome.runtime.sendMessage({ type: "rd/stop" }));
    review = await reviewOpened;
    await review.waitForLoadState();
  });

  // ── 6. Review ─────────────────────────────────────────────────────────────
  await review.setViewportSize({ width: 1280, height: 720 });
  await review.getByLabel("Title").waitFor();
  await recorder.attach(review);
  const r = new Director(review, recorder);
  await r.overlay();
  await r.parkCursor(640, 360, 0);
  await r.caption("Everything is reviewed before it’s sent. Steps are written for you.", 1800);
  await r.type(review.getByLabel("Title"), "Pay button does nothing at checkout", { delay: 42 });
  await r.type(
    review.getByLabel("Description"),
    "Clicking Pay spins briefly, then resets. No error is shown and the order isn't placed.",
    { delay: 16 },
  );
  await r.caption("Edit the steps, delete any screenshot you don’t want to share.");
  await r.scrollTo(review.getByRole("heading", { name: /Steps to reproduce/ }), { duration: 1300 });
  await sleep(2600);
  await r.scrollTo(review.getByRole("heading", { name: /Screenshots/ }), { duration: 1100 });
  await sleep(1800);
  await r.caption("Submit, and it lands in the team’s ReproDrop.");
  await r.click(review.getByRole("button", { name: "Submit report" }), { after: 200 });
  await review.getByRole("heading", { name: "Report sent" }).waitFor({ timeout: 20_000 });
  await sleep(1600);
  const opened = context.waitForEvent("page");
  await r.click(review.getByRole("link", { name: /^Open RD-\d+ in ReproDrop$/ }), { after: 0 });
  const report = await opened;
  await report.waitForLoadState("networkidle");

  // ── 7. The developer's view ───────────────────────────────────────────────
  await report.setViewportSize({ width: 1280, height: 720 });
  await report.getByRole("group", { name: /Specimen label/ }).waitFor();
  await recorder.attach(report);
  await dashboard.close();
  const v = new Director(report, recorder);
  await v.overlay();
  await v.parkCursor(900, 320, 0);
  await v.caption("Developers get the evidence in one report.", 2600);
  await v.caption("Steps to reproduce, generated from what actually happened.");
  await v.scrollTo(report.getByRole("heading", { name: /Steps to reproduce/ }), { duration: 1300 });
  await sleep(2600);
  await v.caption("The failing request and the error behind it. Secrets in URLs are redacted.");
  await v.scrollTo(report.getByRole("heading", { name: /^Console errors/ }), {
    offset: 80,
    duration: 1200,
  });
  await sleep(3200);
  await v.caption("Screenshots and a timeline of every click, navigation and error.");
  await v.scrollTo(report.getByRole("heading", { name: /^Screenshots/ }), { duration: 1300 });
  await sleep(1800);
  await v.scrollTo(report.getByRole("heading", { name: /^Timeline/ }), { duration: 1400 });
  await sleep(2600);

  // ── 8. Jira ───────────────────────────────────────────────────────────────
  await v.scrollTo(report.locator("body"), { offset: 0, duration: 1200 });
  await v.caption("One click files a Jira issue, with screenshots attached.");
  await v.click(report.getByRole("button", { name: "Create Jira issue" }), { after: 200 });
  const issueLink = report.getByRole("link", { name: /WEB-\d+/ }).first();
  await issueLink.waitFor({ timeout: 15_000 });
  await sleep(1800);
  const href = await issueLink.getAttribute("href");
  await v.hover(issueLink);
  await report.evaluate(() => window.__demo.ripple());
  await report.goto(href);
  await report.getByRole("heading", { name: /Description/ }).waitFor();
  const j = new Director(report, recorder);
  await j.overlay();
  await j.parkCursor(700, 400, 0);
  await j.caption(
    "This is ReproDrop’s built-in Jira mock. Real Jira Cloud connects over OAuth.",
    3000,
  );
  await j.caption("Summary, steps, environment, errors and a link back to the full report.");
  await j.scrollTo(report.locator(".adf h3").nth(1), { duration: 1500 });
  await sleep(2600);
  await j.scrollTo(report.locator(".adf h3").nth(4), { duration: 1500 });
  await sleep(2400);
  await j.caption("");

  // ── End card ──────────────────────────────────────────────────────────────
  const end = await context.newPage();
  await end.goto(`${SHOP_URL}/cards/end.html`);
  await end.evaluate(() => document.fonts.ready);
  await recorder.attach(end);
  recorder.mark(
    "Run it on your own server. Open source, Apache-2.0, self-hosted, consent before recording. github.com/ayushtiwari163/reprodrop",
  );
  await sleep(6000);

  console.info(`Captured ${recorder.frames.length} frames. Encoding…`);
  await recorder.encode(OUT);
  recorder.writeVtt(OUT.replace(/\.mp4$/, ".vtt"));
  console.info(`Saved ${path.relative(ROOT, OUT)} and captions (.vtt)`);
} finally {
  await context.close().catch(() => undefined);
  shop.close();
  app.kill("SIGTERM");
}
