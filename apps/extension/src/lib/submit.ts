import type {
  RecorderState,
  ReportDraft,
  SubmitProgress,
  SubmitResult,
} from "@reprodrop/capture-engine";
import {
  LIMITS,
  generateSteps,
  reportSubmissionSchema,
  sanitizeSubmission,
  type ReportEnvironment,
  type ReportSubmission,
} from "@reprodrop/shared";
import { ApiError, type ApiClient } from "./api";
import { dataUrlToBlob, extensionForMime, imageSizeFromDataUrl } from "./images";

export class SubmitError extends Error {
  constructor(
    message: string,
    public readonly fields?: Record<string, string>,
    public readonly kind?: string,
  ) {
    super(message);
    this.name = "SubmitError";
  }
}

/** Builds the wire payload from the recording and the reviewer's edits. */
export function buildSubmission(
  state: RecorderState,
  draft: ReportDraft,
  environment: ReportEnvironment,
  screenshotDims: Record<string, { width: number; height: number } | null> = {},
): ReportSubmission {
  if (!state.startedAt) throw new SubmitError("There's no recording to submit.");
  const steps = (draft.steps.length ? draft.steps : generateSteps(state.events, state.startUrl))
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, LIMITS.stepsMax);
  const submission: ReportSubmission = {
    title: draft.title.trim(),
    description: draft.description.trim(),
    ...(draft.expectedResult.trim() ? { expectedResult: draft.expectedResult.trim() } : {}),
    ...(draft.actualResult.trim() ? { actualResult: draft.actualResult.trim() } : {}),
    ...(draft.projectId ? { projectId: draft.projectId } : {}),
    pageUrl: state.startUrl,
    ...(state.startTitle ? { pageTitle: state.startTitle.slice(0, 300) } : {}),
    startedAt: new Date(state.startedAt).toISOString(),
    durationMs: Math.max(0, (state.stoppedAt ?? state.startedAt) - state.startedAt),
    environment,
    steps,
    events: state.events,
    screenshots: state.screenshots.map((s) => {
      const dims = screenshotDims[s.ref];
      return { ref: s.ref, t: s.t, ...(dims ? { width: dims.width, height: dims.height } : {}) };
    }),
  };
  // Re-run the same validation the server applies, so problems surface with field messages.
  const parsed = reportSubmissionSchema.safeParse(submission);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of parsed.error.issues) fields[issue.path.join(".") || "_"] ??= issue.message;
    throw new SubmitError(
      fields.title ? fields.title : "Some fields need attention.",
      fields,
      "validation",
    );
  }
  return sanitizeSubmission(parsed.data);
}

export interface SubmitDeps {
  api: ApiClient;
  /** Returns the data URL of a stored screenshot, or null if it's gone. */
  loadScreenshot: (ref: string) => Promise<string | null>;
  /** Persists progress so a retry resumes instead of creating a duplicate report. */
  saveProgress: (progress: SubmitProgress) => Promise<void>;
}

/**
 * Sends a report: create → upload each screenshot → complete. Progress is saved after
 * each step; when `previous` is given (a retry), finished steps are skipped.
 */
export async function submitRecording(
  submission: ReportSubmission,
  state: RecorderState,
  deps: SubmitDeps,
  previous: SubmitProgress | null,
): Promise<SubmitResult> {
  try {
    let progress: SubmitProgress;
    if (previous) {
      progress = { ...previous, uploadedRefs: [...previous.uploadedRefs] };
    } else {
      const created = await deps.api.createReport(submission);
      progress = {
        reportId: created.id,
        ref: created.ref,
        url: created.url,
        uploadedRefs: [],
        completed: false,
      };
      await deps.saveProgress(progress);
    }

    for (const shot of state.screenshots) {
      if (progress.uploadedRefs.includes(shot.ref)) continue;
      const dataUrl = await deps.loadScreenshot(shot.ref);
      if (!dataUrl) continue;
      const blob = dataUrlToBlob(dataUrl);
      await deps.api.uploadScreenshot(
        progress.reportId,
        shot.ref,
        shot.t,
        blob,
        `${shot.ref}.${extensionForMime(blob.type)}`,
      );
      progress.uploadedRefs.push(shot.ref);
      await deps.saveProgress(progress);
    }

    const completed = await deps.api.completeReport(progress.reportId);
    progress.completed = true;
    await deps.saveProgress(progress);
    return { id: completed.id, ref: completed.ref, url: completed.url, jira: completed.jira };
  } catch (error) {
    if (error instanceof ApiError) throw new SubmitError(error.message, error.fields, error.kind);
    if (error instanceof SubmitError) throw error;
    throw new SubmitError(`Submitting failed: ${(error as Error).message}`);
  }
}

export function screenshotDimensions(dataUrls: Record<string, string>) {
  return Object.fromEntries(
    Object.entries(dataUrls).map(([ref, url]) => [ref, imageSizeFromDataUrl(url)]),
  );
}
