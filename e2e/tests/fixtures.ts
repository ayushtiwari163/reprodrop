import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { test as base, chromium, type BrowserContext, type Worker } from "@playwright/test";

const EXTENSION_PATH = path.resolve(import.meta.dirname, "../../apps/extension/dist-e2e");

/** A small shop page with a real bug: Pay now logs an error, a request fails, and an exception is thrown. */
const BUGGY_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Checkout · Test shop</title></head>
<body>
  <h1>Checkout</h1>
  <label for="email">Email</label> <input id="email" type="email">
  <label for="password">Password</label> <input id="password" type="password">
  <label for="card">Card number</label> <input id="card" autocomplete="cc-number">
  <button id="pay" data-testid="pay-button">Pay now</button>
  <p id="status"></p>
  <script>
    document.getElementById("pay").addEventListener("click", async () => {
      document.getElementById("status").textContent = "Processing…";
      const res = await fetch("/api/payments?session_id=abc123secret", { method: "POST" });
      if (!res.ok) console.error("Payment failed with status " + res.status);
      setTimeout(() => { throw new TypeError("Cannot read properties of undefined (reading 'clientSecret')"); }, 0);
    });
  </script>
</body></html>`;

export interface Fixtures {
  context: BrowserContext;
  extensionId: string;
  serviceWorker: Worker;
  siteUrl: string;
}

export const test = base.extend<Fixtures>({
  // The extension needs a persistent context; Chromium's new headless mode supports extensions.
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext("", {
      channel: "chromium",
      args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`],
      viewport: { width: 1280, height: 800 },
    });
    // The extension opens its settings page on install. Wait for it and close it first, so it
    // can't take over a tab a test has just opened.
    for (let i = 0; i < 50; i++) {
      const options = context.pages().find((p) => p.url().includes("/options.html"));
      if (options) {
        await options.close();
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    await use(context);
    await context.close();
  },
  serviceWorker: async ({ context }, use) => {
    let [worker] = context.serviceWorkers();
    worker ??= await context.waitForEvent("serviceworker");
    await use(worker);
  },
  extensionId: async ({ serviceWorker }, use) => {
    await use(new URL(serviceWorker.url()).host);
  },
  siteUrl: async ({}, use) => {
    const server = http.createServer((req, res) => {
      if (req.url?.startsWith("/api/payments")) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "payment provider unavailable" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(BUGGY_PAGE);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    await use(`http://127.0.0.1:${port}`);
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  },
});

export const expect = test.expect;
