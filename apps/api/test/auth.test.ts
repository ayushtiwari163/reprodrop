import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { asUser, createTestApp, createUser, json, resetDatabase, type TestApp } from "./helpers";

let t: TestApp;

beforeAll(async () => {
  t = await createTestApp();
});
afterAll(() => t.close());
beforeEach(() => resetDatabase(t.ctx));

function sessionCookie(res: {
  cookies: Array<{ name: string; value: string; httpOnly?: boolean; sameSite?: string }>;
}) {
  return res.cookies.find((c) => c.name === "rd_session");
}

describe("signup and login", () => {
  it("creates an account with a personal workspace and a secure session cookie", async () => {
    const res = await t.app.inject({
      method: "POST",
      url: "/api/auth/signup",
      payload: { name: "Ada Lovelace", email: "Ada@Example.com", password: "a-long-password" },
    });
    expect(res.statusCode).toBe(201);
    const body = json<{
      user: { email: string };
      organization: { name: string; role: string };
      csrfToken: string;
    }>(res);
    expect(body.user.email).toBe("ada@example.com");
    expect(body.organization).toMatchObject({ name: "Ada's workspace", role: "owner" });
    expect(body.csrfToken).toBeTruthy();
    const cookie = sessionCookie(res);
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.sameSite).toBe("Lax");

    const me = await t.app.inject({
      method: "GET",
      url: "/api/auth/me",
      cookies: { rd_session: cookie!.value },
    });
    expect(me.statusCode).toBe(200);
    expect(json<{ user: { name: string } }>(me).user.name).toBe("Ada Lovelace");
  });

  it("rejects duplicate emails and weak passwords with field messages", async () => {
    const payload = { name: "A", email: "dup@example.com", password: "a-long-password" };
    expect(
      (await t.app.inject({ method: "POST", url: "/api/auth/signup", payload })).statusCode,
    ).toBe(201);
    const dup = await t.app.inject({ method: "POST", url: "/api/auth/signup", payload });
    expect(dup.statusCode).toBe(409);
    const weak = await t.app.inject({
      method: "POST",
      url: "/api/auth/signup",
      payload: { ...payload, email: "x@example.com", password: "short" },
    });
    expect(weak.statusCode).toBe(400);
    expect(json<{ error: { fields: Record<string, string> } }>(weak).error.fields.password).toMatch(
      /10 characters/,
    );
  });

  it("logs in with the right password and gives a generic error otherwise", async () => {
    await t.app.inject({
      method: "POST",
      url: "/api/auth/signup",
      payload: { name: "B", email: "b@example.com", password: "a-long-password" },
    });
    const ok = await t.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { email: "B@example.com", password: "a-long-password" },
    });
    expect(ok.statusCode).toBe(200);
    const wrong = await t.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { email: "b@example.com", password: "nope-nope-nope" },
    });
    const unknown = await t.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { email: "zz@example.com", password: "nope-nope-nope" },
    });
    expect(wrong.statusCode).toBe(401);
    expect(unknown.statusCode).toBe(401);
    expect(json(wrong)).toEqual(json(unknown));
  });

  it("rate limits repeated login attempts", async () => {
    let last = 0;
    for (let i = 0; i < 12; i++) {
      last = (
        await t.app.inject({
          method: "POST",
          url: "/api/auth/login",
          payload: { email: "x@example.com", password: "x" },
        })
      ).statusCode;
    }
    expect(last).toBe(429);
  });

  it("logs out and invalidates the session", async () => {
    const user = await createUser(t.ctx);
    const req = asUser(t.app, user);
    expect((await req("POST", "/api/auth/logout")).statusCode).toBe(204);
    expect((await req("GET", "/api/auth/me")).statusCode).toBe(401);
  });

  it("refuses sign-up when it is disabled", async () => {
    const closed = await createTestApp({ ALLOW_SIGNUP: "false" });
    try {
      const res = await closed.app.inject({
        method: "POST",
        url: "/api/auth/signup",
        payload: { name: "C", email: "c@example.com", password: "a-long-password" },
      });
      expect(res.statusCode).toBe(403);
    } finally {
      await closed.close();
    }
  });
});

describe("CSRF protection", () => {
  it("requires the CSRF header on state-changing dashboard requests", async () => {
    const user = await createUser(t.ctx);
    const noHeader = await t.app.inject({
      method: "POST",
      url: "/api/projects",
      cookies: user.cookies,
      payload: { name: "Web" },
    });
    expect(noHeader.statusCode).toBe(403);
    const wrong = await t.app.inject({
      method: "POST",
      url: "/api/projects",
      cookies: user.cookies,
      headers: { "x-csrf-token": "forged" },
      payload: { name: "Web" },
    });
    expect(wrong.statusCode).toBe(403);
    expect((await asUser(t.app, user)("POST", "/api/projects", { name: "Web" })).statusCode).toBe(
      201,
    );
  });

  it("rejects requests from other origins in production", async () => {
    const prod = await createTestApp({
      NODE_ENV: "production",
      APP_SECRET: "x".repeat(48),
      ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
    });
    try {
      const user = await createUser(prod.ctx);
      const res = await prod.app.inject({
        method: "POST",
        url: "/api/projects",
        cookies: user.cookies,
        headers: { "x-csrf-token": user.csrf, origin: "https://evil.example" },
        payload: { name: "Web" },
      });
      expect(res.statusCode).toBe(403);
    } finally {
      await prod.close();
    }
  });
});

describe("authentication boundaries", () => {
  it("does not accept API tokens on dashboard routes or cookies on extension routes", async () => {
    const user = await createUser(t.ctx);
    const tokenOnDashboard = await t.app.inject({
      method: "GET",
      url: "/api/reports",
      headers: { authorization: `Bearer ${user.token}` },
    });
    expect(tokenOnDashboard.statusCode).toBe(401);
    const cookieOnExtension = await t.app.inject({
      method: "GET",
      url: "/api/v1/extension/config",
      cookies: user.cookies,
    });
    expect(cookieOnExtension.statusCode).toBe(401);
  });

  it("rejects revoked and unknown API tokens", async () => {
    const user = await createUser(t.ctx);
    const list = json<{ items: Array<{ id: string }> }>(
      await asUser(t.app, user)("GET", "/api/tokens"),
    );
    expect(
      (await asUser(t.app, user)("DELETE", `/api/tokens/${list.items[0]!.id}`)).statusCode,
    ).toBe(204);
    const revoked = await t.app.inject({
      method: "GET",
      url: "/api/v1/extension/config",
      headers: { authorization: `Bearer ${user.token}` },
    });
    expect(revoked.statusCode).toBe(401);
    expect(json<{ error: { message: string } }>(revoked).error.message).toMatch(
      /invalid, expired or revoked/,
    );
  });

  it("sends security headers", async () => {
    const res = await t.app.inject({ method: "GET", url: "/api/health" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(String(res.headers["content-security-policy"])).toContain("frame-ancestors 'none'");
  });
});
