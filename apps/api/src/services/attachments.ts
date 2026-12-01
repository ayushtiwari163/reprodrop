import { randomUUID } from "node:crypto";
import { and, count, eq } from "drizzle-orm";
import { reportAttachments, type ReportAttachment } from "@reprodrop/database";
import { LIMITS, sanitizeFilename } from "@reprodrop/shared";
import type { AppContext } from "../context";
import { sha256, signResource } from "../lib/crypto";
import { AppError, badRequest } from "../lib/errors";
import { EXTENSION_FOR_MIME, imageDimensions, sniffImageType } from "../lib/files";

export function storageKeyFor(organizationId: string, reportId: string, ext: string): string {
  return `orgs/${organizationId}/reports/${reportId}/${randomUUID()}.${ext}`;
}

export interface SaveScreenshotInput {
  organizationId: string;
  reportId: string;
  data: Buffer;
  clientRef?: string;
  offsetMs?: number;
  originalName?: string;
}

/**
 * Stores an uploaded screenshot after verifying it really is a PNG/JPEG/WebP image
 * (by magic bytes) and within the per-report limit. Filenames from the client are
 * only used for display; storage keys are random.
 */
export async function saveScreenshot(
  ctx: AppContext,
  input: SaveScreenshotInput,
): Promise<ReportAttachment> {
  if (input.data.length === 0) throw badRequest("The uploaded file is empty.");
  if (input.data.length > ctx.config.MAX_UPLOAD_BYTES) {
    throw new AppError(
      413,
      "file_too_large",
      `Screenshots must be smaller than ${Math.floor(ctx.config.MAX_UPLOAD_BYTES / 1024 / 1024)} MB.`,
    );
  }
  const mimeType = sniffImageType(input.data);
  if (!mimeType)
    throw new AppError(
      415,
      "unsupported_type",
      "Only PNG, JPEG and WebP screenshots are accepted.",
    );

  const [existing] = await ctx.db
    .select({ n: count() })
    .from(reportAttachments)
    .where(
      and(
        eq(reportAttachments.reportId, input.reportId),
        eq(reportAttachments.organizationId, input.organizationId),
      ),
    );
  if ((existing?.n ?? 0) >= LIMITS.screenshotsMax) {
    throw badRequest(`A report can have at most ${LIMITS.screenshotsMax} screenshots.`);
  }

  const ext = EXTENSION_FOR_MIME[mimeType];
  const key = storageKeyFor(input.organizationId, input.reportId, ext);
  const dims = imageDimensions(input.data, mimeType);
  await ctx.storage.put(key, input.data, mimeType);
  try {
    const [row] = await ctx.db
      .insert(reportAttachments)
      .values({
        organizationId: input.organizationId,
        reportId: input.reportId,
        kind: "screenshot",
        clientRef: input.clientRef?.slice(0, 64) ?? null,
        storageKey: key,
        filename: sanitizeFilename(input.originalName ?? `screenshot.${ext}`, `screenshot.${ext}`),
        mimeType,
        sizeBytes: input.data.length,
        width: dims?.width ?? null,
        height: dims?.height ?? null,
        sha256: sha256(input.data),
        offsetMs: input.offsetMs ?? null,
      })
      .returning();
    return row!;
  } catch (error) {
    await ctx.storage.delete(key).catch(() => undefined);
    throw error;
  }
}

/** A short-lived URL that serves the file without a session (used by <img> and share pages). */
export function signedAttachmentUrl(
  ctx: AppContext,
  attachmentId: string,
  ttlSeconds = ctx.config.SIGNED_URL_TTL_SECONDS,
): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const sig = signResource(ctx.config.appSecret, attachmentId, exp);
  return `/api/attachments/${attachmentId}?exp=${exp}&sig=${sig}`;
}

export function presentAttachment(ctx: AppContext, a: ReportAttachment, ttlSeconds?: number) {
  return {
    id: a.id,
    kind: a.kind,
    clientRef: a.clientRef,
    filename: a.filename,
    mimeType: a.mimeType,
    sizeBytes: a.sizeBytes,
    width: a.width,
    height: a.height,
    offsetMs: a.offsetMs,
    createdAt: a.createdAt,
    url: signedAttachmentUrl(ctx, a.id, ttlSeconds),
  };
}
