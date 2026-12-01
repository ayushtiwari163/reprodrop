import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CLONE_COMMANDS, JIRA_STATUS, NEVER_CAPTURED, VERSION } from "./facts";

const root = path.resolve(import.meta.dirname, "../../../..");
const read = (rel: string) => readFileSync(path.join(root, rel), "utf8");

describe("site facts match the repository", () => {
  it("states Jira's verification status the same way the Jira docs do", () => {
    const jiraDoc = read("docs/integrations/jira.md");
    const docSaysUnverified = /has not\s+yet been verified against a real Jira Cloud site/.test(
      jiraDoc,
    );
    expect(JIRA_STATUS.verified).toBe(!docSaysUnverified);
  });

  it("uses the released version", () => {
    expect(VERSION).toBe(JSON.parse(read("apps/extension/package.json")).version);
  });

  it("uses the same quick start as the README", () => {
    const readme = read("README.md");
    for (const command of CLONE_COMMANDS) expect(readme).toContain(command);
  });

  it("only lists never-captured items the security model documents", () => {
    const security = read("docs/architecture/security.md").toLowerCase();
    const site = NEVER_CAPTURED.join(" ").toLowerCase();
    for (const topic of ["password", "cookies", "authorization", "excluded", "one-time"]) {
      expect(security, `security.md should cover "${topic}"`).toContain(topic);
      expect(site, `the site should mention "${topic}"`).toContain(topic);
    }
  });
});
