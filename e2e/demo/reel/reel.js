// Timeline for the paper pop-up reel. Every frame is a pure function of time t (seconds):
// reel.mjs calls __reel.init(config) once, then __reel.seek(t) per frame and screenshots it.

const clamp = (x) => Math.max(0, Math.min(1, x));
const ease = {
  out: (x) => 1 - (1 - x) ** 3,
  in: (x) => x ** 3,
  inOut: (x) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2),
  back: (x) => {
    const c1 = 1.6;
    const c3 = c1 + 1;
    return 1 + c3 * (x - 1) ** 3 + c1 * (x - 1) ** 2;
  },
};
const ramp = (t, start, dur, fn = ease.out) => fn(clamp((t - start) / dur));

/** Deterministic pseudo-random numbers, so torn edges and tilts are the same on every render. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A clip-path polygon with slightly ragged edges, like a strip of torn paper or tape. */
function torn(random, jag = 3.5) {
  const pts = [];
  const steps = 7;
  for (let i = 0; i <= steps; i++) pts.push([(i / steps) * 100, random() * jag]);
  for (let i = 1; i <= 3; i++) pts.push([100 - random() * 1.5, (i / 4) * 100]);
  for (let i = steps; i >= 0; i--) pts.push([(i / steps) * 100, 100 - random() * jag]);
  for (let i = 3; i >= 1; i--) pts.push([random() * 1.5, (i / 4) * 100]);
  return `polygon(${pts.map(([x, y]) => `${x.toFixed(2)}% ${y.toFixed(2)}%`).join(", ")})`;
}

const PAGE_ANGLE = 58; // the book's tilt; a piece rotated by -PAGE_ANGLE faces the camera
const TURN = 0.75; // page-turn duration

let scenes = [];
let chunks = [];
let duration = 0;
const turnEl = document.querySelector(".turn");
const handleEl = document.querySelector(".handle");

function init(config) {
  duration = config.duration;
  const random = rng(7);
  for (const el of document.querySelectorAll(".tag")) el.style.clipPath = torn(random, 6);

  scenes = config.scenes.map((s, index) => {
    const spread = document.querySelector(`.spread[data-scene="${s.id}"]`);
    const heading = document.querySelector(`.heading[data-scene="${s.id}"]`);
    const pieces = [...spread.querySelectorAll(".piece")].map((el) => {
      const [x, y, w, h, d] = ["x", "y", "w", "h", "d"].map((k) => Number(el.dataset[k]));
      Object.assign(el.style, {
        left: `${x}px`,
        top: `${y - h}px`,
        width: `${w}px`,
        height: `${h}px`,
      });
      const ground = document.createElement("div");
      ground.className = "ground";
      Object.assign(ground.style, {
        left: `${x - 20}px`,
        top: `${y - 40}px`,
        width: `${w + 40}px`,
      });
      spread.insertBefore(ground, el);
      return { el, ground, delay: d };
    });
    return { ...s, index, spread, heading, pieces, last: index === config.scenes.length - 1 };
  });

  const box = document.querySelector(".captions");
  chunks = config.chunks.map((c) => {
    const el = document.createElement("div");
    el.className = "chunk";
    const words = c.words.map((w) => {
      const span = document.createElement("span");
      span.className = `word${w.tone ? ` word--${w.tone}` : ""}`;
      span.textContent = w.text;
      span.style.clipPath = torn(random, 7);
      el.append(span);
      return { el: span, at: w.at, tilt: (random() - 0.5) * 6 };
    });
    box.append(el);
    return { el, start: c.start, end: c.end, words };
  });
  return { scenes: scenes.length, chunks: chunks.length };
}

/** How far a piece stands up: 0 lying flat on the page, 1 facing the camera. */
function rise(t, scene, piece) {
  const lead = scene.index === 0 ? 0.05 : 0.3;
  const up = ramp(t, scene.start + lead + piece.delay, 0.75, ease.back);
  const down = scene.last ? 0 : ramp(t, scene.end - 0.5, 0.4, ease.in);
  return up * (1 - down);
}

const updates = {
  record(lt, scene) {
    const q = (role) => scene.spread.querySelector(`[data-role="${role}"]`);
    q("timer").textContent = `00:${String(Math.min(59, Math.floor(lt + 3))).padStart(2, "0")}`;
    q("dot").style.opacity = String(0.45 + 0.55 * (0.5 + 0.5 * Math.cos(lt * Math.PI * 2)));
    // The cursor moves to Pay and clicks; nothing happens for the customer, the request fails.
    const move = ramp(lt, 1.2, 0.9, ease.inOut);
    const click = ramp(lt, 2.2, 0.12) * (1 - ramp(lt, 2.4, 0.15));
    const x = 640 - 250 * move;
    const y = 560 - 70 * move;
    q("cursor").style.transform = `translate(${x}px, ${y}px) scale(${1 - 0.18 * click})`;
    const pay = q("pay");
    pay.style.transform = `scale(${1 - 0.04 * click})`;
    pay.textContent = lt > 2.3 && lt < 3.1 ? "Processing…" : "Pay $159.00";
    const fail = ramp(lt, 3.1, 0.35, ease.back);
    const stamp = q("fail");
    stamp.style.opacity = String(Math.min(1, fail * 2));
    stamp.style.transform = `rotate(8deg) scale(${1.8 - 0.8 * fail})`;
  },
  review(lt, scene) {
    scene.spread.querySelectorAll('[data-role="check"]').forEach((li, i) => {
      li.classList.toggle("is-done", lt > 1.1 + i * 0.6);
    });
  },
  private(lt, scene) {
    scene.spread.querySelectorAll('[data-role="never"]').forEach((el, i) => {
      const s = ramp(lt, 1.2 + i * 0.35, 0.35, ease.back);
      el.style.opacity = String(Math.min(1, s * 2));
      el.style.transform = `translate(-50%, -50%) rotate(-14deg) scale(${1.9 - 0.9 * s})`;
    });
  },
};

function seek(t) {
  for (const scene of scenes) {
    const visible = t >= scene.start && (t < scene.end || (scene.last && t <= duration));
    scene.spread.style.visibility = visible ? "visible" : "hidden";

    const lead = scene.index === 0 ? -1 : 0.1;
    const inH = scene.index === 0 ? 1 : ramp(t, scene.start + lead, 0.45, ease.back);
    const outH = scene.last ? 0 : ramp(t, scene.end - 0.4, 0.3, ease.in);
    const h = visible ? inH * (1 - outH) : 0;
    scene.heading.style.opacity = String(clamp(h * 1.5));
    scene.heading.style.transform = `translateX(${(1 - h) * -60}px) scale(${0.75 + 0.25 * h})`;

    if (!visible) continue;
    for (const piece of scene.pieces) {
      const p = rise(t, scene, piece);
      piece.el.style.transform = `rotateX(${-PAGE_ANGLE * p}deg)`;
      piece.ground.style.opacity = String(0.55 * clamp(p));
    }
    updates[scene.id]?.(t - scene.start, scene);
  }

  // Page turn between scenes: the right-hand sheet lifts, sweeps over the spine and lands left.
  turnEl.style.visibility = "hidden";
  for (const scene of scenes) {
    if (scene.index === 0) continue;
    const start = scene.start - 0.2;
    if (t >= start && t <= start + TURN) {
      const q = ease.inOut((t - start) / TURN);
      turnEl.style.visibility = "visible";
      turnEl.style.transform = `translateZ(${Math.sin(q * Math.PI) * 30 + 2}px) rotateY(${-180 * q}deg)`;
      const shade = Math.sin(q * Math.PI) * 0.12;
      for (const face of turnEl.children) face.style.filter = `brightness(${1 - shade})`;
    }
  }

  for (const chunk of chunks) {
    const on = t >= chunk.start && t < chunk.end;
    chunk.el.style.visibility = on ? "visible" : "hidden";
    if (!on) continue;
    for (const w of chunk.words) {
      const s = ramp(t, w.at, 0.22, ease.back);
      w.el.style.opacity = String(clamp(s * 3));
      w.el.style.transform = `scale(${0.55 + 0.45 * s}) rotate(${w.tilt}deg)`;
    }
  }

  const end = scenes[scenes.length - 1];
  handleEl.style.opacity = String(ramp(t, end.start + 1.4, 0.5));
}

window.__reel = { init, seek, ready: document.fonts.ready.then(() => true) };
