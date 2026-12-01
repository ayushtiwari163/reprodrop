#!/usr/bin/env node
// Sets one version everywhere it appears: every workspace package.json and the API's
// reported version (/api/health). The extension's manifest takes its version from
// apps/extension/package.json at build time.
//
// Usage: node scripts/set-version.mjs 0.1.1
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const version = process.argv[2];
if (!version || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error("Usage: node scripts/set-version.mjs <major.minor.patch>");
  process.exit(1);
}

const root = path.resolve(import.meta.dirname, "..");
const manifests = [
  "package.json",
  "e2e/package.json",
  ...["apps", "packages"].flatMap((dir) =>
    readdirSync(path.join(root, dir), { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => `${dir}/${d.name}/package.json`),
  ),
];

for (const rel of manifests) {
  const file = path.join(root, rel);
  let pkg;
  try {
    pkg = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    continue;
  }
  pkg.version = version;
  writeFileSync(file, `${JSON.stringify(pkg, null, 2)}\n`);
  console.info(`${rel} → ${version}`);
}

const versionFile = path.join(root, "apps/api/src/routes/public.ts");
const source = readFileSync(versionFile, "utf8");
const updated = source.replace(
  /export const VERSION = "[^"]+";/,
  `export const VERSION = "${version}";`,
);
if (updated === source && !source.includes(`VERSION = "${version}"`)) {
  console.error(`Couldn't find the VERSION constant in ${versionFile}`);
  process.exit(1);
}
writeFileSync(versionFile, updated);
console.info(`apps/api/src/routes/public.ts → ${version}`);
