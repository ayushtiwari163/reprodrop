/**
 * The single source of truth for every factual claim on the site. Components render from these
 * values instead of hard-coding them, so a claim changes in one place when reality changes.
 * `facts.test.ts` checks the ones that can drift against the repository's own docs.
 */
import rootPackage from "../../../../package.json";

export const REPO = "patchyard/reprodrop";
export const REPO_URL = `https://github.com/${REPO}`;
export const DOCS_URL = `${REPO_URL}/tree/main/docs`;
export const RELEASES_URL = `${REPO_URL}/releases/latest`;
export const DISCUSSIONS_URL = `${REPO_URL}/discussions`;
export const IDEAS_URL = `${DISCUSSIONS_URL}/categories/ideas`;
export const QA_URL = `${DISCUSSIONS_URL}/categories/q-a`;
export const ISSUES_URL = `${REPO_URL}/issues`;
export const SECURITY_URL = `${REPO_URL}/security/advisories/new`;
export const LICENSE_URL = `${REPO_URL}/blob/main/LICENSE`;
export const CONTRIBUTING_URL = `${REPO_URL}/blob/main/CONTRIBUTING.md`;
export const ROADMAP_URL = `${REPO_URL}/blob/main/ROADMAP.md`;
export const GOOD_FIRST_ISSUES_URL = `${REPO_URL}/labels/good%20first%20issue`;
export const EXTENSION_PRIVACY_URL = `${REPO_URL}/blob/main/docs/legal/extension-privacy.md`;
export const SECURITY_MODEL_URL = `${REPO_URL}/blob/main/docs/architecture/security.md`;
export const SELF_HOSTING_URL = `${REPO_URL}/blob/main/docs/self-hosting/docker.md`;
export const RENDER_GUIDE_URL = `${REPO_URL}/blob/main/docs/self-hosting/render.md`;
export const PRODUCTION_URL = `${REPO_URL}/blob/main/docs/self-hosting/production.md`;
export const JIRA_DOC_URL = `${REPO_URL}/blob/main/docs/integrations/jira.md`;
export const JIRA_LIVE_TEST_URL = `${REPO_URL}/blob/main/docs/integrations/jira-live-test.md`;
export const EXTENSION_DOC_URL = `${REPO_URL}/blob/main/docs/setup/extension.md`;

/** The released version, read from the root package.json. */
export const VERSION: string = rootPackage.version;

/** Chrome Web Store listing. Null until the extension is published there. */
export const CWS_URL: string | null = null;

/** Published Docker image (from v0.1.2, after the move to the Patchyard organization). */
export const DOCKER_IMAGE = "ghcr.io/patchyard/reprodrop";

/**
 * Whether Jira has been verified against a real Atlassian site (docs/integrations/jira-live-test.md).
 * Keep in sync with docs/integrations/jira.md; facts.test.ts fails if they disagree.
 */
export const JIRA_STATUS: { verified: boolean; date?: string } = { verified: false };

/** The free, best-effort ReproDrop server run by Patchyard (Render + Neon, see docs/self-hosting/render.md). */
export const HOSTED_URL = "https://reprodrop.onrender.com";

/** Project contact email: hosted-server account deletion and abuse reports. */
export const CONTACT_EMAIL = "codead404@gmail.com";

export const CLONE_COMMANDS = [
  `git clone ${REPO_URL}.git`,
  "cd reprodrop",
  "cp .env.example .env",
  "docker compose up --build",
] as const;

/** What the extension records and never records. Mirrors docs/architecture/security.md. */
export const CAPTURED = [
  "Clicks, with the element's label, role and test id",
  "Which fields changed, never their values",
  "Page navigations, with tokens removed from URLs",
  "Console errors and warnings, with secrets redacted",
  "Failed requests: method, URL, status and timing",
  "Screenshots you take, which you can delete before sending",
  "Browser, OS, viewport, language and time zone",
] as const;

export const NEVER_CAPTURED = [
  "Passwords, payment card fields and one-time codes",
  "Anything typed into a form",
  "Cookies, authorization headers and request or response bodies",
  "Tokens in URLs, console messages and stack traces (redacted)",
  "Pages that match your excluded URL patterns",
  "Anything before you press Start or after you stop",
] as const;
