import { expect, test, type Page } from "@playwright/test";

const PAGES = ["", "demo/", "hosted/", "privacy/"];

/** Every request the page makes must go to the site itself: no fonts, scripts or pixels from elsewhere. */
function trackRequests(page: Page) {
  const foreign: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.protocol !== "data:" && url.host !== "127.0.0.1:4330") foreign.push(request.url());
  });
  return foreign;
}

function trackErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  return errors;
}

for (const path of PAGES) {
  test.describe(`/${path}`, () => {
    test("loads with one h1, metadata, no errors and no third-party requests", async ({ page }) => {
      const foreign = trackRequests(page);
      const errors = trackErrors(page);
      const response = await page.goto(path, { waitUntil: "networkidle" });
      expect(response?.status()).toBe(200);
      await expect(page.locator("h1")).toHaveCount(1);
      await expect(page).toHaveTitle(/ReproDrop/);
      expect(await page.locator('meta[name="description"]').getAttribute("content")).toBeTruthy();
      expect(await page.locator('link[rel="canonical"]').getAttribute("href")).toMatch(
        /^https:\/\/ayushtiwari163\.github\.io\/reprodrop\//,
      );
      expect(await page.locator('meta[property="og:image"]').getAttribute("content")).toMatch(
        /\/og\.png$/,
      );
      expect(errors).toEqual([]);
      expect(foreign).toEqual([]);
    });

    test("allows no inline scripts and states a Content-Security-Policy", async ({ page }) => {
      await page.goto(path);
      const csp = await page
        .locator('meta[http-equiv="Content-Security-Policy"]')
        .getAttribute("content");
      expect(csp).toContain("script-src 'self'");
      expect(csp).toContain("object-src 'none'");
      const inline = await page
        .locator('script:not([src]):not([type="application/ld+json"])')
        .count();
      expect(inline).toBe(0);
      await expect(page.locator("[style]")).toHaveCount(0);
    });

    test("internal links and anchors resolve", async ({ page, request }) => {
      await page.goto(path);
      const hrefs = await page.locator("a[href]").evaluateAll((links) =>
        links.map((a) => ({
          href: (a as HTMLAnchorElement).href,
          raw: a.getAttribute("href") ?? "",
        })),
      );
      const origin = new URL(page.url()).origin;
      const checked = new Set<string>();
      for (const { href, raw } of hrefs) {
        expect(raw, "no empty or placeholder links").not.toMatch(/^(#?|javascript:.*|.*<.*>.*)$/);
        const url = new URL(href);
        if (url.origin !== origin) {
          expect(url.protocol, `${href} uses https`).toMatch(/^(https|mailto):$/);
          continue;
        }
        if (url.hash && url.pathname === new URL(page.url()).pathname) {
          await expect(page.locator(url.hash), `anchor ${url.hash}`).toHaveCount(1);
          continue;
        }
        const target = url.origin + url.pathname;
        if (checked.has(target)) continue;
        checked.add(target);
        const response = await request.get(target);
        expect(response.status(), target).toBe(200);
        if (url.hash) {
          const html = await response.text();
          expect(html, `anchor ${url.hash} on ${url.pathname}`).toContain(
            `id="${url.hash.slice(1)}"`,
          );
        }
      }
    });

    test("every image has alt text and loads", async ({ page }) => {
      await page.goto(path);
      // The lightbox's image is filled in when it opens; hidden walkthrough steps load when shown.
      const images = page.locator("main img:not(dialog img)");
      for (const img of await images.all()) {
        expect(await img.getAttribute("alt")).toBeTruthy();
        if (!(await img.isVisible())) continue;
        await img.scrollIntoViewIfNeeded();
        await expect
          .poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0))
          .toBe(true);
      }
    });

    test("does not scroll sideways", async ({ page }) => {
      await page.goto(path);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    });
  });
}

test.describe("home page", () => {
  test("primary calls to action exist and point somewhere real", async ({ page }) => {
    await page.goto("");
    for (const name of [
      "cta/selfhost-hero",
      "cta/github-hero",
      "cta/demo-hero",
      "cta/extension-zip",
      "cta/selfhost-copy",
    ]) {
      await expect(page.locator(`[data-track="${name}"]`), name).toHaveCount(1);
    }
    await expect(page.locator('[data-track="cta/github-hero"]')).toHaveAttribute(
      "href",
      "https://github.com/ayushtiwari163/reprodrop",
    );
    await expect(page.locator('[data-track="cta/extension-zip"]')).toHaveAttribute(
      "href",
      /github\.com\/ayushtiwari163\/reprodrop\/releases/,
    );
  });

  test("the quick-start copy button copies the commands", async ({
    page,
    context,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "clipboard permissions are Chromium-only");
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("");
    const button = page.locator('[data-copy="quickstart"]');
    await button.click();
    await expect(button).toHaveText("Copied");
    const shown = (await page.locator("#quickstart").innerText()).trim();
    expect(shown).toContain("docker compose up");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(shown);
  });

  test("the demo video has English captions and its files exist", async ({ page, request }) => {
    await page.goto("");
    const video = page.locator('video[data-track="cta/demo-play"]');
    const track = video.locator('track[kind="captions"][srclang="en"]');
    await expect(track).toHaveCount(1);
    for (const src of [
      await video.locator("source").getAttribute("src"),
      await track.getAttribute("src"),
      await video.getAttribute("poster"),
    ]) {
      expect(src).toBeTruthy();
      expect((await request.get(src!)).status(), src!).toBe(200);
    }
    expect(await (await request.get((await track.getAttribute("src"))!)).text()).toMatch(/^WEBVTT/);
  });

  test("screenshots open in a lightbox and close with Escape", async ({ page }) => {
    await page.goto("");
    const first = page.locator("a[data-lightbox]").first();
    await first.scrollIntoViewIfNeeded();
    await first.click();
    const dialog = page.locator("dialog#lightbox");
    await expect(dialog).toBeVisible();
    await expect(dialog.locator("img")).toHaveAttribute("src", /\.webp$/);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });

  test("makes no claims the project can't back", async ({ page }) => {
    await page.goto("");
    const text = (await page.locator("body").innerText()).toLowerCase();
    for (const phrase of [
      "trusted by",
      "testimonial",
      "customers love",
      "★",
      "5-star",
      "stars on github",
    ]) {
      expect(text, phrase).not.toContain(phrase);
    }
  });
});

test("demo walkthrough moves between steps", async ({ page }) => {
  await page.goto("demo/");
  const steps = page.locator("[data-step]");
  const visible = page.locator("[data-step]:visible");
  await expect(visible).toHaveCount(1);
  await expect(steps.nth(0)).toBeVisible();
  await expect(page.locator("[data-prev]")).toBeDisabled();
  await page.locator("[data-next]").click();
  await expect(steps.nth(1)).toBeVisible();
  await page.locator("[data-goto]").last().click();
  await expect(steps.last()).toBeVisible();
  await expect(page.locator("[data-next]")).toBeDisabled();
  await page.locator("[data-walkthrough]").press("ArrowLeft");
  await expect(steps.nth((await steps.count()) - 2)).toBeVisible();
  await expect(visible).toHaveCount(1);
});

test("the demo transcript matches the captions", async ({ page, request }) => {
  await page.goto("demo/");
  const vtt = await (await request.get("media/reprodrop-demo.vtt")).text();
  const cueCount = vtt.split(/\r?\n\r?\n/).filter((block) => block.includes("-->")).length;
  await expect(page.locator(".transcript li")).toHaveCount(cueCount);
});

test("unknown pages get the 404 page, which is not indexed", async ({ page, request }) => {
  const response = await request.get("404.html");
  expect(response.status()).toBe(200);
  await page.goto("404.html");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex");
  await expect(page.locator("a", { hasText: /home/i }).first()).toBeVisible();
});

test("sitemap lists every page except the 404", async ({ request }) => {
  const sitemap = await (await request.get("sitemap-0.xml")).text();
  for (const path of PAGES)
    expect(sitemap).toContain(`https://ayushtiwari163.github.io/reprodrop/${path}<`);
  expect(sitemap).not.toContain("404");
  expect(await (await request.get("robots.txt")).text()).toContain("sitemap-index.xml");
});
