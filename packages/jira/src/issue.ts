import {
  type AdfDocument,
  type AdfNode,
  bulletList,
  code,
  codeBlock,
  doc,
  heading,
  link,
  orderedList,
  paragraph,
  paragraphsFromText,
  rule,
  strong,
  text,
} from "./adf";

/** What ReproDrop knows about a report, in the shape the Jira description needs. */
export interface JiraReportInput {
  ref: string;
  title: string;
  description: string;
  expectedResult?: string | null;
  actualResult?: string | null;
  steps: string[];
  pageUrl: string;
  reportUrl: string;
  recordedAt: Date;
  environment: {
    browser: string;
    os: string;
    viewport: string;
    language?: string;
    timezone?: string;
  };
  consoleErrors: Array<{ message: string; stack?: string }>;
  failedRequests: Array<{ method: string; url: string; status: number; statusText?: string }>;
  screenshotCount: number;
}

const MAX_CONSOLE_ERRORS = 10;
const MAX_FAILED_REQUESTS = 15;
const MAX_LINE = 500;
/** Jira's description field accepts at most 32,767 characters. Leave headroom for markup. */
export const MAX_DESCRIPTION_TEXT = 30_000;
/** Jira summaries are single-line and limited to 255 characters. */
export const MAX_SUMMARY = 255;

function clip(value: string, max = MAX_LINE): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

export function buildIssueSummary(input: Pick<JiraReportInput, "ref" | "title">): string {
  const summary = `[${input.ref}] ${input.title}`.replace(/[\r\n]+/g, " ").trim();
  return clip(summary, MAX_SUMMARY);
}

export function buildIssueDescription(input: JiraReportInput): AdfDocument {
  const content: AdfNode[] = [];

  content.push(heading(3, "Summary"));
  content.push(paragraph(strong(input.title)));
  const description = paragraphsFromText(clip(input.description, 8000));
  content.push(
    ...(description.length ? description : [paragraph(text("No description provided."))]),
  );

  if (input.steps.length) {
    content.push(heading(3, "Steps to reproduce"));
    content.push(orderedList(input.steps.slice(0, 100).map((step) => text(clip(step, 300)))));
  }

  if (input.expectedResult) {
    content.push(heading(3, "Expected result"));
    content.push(...paragraphsFromText(clip(input.expectedResult, 2000)));
  }
  if (input.actualResult) {
    content.push(heading(3, "Actual result"));
    content.push(...paragraphsFromText(clip(input.actualResult, 2000)));
  }

  content.push(heading(3, "Environment"));
  const env = input.environment;
  const envItems: AdfNode[][] = [
    [...strong("Page: "), ...link(clip(input.pageUrl, 300), input.pageUrl)],
    [...strong("Browser: "), ...text(env.browser)],
    [...strong("OS: "), ...text(env.os)],
    [...strong("Viewport: "), ...text(env.viewport)],
    [...strong("Recorded: "), ...text(input.recordedAt.toISOString())],
  ];
  if (env.language) envItems.push([...strong("Language: "), ...text(env.language)]);
  if (env.timezone) envItems.push([...strong("Time zone: "), ...text(env.timezone)]);
  content.push(bulletList(envItems));

  content.push(heading(3, `Console errors (${input.consoleErrors.length})`));
  if (input.consoleErrors.length) {
    const shown = input.consoleErrors.slice(0, MAX_CONSOLE_ERRORS);
    content.push(bulletList(shown.map((e) => code(clip(e.message)))));
    const firstStack = shown.find((e) => e.stack)?.stack;
    if (firstStack) {
      content.push(paragraph(text("First stack trace:")));
      content.push(codeBlock(clip(firstStack, 3000)));
    }
    if (input.consoleErrors.length > shown.length) {
      content.push(
        paragraph(
          text(`…and ${input.consoleErrors.length - shown.length} more in the full report.`),
        ),
      );
    }
  } else {
    content.push(paragraph(text("None recorded.")));
  }

  content.push(heading(3, `Failed network requests (${input.failedRequests.length})`));
  if (input.failedRequests.length) {
    const shown = input.failedRequests.slice(0, MAX_FAILED_REQUESTS);
    content.push(
      bulletList(
        shown.map((r) => [
          ...code(`${r.method} ${r.status === 0 ? "network error" : r.status}`),
          ...text(` ${clip(r.url, 400)}`),
        ]),
      ),
    );
    if (input.failedRequests.length > shown.length) {
      content.push(
        paragraph(
          text(`…and ${input.failedRequests.length - shown.length} more in the full report.`),
        ),
      );
    }
  } else {
    content.push(paragraph(text("None recorded.")));
  }

  content.push(rule());
  const footer: AdfNode[][] = [
    text("Full report with timeline and screenshots: "),
    link(input.reportUrl, input.reportUrl),
  ];
  if (input.screenshotCount) {
    footer.push(
      text(
        ` (${input.screenshotCount} screenshot${input.screenshotCount === 1 ? "" : "s"} attached)`,
      ),
    );
  }
  content.push(paragraph(...footer));
  content.push(paragraph(text(`Filed with ReproDrop · ${input.ref}`)));

  return doc(content);
}

export interface CreateIssueOptions {
  projectId: string;
  issueTypeId: string;
  priorityId?: string;
}

/** Body for POST /rest/api/3/issue. */
export function buildCreateIssuePayload(input: JiraReportInput, options: CreateIssueOptions) {
  return {
    fields: {
      project: { id: options.projectId },
      issuetype: { id: options.issueTypeId },
      summary: buildIssueSummary(input),
      description: buildIssueDescription(input),
      ...(options.priorityId ? { priority: { id: options.priorityId } } : {}),
    },
  };
}
export type CreateIssuePayload = ReturnType<typeof buildCreateIssuePayload>;
