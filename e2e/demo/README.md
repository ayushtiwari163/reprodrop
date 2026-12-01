# Demo video and product screenshots

Scripts that drive the **real** product (production build, real extension, real Postgres)
through a scripted bug report and capture marketing-quality media. Jira runs in ReproDrop's
built-in mock mode, and the video says so on screen.

The scenario uses a fictional store, **Northwind Outfitters** (`demo/shop/index.html`), whose
checkout has a real bug: the payment API returns 500 and the page then throws
`TypeError: Cannot read properties of undefined (reading 'clientSecret')`. The fictional
hostnames `shop.northwind.test` and `reprodrop.northwind.test` are mapped to localhost inside the
browser only.

## Run

```bash
docker compose up -d db                       # Postgres on 127.0.0.1:54329
pnpm --filter @reprodrop/e2e demo:build       # API, dashboard, and the demo build of the extension
pnpm --filter @reprodrop/e2e demo:video       # → media/reprodrop-demo.mp4 (1920×1080, 30 fps)
pnpm --filter @reprodrop/e2e demo:screenshots # → media/screenshots/*.png (2× resolution)
pnpm --filter @reprodrop/e2e demo:store-assets # → media/store/*.png (Chrome Web Store sizes)
```

Each run recreates the `reprodrop_demo` database and uses port 3000 (API) and 4400 (shop), so
stop `pnpm dev` first.

## How it works

- `lib.mjs` starts the production server and the shop, launches Chromium with the demo build of
  the extension, and seeds a workspace (Maya Chen at Northwind Outfitters, a Storefront project,
  three earlier reports, mock Jira with WEB · Bug · High defaults).
- `overlay.mjs` draws captions, a cursor and click ripples inside the page (headless Chromium
  has no visible cursor).
- `ScreenRecorder` captures frames with the Chrome DevTools screencast API across tabs into one
  timeline, then encodes H.264 with ffmpeg.
- The demo build of the extension (`build:demo`, output `dist-demo`) is the e2e build plus
  permission to show the real popup in an iframe on localhost pages, so the video can show the
  popup over the store. Never ship it.
- Overlays and the popup are hidden while the extension takes its own screenshots, because the
  real toolbar popup is never part of the captured page.
- The browser uses an `en-US` locale and the `America/New_York` time zone so the recorded
  environment belongs to the fictional customer, not the machine that made the video.

Requires `ffmpeg` with `libx264` on the PATH.

## Social reel

`pnpm --filter @reprodrop/e2e demo:reel` renders a 1080×1920 paper pop-up reel for Instagram,
TikTok and X to `media/social/`: `reprodrop-reel.mp4` (English voiceover),
`reprodrop-reel-no-voice.mp4` (for adding a sound in the app) and `reprodrop-reel-cover.jpg`.

- The whole reel is HTML and CSS (`reel/reel.html`, `reel.css`): a 3D pop-up book whose paper
  pieces stand up, a page turn between scenes, and word-by-word caption stickers. No images or
  footage.
- `reel/reel.js` makes every frame a pure function of time. `reel.mjs` seeks to each frame,
  screenshots it, then encodes with ffmpeg, so renders are exact and repeatable.
- The script lives in `SCENES` in `reel.mjs`. Captions are timed to the voiceover, which macOS
  `say` generates (voice: Samantha). Pass `--silent` to time captions by reading speed instead.
- `--stills 2,8,14` writes PNG stills at those times to `media/social/reel-stills/` for a quick
  review without rendering the whole video.
