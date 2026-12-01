/** Hard limits applied on both the extension and the server. */
export const LIMITS = {
  titleMax: 200,
  descriptionMax: 5000,
  resultMax: 2000,
  stepsMax: 100,
  stepMax: 300,
  eventsMax: 2000,
  screenshotsMax: 10,
  urlMax: 2048,
  consoleMessageMax: 2000,
  stackMax: 4000,
  elementTextMax: 80,
  selectorMax: 300,
  playwrightScriptMax: 50_000,
  excludedPatternsMax: 100,
  excludedPatternMax: 300,
} as const;

/** Image types accepted for screenshot attachments. Verified by magic bytes server-side. */
export const ALLOWED_ATTACHMENT_MIME_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export type AllowedAttachmentMimeType = (typeof ALLOWED_ATTACHMENT_MIME_TYPES)[number];

export const REPORT_STATUSES = ["open", "in_progress", "resolved", "closed"] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

export const REPORT_STATUS_LABELS: Record<ReportStatus, string> = {
  open: "Open",
  in_progress: "In progress",
  resolved: "Resolved",
  closed: "Closed",
};

export const MEMBER_ROLES = ["owner", "admin", "member"] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];

/** Share link lifetimes offered in the UI, in hours. */
export const SHARE_LINK_DURATIONS_HOURS = [1, 24, 168, 720] as const;

/** Prefix for personal API tokens, so leaked tokens are easy to recognise and scan for. */
export const API_TOKEN_PREFIX = "rdp_";
