import { useQuery } from "@tanstack/react-query";
import { Clock } from "lucide-react";
import { useParams } from "react-router";
import { EmptyState, Skeleton, StatusLabel, Wordmark } from "@reprodrop/ui";
import { ReportBody, ReportSpecimen } from "../components/ReportView";
import { ApiError, api, errorMessage } from "../lib/api";
import { relativeTime } from "../lib/format";
import type { ReportDetail } from "../lib/types";

export function SharedReportPage() {
  const { token = "" } = useParams();
  const { data, isPending, error } = useQuery({
    queryKey: ["share", token],
    queryFn: () =>
      api<{ report: ReportDetail; expiresAt: string }>(
        `/api/public/share/${encodeURIComponent(token)}`,
      ),
    retry: false,
  });

  return (
    <div className="public-page">
      <header className="public-bar">
        <Wordmark />
        {data ? (
          <span className="public-bar__note">
            <Clock aria-hidden="true" /> Shared report · link expires {relativeTime(data.expiresAt)}
          </span>
        ) : null}
      </header>
      <main className="page page--wide" id="main">
        {isPending ? (
          <Skeleton height={320} />
        ) : error || !data ? (
          <EmptyState
            title={
              error instanceof ApiError && error.status === 404
                ? "This link doesn't work anymore"
                : "Couldn't load this report"
            }
            center
          >
            {error instanceof ApiError && error.status === 404
              ? "It expired or was revoked. Ask the person who shared it for a new link."
              : errorMessage(error)}
          </EmptyState>
        ) : (
          <>
            <header className="page-header">
              <div className="page-header__text">
                <div className="page-header__crumb">
                  <span className="ref">{data.report.ref}</span> ·{" "}
                  <StatusLabel status={data.report.status} />
                </div>
                <h1 className="page-header__title">{data.report.title}</h1>
              </div>
            </header>
            <div className="report-hero">
              <ReportSpecimen report={data.report} />
            </div>
            <ReportBody report={data.report} />
          </>
        )}
      </main>
    </div>
  );
}
