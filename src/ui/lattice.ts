// Lattice background: a hex lattice of dots. Dots near the pointer brighten, grow and lean toward it.
// It draws only while something is moving, and does nothing animated for visitors who prefer reduced motion.
export function initLattice() {
  const canvas = document.getElementById("lattice") as HTMLCanvasElement | null;
  const ctx = canvas?.getContext("2d");
  if (!canvas || !ctx) return;

  const GAP = 40, ROW = GAP * 0.866, REACH = 290, LEAN = 15;
  let RGB = "91,61,245";
    const BASE = 0.1, DOT = 1.2;
  type Dot = { x: number; y: number; e: number; dx: number; dy: number };
  let dots: Dot[] = [], w = 0, h = 0, mx = -9999, my = -9999, raf = 0;

  function build() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = window.innerWidth; h = window.innerHeight;
    canvas!.width = Math.round(w * dpr); canvas!.height = Math.round(h * dpr);
    ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
    dots = [];
    for (let r = 0; r * ROW < h + GAP; r++)
      for (let q = 0; q * GAP < w + GAP; q++)
        dots.push({ x: q * GAP + (r % 2 ? GAP / 2 : 0), y: r * ROW, e: 0, dx: 0, dy: 0 });
    paint();
  }

  function paint() {
    RGB = document.documentElement.dataset.theme === "dark" ? "165,148,255" : "91,61,245";
    ctx!.clearRect(0, 0, w, h);
    ctx!.fillStyle = `rgba(${RGB},${BASE})`;
    ctx!.beginPath();
    for (const d of dots) if (d.e < 0.02) { ctx!.moveTo(d.x + DOT, d.y); ctx!.arc(d.x, d.y, DOT, 0, 6.2832); }
    ctx!.fill();
    for (const d of dots) {
      if (d.e < 0.02) continue;
            ctx!.fillStyle = `rgba(${RGB},${(BASE + 0.5 * d.e).toFixed(3)})`;
      ctx!.beginPath();
            ctx!.arc(d.x + d.dx, d.y + d.dy, DOT + 1.5 * d.e, 0, 6.2832);
      ctx!.fill();
    }
  }

  function frame() {
    raf = 0;
    let busy = false;
    for (const d of dots) {
      const vx = mx - d.x, vy = my - d.y, dist = Math.hypot(vx, vy);
      const t = dist < REACH ? Math.pow(1 - dist / REACH, 2) : 0;
      const tx = dist > 1 ? (vx / dist) * LEAN * t : 0, ty = dist > 1 ? (vy / dist) * LEAN * t : 0;
      d.e += (t - d.e) * 0.16; d.dx += (tx - d.dx) * 0.16; d.dy += (ty - d.dy) * 0.16;
      if (Math.abs(t - d.e) > 0.004 || Math.abs(tx - d.dx) > 0.05 || Math.abs(ty - d.dy) > 0.05) busy = true;
      else if (t === 0) { d.e = 0; d.dx = 0; d.dy = 0; }
    }
    paint();
    if (busy) raf = requestAnimationFrame(frame);
  }
  const kick = () => { if (!raf) raf = requestAnimationFrame(frame); };

  build();
  window.addEventListener("aqtheme", paint);
  let rt = 0;
  window.addEventListener("resize", () => { clearTimeout(rt); rt = window.setTimeout(build, 120); });
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  window.addEventListener("pointermove", (e) => { mx = e.clientX; my = e.clientY; kick(); }, { passive: true });
  const away = () => { mx = -9999; my = -9999; kick(); };
  document.documentElement.addEventListener("pointerleave", away);
  window.addEventListener("pointerup", (e) => { if (e.pointerType !== "mouse") away(); });
  window.addEventListener("blur", away);
}