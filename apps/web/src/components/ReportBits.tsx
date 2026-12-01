import { Camera, CircleX, Unplug } from "lucide-react";
import { Link } from "react-router";
import { StatusPin, Tag } from "@reprodrop/ui";
import type { ReportStatus } from "@reprodrop/shared";
import { plural, relativeTime, shortUrl } from "../lib/format";

/** The small evidence counters shown next to a report in lists. */
export function Signals({
  consoleErrorCount,
  networkErrorCount,
  screenshotCount,
}: {
  consoleErrorCount: number;
  networkErrorCount: number;
  screenshotCount?: number;
}) {
  if (!consoleErrorCount && !networkErrorCount && !screenshotCount) {
    return <span className="signals signals--none">No errors captured</span>;
  }
  return (
    <span className="signals">
      {consoleErrorCount ? (
        <Tag tone="error" title={plural(consoleErrorCount, "console error")}>
          <CircleX aria-hidden="true" />
          {consoleErrorCount}
          <span className="rd-visually-hidden"> console errors</span>
        </Tag>
      ) : null}
      {networkErrorCount ? (
        <Tag tone="warn" title={plural(networkErrorCount, "failed request")}>
          <Unplug aria-hidden="true" />
          {networkErrorCount}
          <span className="rd-visually-hidden"> failed requests</span>
        </Tag>
      ) : null}
      {screenshotCount ? (
        <Tag title={plural(screenshotCount, "screenshot")}>
          <Camera aria-hidden="true" />
          {screenshotCount}
          <span className="rd-visually-hidden"> screenshots</span>
        </Tag>
      ) : null}
    </span>
  );
}

export function ReportLine({
  report,
}: {
  report: {
    id: string;
    ref: string;
    title: string;
    status: ReportStatus;
    pageUrl: string;
    consoleErrorCount: number;
    networkErrorCount: number;
    createdAt: string;
    reporterName: string | null;
  };
}) {
  return (
    <li className="report-line">
      <StatusPin status={report.status} />
      <Link to={`/reports/${report.id}`} className="report-line__main">
        <span className="report-line__title">
          <span className="ref">{report.ref}</span> {report.title}
        </span>
        <span className="report-line__url">{shortUrl(report.pageUrl)}</span>
      </Link>
      <Signals
        consoleErrorCount={report.consoleErrorCount}
        networkErrorCount={report.networkErrorCount}
      />
      <span className="report-line__meta">
        <time dateTime={report.createdAt} title={new Date(report.createdAt).toLocaleString()}>
          {relativeTime(report.createdAt)}
        </time>
      </span>
    </li>
  );
}
