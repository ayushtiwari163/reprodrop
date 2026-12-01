import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Dialog, EmptyState, Panel, SpecimenLabel, specimenDate } from "@reprodrop/ui";
import { formatBytes, formatDuration, formatOffset } from "@reprodrop/shared";
import { shortUrl } from "../lib/format";
import type { Attachment, ReportDetail } from "../lib/types";
import { Timeline } from "./Timeline";

export function ReportSpecimen({ report }: { report: ReportDetail }) {
  const env = report.environment;
  const recorded = new Date(report.recordedAt);
  return (
    <SpecimenLabel
      refLabel={report.ref}
      rows={[
        { key: "Loc.", value: shortUrl(report.pageUrl), title: report.pageUrl },
        {
          key: "Date",
          value: `${specimenDate(recorded)} ${recorded.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}`,
          title: recorded.toISOString(),
        },
        ...(report.reporter ? [{ key: "Coll.", value: report.reporter.name }] : []),
        {
          key: "Det.",
          value: `${env.browserName} ${env.browserVersion.split(".")[0]} · ${env.osName}${env.osVersion ? ` ${env.osVersion}` : ""} · ${env.viewportWidth ?? "?"}×${env.viewportHeight ?? "?"}`,
        },
      ]}
    />
  );
}

export function EnvironmentTable({ report }: { report: ReportDetail }) {
  const env = report.environment;
  const rows: Array<[string, ReactNode]> = [
    [
      "Page",
      <a href={report.pageUrl} target="_blank" rel="noreferrer noopener" className="mono-link">
        {report.pageUrl}
      </a>,
    ],
    ...(report.pageTitle ? ([["Title", report.pageTitle]] as Array<[string, ReactNode]>) : []),
    ["Browser", `${env.browserName} ${env.browserVersion}`],
    ["OS", `${env.osName}${env.osVersion ? ` ${env.osVersion}` : ""}`],
    [
      "Viewport",
      `${env.viewportWidth ?? "?"} × ${env.viewportHeight ?? "?"}${env.devicePixelRatio ? ` @${env.devicePixelRatio}x` : ""}`,
    ],
    ...(env.screenWidth
      ? ([["Screen", `${env.screenWidth} × ${env.screenHeight}`]] as Array<[string, ReactNode]>)
      : []),
    ...(env.language ? ([["Language", env.language]] as Array<[string, ReactNode]>) : []),
    ...(env.timezone ? ([["Time zone", env.timezone]] as Array<[string, ReactNode]>) : []),
    ...(env.colorScheme ? ([["Color scheme", env.colorScheme]] as Array<[string, ReactNode]>) : []),
    ["Recorded", new Date(report.recordedAt).toLocaleString()],
    ["Duration", formatDuration(report.durationMs)],
    ...(env.extensionVersion
      ? ([["Extension", env.extensionVersion]] as Array<[string, ReactNode]>)
      : []),
  ];
  return (
    <dl className="kv">
      {rows.map(([k, v]) => (
        <div key={k} className="kv__row">
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
      <div className="kv__row kv__row--full">
        <dt>User agent</dt>
        <dd>
          <code className="ua">{env.userAgent}</code>
        </dd>
      </div>
    </dl>
  );
}

export function ConsoleErrors({ report }: { report: ReportDetail }) {
  const errors = report.events.filter((e) => e.type === "console");
  if (!errors.length) return <p className="muted panel-empty">No console errors were recorded.</p>;
  return (
    <ul className="evidence-list">
      {errors.map((e, i) =>
        e.type === "console" ? (
          <li key={i} className="evidence" data-tone={e.level === "error" ? "error" : "warn"}>
            <div className="evidence__head">
              <span className="evidence__time">{formatOffset(e.t)}</span>
              <span className="evidence__kind">
                {e.level === "error"
                  ? e.source === "console"
                    ? "console.error"
                    : e.source === "uncaught"
                      ? "Uncaught"
                      : "Unhandled rejection"
                  : "Warning"}
              </span>
            </div>
            <code className="evidence__message">{e.message}</code>
            {e.stack ? (
              <details className="evidence__stack">
                <summary>Stack trace</summary>
                <pre className="rd-code">{e.stack}</pre>
              </details>
            ) : null}
          </li>
        ) : null,
      )}
    </ul>
  );
}

export function FailedRequests({ report }: { report: ReportDetail }) {
  const requests = report.events.filter((e) => e.type === "network");
  if (!requests.length)
    return <p className="muted panel-empty">No failed requests were recorded.</p>;
  return (
    <ul className="evidence-list">
      {requests.map((e, i) =>
        e.type === "network" ? (
          <li key={i} className="evidence" data-tone="warn">
            <div className="evidence__head">
              <span className="evidence__time">{formatOffset(e.t)}</span>
              <code className="http-status">
                {e.method} {e.status || "network error"}
              </code>
              <span className="evidence__kind">
                {e.resourceType} · {e.durationMs} ms
              </span>
            </div>
            <code className="evidence__message evidence__message--url">{e.requestUrl}</code>
            {e.errorText ? <p className="muted">{e.errorText}</p> : null}
          </li>
        ) : null,
      )}
    </ul>
  );
}

export function ScreenshotGallery({
  attachments,
  onOpen,
}: {
  attachments: Attachment[];
  onOpen: (index: number) => void;
}) {
  if (!attachments.length) {
    return (
      <EmptyState title="No screenshots">The reporter didn't attach any screenshots.</EmptyState>
    );
  }
  return (
    <ul className="gallery">
      {attachments.map((a, i) => (
        <li key={a.id}>
          <button type="button" className="gallery__item" onClick={() => onOpen(i)}>
            <img
              src={a.url}
              alt={`Screenshot ${i + 1}${a.offsetMs !== null ? ` at ${formatOffset(a.offsetMs)}` : ""}`}
              loading="lazy"
            />
            <span className="gallery__caption">
              <span>{a.offsetMs !== null ? formatOffset(a.offsetMs) : a.filename}</span>
              <span>
                {a.width && a.height ? `${a.width}×${a.height}` : formatBytes(a.sizeBytes)}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function Lightbox({
  attachments,
  index,
  onClose,
  onIndex,
}: {
  attachments: Attachment[];
  index: number | null;
  onClose: () => void;
  onIndex: (i: number) => void;
}) {
  const current = index !== null ? attachments[index] : undefined;
  return (
    <Dialog
      open={index !== null}
      onClose={onClose}
      title={current ? `Screenshot ${index! + 1} of ${attachments.length}` : "Screenshot"}
    >
      {current ? (
        <div
          className="lightbox"
          onKeyDown={(e) => {
            if (e.key === "ArrowRight" && index! < attachments.length - 1) onIndex(index! + 1);
            if (e.key === "ArrowLeft" && index! > 0) onIndex(index! - 1);
          }}
        >
          <img src={current.url} alt={`Screenshot ${index! + 1}`} />
          <div className="lightbox__bar">
            <button
              type="button"
              className="rd-btn rd-btn--sm"
              disabled={index === 0}
              onClick={() => onIndex(index! - 1)}
            >
              <ChevronLeft aria-hidden="true" /> Previous
            </button>
            <a className="rd-btn rd-btn--sm" href={current.url} target="_blank" rel="noreferrer">
              Open full size
            </a>
            <button
              type="button"
              className="rd-btn rd-btn--sm"
              disabled={index === attachments.length - 1}
              onClick={() => onIndex(index! + 1)}
            >
              Next <ChevronRight aria-hidden="true" />
            </button>
            <button type="button" className="rd-btn rd-btn--sm rd-btn--ghost" onClick={onClose}>
              <X aria-hidden="true" /> Close
            </button>
          </div>
        </div>
      ) : null}
    </Dialog>
  );
}

/** The evidence body of a report, shared by the dashboard and public share pages. */
export function ReportBody({
  report,
  sidebar,
  extra,
}: {
  report: ReportDetail;
  sidebar?: ReactNode;
  extra?: ReactNode;
}) {
  const [lightbox, setLightbox] = useState<number | null>(null);
  const openByAttachment = (a: Attachment) =>
    setLightbox(report.attachments.findIndex((x) => x.id === a.id));

  return (
    <div className="report-layout">
      <div className="report-layout__main">
        <Panel title="Description">
          {report.description ? (
            <p className="prose">{report.description}</p>
          ) : (
            <p className="muted">No description provided.</p>
          )}
          {report.expectedResult || report.actualResult ? (
            <div className="expected-actual">
              {report.expectedResult ? (
                <div>
                  <h3>Expected</h3>
                  <p className="prose">{report.expectedResult}</p>
                </div>
              ) : null}
              {report.actualResult ? (
                <div>
                  <h3>Actual</h3>
                  <p className="prose">{report.actualResult}</p>
                </div>
              ) : null}
            </div>
          ) : null}
        </Panel>

        <Panel title="Steps to reproduce" count={report.steps.length}>
          {report.steps.length ? (
            <ol className="repro-steps">
              {report.steps.map((step, i) => (
                <li key={i}>{step}</li>
              ))}
            </ol>
          ) : (
            <p className="muted">No steps were recorded.</p>
          )}
        </Panel>

        <Panel
          title="Screenshots"
          count={report.attachments.length}
          flush={!report.attachments.length}
        >
          <ScreenshotGallery attachments={report.attachments} onOpen={setLightbox} />
        </Panel>

        <Panel title="Timeline" count={report.events.length}>
          <Timeline
            events={report.events}
            attachments={report.attachments}
            onOpenScreenshot={openByAttachment}
          />
        </Panel>

        {extra}
      </div>

      <aside className="report-layout__side" aria-label="Technical details">
        {sidebar}
        <Panel title="Console errors" count={report.consoleErrorCount}>
          <ConsoleErrors report={report} />
        </Panel>
        <Panel title="Failed requests" count={report.networkErrorCount}>
          <FailedRequests report={report} />
        </Panel>
        <Panel title="Environment">
          <EnvironmentTable report={report} />
        </Panel>
      </aside>

      <Lightbox
        attachments={report.attachments}
        index={lightbox}
        onClose={() => setLightbox(null)}
        onIndex={setLightbox}
      />
    </div>
  );
}
