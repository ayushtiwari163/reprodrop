import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Field, Input, SpecimenLabel, specimenDate } from "@reprodrop/ui";
import { ApiError, api, setCsrfToken } from "./api";
import { relativeTime, shortUrl } from "./format";

describe("format helpers", () => {
  it("describes relative times in plain words", () => {
    const now = new Date("2026-12-01T12:00:00Z").getTime();
    expect(relativeTime("2026-12-01T11:59:50Z", now)).toBe("just now");
    expect(relativeTime("2026-12-01T09:00:00Z", now)).toMatch(/3 hours ago/);
    expect(relativeTime("2026-11-30T12:00:00Z", now)).toMatch(/yesterday|1 day ago/);
  });

  it("shortens URLs for lists without losing the path", () => {
    expect(shortUrl("https://shop.example.com/checkout?token=x")).toBe(
      "shop.example.com/checkout?…",
    );
    expect(shortUrl("https://shop.example.com/")).toBe("shop.example.com");
    expect(shortUrl("not a url")).toBe("not a url");
  });

  it("writes collector-style specimen dates", () => {
    expect(specimenDate(new Date(2026, 11, 1))).toBe("1.XII.2026");
    expect(specimenDate(new Date(2025, 0, 9))).toBe("9.I.2025");
  });
});

describe("api client", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    setCsrfToken("");
  });

  it("sends the CSRF token on writes only", async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    setCsrfToken("csrf-1");
    await api("/api/things");
    await api("/api/things", { method: "POST", body: { a: 1 } });
    const [, getInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const [, postInit] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect((getInit.headers as Record<string, string>)["X-CSRF-Token"]).toBeUndefined();
    expect((postInit.headers as Record<string, string>)["X-CSRF-Token"]).toBe("csrf-1");
    expect(postInit.body).toBe('{"a":1}');
  });

  it("turns error responses into ApiError with field messages", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              error: {
                code: "bad_request",
                message: "Check the fields.",
                fields: { title: "Add a title." },
              },
            }),
            { status: 400 },
          ),
      ),
    );
    const error = await api("/api/reports", { method: "POST", body: {} }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 400,
      code: "bad_request",
      fields: { title: "Add a title." },
    });
  });

  it("explains when the server can't be reached", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))),
    );
    await expect(api("/api/health")).rejects.toMatchObject({ status: 0, code: "network_error" });
  });
});

describe("shared components", () => {
  it("connects field labels, hints and errors for assistive technology", () => {
    render(
      <Field label="Email" hint="We never share it." error="Enter a valid email address.">
        {(p) => <Input {...p} />}
      </Field>,
    );
    const input = screen.getByLabelText("Email");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    const describedBy = input.getAttribute("aria-describedby")!.split(" ");
    expect(describedBy.map((id) => document.getElementById(id)?.textContent)).toEqual([
      "We never share it.",
      "Enter a valid email address.",
    ]);
  });

  it("renders the specimen label as a labelled group", () => {
    render(
      <SpecimenLabel refLabel="RD-7" rows={[{ key: "Loc.", value: "shop.example.com/cart" }]} />,
    );
    const group = screen.getByRole("group", { name: "Specimen label for RD-7" });
    expect(group.textContent).toContain("shop.example.com/cart");
  });
});
