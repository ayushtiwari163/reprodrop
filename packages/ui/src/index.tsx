import {
  forwardRef,
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";

function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}
export { cx };

/* ── Button ──────────────────────────────────────────────────────────────── */

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "danger-solid";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: "md" | "sm";
  icon?: boolean;
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = "secondary",
    size = "md",
    icon = false,
    loading = false,
    className,
    children,
    disabled,
    type = "button",
    ...rest
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cx(
        "rd-btn",
        variant !== "secondary" && `rd-btn--${variant}`,
        size === "sm" && "rd-btn--sm",
        icon && "rd-btn--icon",
        className,
      )}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <span className="rd-spinner" aria-hidden="true" /> : null}
      {children}
    </button>
  );
});

/* ── Fields ──────────────────────────────────────────────────────────────── */

export interface FieldProps {
  label: ReactNode;
  hint?: ReactNode;
  error?: string | undefined;
  optional?: boolean;
  children: (props: {
    id: string;
    "aria-describedby"?: string;
    "aria-invalid"?: boolean;
  }) => ReactNode;
  className?: string;
}

/** Associates a label, hint and error with a control for screen readers. */
export function Field({ label, hint, error, optional, children, className }: FieldProps) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
  return (
    <div className={cx("rd-field", className)}>
      <label className="rd-field__label" htmlFor={id}>
        {label}
        {optional ? <span className="rd-field__optional"> (optional)</span> : null}
      </label>
      {children({
        id,
        ...(describedBy ? { "aria-describedby": describedBy } : {}),
        ...(error ? { "aria-invalid": true } : {}),
      })}
      {hint ? (
        <p className="rd-field__hint" id={hintId}>
          {hint}
        </p>
      ) : null}
      {error ? (
        <p className="rd-field__error" id={errorId} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export const Input = forwardRef<
  HTMLInputElement,
  InputHTMLAttributes<HTMLInputElement> & { mono?: boolean }
>(function Input({ className, mono, ...rest }, ref) {
  return (
    <input ref={ref} className={cx("rd-input", mono && "rd-input--mono", className)} {...rest} />
  );
});

export const Textarea = forwardRef<
  HTMLTextAreaElement,
  TextareaHTMLAttributes<HTMLTextAreaElement>
>(function Textarea({ className, ...rest }, ref) {
  return <textarea ref={ref} className={cx("rd-textarea", className)} {...rest} />;
});

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(
  function Select({ className, ...rest }, ref) {
    return <select ref={ref} className={cx("rd-select", className)} {...rest} />;
  },
);

export interface SwitchProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "type" | "children"
> {
  label: ReactNode;
  hint?: ReactNode;
}

export function Switch({ label, hint, className, ...rest }: SwitchProps) {
  return (
    <label className={cx("rd-switch", className)}>
      <input type="checkbox" role="switch" {...rest} />
      <span className="rd-switch__text">
        <span className="rd-switch__title">{label}</span>
        {hint ? <span className="rd-switch__hint">{hint}</span> : null}
      </span>
    </label>
  );
}

/* ── Surfaces ────────────────────────────────────────────────────────────── */

export function Panel({
  title,
  count,
  actions,
  children,
  className,
  bodyClassName,
  flush = false,
  id,
}: {
  title?: ReactNode;
  count?: number | string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  flush?: boolean;
  id?: string;
}) {
  const headingId = useId();
  return (
    <section
      className={cx("rd-panel", className)}
      aria-labelledby={title ? headingId : undefined}
      id={id}
    >
      {title ? (
        <header className="rd-panel__header">
          <h2 className="rd-panel__title" id={headingId}>
            {title}
            {count !== undefined ? <span className="rd-panel__count">{count}</span> : null}
          </h2>
          {actions}
        </header>
      ) : null}
      {flush ? children : <div className={cx("rd-panel__body", bodyClassName)}>{children}</div>}
    </section>
  );
}

/* ── Status ──────────────────────────────────────────────────────────────── */

export type Status = "open" | "in_progress" | "resolved" | "closed";
const STATUS_LABEL: Record<Status, string> = {
  open: "Open",
  in_progress: "In progress",
  resolved: "Resolved",
  closed: "Closed",
};

export function StatusPin({ status, label }: { status: Status; label?: string }) {
  return (
    <span
      className="rd-pin"
      data-status={status}
      role="img"
      aria-label={label ?? STATUS_LABEL[status]}
    />
  );
}

export function StatusLabel({ status }: { status: Status }) {
  return (
    <span className="rd-status">
      <span className="rd-pin" data-status={status} aria-hidden="true" />
      {STATUS_LABEL[status]}
    </span>
  );
}

export function Tag({
  children,
  tone,
  mono,
  title,
}: {
  children: ReactNode;
  tone?: "error" | "accent" | "warn";
  mono?: boolean;
  title?: string;
}) {
  return (
    <span className={cx("rd-tag", tone && `rd-tag--${tone}`, mono && "rd-tag--mono")} title={title}>
      {children}
    </span>
  );
}

/* ── Specimen label ──────────────────────────────────────────────────────── */

const ROMAN_MONTHS = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"];

/** Collector's date: 1.XII.2026 */
export function specimenDate(date: Date): string {
  return `${date.getDate()}.${ROMAN_MONTHS[date.getMonth()]}.${date.getFullYear()}`;
}

export interface SpecimenLabelProps {
  refLabel: string;
  rows: Array<{ key: string; value: ReactNode; title?: string }>;
  className?: string;
}

export function SpecimenLabel({ refLabel, rows, className }: SpecimenLabelProps) {
  return (
    <div
      className={cx("rd-specimen", className)}
      role="group"
      aria-label={`Specimen label for ${refLabel}`}
    >
      <div className="rd-specimen__ref">{refLabel}</div>
      {rows.map((row) => (
        <div className="rd-specimen__row" key={row.key}>
          <span className="rd-specimen__key">{row.key}</span>
          <span className="rd-specimen__value" title={row.title}>
            {row.value}
          </span>
        </div>
      ))}
    </div>
  );
}

/* ── Feedback ────────────────────────────────────────────────────────────── */

export function Spinner({ label = "Loading" }: { label?: string }) {
  return <span className="rd-spinner" role="status" aria-label={label} />;
}

export function Skeleton({
  width = "100%",
  height = 12,
}: {
  width?: number | string;
  height?: number;
}) {
  return <span className="rd-skeleton" style={{ width, height }} aria-hidden="true" />;
}

export function EmptyState({
  title,
  children,
  action,
  center = false,
}: {
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  center?: boolean;
}) {
  return (
    <div className={cx("rd-empty", center && "rd-empty--center")}>
      <p className="rd-empty__title">{title}</p>
      {children ? <div className="rd-empty__body">{children}</div> : null}
      {action}
    </div>
  );
}

export function Alert({
  tone = "info",
  icon,
  children,
}: {
  tone?: "info" | "error" | "success" | "warn";
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      className={cx("rd-alert", tone !== "info" && `rd-alert--${tone}`)}
      role={tone === "error" ? "alert" : "status"}
    >
      {icon}
      <div>{children}</div>
    </div>
  );
}

/* ── Dialog (native <dialog>: focus trap, Escape and inertness for free) ─── */

export function Dialog({
  open,
  onClose,
  title,
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="rd-dialog"
      aria-labelledby={titleId}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      {open ? (
        <>
          <div className="rd-dialog__header">
            <h2 className="rd-dialog__title" id={titleId}>
              {title}
            </h2>
          </div>
          <div className="rd-dialog__body">{children}</div>
          {footer ? <div className="rd-dialog__footer">{footer}</div> : null}
        </>
      ) : null}
    </dialog>
  );
}

/* ── Brand ───────────────────────────────────────────────────────────────── */

/** The ReproDrop mark: an entomology pin, head and needle. */
export function PinMark({ size = 20, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <path d="M10.2 13.8 3.5 20.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="14.5" cy="9.5" r="6.2" fill="var(--rd-pin)" />
      <circle cx="12.6" cy="7.6" r="1.7" fill="#fff" opacity="0.55" />
    </svg>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cx("rd-wordmark", className)}>
      <PinMark size={20} />
      <span>ReproDrop</span>
    </span>
  );
}
