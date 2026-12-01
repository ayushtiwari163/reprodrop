// The site's only client-side code: privacy-respecting visit counts, copy buttons, a screenshot
// lightbox and the step-by-step demo walkthrough.

/* ── Analytics (GoatCounter, cookieless) ─────────────────────────────────────
 * Runs only when the site was built with PUBLIC_GOATCOUNTER_CODE, and never when the visitor
 * sends Do Not Track or Global Privacy Control. Sends the path, page title, referrer host and
 * screen width; no cookies, no storage, no identifiers.
 */
const counter = document.querySelector<HTMLMetaElement>('meta[name="goatcounter"]')?.content;
const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
const optedOut = nav.doNotTrack === "1" || nav.globalPrivacyControl === true;

function count(params: Record<string, string>) {
  if (!counter || optedOut) return;
  const query = new URLSearchParams({ ...params, rnd: Math.random().toString(36).slice(2) });
  new Image().src = `${counter}/count?${query}`;
}

if (counter && !optedOut) {
  let referrer = "";
  try {
    const ref = new URL(document.referrer);
    if (ref.host !== location.host) referrer = ref.origin;
  } catch {
    /* no referrer */
  }
  count({ p: location.pathname, t: document.title, r: referrer, s: String(screen.width) });
  document.addEventListener("click", (event) => {
    const el = (event.target as Element | null)?.closest<HTMLElement>("[data-track]");
    if (el?.dataset.track) count({ p: el.dataset.track, t: el.dataset.track, e: "true" });
  });
}

/* ── Copy buttons ────────────────────────────────────────────────────────── */
for (const button of document.querySelectorAll<HTMLButtonElement>("[data-copy]")) {
  button.addEventListener("click", async () => {
    const target = document.getElementById(button.dataset.copy ?? "");
    if (!target) return;
    const label = button.textContent;
    try {
      await navigator.clipboard.writeText(target.innerText.trim());
      button.textContent = "Copied";
    } catch {
      button.textContent = "Select and copy";
    }
    setTimeout(() => (button.textContent = label), 1800);
  });
}

/* ── Lightbox for screenshots ────────────────────────────────────────────── */
const lightbox = document.querySelector<HTMLDialogElement>("#lightbox");
if (lightbox) {
  const img = lightbox.querySelector("img")!;
  const caption = lightbox.querySelector("figcaption")!;
  for (const link of document.querySelectorAll<HTMLAnchorElement>("a[data-lightbox]")) {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      img.src = link.href;
      img.alt = link.dataset.lightbox ?? "";
      caption.textContent = link.dataset.lightbox ?? "";
      lightbox.showModal();
    });
  }
  lightbox.addEventListener("click", (event) => {
    if (event.target === lightbox || (event.target as Element).closest("[data-close]"))
      lightbox.close();
  });
}

/* ── Demo walkthrough ────────────────────────────────────────────────────── */
for (const root of document.querySelectorAll<HTMLElement>("[data-walkthrough]")) {
  const steps = [...root.querySelectorAll<HTMLElement>("[data-step]")];
  const tabs = [...root.querySelectorAll<HTMLButtonElement>("[data-goto]")];
  const prev = root.querySelector<HTMLButtonElement>("[data-prev]")!;
  const next = root.querySelector<HTMLButtonElement>("[data-next]")!;
  let current = 0;
  const show = (index: number) => {
    current = Math.max(0, Math.min(steps.length - 1, index));
    steps.forEach((step, i) => (step.hidden = i !== current));
    tabs.forEach((tab, i) => tab.setAttribute("aria-selected", String(i === current)));
    prev.disabled = current === 0;
    next.disabled = current === steps.length - 1;
  };
  prev.addEventListener("click", () => show(current - 1));
  next.addEventListener("click", () => show(current + 1));
  tabs.forEach((tab, i) => tab.addEventListener("click", () => show(i)));
  root.addEventListener("keydown", (event) => {
    if (event.key === "ArrowRight") show(current + 1);
    if (event.key === "ArrowLeft") show(current - 1);
  });
  root.classList.add("is-ready");
  show(0);
}
