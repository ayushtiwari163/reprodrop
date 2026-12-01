import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  TINY_PNG,
  asExtension,
  asUser,
  createTestApp,
  createUser,
  json,
  multipartFile,
  resetDatabase,
  sampleSubmission,
  type TestApp,
  type TestUser,
} from "./helpers";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({ MAX_UPLOAD_BYTES: "4096" });
});
afterAll(() => t.close());
beforeEach(() => resetDatabase(t.ctx));

async function newReport(user: TestUser) {
  const res = await asExtension(t.app, user)("POST", "/api/v1/reports", sampleSubmission());
  return json<{ id: string }>(res).id;
}

function upload(
  user: TestUser,
  reportId: string,
  data: Buffer,
  query = "?ref=shot-1&t=1500",
  filename = "shot.png",
) {
  const body = multipartFile(data, filename);
  return t.app.inject({
    method: "POST",
    url: `/api/v1/reports/${reportId}/attachments${query}`,
    headers: { authorization: `Bearer ${user.token}`, ...body.headers },
    payload: body.payload,
  });
}

describe("screenshot uploads", () => {
  it("accepts a PNG, reads its size and serves it through a signed URL", async () => {
    const user = await createUser(t.ctx);
    const reportId = await newReport(user);
    const res = await upload(
      user,
      reportId,
      TINY_PNG,
      "?ref=shot-1&t=1500",
      "../../etc/passwd.png",
    );
    expect(res.statusCode).toBe(201);
    expect(json(res)).toMatchObject({ mimeType: "image/png", sizeBytes: TINY_PNG.length });

    const detail = json<{
      attachments: Array<{
        url: string;
        width: number;
        height: number;
        clientRef: string;
        offsetMs: number;
        filename: string;
      }>;
    }>(await asUser(t.app, user)("GET", `/api/reports/${reportId}`));
    const [attachment] = detail.attachments;
    expect(attachment).toMatchObject({ width: 4, height: 3, clientRef: "shot-1", offsetMs: 1500 });
    expect(attachment!.filename).not.toContain("/");
    expect([...t.storage.files.keys()][0]).toMatch(
      /^orgs\/[0-9a-f-]+\/reports\/[0-9a-f-]+\/[0-9a-f-]+\.png$/,
    );

    const file = await t.app.inject({ method: "GET", url: attachment!.url });
    expect(file.statusCode).toBe(200);
    expect(file.headers["content-type"]).toBe("image/png");
    expect(file.headers["x-content-type-options"]).toBe("nosniff");
    expect(file.rawPayload.equals(TINY_PNG)).toBe(true);
  });

  it("rejects tampered and expired signed URLs", async () => {
    const user = await createUser(t.ctx);
    const reportId = await newReport(user);
    await upload(user, reportId, TINY_PNG);
    const detail = json<{ attachments: Array<{ id: string; url: string }> }>(
      await asUser(t.app, user)("GET", `/api/reports/${reportId}`),
    );
    const url = new URL(detail.attachments[0]!.url, "http://x");
    const tampered = `${url.pathname}?exp=${Number(url.searchParams.get("exp")) + 1000}&sig=${url.searchParams.get("sig")}`;
    expect((await t.app.inject({ method: "GET", url: tampered })).statusCode).toBe(403);
    const expired = `${url.pathname}?exp=${Math.floor(Date.now() / 1000) - 10}&sig=${url.searchParams.get("sig")}`;
    expect((await t.app.inject({ method: "GET", url: expired })).statusCode).toBe(403);
    expect((await t.app.inject({ method: "GET", url: url.pathname })).statusCode).toBe(403);
  });

  it("rejects files that aren't images regardless of their name or declared type", async () => {
    const user = await createUser(t.ctx);
    const reportId = await newReport(user);
    const html = Buffer.from("<script>alert(1)</script>");
    const before = t.storage.files.size;
    const res = await upload(user, reportId, html);
    expect(res.statusCode).toBe(415);
    expect(t.storage.files.size).toBe(before);
  });

  it("enforces the size limit", async () => {
    const user = await createUser(t.ctx);
    const reportId = await newReport(user);
    const big = Buffer.concat([TINY_PNG, Buffer.alloc(8000)]);
    expect((await upload(user, reportId, big)).statusCode).toBe(413);
  });

  it("enforces the per-report screenshot limit", async () => {
    const user = await createUser(t.ctx);
    const reportId = await newReport(user);
    for (let i = 0; i < 10; i++)
      expect((await upload(user, reportId, TINY_PNG, `?ref=s${i}`)).statusCode).toBe(201);
    expect((await upload(user, reportId, TINY_PNG, "?ref=s11")).statusCode).toBe(400);
  });

  it("only lets the reporter add files, and only before the report is finalized", async () => {
    const owner = await createUser(t.ctx);
    const stranger = await createUser(t.ctx);
    const reportId = await newReport(owner);
    expect((await upload(stranger, reportId, TINY_PNG)).statusCode).toBe(404);
    const complete = await asExtension(t.app, owner)(
      "POST",
      `/api/v1/reports/${reportId}/complete`,
    );
    expect(complete.statusCode).toBe(200);
    expect((await upload(owner, reportId, TINY_PNG)).statusCode).toBe(400);
  });

  it("stops serving files of deleted reports", async () => {
    const user = await createUser(t.ctx);
    const reportId = await newReport(user);
    await upload(user, reportId, TINY_PNG);
    const detail = json<{ attachments: Array<{ url: string }> }>(
      await asUser(t.app, user)("GET", `/api/reports/${reportId}`),
    );
    await asUser(t.app, user)("DELETE", `/api/reports/${reportId}`);
    expect(
      (await t.app.inject({ method: "GET", url: detail.attachments[0]!.url })).statusCode,
    ).toBe(404);
  });
});
