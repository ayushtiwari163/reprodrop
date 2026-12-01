// Shared setup for the ReproDrop demo video and product screenshots.
// Everything runs against the real production build, the real extension and a real
// Postgres database; Jira runs in its built-in mock mode.
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium } from "@playwright/test";
import pg from "pg";
import { installOverlay } from "./overlay.mjs";

export const ROOT = path.resolve(import.meta.dirname, "../..");
export const APP_HOST = "reprodrop.northwind.test";
export const SHOP_HOST = "shop.northwind.test";
export const APP_URL = `http://${APP_HOST}`;
export const SHOP_URL = `http://${SHOP_HOST}`;
const APP_PORT = 3000;
const SHOP_PORT = 4400;
export const DB_URL =
  process.env.DEMO_DATABASE_URL ?? "postgres://reprodrop:reprodrop@localhost:54329/reprodrop_demo";

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForUrl(url, timeoutMs = 60_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      /* not up yet */
    }
    await sleep(300);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

/** Starts the production server on a fresh `reprodrop_demo` database. */
export async function startApp() {
  const child = spawn(process.execPath, [path.join(ROOT, "e2e/scripts/start-server.mjs")], {
    env: {
      ...process.env,
      E2E_PORT: String(APP_PORT),
      E2E_DATABASE_URL: DB_URL,
      E2E_APP_URL: APP_URL,
    },
    stdio: ["ignore", "inherit", "inherit"],
  });
  await waitForUrl(`http://127.0.0.1:${APP_PORT}/api/health`);
  return child;
}

const FONT_FILES = {
  "/fonts/familjen.woff2": "familjen-grotesk/files/familjen-grotesk-latin-wght-normal.woff2",
  "/fonts/instrument.woff2": "instrument-sans/files/instrument-sans-latin-wght-normal.woff2",
  "/fonts/jetbrains.woff2": "jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2",
};

/** Serves the fictional Northwind Outfitters shop (with its checkout bug) and the title cards. */
export async function startShop() {
  const fontsDir = path.join(ROOT, "packages/ui/node_modules/@fontsource-variable");
  const demoDir = path.join(ROOT, "e2e/demo");
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    const send = (status, type, body) => {
      res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" });
      res.end(body);
    };
    if (url.pathname === "/api/v2/payments/intent") {
      return setTimeout(
        () => send(500, "application/json", JSON.stringify({ error: "upstream_timeout" })),
        450,
      );
    }
    if (url.pathname.startsWith("/checkout")) {
      return send(
        200,
        "text/html; charset=utf-8",
        fs.readFileSync(path.join(demoDir, "shop/index.html")),
      );
    }
    if (url.pathname.startsWith("/cards/")) {
      const file = path.join(demoDir, "cards", path.basename(url.pathname));
      if (fs.existsSync(file)) {
        return send(
          200,
          file.endsWith(".css") ? "text/css" : "text/html; charset=utf-8",
          fs.readFileSync(file),
        );
      }
    }
    if (FONT_FILES[url.pathname]) {
      return send(
        200,
        "font/woff2",
        fs.readFileSync(path.join(fontsDir, FONT_FILES[url.pathname])),
      );
    }
    send(404, "text/plain", "Not found");
  });
  await new Promise((resolve) => server.listen(SHOP_PORT, "127.0.0.1", resolve));
  return server;
}

/** Chromium with the demo build of the extension and the fictional hostnames mapped locally. */
export async function launchBrowser({
  width = 1280,
  height = 720,
  scale = 1.5,
  colorScheme = "light",
} = {}) {
  const extension = path.join(ROOT, "apps/extension/dist-demo");
  if (!fs.existsSync(path.join(extension, "manifest.json"))) {
    throw new Error(
      "Build the demo extension first: pnpm --filter @reprodrop/extension build:demo",
    );
  }
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    viewport: { width, height },
    deviceScaleFactor: scale,
    colorScheme,
    // The fictional customer's environment, not this machine's.
    locale: "en-US",
    timezoneId: "America/New_York",
    args: [
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`,
      `--host-resolver-rules=MAP ${APP_HOST} 127.0.0.1:${APP_PORT}, MAP ${SHOP_HOST} 127.0.0.1:${SHOP_PORT}`,
      "--disable-features=HttpsUpgrades,HttpsFirstBalancedModeAutoEnable",
    ],
  });
  let [worker] = context.serviceWorkers();
  worker ??= await context.waitForEvent("serviceworker");
  const extensionId = new URL(worker.url()).host;
  // The extension opens its settings page on install; close it before anything else opens a tab.
  for (let i = 0; i < 50; i++) {
    const options = context.pages().find((p) => p.url().includes("/options.html"));
    if (options) {
      await options.close();
      break;
    }
    await sleep(100);
  }
  return { context, worker, extensionId };
}

/** Runs fetch() inside a dashboard page so cookies and CSRF work exactly as in the app. */
async function call(page, method, url, body, headers = {}) {
  return page.evaluate(
    async ({ method, url, body, headers }) => {
      const res = await fetch(url, {
        method,
        headers: {
          Accept: "application/json",
          ...(body ? { "Content-Type": "application/json" } : {}),
          ...headers,
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`${method} ${url} → ${res.status} ${text}`);
      return text ? JSON.parse(text) : null;
    },
    { method, url, body, headers },
  );
}

const env = (browserVersion, osName, osVersion, w, h) => ({
  userAgent: `Mozilla/5.0 (${osName === "macOS" ? "Macintosh; Intel Mac OS X 10_15_7" : "Windows NT 10.0; Win64; x64"}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${browserVersion} Safari/537.36`,
  browserName: "Chrome",
  browserVersion,
  osName,
  osVersion,
  language: "en-US",
  timezone: "America/New_York",
  viewportWidth: w,
  viewportHeight: h,
  devicePixelRatio: 2,
});

/** Earlier reports so the dashboard looks like a team that already uses ReproDrop. */
function backgroundReports(projectId) {
  const shop = SHOP_URL;
  const now = Date.now();
  return [
    {
      status: "resolved",
      daysAgo: 6,
      body: {
        title: "Product images overlap the price at 1280px wide",
        description:
          "On the product page the gallery thumbnails cover the price and the size picker.",
        pageUrl: `${shop}/p/trail-runner-2`,
        projectId,
        startedAt: new Date(now - 6 * 86400_000).toISOString(),
        durationMs: 4200,
        environment: env("141.0.7390.122", "Windows", "11", 1280, 720),
        events: [
          { type: "navigation", t: 0, url: `${shop}/p/trail-runner-2`, navigationType: "load" },
          { type: "viewport", t: 1500, url: `${shop}/p/trail-runner-2`, width: 1280, height: 720 },
        ],
      },
    },
    {
      status: "in_progress",
      daysAgo: 2,
      body: {
        title: "Search results flash and disappear while typing",
        description:
          "Typing quickly in the header search shows results for a moment, then an empty list.",
        expectedResult: "Results for the full query stay visible.",
        pageUrl: `${shop}/search?q=merino`,
        projectId,
        startedAt: new Date(now - 2 * 86400_000).toISOString(),
        durationMs: 6100,
        environment: env("142.0.7444.59", "macOS", "15.1", 1512, 945),
        events: [
          { type: "navigation", t: 0, url: `${shop}/`, navigationType: "load" },
          {
            type: "click",
            t: 900,
            url: `${shop}/`,
            target: {
              tag: "input",
              inputType: "search",
              placeholder: "Search products",
              role: "searchbox",
            },
          },
          {
            type: "input",
            t: 1300,
            url: `${shop}/`,
            target: {
              tag: "input",
              inputType: "search",
              placeholder: "Search products",
              role: "searchbox",
            },
          },
          {
            type: "network",
            t: 1900,
            url: `${shop}/`,
            method: "GET",
            requestUrl: `${shop}/api/v2/search?q=meri`,
            status: 0,
            durationMs: 14,
            resourceType: "fetch",
            errorText: "AbortError: The user aborted a request.",
          },
          {
            type: "navigation",
            t: 2300,
            url: `${shop}/search?q=merino`,
            navigationType: "replace",
          },
          {
            type: "console",
            t: 2400,
            url: `${shop}/search?q=merino`,
            level: "warning",
            source: "console",
            message: 'Warning: Each child in a list should have a unique "key" prop.',
          },
        ],
      },
    },
    {
      status: "open",
      daysAgo: 1,
      body: {
        title: "Order history export returns 403 for store admins",
        description: "Admins can view orders but Export CSV fails with a permissions error.",
        pageUrl: `${shop}/admin/orders`,
        projectId,
        startedAt: new Date(now - 86400_000).toISOString(),
        durationMs: 3800,
        environment: env("142.0.7444.59", "macOS", "15.1", 1440, 900),
        events: [
          { type: "navigation", t: 0, url: `${shop}/admin/orders`, navigationType: "load" },
          {
            type: "click",
            t: 1400,
            url: `${shop}/admin/orders`,
            target: { tag: "button", role: "button", name: "Export CSV" },
          },
          {
            type: "network",
            t: 1600,
            url: `${shop}/admin/orders`,
            method: "GET",
            requestUrl: `${shop}/api/v2/admin/orders/export?format=csv`,
            status: 403,
            statusText: "Forbidden",
            durationMs: 96,
            resourceType: "xhr",
          },
          {
            type: "console",
            t: 1650,
            url: `${shop}/admin/orders`,
            level: "error",
            source: "console",
            message: "Export failed: 403 Forbidden",
          },
        ],
      },
    },
  ];
}

/**
 * Creates the demo account (Maya Chen at Northwind Outfitters), a Storefront project,
 * an API token for the extension, a few earlier reports, and a connected mock Jira.
 * Returns an open dashboard page.
 */
export async function setupWorkspace({ context, worker }, { consentAccepted = false } = {}) {
  const page = await context.newPage();
  await page.goto(`${APP_URL}/login`);
  const signup = await call(page, "POST", "/api/auth/signup", {
    name: "Maya Chen",
    email: "maya@northwind.test",
    password: "northwind-demo-password",
  });
  const csrf = { "X-CSRF-Token": signup.csrfToken };
  const org = await call(
    page,
    "POST",
    "/api/organizations",
    { name: "Northwind Outfitters" },
    csrf,
  );
  await call(page, "POST", "/api/auth/active-organization", { organizationId: org.id }, csrf);
  const project = await call(page, "POST", "/api/projects", { name: "Storefront" }, csrf);
  const { token } = await call(
    page,
    "POST",
    "/api/tokens",
    { name: "Chrome on Maya's laptop", expiresInDays: 90 },
    csrf,
  );

  const db = new pg.Client({ connectionString: DB_URL });
  await db.connect();
  for (const report of backgroundReports(project.id)) {
    const created = await call(page, "POST", "/api/v1/reports", report.body, {
      Authorization: `Bearer ${token}`,
    });
    await call(page, "POST", `/api/v1/reports/${created.id}/complete`, undefined, {
      Authorization: `Bearer ${token}`,
    });
    if (report.status !== "open") {
      await call(page, "PATCH", `/api/reports/${created.id}`, { status: report.status }, csrf);
    }
    const at = new Date(Date.now() - report.daysAgo * 86400_000);
    await db.query("update reports set created_at = $1 where id = $2", [at, created.id]);
    await db.query("update audit_logs set created_at = $1 where target_id = $2", [at, created.id]);
  }
  await db.end();

  // Connect the mock Jira and choose defaults (WEB · Bug · High).
  const { url } = await call(page, "POST", "/api/integrations/jira/connect", undefined, csrf);
  await page.goto(url);
  await page.waitForURL(/\/integrations/);
  await call(
    page,
    "PUT",
    "/api/integrations/jira/settings",
    {
      defaultProjectId: "10000",
      defaultProjectKey: "WEB",
      defaultProjectName: "Web App",
      defaultIssueTypeId: "10004",
      defaultIssueTypeName: "Bug",
      defaultPriorityId: "2",
      defaultPriorityName: "High",
      autoCreate: false,
    },
    csrf,
  );

  await worker.evaluate(
    async ({ serverUrl, apiToken, consentAcceptedAt }) => {
      await chrome.storage.local.set({
        "rd:settings": {
          serverUrl,
          apiToken,
          excludedUrlPatterns: [],
          autoScreenshotOnStop: true,
          consentAcceptedAt,
          captureOptions: { interactions: true, console: true, network: true },
          lastProjectId: null,
        },
      });
    },
    {
      serverUrl: APP_URL,
      apiToken: token,
      consentAcceptedAt: consentAccepted ? new Date().toISOString() : null,
    },
  );

  return { page, projectId: project.id, token, csrf };
}

export async function tabIdFor(worker, urlPrefix) {
  return worker.evaluate(
    async (prefix) => (await chrome.tabs.query({})).find((t) => t.url?.startsWith(prefix))?.id,
    urlPrefix,
  );
}

/** Captures frames straight from Chromium (CDP screencast) into one timeline across tabs. */
export class ScreenRecorder {
  constructor(context, dir) {
    this.context = context;
    this.dir = dir;
    this.frames = [];
    /** Caption changes, on the same clock as the frames, for the WebVTT file. */
    this.marks = [];
    this.session = null;
    this.paused = false;
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
  }

  async attach(page) {
    await this.detach();
    await page.bringToFront();
    const session = await this.context.newCDPSession(page);
    session.on("Page.screencastFrame", ({ data, sessionId }) => {
      if (!this.paused) {
        const file = path.join(this.dir, `f${String(this.frames.length).padStart(6, "0")}.jpg`);
        fs.writeFileSync(file, Buffer.from(data, "base64"));
        this.frames.push({ file, t: Date.now() });
      }
      session.send("Page.screencastFrameAck", { sessionId }).catch(() => undefined);
    });
    const vp = page.viewportSize() ?? { width: 1280, height: 720 };
    await session.send("Page.startScreencast", {
      format: "jpeg",
      quality: 92,
      maxWidth: Math.round(vp.width * 1.5),
      maxHeight: Math.round(vp.height * 1.5),
      everyNthFrame: 1,
    });
    this.session = session;
  }

  async detach() {
    if (!this.session) return;
    await this.session.send("Page.stopScreencast").catch(() => undefined);
    await this.session.detach().catch(() => undefined);
    this.session = null;
  }

  /** Frames arriving while paused are dropped, e.g. while hiding overlays for a capture. */
  pause() {
    this.paused = true;
    this.pausedAt = Date.now();
  }

  resume() {
    // Shift the gap out of the timeline so the cut is seamless.
    const gap = Date.now() - this.pausedAt;
    for (const f of this.frames) f.t += gap;
    for (const m of this.marks) m.t += gap;
    this.paused = false;
  }

  /** Records the caption shown from now on ("" clears it). */
  mark(text) {
    this.marks.push({ text, t: Date.now() });
  }

  /** Writes the captions as WebVTT, timed against the encoded video. */
  writeVtt(output) {
    const start = this.frames[0].t;
    const end = this.stoppedAt ?? this.frames.at(-1).t + 1500;
    const stamp = (ms) => {
      const clamped = Math.max(0, ms);
      const h = String(Math.floor(clamped / 3_600_000)).padStart(2, "0");
      const m = String(Math.floor((clamped % 3_600_000) / 60_000)).padStart(2, "0");
      const sec = String(Math.floor((clamped % 60_000) / 1000)).padStart(2, "0");
      const milli = String(Math.floor(clamped % 1000)).padStart(3, "0");
      return `${h}:${m}:${sec}.${milli}`;
    };
    const cues = [];
    this.marks.forEach((mark, i) => {
      if (!mark.text) return;
      const until = this.marks[i + 1]?.t ?? end;
      cues.push(
        `${cues.length + 1}\n${stamp(mark.t - start)} --> ${stamp(until - start)}\n${mark.text}`,
      );
    });
    fs.writeFileSync(output, `WEBVTT\n\n${cues.join("\n\n")}\n`);
  }

  /**
   * Encodes the frames into a constant 30 fps H.264 MP4. Frames arrive at irregular times, so
   * each output frame shows the latest captured frame at that instant (linked, not copied).
   * Video time therefore equals wall-clock recording time, which keeps the captions in sync.
   */
  async encode(output, fps = 30) {
    // Chromium sends no frames while a page is still, so hold the last frame until now.
    this.stoppedAt ??= Date.now();
    await this.detach();
    if (this.frames.length < 2) throw new Error("No frames were captured.");
    const seqDir = path.join(this.dir, "seq");
    fs.rmSync(seqDir, { recursive: true, force: true });
    fs.mkdirSync(seqDir);
    const start = this.frames[0].t;
    const total = Math.ceil(((this.stoppedAt - start) / 1000) * fps);
    let j = 0;
    for (let i = 0; i < total; i++) {
      const at = start + (i * 1000) / fps;
      while (j + 1 < this.frames.length && this.frames[j + 1].t <= at) j++;
      fs.symlinkSync(this.frames[j].file, path.join(seqDir, `s${String(i).padStart(6, "0")}.jpg`));
    }
    fs.mkdirSync(path.dirname(output), { recursive: true });
    await run("ffmpeg", [
      "-y",
      "-loglevel",
      "error",
      "-framerate",
      String(fps),
      "-i",
      path.join(seqDir, "s%06d.jpg"),
      "-vf",
      "scale=1920:1080:flags=lanczos,format=yuv420p",
      "-c:v",
      "libx264",
      "-preset",
      "slow",
      "-crf",
      "18",
      "-profile:v",
      "high",
      "-movflags",
      "+faststart",
      output,
    ]);
  }
}

export function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "inherit", "inherit"] });
    child.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`${cmd} exited with ${code}`)),
    );
  });
}

/** Directing helpers: captions, cursor movement and human-paced input on a page. */
export class Director {
  constructor(page, recorder = null) {
    this.page = page;
    this.recorder = recorder;
  }

  async overlay() {
    await this.page.evaluate(installOverlay);
  }

  async caption(text, hold = 0) {
    this.recorder?.mark(text);
    await this.overlay();
    await this.page.evaluate((t) => window.__demo.caption(t), text);
    if (hold) await sleep(hold);
  }

  /** Glides the visible cursor to the centre of `locator`, then clicks it for real. */
  async click(locator, { move = 650, after = 350 } = {}) {
    await this.overlay();
    await locator.scrollIntoViewIfNeeded();
    const box = await locator.boundingBox();
    if (!box) throw new Error("Element has no box");
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await this.page.evaluate(({ x, y, move }) => window.__demo.cursorTo(x, y, move), {
      x,
      y,
      move,
    });
    await sleep(move + 80);
    await this.page.evaluate(() => window.__demo.ripple());
    await locator.click();
    await sleep(after);
  }

  async type(locator, text, { delay = 55 } = {}) {
    await this.click(locator, { after: 150 });
    await locator.pressSequentially(text, { delay });
    await sleep(200);
  }

  async hover(locator, { move = 600 } = {}) {
    await this.overlay();
    const box = await locator.boundingBox();
    if (!box) return;
    await this.page.evaluate(({ x, y, move }) => window.__demo.cursorTo(x, y, move), {
      x: box.x + box.width / 2,
      y: box.y + box.height / 2,
      move,
    });
    await sleep(move + 50);
  }

  async parkCursor(x, y, move = 500) {
    await this.overlay();
    await this.page.evaluate(({ x, y, move }) => window.__demo.cursorTo(x, y, move), {
      x,
      y,
      move,
    });
    await sleep(move);
  }

  /** Smoothly scrolls the window so `locator` sits near the top. */
  async scrollTo(locator, { offset = 90, duration = 1100 } = {}) {
    const target = await locator.evaluate(
      (el, offset) => el.getBoundingClientRect().top + window.scrollY - offset,
      offset,
    );
    await this.page.evaluate(
      ({ target, duration }) =>
        new Promise((resolve) => {
          const start = window.scrollY;
          const t0 = performance.now();
          const step = (now) => {
            const p = Math.min(1, (now - t0) / duration);
            const eased = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
            window.scrollTo(0, start + (target - start) * eased);
            if (p < 1) requestAnimationFrame(step);
            else resolve();
          };
          requestAnimationFrame(step);
        }),
      { target, duration },
    );
    await sleep(200);
  }
}
