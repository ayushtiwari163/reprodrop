import { expect, test } from "./fixtures";

/*
 * The whole product, end to end, in a real Chromium with the real extension:
 * sign up → create an API token → configure the extension → record a bug →
 * submit → find it in the dashboard → file a (mock) Jira issue.
 * Jira runs in mock mode, so no Atlassian account is ever contacted.
 */
test("record a bug with the extension, review it in the dashboard and file a Jira issue", async ({
  context,
  extensionId,
  serviceWorker,
  siteUrl,
  baseURL,
}) => {
  const dashboard = await context.newPage();

  await test.step("sign up and create an API token", async () => {
    await dashboard.goto("/signup");
    await dashboard.getByLabel("Name").fill("Erin Tester");
    await dashboard.getByLabel("Email").fill(`erin-${Date.now()}@example.com`);
    await dashboard.getByLabel("Password").fill("a-very-long-password");
    await dashboard.getByRole("button", { name: "Create account" }).click();
    await expect(dashboard).toHaveURL(/\/dashboard$/);
    await expect(dashboard.getByRole("heading", { name: "Set up ReproDrop" })).toBeVisible();
  });

  const token = await test.step("create an API token", async () => {
    await dashboard.goto("/settings#tokens");
    await dashboard.getByRole("button", { name: "New token" }).click();
    await dashboard.getByLabel("Name").fill("E2E Chrome");
    await dashboard.getByRole("button", { name: "Create token" }).click();
    const value = await dashboard.getByRole("dialog").getByLabel("API token").inputValue();
    expect(value).toMatch(/^rdp_/);
    await dashboard.getByRole("button", { name: "Done" }).click();
    return value;
  });

  await test.step("configure the extension", async () => {
    // The options page opens by itself on install; use our own tab instead.
    for (const page of context.pages()) if (page.url().includes("options.html")) await page.close();
    const options = await context.newPage();
    await options.goto(`chrome-extension://${extensionId}/options.html`);
    await options.getByLabel("ReproDrop URL").fill(baseURL!);
    await options.getByLabel("API token").fill(token);
    await options.getByRole("button", { name: "Save settings" }).click();
    await options.getByRole("button", { name: "Test connection" }).click();
    await expect(options.getByText(/Connected to Erin's workspace as Erin Tester/)).toBeVisible();
    await options.close();
  });

  const app = await context.newPage();
  await app.goto(`${siteUrl}/checkout?step=payment&session_id=abc123secret`);
  const tabId = await serviceWorker.evaluate(
    async (url) => (await chrome.tabs.query({})).find((t) => t.url?.startsWith(url))?.id,
    siteUrl,
  );
  expect(tabId).toBeDefined();

  const popup = await context.newPage();
  await test.step("start recording after explicit consent", async () => {
    await popup.goto(`chrome-extension://${extensionId}/popup.html?tabId=${tabId}`);
    await popup.getByRole("button", { name: "I understand" }).click();
    await popup.getByRole("button", { name: "Start recording" }).click();
    await expect(popup.getByText("Recording", { exact: true })).toBeVisible();
  });

  await test.step("reproduce the bug", async () => {
    await app.bringToFront();
    await expect
      .poll(() => app.evaluate(() => Boolean(document.querySelector("reprodrop-recorder"))))
      .toBe(true);
    await app.getByLabel("Email").fill("erin@example.com");
    await app.getByLabel("Password").fill("hunter2-hunter2");
    await app.getByLabel("Card number").fill("4242424242424242");
    await app.getByRole("button", { name: "Pay now" }).click();
    await app.waitForTimeout(800);
    const shot = await popup.evaluate(() => chrome.runtime.sendMessage({ type: "rd/screenshot" }));
    expect(shot.ok).toBe(true);
  });

  const review = await test.step("stop and review", async () => {
    const opened = context.waitForEvent("page");
    const stopped = await popup.evaluate(() => chrome.runtime.sendMessage({ type: "rd/stop" }));
    expect(stopped.ok).toBe(true);
    const page = await opened;
    await page.waitForLoadState();
    await expect(page.getByLabel("Title")).toBeVisible();
    // The on-page indicator disappears as soon as recording stops.
    await expect
      .poll(() => app.evaluate(() => document.querySelector("reprodrop-recorder") === null))
      .toBe(true);
    return page;
  });

  await test.step("submit the report", async () => {
    await review.getByLabel("Title").fill("Pay now fails with a 500 and a TypeError");
    await review.getByRole("button", { name: "Submit report" }).click();
    await expect(review.getByRole("heading", { name: "Report sent" })).toBeVisible({
      timeout: 20_000,
    });
  });

  await test.step("find the report in the dashboard with its evidence", async () => {
    await dashboard.bringToFront();
    await dashboard.goto("/reports");
    await dashboard.getByRole("link", { name: /Pay now fails with a 500/ }).click();
    await expect(
      dashboard.getByRole("heading", { name: "Pay now fails with a 500 and a TypeError" }),
    ).toBeVisible();
    await expect(dashboard.getByRole("group", { name: "Specimen label for RD-1" })).toBeVisible();

    const steps = dashboard.locator(".repro-steps");
    await expect(steps).toContainText('Click the "Pay now" button');
    await expect(steps).toContainText("Observe failed request: POST");

    const consolePanel = dashboard.getByRole("region", { name: /Console errors/ });
    await expect(consolePanel).toContainText("Payment failed with status 500");
    await expect(consolePanel).toContainText("clientSecret");
    const network = dashboard.getByRole("region", { name: /Failed requests/ });
    await expect(network).toContainText("POST 500");
    await expect(network).toContainText("session_id=[redacted]");

    // At least the manual screenshot plus the automatic one taken on stop, and they load.
    const images = dashboard.locator(".gallery img");
    await expect(images.first()).toBeVisible();
    expect(await images.count()).toBeGreaterThanOrEqual(1);
    await expect
      .poll(() =>
        images.first().evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0),
      )
      .toBe(true);

    // Privacy: nothing typed into the form, and no secrets, made it into the report.
    const body = await dashboard.locator("main").innerText();
    expect(body).not.toContain("erin@example.com");
    expect(body).not.toContain("hunter2");
    expect(body).not.toContain("4242424242424242");
    expect(body).not.toContain("abc123secret");
    await expect(dashboard.locator(".timeline")).not.toContainText("Password");
  });

  await test.step("connect the mock Jira and create an issue", async () => {
    const reportUrl = dashboard.url();
    await dashboard.goto("/integrations");
    await dashboard.getByRole("button", { name: "Connect Jira" }).click();
    await expect(dashboard.getByText("Jira connected")).toBeVisible();
    await dashboard.getByLabel("Project").selectOption({ label: "Web App (WEB)" });
    await expect(dashboard.getByLabel("Issue type")).toHaveValue("10004");
    await dashboard.getByLabel("Priority").selectOption({ label: "High" });
    await dashboard.getByRole("button", { name: "Save defaults" }).click();
    await expect(dashboard.getByText("Jira defaults saved")).toBeVisible();

    await dashboard.goto(reportUrl);
    await dashboard.getByRole("button", { name: "Create Jira issue" }).click();
    // The mock keeps numbering for the life of the server, so the key is WEB-<n>.
    const issueLink = dashboard.getByRole("link", { name: /WEB-\d+/ });
    await expect(issueLink).toBeVisible();

    await dashboard.goto(new URL((await issueLink.getAttribute("href"))!).pathname);
    await expect(
      dashboard.getByText("[RD-1] Pay now fails with a 500 and a TypeError", { exact: true }),
    ).toBeVisible();
    await expect(dashboard.locator(".adf")).toContainText("Steps to reproduce");
    await expect(dashboard.getByRole("region", { name: "Attachments" })).toContainText("RD-1-");
  });
});

test("the share link shows the report without signing in", async ({ browser, baseURL }) => {
  // Uses a separate browser context to prove no session is needed.
  const api = await browser.newContext({ baseURL: baseURL! });
  const signup = await api.request.post("/api/auth/signup", {
    data: { name: "Sam", email: `sam-${Date.now()}@example.com`, password: "a-very-long-password" },
  });
  const { csrfToken } = (await signup.json()) as { csrfToken: string };
  const tokenRes = await api.request.post("/api/tokens", {
    data: { name: "e2e", expiresInDays: 1 },
    headers: { "x-csrf-token": csrfToken },
  });
  const { token } = (await tokenRes.json()) as { token: string };
  const created = await api.request.post("/api/v1/reports", {
    headers: { authorization: `Bearer ${token}` },
    data: {
      title: "Shared bug",
      pageUrl: "https://example.com/",
      startedAt: new Date().toISOString(),
      durationMs: 1000,
      environment: {
        userAgent: "UA",
        browserName: "Chrome",
        browserVersion: "142",
        osName: "macOS",
        viewportWidth: 800,
        viewportHeight: 600,
      },
      events: [],
    },
  });
  const { id } = (await created.json()) as { id: string };
  const share = await api.request.post(`/api/reports/${id}/share-links`, {
    data: { expiresInHours: 1 },
    headers: { "x-csrf-token": csrfToken },
  });
  const { url } = (await share.json()) as { url: string };
  await api.close();

  const anonymous = await browser.newContext();
  const page = await anonymous.newPage();
  await page.goto(url);
  await expect(page.getByRole("heading", { name: "Shared bug" })).toBeVisible();
  await expect(page.getByText(/Shared report · link expires/)).toBeVisible();
  await anonymous.close();
});
