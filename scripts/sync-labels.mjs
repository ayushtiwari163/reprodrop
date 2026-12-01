#!/usr/bin/env node
// Creates or updates the repository's labels from .github/labels.json using the GitHub CLI.
// Labels not in the file are left alone. Usage: node scripts/sync-labels.mjs [owner/repo]
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

const repo = process.argv[2] ?? "ayushtiwari163/reprodrop";
const gh = process.env.GH ?? "gh";
const labels = JSON.parse(
  readFileSync(path.resolve(import.meta.dirname, "../.github/labels.json"), "utf8"),
);

for (const label of labels) {
  execFileSync(
    gh,
    [
      "label",
      "create",
      label.name,
      "--repo",
      repo,
      "--color",
      label.color,
      "--description",
      label.description,
      "--force",
    ],
    { stdio: ["ignore", "ignore", "inherit"] },
  );
  console.info(`✓ ${label.name}`);
}
