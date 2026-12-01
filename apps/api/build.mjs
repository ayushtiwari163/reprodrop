// Bundles the API (and the workspace packages it uses) into self-contained files,
// so the production image needs no node_modules.
import { build } from "esbuild";

const shared = {
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  sourcemap: true,
  legalComments: "none",
  // pg optionally requires a native binding we don't use.
  external: ["pg-native"],
  // Some CommonJS dependencies call require() at runtime.
  banner: {
    js: "import { createRequire as __rdCreateRequire } from 'node:module'; const require = __rdCreateRequire(import.meta.url);",
  },
  logLevel: "info",
};

await build({
  ...shared,
  entryPoints: { server: "src/main.ts", seed: "src/scripts/seed.ts" },
  outdir: "dist",
});
