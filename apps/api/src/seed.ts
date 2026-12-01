import { deflateSync, crc32 } from "node:zlib";
import { and, eq } from "drizzle-orm";
import { auditLogs, organizations, projects, reports, users } from "@reprodrop/database";
import type { ReportEvent, ReportSubmission } from "@reprodrop/shared";
import type { AppContext } from "./context";
import { saveScreenshot } from "./services/attachments";
import { createReport } from "./services/reports";
import { signup } from "./services/users";

export const DEMO_EMAIL = "demo@reprodrop.dev";

/** Minimal PNG encoder so demo screenshots need no image libraries. */
export function encodePng(
  width: number,
  height: number,
  pixel: (x: number, y: number) => [number, number, number],
): Buffer {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixel(x, y);
      raw[row + 1 + x * 3] = r;
      raw[row + 2 + x * 3] = g;
      raw[row + 3 + x * 3] = b;
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** A schematic "web page" with a header, content blocks and an optional error banner. */
export function demoScreenshot(variant: number, withError: boolean): Buffer {
  const w = 960;
  const h = 600;
  const accent: [number, number, number][] = [
    [47, 93, 80],
    [64, 86, 140],
    [120, 82, 46],
  ];
  const brand = accent[variant % accent.length]!;
  return encodePng(w, h, (x, y) => {
    if (y < 56) return brand;
    if (withError && y >= 80 && y < 124 && x >= 40 && x < w - 40) return [251, 228, 225];
    if (y >= 150 && y < 400 && x >= 40 && x < 600) {
      if ((y - 150) % 48 < 30 && x < 560) return [236, 239, 238];
      return [255, 255, 255];
    }
    if (y >= 150 && y < 330 && x >= 640 && x < w - 40) return [242, 244, 243];
    if (y >= 350 && y < 398 && x >= 640 && x < w - 40) return brand;
    return [250, 251, 250];
  });
}

function env(browserVersion: string, os: [string, string], viewport: [number, number]) {
  return {
    userAgent: `Mozilla/5.0 (${os[0] === "macOS" ? "Macintosh; Intel Mac OS X 10_15_7" : "Windows NT 10.0; Win64; x64"}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${browserVersion} Safari/537.36`,
    browserName: "Chrome",
    browserVersion,
    osName: os[0],
    osVersion: os[1],
    language: "en-US",
    timezone: "Europe/Berlin",
    viewportWidth: viewport[0],
    viewportHeight: viewport[1],
    screenWidth: viewport[0],
    screenHeight: viewport[1] + 120,
    devicePixelRatio: 2,
    colorScheme: "light" as const,
  };
}

interface DemoReport {
  submission: ReportSubmission;
  status: "open" | "in_progress" | "resolved" | "closed";
  daysAgo: number;
  screenshots: Array<{ ref: string; t: number; error: boolean }>;
}

function demoReports(): DemoReport[] {
  const shop = "https://shop.acme.test";
  const checkout = `${shop}/checkout`;
  const checkoutEvents: ReportEvent[] = [
    { type: "recording", t: 0, url: `${shop}/cart`, action: "start" },
    {
      type: "navigation",
      t: 0,
      url: `${shop}/cart`,
      navigationType: "load",
      title: "Cart · Acme Shop",
    },
    {
      type: "click",
      t: 1800,
      url: `${shop}/cart`,
      target: {
        tag: "button",
        role: "button",
        name: "Proceed to checkout",
        testId: "checkout-cta",
      },
    },
    {
      type: "navigation",
      t: 2100,
      url: checkout,
      navigationType: "push",
      title: "Checkout · Acme Shop",
    },
    {
      type: "click",
      t: 4200,
      url: checkout,
      target: { tag: "input", inputType: "email", label: "Email", id: "email" },
    },
    {
      type: "input",
      t: 5300,
      url: checkout,
      target: { tag: "input", inputType: "email", label: "Email", id: "email" },
    },
    {
      type: "input",
      t: 7900,
      url: checkout,
      target: { tag: "input", inputType: "text", label: "Name on card" },
    },
    { type: "screenshot", t: 9000, url: checkout, ref: "shot-1" },
    {
      type: "click",
      t: 9800,
      url: checkout,
      target: { tag: "button", role: "button", name: "Pay now" },
    },
    {
      type: "network",
      t: 10100,
      url: checkout,
      method: "POST",
      requestUrl: "https://api.acme.test/v2/payments/intent",
      status: 500,
      statusText: "Internal Server Error",
      durationMs: 412,
      resourceType: "fetch",
    },
    {
      type: "console",
      t: 10150,
      url: checkout,
      level: "error",
      source: "unhandledrejection",
      message: "TypeError: Cannot read properties of undefined (reading 'clientSecret')",
      stack:
        "TypeError: Cannot read properties of undefined (reading 'clientSecret')\n    at confirmPayment (https://shop.acme.test/assets/checkout-4f2a1c.js:1:18234)\n    at async onSubmit (https://shop.acme.test/assets/checkout-4f2a1c.js:1:19102)",
    },
    {
      type: "click",
      t: 12900,
      url: checkout,
      target: { tag: "button", role: "button", name: "Pay now" },
    },
    {
      type: "network",
      t: 13200,
      url: checkout,
      method: "POST",
      requestUrl: "https://api.acme.test/v2/payments/intent",
      status: 500,
      statusText: "Internal Server Error",
      durationMs: 388,
      resourceType: "fetch",
    },
    { type: "screenshot", t: 14000, url: checkout, ref: "shot-2" },
    { type: "recording", t: 15200, url: checkout, action: "stop" },
  ];

  const now = Date.now();
  const at = (daysAgo: number) => new Date(now - daysAgo * 86400_000).toISOString();

  return [
    {
      status: "open",
      daysAgo: 0.1,
      screenshots: [
        { ref: "shot-1", t: 9000, error: false },
        { ref: "shot-2", t: 14000, error: true },
      ],
      submission: {
        title: "“Pay now” does nothing after entering card details",
        description:
          "On the checkout page the Pay now button shows a spinner for a second and then nothing happens. Clicking again repeats the same thing. Reproduced twice with a Visa test card.",
        expectedResult: "Payment is processed and the order confirmation page opens.",
        actualResult: "Spinner stops, no message is shown and the order is not placed.",
        pageUrl: checkout,
        pageTitle: "Checkout · Acme Shop",
        startedAt: at(0.1),
        durationMs: 15200,
        environment: env("142.0.7444.59", ["macOS", "15.1"], [1440, 900]),
        events: checkoutEvents,
        screenshots: [
          { ref: "shot-1", t: 9000, width: 960, height: 600 },
          { ref: "shot-2", t: 14000, width: 960, height: 600 },
        ],
      },
    },
    {
      status: "in_progress",
      daysAgo: 1.2,
      screenshots: [{ ref: "s1", t: 3200, error: true }],
      submission: {
        title: "Search results flash and disappear when typing quickly",
        description:
          "Typing “wireless headphones” fast in the header search shows results briefly, then an empty list.",
        expectedResult: "Results for the full query stay visible.",
        pageUrl: `${shop}/search?q=wireless`,
        pageTitle: "Search · Acme Shop",
        startedAt: at(1.2),
        durationMs: 6400,
        environment: env("141.0.7390.122", ["Windows", "11"], [1920, 1080]),
        events: [
          { type: "navigation", t: 0, url: `${shop}/`, navigationType: "load", title: "Acme Shop" },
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
            t: 1400,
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
            t: 2100,
            url: `${shop}/`,
            method: "GET",
            requestUrl: "https://api.acme.test/v2/search?q=wirel",
            status: 0,
            durationMs: 12,
            resourceType: "fetch",
            errorText: "AbortError: The user aborted a request.",
          },
          {
            type: "navigation",
            t: 2400,
            url: `${shop}/search?q=wireless`,
            navigationType: "replace",
          },
          {
            type: "console",
            t: 2500,
            url: `${shop}/search?q=wireless`,
            level: "warning",
            source: "console",
            message: 'Warning: Each child in a list should have a unique "key" prop.',
          },
          { type: "screenshot", t: 3200, url: `${shop}/search?q=wireless`, ref: "s1" },
        ],
        screenshots: [{ ref: "s1", t: 3200, width: 960, height: 600 }],
      },
    },
    {
      status: "open",
      daysAgo: 2.5,
      screenshots: [],
      submission: {
        title: "Admin: exporting orders as CSV returns 403",
        description:
          "As a store admin, Orders → Export CSV fails with a permissions error even though I can view orders.",
        pageUrl: "https://admin.acme.test/orders",
        pageTitle: "Orders · Acme Admin",
        startedAt: at(2.5),
        durationMs: 4100,
        environment: env("142.0.7444.59", ["macOS", "15.1"], [1512, 945]),
        events: [
          {
            type: "navigation",
            t: 0,
            url: "https://admin.acme.test/orders",
            navigationType: "load",
          },
          {
            type: "click",
            t: 1500,
            url: "https://admin.acme.test/orders",
            target: { tag: "button", role: "button", name: "Export CSV" },
          },
          {
            type: "network",
            t: 1700,
            url: "https://admin.acme.test/orders",
            method: "GET",
            requestUrl: "https://api.acme.test/v2/admin/orders/export?format=csv&token=[redacted]",
            status: 403,
            statusText: "Forbidden",
            durationMs: 95,
            resourceType: "xhr",
          },
          {
            type: "console",
            t: 1750,
            url: "https://admin.acme.test/orders",
            level: "error",
            source: "console",
            message: "Export failed: 403 Forbidden",
          },
        ],
        screenshots: [],
      },
    },
    {
      status: "resolved",
      daysAgo: 6,
      screenshots: [{ ref: "a", t: 2000, error: false }],
      submission: {
        title: "Product images overlap the price on small laptops",
        description:
          "At 1280×720 the gallery thumbnails overlap the price and the Add to cart button.",
        pageUrl: `${shop}/p/trail-runner-2`,
        pageTitle: "Trail Runner 2 · Acme Shop",
        startedAt: at(6),
        durationMs: 3000,
        environment: env("140.0.7339.207", ["Windows", "10"], [1280, 720]),
        events: [
          { type: "navigation", t: 0, url: `${shop}/p/trail-runner-2`, navigationType: "load" },
          { type: "viewport", t: 1200, url: `${shop}/p/trail-runner-2`, width: 1280, height: 720 },
          { type: "screenshot", t: 2000, url: `${shop}/p/trail-runner-2`, ref: "a" },
        ],
        screenshots: [{ ref: "a", t: 2000, width: 960, height: 600 }],
      },
    },
    {
      status: "closed",
      daysAgo: 12,
      screenshots: [],
      submission: {
        title: "Newsletter sign-up shows success but no email arrives",
        description:
          "Signed up from the footer form; success toast appears but no confirmation email after 30 minutes.",
        pageUrl: `${shop}/`,
        startedAt: at(12),
        durationMs: 2500,
        environment: env("139.0.7258.155", ["macOS", "14.6"], [1440, 900]),
        events: [
          { type: "navigation", t: 0, url: `${shop}/`, navigationType: "load" },
          {
            type: "click",
            t: 800,
            url: `${shop}/`,
            target: { tag: "input", inputType: "email", label: "Your email" },
          },
          {
            type: "input",
            t: 1200,
            url: `${shop}/`,
            target: { tag: "input", inputType: "email", label: "Your email" },
          },
          {
            type: "click",
            t: 1900,
            url: `${shop}/`,
            target: { tag: "button", role: "button", name: "Subscribe" },
          },
        ],
        screenshots: [],
      },
    },
  ];
}

/**
 * Creates a demo user, organization and sample reports. Safe to run repeatedly: does
 * nothing if the demo user already exists.
 */
export async function seedDemoData(
  ctx: AppContext,
  password = process.env.DEMO_PASSWORD ?? "reprodrop-demo",
) {
  const [existing] = await ctx.db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, DEMO_EMAIL))
    .limit(1);
  if (existing) return { created: false, email: DEMO_EMAIL, password };

  const { user, organization } = await signup(ctx.db, {
    name: "Demo Developer",
    email: DEMO_EMAIL,
    password,
  });
  await ctx.db
    .update(organizations)
    .set({ name: "Acme Shop (demo)" })
    .where(eq(organizations.id, organization.id));
  await ctx.db
    .update(projects)
    .set({ name: "Storefront", slug: "storefront" })
    .where(and(eq(projects.organizationId, organization.id), eq(projects.slug, "default")));
  await ctx.db
    .insert(projects)
    .values({ organizationId: organization.id, name: "Admin console", slug: "admin" });

  const items = demoReports().reverse();
  for (const [i, item] of items.entries()) {
    const createdAt = new Date(Date.now() - item.daysAgo * 86400_000);
    const report = await createReport(ctx.db, {
      organizationId: organization.id,
      reporterId: user.id,
      submission: item.submission,
      source: "demo",
      createdAt,
    });
    await ctx.db.insert(auditLogs).values({
      organizationId: organization.id,
      actorId: user.id,
      action: "report.create",
      targetType: "report",
      targetId: report.id,
      metadata: { number: report.number, via: "demo" },
      createdAt,
    });
    if (item.status !== "open") {
      await ctx.db.update(reports).set({ status: item.status }).where(eq(reports.id, report.id));
    }
    for (const shot of item.screenshots) {
      await saveScreenshot(ctx, {
        organizationId: organization.id,
        reportId: report.id,
        data: demoScreenshot(i, shot.error),
        clientRef: shot.ref,
        offsetMs: shot.t,
        originalName: `${shot.ref}.png`,
      });
    }
  }
  return { created: true, email: DEMO_EMAIL, password };
}
