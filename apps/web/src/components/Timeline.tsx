import {
  Camera,
  CircleX,
  Compass,
  MousePointerClick,
  Pause,
  Play,
  Square,
  TextCursorInput,
  TriangleAlert,
  Unplug,
  Maximize2,
} from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { describeElement, formatOffset, type ReportEvent } from "@reprodrop/shared";
import { shortUrl } from "../lib/format";
import type { Attachment } from "../lib/types";

type Filter = "all" | "interactions" | "console" | "network";

const FILTERS: Array<{ value: Filter; label: string }> = [
  { value: "all", label: "All" },
  { value: "interactions", label: "Interactions" },
  { value: "console", label: "Console" },
  { value: "network", label: "Network" },
];

function matches(event: ReportEvent, filter: Filter): boolean {
  if (filter === "all") return true;
  if (filter === "console") return event.type === "console";
  if (filter === "network") return event.type === "network";
  return (
    event.type === "click" ||
    event.type === "input" ||
    event.type === "navigation" ||
    event.type === "screenshot"
  );
}

function describe(event: ReportEvent): {
  icon: ReactNode;
  tone?: "error" | "warn" | "muted";
  text: ReactNode;
  detail?: ReactNode;
} {
  switch (event.type) {
    case "click":
      return { icon: <MousePointerClick />, text: <>Clicked {describeElement(event.target)}</> };
    case "input":
      return {
        icon: <TextCursorInput />,
        text: <>Changed {describeElement(event.target)}</>,
        detail: <span className="muted">Value not recorded</span>,
      };
    case "navigation": {
      const verb =
        event.navigationType === "reload"
          ? "Reloaded"
          : event.navigationType === "pop"
            ? "Went back to"
            : event.navigationType === "load"
              ? "Loaded"
              : "Navigated to";
      return {
        icon: <Compass />,
        text: (
          <>
            {verb} <code className="url">{shortUrl(event.url)}</code>
          </>
        ),
      };
    }
    case "console":
      return {
        icon: event.level === "error" ? <CircleX /> : <TriangleAlert />,
        tone: event.level === "error" ? "error" : "warn",
        text: <code className="console-msg">{event.message.split("\n")[0]}</code>,
        detail:
          event.source !== "console" ? (
            <span className="muted">
              {event.source === "uncaught" ? "Uncaught exception" : "Unhandled promise rejection"}
            </span>
          ) : undefined,
      };
    case "network":
      return {
        icon: <Unplug />,
        tone: "warn",
        text: (
          <>
            <code className="http-status">
              {event.method} {event.status || "ERR"}
            </code>{" "}
            <code className="url">{shortUrl(event.requestUrl)}</code>
          </>
        ),
        detail: <span className="muted">{event.errorText ?? `${event.durationMs} ms`}</span>,
      };
    case "screenshot":
      return { icon: <Camera />, text: "Took a screenshot" };
    case "recording":
      return {
        icon:
          event.action === "pause" ? <Pause /> : event.action === "stop" ? <Square /> : <Play />,
        tone: "muted",
        text: {
          start: "Recording started",
          pause: "Recording paused",
          resume: "Recording resumed",
          stop: "Recording stopped",
        }[event.action],
      };
    case "viewport":
      return {
        icon: <Maximize2 />,
        tone: "muted",
        text: (
          <>
            Resized to {event.width}×{event.height}
          </>
        ),
      };
  }
}

export function Timeline({
  events,
  attachments,
  onOpenScreenshot,
}: {
  events: ReportEvent[];
  attachments: Attachment[];
  onOpenScreenshot?: (attachment: Attachment) => void;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const visible = useMemo(() => events.filter((e) => matches(e, filter)), [events, filter]);
  const byRef = useMemo(() => new Map(attachments.map((a) => [a.clientRef, a])), [attachments]);

  return (
    <div className="timeline">
      <div className="rd-segmented timeline__filters" role="tablist" aria-label="Filter timeline">
        {FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            role="tab"
            aria-selected={filter === f.value}
            onClick={() => setFilter(f.value)}
          >
            {f.label}
          </button>
        ))}
      </div>
      {visible.length === 0 ? (
        <p className="muted timeline__empty">
          No{" "}
          {filter === "all"
            ? ""
            : `${FILTERS.find((f) => f.value === filter)?.label.toLowerCase()} `}
          events were recorded.
        </p>
      ) : (
        <ol className="timeline__list">
          {visible.map((event, i) => {
            const d = describe(event);
            const shot = event.type === "screenshot" ? byRef.get(event.ref) : undefined;
            return (
              <li key={`${event.t}-${i}`} className="timeline__item" data-tone={d.tone}>
                <span className="timeline__time">{formatOffset(event.t)}</span>
                <span className="timeline__icon" aria-hidden="true">
                  {d.icon}
                </span>
                <div className="timeline__body">
                  <div className="timeline__text">{d.text}</div>
                  {d.detail ? <div className="timeline__detail">{d.detail}</div> : null}
                  {shot ? (
                    <button
                      type="button"
                      className="timeline__shot"
                      onClick={() => onOpenScreenshot?.(shot)}
                      aria-label="Open screenshot"
                    >
                      <img src={shot.url} alt="" loading="lazy" />
                    </button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
