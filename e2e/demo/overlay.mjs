// Demo overlay: captions, a visible cursor and click ripples, injected into any page.
// Headless Chromium draws no cursor, so the recording needs its own. Everything is
// styled through the CSSOM (element.style), which the dashboard's strict CSP allows.

/** Runs inside the page. Idempotent. */
export function installOverlay() {
  if (window.__demo) return;
  const root = document.createElement("div");
  Object.assign(root.style, {
    position: "fixed",
    inset: "0",
    pointerEvents: "none",
    zIndex: "2147483647",
    transition: "opacity 160ms ease",
  });

  const cursor = document.createElement("div");
  cursor.innerHTML =
    '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M5 3l14 8.2-6.1 1.5 3.6 6.6-2.6 1.4-3.6-6.6L5.6 18.4z" fill="#111" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg>';
  Object.assign(cursor.style, {
    position: "absolute",
    left: "0",
    top: "0",
    width: "26px",
    height: "26px",
    transform: "translate(-200px, -200px)",
    filter: "drop-shadow(0 2px 3px rgba(0,0,0,.35))",
    transition: "transform 0ms linear",
  });

  const caption = document.createElement("div");
  Object.assign(caption.style, {
    position: "absolute",
    left: "50%",
    bottom: "28px",
    maxWidth: "min(880px, 86vw)",
    padding: "12px 22px",
    borderRadius: "12px",
    background: "rgba(16, 22, 20, 0.88)",
    color: "#f3f6f4",
    font: "500 19px/1.4 -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    letterSpacing: "-0.005em",
    textAlign: "center",
    boxShadow: "0 10px 30px -10px rgba(0,0,0,.5)",
    opacity: "0",
    transform: "translate(-50%, 8px)",
    transition: "opacity 260ms ease, transform 260ms ease",
  });

  root.append(caption, cursor);
  document.documentElement.append(root);

  let pos = { x: -200, y: -200 };
  window.__demo = {
    caption(text) {
      if (!text) {
        caption.style.opacity = "0";
        caption.style.transform = "translate(-50%, 8px)";
        return;
      }
      caption.style.opacity = "0";
      setTimeout(
        () => {
          caption.textContent = text;
          caption.style.opacity = "1";
          caption.style.transform = "translate(-50%, 0)";
        },
        caption.textContent ? 180 : 0,
      );
    },
    cursorTo(x, y, ms) {
      cursor.style.transition = `transform ${ms}ms cubic-bezier(.45,.05,.25,1)`;
      cursor.style.transform = `translate(${x - 5}px, ${y - 3}px)`;
      pos = { x, y };
    },
    ripple() {
      const r = document.createElement("div");
      Object.assign(r.style, {
        position: "absolute",
        left: `${pos.x - 18}px`,
        top: `${pos.y - 18}px`,
        width: "36px",
        height: "36px",
        borderRadius: "50%",
        border: "3px solid rgba(15,107,92,.9)",
        background: "rgba(15,107,92,.18)",
      });
      root.insertBefore(r, cursor);
      r.animate(
        [
          { transform: "scale(.4)", opacity: 1 },
          { transform: "scale(1.5)", opacity: 0 },
        ],
        { duration: 520, easing: "ease-out" },
      ).onfinish = () => r.remove();
    },
    visible(on) {
      root.style.opacity = on ? "1" : "0";
    },
    get position() {
      return pos;
    },
  };
}
