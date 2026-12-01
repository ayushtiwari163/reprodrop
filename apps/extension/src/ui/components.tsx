import type { ReactNode } from "react";

/** The ReproDrop mark: a specimen pin (round head, needle). */
export function PinMark({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <circle cx="8" cy="8" r="5.5" fill="currentColor" />
      <path d="M11.5 11.5 21 21" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}

export function Brand({ href }: { href?: string }) {
  const content = (
    <>
      <PinMark />
      ReproDrop
    </>
  );
  return href ? (
    <a className="x-brand" href={href} target="_blank" rel="noreferrer">
      {content}
    </a>
  ) : (
    <span className="x-brand">{content}</span>
  );
}

export function Notice({
  tone = "info",
  children,
}: {
  tone?: "info" | "error" | "warn" | "ok";
  children: ReactNode;
}) {
  const className = tone === "info" ? "x-notice" : `x-notice x-notice-${tone}`;
  return (
    <div className={className} role={tone === "error" ? "alert" : "status"}>
      {children}
    </div>
  );
}

export function Field({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  hint?: ReactNode;
  error?: string | undefined;
  children: ReactNode;
}) {
  return (
    <div className="x-field">
      <label className="x-label" htmlFor={id}>
        {label}
      </label>
      {children}
      {error ? (
        <span className="x-field-error" id={`${id}-error`}>
          {error}
        </span>
      ) : hint ? (
        <span className="x-hint" id={`${id}-hint`}>
          {hint}
        </span>
      ) : null}
    </div>
  );
}
