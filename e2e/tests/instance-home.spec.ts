import { expect, test } from "@playwright/test";

// A self-hosted server's address shows what it is and how to get in, not a marketing page.
test("the server's home page says what it is and offers a way in", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "This is a ReproDrop server" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
  // The end-to-end server allows sign-up, so the link is offered.
  await expect(page.getByRole("link", { name: "Create account" })).toHaveAttribute(
    "href",
    "/signup",
  );
  await expect(page.getByRole("link", { name: "Get the browser extension" })).toHaveAttribute(
    "href",
    /github\.com\/ayushtiwari163\/reprodrop\/releases/,
  );
  await expect(page.getByRole("link", { name: "About ReproDrop ↗" })).toHaveAttribute(
    "href",
    "https://ayushtiwari163.github.io/reprodrop/",
  );
});
