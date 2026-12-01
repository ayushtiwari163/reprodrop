import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, CircleAlert, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Alert, Button, Field, Panel, Select, Skeleton, Switch, Textarea } from "@reprodrop/ui";
import { validateUrlPattern } from "@reprodrop/shared";
import { PageHeader } from "../components/AppShell";
import { useToast } from "../components/Toast";
import { ApiError, api, errorMessage } from "../lib/api";
import type { PrivacySettings } from "../lib/types";

const RETENTION_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
  { value: "180", label: "180 days" },
  { value: "365", label: "1 year" },
  { value: "forever", label: "Keep until deleted" },
];

const SHARE_MAX_OPTIONS = [
  { value: 24, label: "1 day" },
  { value: 168, label: "7 days" },
  { value: 720, label: "30 days" },
];

const NEVER_CAPTURED = [
  "Passwords, payment card fields, one-time codes and other sensitive inputs",
  "The value of any form field (only which field changed)",
  "Cookies, authorization headers and request or response bodies",
  "Tokens, keys and secrets found in URLs, console messages or stack traces (redacted)",
  "Anything on pages matching the excluded URL patterns below",
  "Anything at all until someone presses Start recording and agrees to the consent notice",
];

export function PrivacyPage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const { data, isPending, error } = useQuery({
    queryKey: ["privacy"],
    queryFn: () => api<PrivacySettings>("/api/settings/privacy"),
  });
  const [retention, setRetention] = useState("90");
  const [allowShare, setAllowShare] = useState(true);
  const [maxShare, setMaxShare] = useState(168);
  const [patterns, setPatterns] = useState("");

  useEffect(() => {
    if (!data) return;
    setRetention(data.retentionDays === null ? "forever" : String(data.retentionDays));
    setAllowShare(data.allowShareLinks);
    setMaxShare(data.maxShareLinkHours);
    setPatterns(data.excludedUrlPatterns.join("\n"));
  }, [data]);

  const patternList = patterns
    .split("\n")
    .map((p) => p.trim())
    .filter(Boolean);
  const patternErrors = patternList
    .map((p) => ({ pattern: p, error: validateUrlPattern(p) }))
    .filter((p) => p.error);

  const save = useMutation({
    mutationFn: () =>
      api<PrivacySettings>("/api/settings/privacy", {
        method: "PUT",
        body: {
          retentionDays: retention === "forever" ? null : Number(retention),
          allowShareLinks: allowShare,
          maxShareLinkHours: maxShare,
          excludedUrlPatterns: patternList,
        },
      }),
    onSuccess: (res) => {
      toast.success("Privacy settings saved");
      queryClient.setQueryData(["privacy"], res);
    },
  });

  const canEdit = data?.canEdit ?? false;
  const serverFields = save.error instanceof ApiError ? save.error.fields : undefined;

  return (
    <div className="page">
      <PageHeader
        title="Privacy"
        description="What ReproDrop records, how long it keeps it, and who can see it."
      />
      {isPending ? (
        <Skeleton height={300} />
      ) : error ? (
        <Alert tone="error" icon={<CircleAlert />}>
          {errorMessage(error)}
        </Alert>
      ) : (
        <div className="privacy-layout">
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              if (!patternErrors.length) save.mutate();
            }}
          >
            {!canEdit ? <Alert>Only organization admins can change these settings.</Alert> : null}
            {save.error && !serverFields ? (
              <Alert tone="error">{errorMessage(save.error)}</Alert>
            ) : null}

            <Panel title="Data retention">
              <Field
                label="Delete reports automatically after"
                hint="Applies to reports, timelines and screenshots. Deleted reports are purged permanently 7 days after deletion."
              >
                {(p) => (
                  <Select
                    {...p}
                    value={retention}
                    disabled={!canEdit}
                    onChange={(e) => setRetention(e.target.value)}
                  >
                    {RETENTION_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            </Panel>

            <Panel title="Sharing">
              <div className="stack-sm">
                <Switch
                  label="Allow share links"
                  hint="Members can create expiring, read-only links to individual reports. Turning this off disables existing links."
                  checked={allowShare}
                  disabled={!canEdit}
                  onChange={(e) => setAllowShare(e.target.checked)}
                />
                <Field label="Longest allowed link lifetime">
                  {(p) => (
                    <Select
                      {...p}
                      value={maxShare}
                      disabled={!canEdit || !allowShare}
                      onChange={(e) => setMaxShare(Number(e.target.value))}
                    >
                      {SHARE_MAX_OPTIONS.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
              </div>
            </Panel>

            <Panel title="Excluded pages">
              <Field
                label="Never record on these URLs"
                hint={
                  <>
                    One pattern per line. <code>*</code> matches anything. A bare host covers the
                    whole site, e.g. <code>admin.example.com</code> or{" "}
                    <code>*://*.bank.example/*</code>. The extension pauses itself on matching
                    pages.
                  </>
                }
                error={
                  patternErrors.length
                    ? `${patternErrors[0]!.pattern}: ${patternErrors[0]!.error}`
                    : serverFields
                      ? Object.values(serverFields)[0]
                      : undefined
                }
              >
                {(p) => (
                  <Textarea
                    {...p}
                    className="code-editor"
                    rows={6}
                    spellCheck={false}
                    value={patterns}
                    disabled={!canEdit}
                    onChange={(e) => setPatterns(e.target.value)}
                    placeholder={"*://*.bank.example/*\nhttps://app.example.com/billing*"}
                  />
                )}
              </Field>
            </Panel>

            {canEdit ? (
              <div>
                <Button
                  type="submit"
                  variant="primary"
                  loading={save.isPending}
                  disabled={patternErrors.length > 0}
                >
                  Save privacy settings
                </Button>
              </div>
            ) : null}
          </form>

          <aside className="stack">
            <Panel title="Never captured">
              <ul className="check-list">
                {NEVER_CAPTURED.map((item) => (
                  <li key={item}>
                    <X aria-hidden="true" className="check-list__no" />
                    {item}
                  </li>
                ))}
              </ul>
            </Panel>
            <Panel title="Captured while recording">
              <ul className="check-list">
                {[
                  "Clicks and which fields changed, with element labels",
                  "Page navigations (URLs are sanitized)",
                  "Console errors and warnings",
                  "Failed request method, URL, status and timing",
                  "Screenshots you take, which you can delete before submitting",
                  "Browser, OS, viewport and language",
                ].map((item) => (
                  <li key={item}>
                    <Check aria-hidden="true" className="check-list__yes" />
                    {item}
                  </li>
                ))}
              </ul>
              <p className="muted">
                Captured data never goes to third-party or AI services. It stays on this server.
              </p>
            </Panel>
          </aside>
        </div>
      )}
    </div>
  );
}
