// Renders the ReproDrop paper pop-up reel (1080×1920, 30 fps) from reel.html.
//
//   node e2e/demo/reel/reel.mjs                 → media/social/reprodrop-reel.mp4 (voiceover),
//                                                  reprodrop-reel-no-voice.mp4, reprodrop-reel-cover.jpg
//   node e2e/demo/reel/reel.mjs --stills 2,8,14 → media/social/reel-stills/*.png, for review
//
// The voiceover uses macOS `say` (voice: Samantha). Captions are timed to it. With --silent, or off
// macOS, timings come from reading speed instead. Requires ffmpeg.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";

const ROOT = path.resolve(import.meta.dirname, "../../..");
const OUT = path.join(ROOT, "media/social");
const FPS = 30;
const VOICE = "Samantha";
const RATE = 188;

/*
 * The script. Markers set a caption sticker's color: *yellow*, ^lavender^, !red!.
 * `min` is the shortest the scene may run, so its animation can finish.
 */
const SCENES = [
  { id: "bug", line: "Bug reports usually look like *this.*", min: 3.4 },
  {
    id: "questions",
    line: "Then the *questions* start. Which page? Which browser? What did you click?",
    min: 5,
  },
  {
    id: "record",
    line: "^ReproDrop^ is a free Chrome extension that *records* the bug while you reproduce it.",
    min: 5.8,
  },
  {
    id: "capture",
    line: "It captures the *steps,* *screenshots,* *console* *errors,* *failed* *requests* and the exact browser.",
    min: 5.6,
  },
  { id: "review", line: "You *review* everything before it's sent.", min: 4.4 },
  {
    id: "private",
    line: "It !never! records passwords, card numbers, or anything you type.",
    min: 4.4,
  },
  { id: "end", line: "*Free,* open source and self-hosted. Link in *bio.*", min: 4, hold: 2.2 },
];

const args = process.argv.slice(2);
const stillsArg = args.includes("--stills") ? args[args.indexOf("--stills") + 1] : null;
const silent = args.includes("--silent") || os.platform() !== "darwin";

function run(cmd, cmdArgs) {
  const result = spawnSync(cmd, cmdArgs, { stdio: ["ignore", "ignore", "inherit"] });
  if (result.status !== 0) throw new Error(`${cmd} failed: ${cmdArgs.join(" ")}`);
}
const probe = (file) =>
  Number(
    execFileSync("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "csv=p=0",
      file,
    ])
      .toString()
      .trim(),
  );

/** Splits a marked-up line into words with their caption color. */
function tokens(line) {
  return line.split(/\s+/).map((raw) => {
    const tone = raw.includes("*")
      ? "yellow"
      : raw.includes("^")
        ? "lav"
        : raw.includes("!") && raw.startsWith("!")
          ? "red"
          : null;
    const clean = raw.replace(/[*^]/g, "").replace(/^!|!(?=[.,?]?$)/g, "");
    return { spoken: clean, text: clean.replace(/[.,]$/, ""), tone };
  });
}

// ── Voiceover ────────────────────────────────────────────────────────────
const work = fs.mkdtempSync(path.join(os.tmpdir(), "reprodrop-reel-"));
for (const [i, scene] of SCENES.entries()) {
  const spoken = tokens(scene.line)
    .map((w) => w.spoken)
    .join(" ");
  if (silent) {
    const words = spoken.split(" ").length;
    scene.vo = {
      file: null,
      duration: words * 0.36 + (spoken.match(/[.?!,]/g)?.length ?? 0) * 0.15,
    };
  } else {
    const file = path.join(work, `line-${i}.aiff`);
    run("say", ["-v", VOICE, "-r", String(RATE), "-o", file, spoken]);
    scene.vo = { file, duration: probe(file) };
  }
}

// ── Timeline ─────────────────────────────────────────────────────────────
let clock = 0;
const chunks = [];
for (const [i, scene] of SCENES.entries()) {
  scene.start = clock;
  scene.voStart = clock + (i === 0 ? 0.25 : 0.5);
  scene.end =
    Math.max(clock + scene.min, scene.voStart + scene.vo.duration + 0.8) + (scene.hold ?? 0);
  clock = scene.end;

  // Words appear in step with the voice: weight by length, with pauses after punctuation.
  const words = tokens(scene.line);
  const weights = words.map(
    (w) => w.spoken.length + 2 + (/[.?!]$/.test(w.spoken) ? 7 : /,$/.test(w.spoken) ? 4 : 0),
  );
  const total = weights.reduce((a, b) => a + b, 0);
  let acc = 0;
  for (const [j, w] of words.entries()) {
    w.at = scene.voStart + (scene.vo.duration * acc) / total;
    acc += weights[j];
  }
  // Group into stickers of up to three words, breaking at sentence ends and commas.
  let group = [];
  const groups = [];
  for (const w of words) {
    group.push(w);
    if (
      group.length === 3 ||
      /[.?!]$/.test(w.spoken) ||
      (/,$/.test(w.spoken) && group.length >= 2)
    ) {
      groups.push(group);
      group = [];
    }
  }
  if (group.length) groups.push(group);
  for (const [g, ws] of groups.entries()) {
    const start = ws[0].at - 0.05;
    const end = g + 1 < groups.length ? groups[g + 1][0].at - 0.05 : scene.end - 0.3;
    chunks.push({ start, end, words: ws.map(({ text, tone, at }) => ({ text, tone, at })) });
  }
}
const duration = clock;
const config = {
  duration,
  scenes: SCENES.map(({ id, start, end }) => ({ id, start, end })),
  chunks,
};
console.info(
  `Reel: ${duration.toFixed(1)} s, ${SCENES.length} scenes, ${chunks.length} caption groups`,
);

// ── Render ───────────────────────────────────────────────────────────────
const FONT_FILES = {
  "/fonts/familjen.woff2": "familjen-grotesk/files/familjen-grotesk-latin-wght-normal.woff2",
  "/fonts/instrument.woff2": "instrument-sans/files/instrument-sans-latin-wght-normal.woff2",
  "/fonts/jetbrains.woff2": "jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2",
};
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript" };
const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  let file = null;
  if (FONT_FILES[url.pathname]) {
    file = path.join(
      ROOT,
      "packages/ui/node_modules/@fontsource-variable",
      FONT_FILES[url.pathname],
    );
  } else if (url.pathname.startsWith("/reel/")) {
    file = path.join(import.meta.dirname, path.basename(url.pathname));
  }
  if (!file || !fs.existsSync(file)) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] ?? "font/woff2" });
  res.end(fs.readFileSync(file));
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 1080, height: 1920 },
  deviceScaleFactor: 1,
});
await page.goto(`${base}/reel/reel.html`);
await page.evaluate(() => window.__reel.ready);
await page.evaluate((c) => window.__reel.init(c), config);

fs.mkdirSync(OUT, { recursive: true });
try {
  if (stillsArg) {
    const dir = path.join(OUT, "reel-stills");
    fs.mkdirSync(dir, { recursive: true });
    for (const t of stillsArg.split(",").map(Number)) {
      await page.evaluate((x) => window.__reel.seek(x), t);
      await page.screenshot({ path: path.join(dir, `t${t.toFixed(1).padStart(4, "0")}.png`) });
    }
    console.info(`Stills in ${path.relative(ROOT, dir)}`);
  } else {
    const frames = path.join(work, "frames");
    fs.mkdirSync(frames);
    const total = Math.ceil(duration * FPS);
    for (let i = 0; i < total; i++) {
      await page.evaluate((x) => window.__reel.seek(x), i / FPS);
      await page.screenshot({
        path: path.join(frames, `f${String(i).padStart(5, "0")}.jpg`),
        type: "jpeg",
        quality: 94,
      });
      if (i % 150 === 0) console.info(`frame ${i}/${total}`);
    }
    const coverAt = Math.round(1.6 * FPS);
    fs.copyFileSync(
      path.join(frames, `f${String(coverAt).padStart(5, "0")}.jpg`),
      path.join(OUT, "reprodrop-reel-cover.jpg"),
    );

    const video = ["-framerate", String(FPS), "-i", path.join(frames, "f%05d.jpg")];
    const encode = [
      "-c:v",
      "libx264",
      "-preset",
      "slow",
      "-crf",
      "18",
      "-pix_fmt",
      "yuv420p",
      "-profile:v",
      "high",
      "-r",
      String(FPS),
      "-movflags",
      "+faststart",
    ];
    const silentOut = path.join(OUT, "reprodrop-reel-no-voice.mp4");
    run("ffmpeg", [
      "-y",
      ...video,
      "-f",
      "lavfi",
      "-i",
      "anullsrc=r=48000:cl=stereo",
      "-shortest",
      ...encode,
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      silentOut,
    ]);
    console.info(`Wrote ${path.relative(ROOT, silentOut)}`);

    if (!silent) {
      const inputs = SCENES.flatMap((s) => ["-i", s.vo.file]);
      const delays = SCENES.map((s, i) => {
        const ms = Math.round(s.voStart * 1000);
        return `[${i + 1}:a]aresample=48000,adelay=${ms}|${ms},pan=stereo|c0=c0|c1=c0[a${i}]`;
      });
      const mix = `${SCENES.map((_, i) => `[a${i}]`).join("")}amix=inputs=${SCENES.length}:normalize=0,apad,atrim=0:${duration.toFixed(3)},loudnorm=I=-15:TP=-1.5:LRA=7[out]`;
      const voiced = path.join(OUT, "reprodrop-reel.mp4");
      run("ffmpeg", [
        "-y",
        ...video,
        ...inputs,
        "-filter_complex",
        [...delays, mix].join(";"),
        "-map",
        "0:v",
        "-map",
        "[out]",
        ...encode,
        "-c:a",
        "aac",
        "-b:a",
        "160k",
        "-ar",
        "48000",
        voiced,
      ]);
      console.info(`Wrote ${path.relative(ROOT, voiced)}`);
    }
  }
} finally {
  await browser.close();
  server.close();
  fs.rmSync(work, { recursive: true, force: true });
}
