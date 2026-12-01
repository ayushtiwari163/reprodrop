import { z } from "zod";
import { LIMITS, REPORT_STATUSES } from "./constants";

/**
 * Wire format between the extension and the server. Every field is bounded so a
 * hostile page cannot make the extension submit unbounded data.
 */

const shortText = (max: number) => z.string().max(max);
const offsetMs = z
  .number()
  .int()
  .min(0)
  .max(24 * 60 * 60 * 1000);

export const elementDescriptorSchema = z.object({
  tag: z.string().max(40),
  role: z.string().max(40).optional(),
  name: shortText(LIMITS.elementTextMax).optional(),
  label: shortText(LIMITS.elementTextMax).optional(),
  testId: shortText(100).optional(),
  id: shortText(100).optional(),
  placeholder: shortText(LIMITS.elementTextMax).optional(),
  inputType: z.string().max(30).optional(),
  href: shortText(LIMITS.urlMax).optional(),
  selector: shortText(LIMITS.selectorMax).optional(),
});
export type ElementDescriptor = z.infer<typeof elementDescriptorSchema>;

const baseEvent = {
  t: offsetMs,
  url: shortText(LIMITS.urlMax),
};

export const clickEventSchema = z.object({
  ...baseEvent,
  type: z.literal("click"),
  target: elementDescriptorSchema,
});

/** An input was changed. The value is never captured, only which field changed. */
export const inputEventSchema = z.object({
  ...baseEvent,
  type: z.literal("input"),
  target: elementDescriptorSchema,
});

export const navigationEventSchema = z.object({
  ...baseEvent,
  type: z.literal("navigation"),
  navigationType: z.enum(["load", "push", "replace", "pop", "hash", "reload"]),
  title: shortText(200).optional(),
});

export const consoleEventSchema = z.object({
  ...baseEvent,
  type: z.literal("console"),
  level: z.enum(["error", "warning"]),
  source: z.enum(["console", "uncaught", "unhandledrejection"]),
  message: shortText(LIMITS.consoleMessageMax),
  stack: shortText(LIMITS.stackMax).optional(),
});

/** Metadata only: no headers, cookies or bodies are ever recorded. */
export const networkEventSchema = z.object({
  ...baseEvent,
  type: z.literal("network"),
  method: z.string().max(10),
  requestUrl: shortText(LIMITS.urlMax),
  status: z.number().int().min(0).max(999),
  statusText: shortText(100).optional(),
  durationMs: z
    .number()
    .int()
    .min(0)
    .max(10 * 60 * 1000),
  resourceType: z.enum(["fetch", "xhr"]),
  errorText: shortText(300).optional(),
});

export const screenshotEventSchema = z.object({
  ...baseEvent,
  type: z.literal("screenshot"),
  ref: z.string().max(64),
});

export const recordingEventSchema = z.object({
  ...baseEvent,
  type: z.literal("recording"),
  action: z.enum(["start", "pause", "resume", "stop"]),
});

export const viewportEventSchema = z.object({
  ...baseEvent,
  type: z.literal("viewport"),
  width: z.number().int().min(0).max(20000),
  height: z.number().int().min(0).max(20000),
});

export const reportEventSchema = z.discriminatedUnion("type", [
  clickEventSchema,
  inputEventSchema,
  navigationEventSchema,
  consoleEventSchema,
  networkEventSchema,
  screenshotEventSchema,
  recordingEventSchema,
  viewportEventSchema,
]);
export type ReportEvent = z.infer<typeof reportEventSchema>;
export type ReportEventType = ReportEvent["type"];
export type ClickEvent = z.infer<typeof clickEventSchema>;
export type InputEvent = z.infer<typeof inputEventSchema>;
export type NavigationEvent = z.infer<typeof navigationEventSchema>;
export type ConsoleEvent = z.infer<typeof consoleEventSchema>;
export type NetworkEvent = z.infer<typeof networkEventSchema>;
export type ScreenshotEvent = z.infer<typeof screenshotEventSchema>;

export const environmentSchema = z.object({
  userAgent: shortText(500),
  browserName: shortText(50),
  browserVersion: shortText(50),
  osName: shortText(50),
  osVersion: shortText(50).optional(),
  language: shortText(35).optional(),
  timezone: shortText(64).optional(),
  viewportWidth: z.number().int().min(0).max(20000),
  viewportHeight: z.number().int().min(0).max(20000),
  screenWidth: z.number().int().min(0).max(20000).optional(),
  screenHeight: z.number().int().min(0).max(20000).optional(),
  devicePixelRatio: z.number().min(0).max(10).optional(),
  colorScheme: z.enum(["light", "dark"]).optional(),
  extensionVersion: shortText(20).optional(),
});
export type ReportEnvironment = z.infer<typeof environmentSchema>;

export const screenshotMetaSchema = z.object({
  ref: z.string().min(1).max(64),
  t: offsetMs,
  width: z.number().int().min(0).max(20000).optional(),
  height: z.number().int().min(0).max(20000).optional(),
});

export const reportSubmissionSchema = z.object({
  title: z.string().trim().min(1, "Add a title.").max(LIMITS.titleMax),
  description: z.string().trim().max(LIMITS.descriptionMax).default(""),
  expectedResult: z.string().trim().max(LIMITS.resultMax).optional(),
  actualResult: z.string().trim().max(LIMITS.resultMax).optional(),
  projectId: z.uuid().optional(),
  pageUrl: z.string().min(1).max(LIMITS.urlMax),
  pageTitle: z.string().max(300).optional(),
  startedAt: z.iso.datetime(),
  durationMs: offsetMs,
  environment: environmentSchema,
  steps: z.array(z.string().trim().min(1).max(LIMITS.stepMax)).max(LIMITS.stepsMax).optional(),
  events: z.array(reportEventSchema).max(LIMITS.eventsMax),
  screenshots: z.array(screenshotMetaSchema).max(LIMITS.screenshotsMax).default([]),
});
export type ReportSubmission = z.infer<typeof reportSubmissionSchema>;
export type ReportSubmissionInput = z.input<typeof reportSubmissionSchema>;

export const reportStatusSchema = z.enum(REPORT_STATUSES);

export const reportUpdateSchema = z
  .object({
    title: z.string().trim().min(1).max(LIMITS.titleMax),
    description: z.string().trim().max(LIMITS.descriptionMax),
    expectedResult: z.string().trim().max(LIMITS.resultMax).nullable(),
    actualResult: z.string().trim().max(LIMITS.resultMax).nullable(),
    status: reportStatusSchema,
    steps: z.array(z.string().trim().min(1).max(LIMITS.stepMax)).max(LIMITS.stepsMax),
  })
  .partial();
export type ReportUpdate = z.infer<typeof reportUpdateSchema>;

export const reportListQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  status: reportStatusSchema.optional(),
  projectId: z.uuid().optional(),
  sort: z.enum(["newest", "oldest"]).default("newest"),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type ReportListQuery = z.infer<typeof reportListQuerySchema>;

export const privacySettingsSchema = z.object({
  retentionDays: z.number().int().min(1).max(3650).nullable(),
  allowShareLinks: z.boolean(),
  maxShareLinkHours: z
    .number()
    .int()
    .min(1)
    .max(24 * 90),
  excludedUrlPatterns: z
    .array(z.string().trim().min(1).max(LIMITS.excludedPatternMax))
    .max(LIMITS.excludedPatternsMax),
});
export type PrivacySettings = z.infer<typeof privacySettingsSchema>;

export const signupSchema = z.object({
  name: z.string().trim().min(1, "Enter your name.").max(100),
  email: z
    .email("Enter a valid email address.")
    .max(254)
    .transform((e) => e.toLowerCase()),
  password: z
    .string()
    .min(10, "Use at least 10 characters.")
    .max(200, "Use at most 200 characters."),
});

export const loginSchema = z.object({
  email: z
    .email("Enter a valid email address.")
    .max(254)
    .transform((e) => e.toLowerCase()),
  password: z.string().min(1, "Enter your password.").max(200),
});

/** Configuration the extension pulls from the server after authenticating. */
export interface ExtensionConfig {
  organization: { id: string; name: string };
  user: { id: string; name: string; email: string };
  projects: Array<{ id: string; name: string }>;
  excludedUrlPatterns: string[];
  limits: { maxScreenshots: number; maxUploadBytes: number; maxEvents: number };
  jira: { connected: boolean; autoCreate: boolean };
}
