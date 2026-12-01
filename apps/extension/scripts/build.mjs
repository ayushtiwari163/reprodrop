// Builds the ReproDrop Chrome extension into apps/extension/dist.
//   node scripts/build.mjs           production build
//   node scripts/build.mjs --watch   rebuild on change (development)
//   node scripts/build.mjs --e2e     adds host permissions so automated tests need no prompts
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { build, context } from "esbuild";

const root = path.resolve(import.meta.dirname, "..");
const dist = path.join(
  root,
  process.argv.includes("--e2e")
    ? "dist-e2e"
    : process.argv.includes("--demo")
      ? "dist-demo"
      : "dist",
);
const args = new Set(process.argv.slice(2));
const watch = args.has("--watch");
const e2e = args.has("--e2e");
// Demo recordings only: like e2e, plus the popup can be shown in an iframe on localhost pages.
const demo = args.has("--demo");
const pkg = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));

const ICON_SIZES = [16, 32, 48, 128];

function manifest() {
  const icons = Object.fromEntries(ICON_SIZES.map((s) => [String(s), `icons/icon-${s}.png`]));
  return {
    manifest_version: 3,
    name: "ReproDrop",
    short_name: "ReproDrop",
    description:
      "Record a bug with its technical context (steps, console errors, failed requests, screenshots) and send it to ReproDrop.",
    version: pkg.version,
    minimum_chrome_version: "116",
    icons,
    action: { default_title: "ReproDrop", default_popup: "popup.html", default_icon: icons },
    background: { service_worker: "background.js", type: "module" },
    options_ui: { page: "options.html", open_in_tab: true },
    // No always-on content scripts: scripts are injected only while a recording runs.
    permissions: ["storage", "scripting", "activeTab", "webNavigation"],
    // Access is requested per site, from the popup, when someone starts recording there.
    optional_host_permissions: ["<all_urls>"],
    ...(e2e || demo
      ? {
          // Test builds only. Playwright can't click Chrome's permission prompt, and
          // captureVisibleTab needs <all_urls> when the popup isn't opened from the toolbar.
          host_permissions: ["http://127.0.0.1/*", "http://localhost/*", "<all_urls>"],
        }
      : {}),
    ...(demo
      ? {
          // Demo recordings only: lets a scripted video show the real popup over a localhost page.
          web_accessible_resources: [
            {
              resources: ["popup.html", "*.js", "*.css", "chunks/*", "assets/*", "icons/*"],
              matches: ["http://127.0.0.1/*", "http://localhost/*", "http://*.test/*"],
            },
          ],
        }
      : {}),
  };
}

function html(name, title, bodyClass = "") {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${title}</title>
    <link rel="stylesheet" href="${name}.css" />
  </head>
  <body${bodyClass ? ` class="${bodyClass}"` : ""}>
    <div id="root"></div>
    <script type="module" src="${name}.js"></script>
  </body>
</html>
`;
}

// ── icons: a specimen pin (round red head, dark needle) on transparency ──────
function encodePngRgba(size, pixel) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    const row = y * (size * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixel(x, y);
      raw.set([r, g, b, a], row + 1 + x * 4);
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function pinIcon(size) {
  const head = [0.36, 0.36, 0.27];
  const needle = { x1: 0.5, y1: 0.5, x2: 0.9, y2: 0.9, w: Math.max(0.085, 1.6 / size) };
  const red = [200, 57, 42];
  const ink = [22, 32, 28];
  const samples = 4;
  const distToSegment = (px, py) => {
    const { x1, y1, x2, y2 } = needle;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  };
  return encodePngRgba(size, (x, y) => {
    let r = 0;
    let g = 0;
    let b = 0;
    let a = 0;
    for (let sy = 0; sy < samples; sy++) {
      for (let sx = 0; sx < samples; sx++) {
        const px = (x + (sx + 0.5) / samples) / size;
        const py = (y + (sy + 0.5) / samples) / size;
        let color = null;
        if (Math.hypot(px - head[0], py - head[1]) <= head[2]) color = red;
        else if (distToSegment(px, py) <= needle.w / 2) color = ink;
        if (color) {
          r += color[0];
          g += color[1];
          b += color[2];
          a += 1;
        }
      }
    }
    if (!a) return [0, 0, 0, 0];
    return [
      Math.round(r / a),
      Math.round(g / a),
      Math.round(b / a),
      Math.round((a / (samples * samples)) * 255),
    ];
  });
}

async function writeStatic() {
  await mkdir(path.join(dist, "icons"), { recursive: true });
  await writeFile(path.join(dist, "manifest.json"), `${JSON.stringify(manifest(), null, 2)}\n`);
  await writeFile(path.join(dist, "popup.html"), html("popup", "ReproDrop", "popup"));
  await writeFile(path.join(dist, "review.html"), html("review", "Review bug report · ReproDrop"));
  await writeFile(path.join(dist, "options.html"), html("options", "ReproDrop settings"));
  for (const size of ICON_SIZES) {
    await writeFile(path.join(dist, "icons", `icon-${size}.png`), pinIcon(size));
  }
}

/**
 * Workspace packages are plain modules without import-time side effects, but
 * @reprodrop/shared doesn't declare that. Saying so lets esbuild drop unused modules
 * (notably zod schemas) from the content script and page hook.
 */
const workspaceSideEffectFree = {
  name: "workspace-side-effect-free",
  setup(pluginBuild) {
    pluginBuild.onResolve(
      { filter: /^@reprodrop\/(shared|capture-engine)(\/.*)?$/ },
      async (resolveArgs) => {
        if (resolveArgs.pluginData?.skip) return undefined;
        const result = await pluginBuild.resolve(resolveArgs.path, {
          kind: resolveArgs.kind,
          resolveDir: resolveArgs.resolveDir,
          importer: resolveArgs.importer,
          pluginData: { skip: true },
        });
        return result.errors.length ? undefined : { path: result.path, sideEffects: false };
      },
    );
  },
};

const shared = {
  bundle: true,
  plugins: [workspaceSideEffectFree],
  platform: "browser",
  target: "chrome116",
  sourcemap: watch ? "inline" : false,
  minify: !watch,
  legalComments: "none",
  logLevel: "warning",
  define: { "process.env.NODE_ENV": JSON.stringify(watch ? "development" : "production") },
};

const builds = [
  {
    ...shared,
    entryPoints: [path.join(root, "src/background/index.ts")],
    outfile: path.join(dist, "background.js"),
    format: "esm",
  },
  {
    ...shared,
    entryPoints: [path.join(root, "src/content/index.ts")],
    outfile: path.join(dist, "content.js"),
    format: "iife",
  },
  {
    ...shared,
    entryPoints: [path.join(root, "src/page/hook.ts")],
    outfile: path.join(dist, "page-hook.js"),
    format: "iife",
  },
  {
    ...shared,
    entryPoints: {
      popup: path.join(root, "src/popup/index.tsx"),
      review: path.join(root, "src/review/index.tsx"),
      options: path.join(root, "src/options/index.tsx"),
    },
    outdir: dist,
    format: "esm",
    splitting: true,
    jsx: "automatic",
    chunkNames: "chunks/[name]-[hash]",
    assetNames: "assets/[name]-[hash]",
    loader: { ".woff2": "file", ".woff": "file" },
  },
];

await rm(dist, { recursive: true, force: true });
await writeStatic();

if (watch) {
  for (const options of builds) {
    const ctx = await context(options);
    await ctx.watch();
  }
  console.info(
    `Watching for changes. Load ${dist} as an unpacked extension, then reload it after edits.`,
  );
} else {
  await Promise.all(builds.map((options) => build(options)));
  console.info(
    `Built ReproDrop extension ${pkg.version}${e2e ? " (e2e)" : demo ? " (demo)" : ""} → ${path.relative(process.cwd(), dist) || dist}`,
  );
}
