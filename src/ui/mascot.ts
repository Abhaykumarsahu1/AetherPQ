// "Qubit": a small animated gem that lives at the bottom of every drawer except Rotate key.
// Its eyes follow the cursor, it looks at the field you are typing in, and it covers its eyes
// when you type a secret (Restore and Back up).
const SKIP = /^Rotate your key$/;                         // every drawer except this one
const SECRET = /^(Restore your wallet key|Back up your key)$/;
const SIZE = 136;
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

const CSS = `
.aq-mascot{display:block;position:relative;width:${SIZE}px;height:${SIZE}px;margin:20px auto 0;pointer-events:none;opacity:0;transition:opacity .25s}
.aq-mascot.on{opacity:1}
.aq-mascot svg{width:100%;height:100%;overflow:visible}
.aq-mascot .float{animation:aqmFloat 3.6s ease-in-out infinite}
.aq-mascot .orb{transform-origin:60px 62px;animation:aqmOrbit 14s linear infinite}
.aq-mascot .orb g{transform-box:fill-box;transform-origin:center;animation:aqmCounter 14s linear infinite}
.aq-mascot .tilt{transform-box:fill-box;transform-origin:center;transition:transform .3s ease-out}
.aq-mascot .pupil,.aq-mascot .face{transition:transform .14s ease-out}
.aq-mascot .pupil{fill:#000!important;opacity:1!important}
.aq-mascot .eye circle:first-child{fill:#fff!important;opacity:1!important}
.aq-mascot .eye{transform-box:fill-box;transform-origin:center;transition:transform .12s ease}
.aq-mascot.blink .eye{transform:scaleY(.08)}
.aq-mascot.shy .eye{transform:scaleY(.08)}
.aq-mascot .hp{opacity:0;transition:opacity .15s}
.aq-mascot.happy .eye{opacity:0}
.aq-mascot.happy .hp{opacity:1}
.aq-mascot .cheek{opacity:0;transition:opacity .2s}
.aq-mascot.happy .cheek,.aq-mascot.shy .cheek{opacity:.5}
.aq-mascot .shadow{transform-box:fill-box;transform-origin:center;animation:aqmShadow 3.6s ease-in-out infinite}
@keyframes aqmFloat{50%{transform:translateY(-5px)}}
@keyframes aqmShadow{50%{transform:scale(.86);opacity:.5}}
@keyframes aqmOrbit{to{transform:rotate(360deg)}}
@keyframes aqmCounter{to{transform:rotate(-360deg)}}
@media (prefers-reduced-motion:reduce){.aq-mascot *{animation:none!important}}
`;

const SVG = `
<svg viewBox="0 0 120 120" aria-hidden="true">
  <defs>
    <linearGradient id="aqmG" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7B63FF"/><stop offset="1" stop-color="#4527D6"/></linearGradient>
    <linearGradient id="aqmS" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".45"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
  </defs>
  <ellipse class="shadow" cx="60" cy="112" rx="26" ry="4" fill="#131A33" opacity=".14"/>
  <g class="float">
    <g class="orb">
      <g><rect x="55" y="3" width="10" height="7" rx="2" fill="#C9A24B"/><path d="M58 6.5h4M60 4.5v4" stroke="#8A6A22" stroke-width=".8"/></g>
      <g><rect x="55" y="112" width="10" height="7" rx="2" fill="#7CF0D0" transform="translate(0,-3)"/><path d="M58 112.5h4M60 110.5v4" stroke="#0B6F5B" stroke-width=".8"/></g>
    </g>
    <g class="tilt" id="aqmTilt">
      <path d="M60 20l34 19.5v43L60 102 26 82.5v-43z" fill="url(#aqmG)"/>
      <path d="M60 20l34 19.5v43L60 102 26 82.5v-43z" fill="url(#aqmS)"/>
      <path d="M60 34l22 12.5v27L60 86 38 73.5v-27z" fill="none" stroke="#fff" stroke-opacity=".16" stroke-width="1.2"/>
      <path d="M60 20v14M94 39.5L82 46.5M94 82.5L82 73.5M60 102V86M26 82.5l12-9M26 39.5l12 7" stroke="#7CF0D0" stroke-opacity=".5" stroke-width="1.2"/>
      <g class="face" id="aqmFace">
        <g class="eye"><circle cx="47" cy="59" r="9" fill="#fff"/><circle class="pupil" cx="47" cy="59" r="4.8" fill="#000" style="fill:#000"/></g>
        <g class="eye"><circle cx="73" cy="59" r="9" fill="#fff"/><circle class="pupil" cx="73" cy="59" r="4.8" fill="#000" style="fill:#000"/></g>
        <path class="hp" d="M39 61q8-10 16 0M65 61q8-10 16 0" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"/>
        <ellipse class="cheek" cx="38" cy="71" rx="5" ry="3" fill="#FF8FB1"/><ellipse class="cheek" cx="82" cy="71" rx="5" ry="3" fill="#FF8FB1"/>
        <path d="M54 74q6 5 12 0" fill="none" stroke="#fff" stroke-opacity=".85" stroke-width="2.2" stroke-linecap="round"/>
      </g>
    </g>
  </g>
</svg>`;

function mount(aside: HTMLElement) {
  if (!document.getElementById("aqmStyle")) {
    const s = document.createElement("style"); s.id = "aqmStyle"; s.textContent = CSS; document.head.appendChild(s);
  }
  const secret = SECRET.test(aside.getAttribute("aria-label") || "");
  const m = document.createElement("div");
  m.className = "aq-mascot"; m.innerHTML = SVG;
  aside.appendChild(m);

  const pupils = Array.from(m.querySelectorAll<SVGElement>(".pupil"));
  const face = m.querySelector<SVGElement>("#aqmFace")!, tilt = m.querySelector<SVGElement>("#aqmTilt")!;
  const ac = new AbortController(), on = { signal: ac.signal } as AddEventListenerOptions;
  const alive = () => (aside.isConnected ? true : (ac.abort(), obs.disconnect(), false));

  const look = (tx: number, ty: number) => {
    const r = m.getBoundingClientRect();
    const dx = tx - (r.left + r.width / 2), dy = ty - (r.top + r.height * 0.52);
    const d = Math.hypot(dx, dy) || 1, k = Math.min(1, d / 240);
    const px = (dx / d) * 4 * k, py = (dy / d) * 3.4 * k;
    pupils.forEach((p) => (p.style.transform = `translate(${px}px,${py}px)`));
    face.style.transform = `translate(${px * 0.7}px,${py * 0.5}px)`;
    tilt.style.transform = `rotate(${(dx / Math.max(d, 1)) * 3 * k}deg)`;
  };
  const lookAtField = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const v = (el as HTMLInputElement).value ?? "";
    look(r.left + Math.min(r.width - 10, 14 + v.length * 8.5), r.top + r.height / 2);
  };

  document.addEventListener("pointermove", (e) => { if (alive() && !m.classList.contains("shy")) look(e.clientX, e.clientY); }, { ...on, passive: true });
  const isText = (t: EventTarget | null): t is HTMLInputElement | HTMLTextAreaElement =>
    t instanceof HTMLTextAreaElement || (t instanceof HTMLInputElement && !["file", "checkbox", "radio", "button"].includes(t.type));
  aside.addEventListener("focusin", (e) => {
    if (!isText(e.target)) return;
    if (secret) m.classList.add("shy"); else lookAtField(e.target);
  }, on);
  aside.addEventListener("focusout", (e) => { if (isText(e.target)) m.classList.remove("shy"); }, on);
  aside.addEventListener("input", (e) => { if (!secret && isText(e.target)) lookAtField(e.target); }, on);

  const blink = () => {
    if (!alive()) return;
    if (!reduce && !m.classList.contains("shy") && !m.classList.contains("happy")) {
      m.classList.add("blink"); setTimeout(() => m.classList.remove("blink"), 140);
    }
    setTimeout(blink, 2400 + Math.random() * 2800);
  };
  setTimeout(blink, 1800);

  // Sit under the content; use spare space to centre it, otherwise the drawer just scrolls a little.
  let raf = 0;
  const layout = () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      if (!alive()) return;
      if (!m.isConnected) aside.appendChild(m);         // done() rewrites the drawer
      m.classList.add("on");
      m.classList.toggle("happy", !!aside.querySelector(".aq-ok"));
      const top0 = aside.getBoundingClientRect().top - aside.scrollTop;
      const mt = parseFloat(m.style.marginTop) || 20;
      const contentBottom = m.getBoundingClientRect().top - top0 - mt;
      const room = aside.clientHeight - 28 - contentBottom;
      m.style.marginTop = `${Math.max(20, Math.min((room - SIZE) / 2, 40))}px`;
    });
  };
  const obs = new MutationObserver(layout);
  obs.observe(aside, { childList: true, subtree: true });
  window.addEventListener("resize", layout, on);
  layout();
  setTimeout(layout, 300);                                // after the drawer's own slide-in
}

export function initMascot() {
  const scan = (n: Node) => {
    if (!(n instanceof HTMLElement)) return;
    const a = n.matches(".aq-drawer") ? n : n.querySelector<HTMLElement>(".aq-drawer");
    if (a && !SKIP.test(a.getAttribute("aria-label") || "") && !a.querySelector(".aq-mascot")) mount(a);
  };
  new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach(scan))).observe(document.body, { childList: true });
}