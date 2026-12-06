// Error toasts: any error text the app shows inline (.aq-err or .aq-msg.err) slides in at the bottom instead.
// Scan page errors go to the right; all other errors go to the left.
const SEL = ".aq-err, .aq-msg.err";
const boxes: Record<string, HTMLElement> = {};
let lastText = "", lastAt = 0;

export function toast(content: string | Node, ms = 7000, side: "left" | "right" = "left") {
  let box = boxes[side];
  if (!box) {
    box = boxes[side] = document.createElement("div");
    box.id = side === "right" ? "aqToastsR" : "aqToasts";
    box.setAttribute("role", "region");
    box.setAttribute("aria-label", "Notifications");
    document.body.appendChild(box);
  }
  const t = document.createElement("div");
  t.className = "aq-toast";
  t.setAttribute("role", "alert");
  t.innerHTML = `<span class="aq-toast-i" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><circle cx="12" cy="12" r="10"/><path d="M12 11v6"/><path d="M12 7.2v.01"/></svg></span><div class="aq-toast-t"></div><button class="aq-toast-x" type="button" aria-label="Dismiss">×</button>`;
  const body = t.querySelector(".aq-toast-t") as HTMLElement;
  if (typeof content === "string") body.textContent = content; else body.appendChild(content);
  while (box.children.length >= 3) box.firstElementChild!.remove();
  box.appendChild(t);
  requestAnimationFrame(() => requestAnimationFrame(() => t.classList.add("in")));
  let timer = 0;
  const close = () => { clearTimeout(timer); t.classList.remove("in"); t.classList.add("out"); setTimeout(() => t.remove(), 320); };
  timer = window.setTimeout(close, ms);
  t.addEventListener("mouseenter", () => clearTimeout(timer));
  t.addEventListener("mouseleave", () => { timer = window.setTimeout(close, 2500); });
  (t.querySelector(".aq-toast-x") as HTMLElement).onclick = close;
}

function handle(el: Element) {
  const e = el as HTMLElement;
  const text = (e.textContent || "").trim();
  if (!text || e.classList.contains("aq-hidden")) return;
  const now = Date.now();
  if (text === lastText && now - lastAt < 300) return;
  lastText = text; lastAt = now;
  const frag = document.createDocumentFragment();
  e.childNodes.forEach((n) => frag.appendChild(n.cloneNode(true)));
  toast(frag, e.querySelector("a") ? 12000 : 7000, e.id === "scanErr" ? "right" : "left");
}

/** Call once at start. Watches the page for inline errors and shows each one as a toast. */
export function initToasts() {
  new MutationObserver((list) => {
    const hits = new Set<Element>();
    for (const m of list) {
      const n = m.target;
      const el = n.nodeType === 1 ? (n as Element) : n.parentElement;
      const hit = el?.closest(SEL);
      if (hit) hits.add(hit);
      m.addedNodes.forEach((a) => {
        if (a.nodeType !== 1) return;
        const x = a as Element;
        if (x.matches(SEL)) hits.add(x);
        x.querySelectorAll(SEL).forEach((y) => hits.add(y));
      });
    }
    hits.forEach(handle);
  }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["class"] });
}