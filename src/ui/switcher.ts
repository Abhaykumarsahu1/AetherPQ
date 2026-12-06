// Wallet switcher and the small "more" menu on the wallet page.
// wallet.ts keeps the real list in the hidden <select id="wSel">; this file only draws it nicely.
import { JsonRpcProvider, formatEther } from "ethers";
import { drawer } from "./app";
import { startProtect } from "./protect";
import { loadWallets, getName, setName } from "./store";

const ro = new JsonRpcProvider((import.meta as any).env.VITE_SEPOLIA_RPC as string);
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const short = (a: string) => a.slice(0, 6) + "…" + a.slice(-4);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
const ICON = {
  chev: `<svg class="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>`,
  check: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>`,
  pen: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9a2.8 2.8 0 00-4-4L4 16z"/><path d="M13.5 6.5l4 4"/></svg>`,
  plus: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>`,
  link: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1"/></svg>`,
};

/** A small identicon from the address: the same address always gives the same picture. */
function blockie(addr: string): string {
  const h = addr.toLowerCase().replace("0x", "");
  const hue = (parseInt(h.slice(16, 19), 16) % 300) + 20;
  const on = `hsl(${hue} 62% 46%)`, off = `hsl(${hue} 70% 94%)`;
  let cells = "";
  for (let y = 0; y < 5; y++) for (let x = 0; x < 3; x++) {
    if (parseInt(h[y * 3 + x], 16) < 8) continue;
    cells += `<rect x="${x}" y="${y}" width="1" height="1"/>`;
    if (x < 2) cells += `<rect x="${4 - x}" y="${y}" width="1" height="1"/>`;
  }
  return `<svg class="aq-blk" viewBox="0 0 5 5" shape-rendering="crispEdges" aria-hidden="true"><rect width="5" height="5" fill="${off}"/><g fill="${on}">${cells}</g></svg>`;
}

const balances = new Map<string, string>();
async function loadBalance(addr: string, el: HTMLElement) {
  const k = addr.toLowerCase();
  if (balances.has(k)) { el.textContent = balances.get(k)!; return; }
  try {
    const v = Number(formatEther(await ro.getBalance(addr))).toFixed(4) + " ETH";
    balances.set(k, v); el.textContent = v;
    setTimeout(() => balances.delete(k), 20000);
  } catch { el.textContent = "—"; }
}

function closeAll() {
  document.querySelectorAll(".aq-pop,.aq-menu").forEach((e) => e.classList.add("aq-hidden"));
  document.querySelectorAll("[aria-expanded=true]").forEach((e) => e.setAttribute("aria-expanded", "false"));
}

function paintSwitch() {
  const sel = $<HTMLSelectElement>("wSel"), box = $("wSwitch");
  const opts = Array.from(sel.options);
  box.classList.toggle("aq-hidden", opts.length < 1);
  box.innerHTML = "";
  if (opts.length < 1) return;
  const at = sel.value || opts[0].value;
  const name = (i: number) => esc(getName(opts[i].value) || `Wallet ${opts.length - i}`); // default names count up from the oldest wallet
  const idx = Math.max(0, opts.findIndex((o) => o.value.toLowerCase() === at.toLowerCase()));

  const chip = document.createElement("button");
  chip.type = "button"; chip.className = "aq-chip2";
  chip.setAttribute("aria-haspopup", "true"); chip.setAttribute("aria-expanded", "false");
  chip.innerHTML = `${blockie(at)}<span class="t"><b>${name(idx)}</b><small>${short(at)}</small></span><span class="n">${opts.length} wallet${opts.length === 1 ? "" : "s"}</span>${ICON.chev}`;

  const pop = document.createElement("div");
  pop.className = "aq-pop aq-hidden"; pop.setAttribute("role", "menu");
  opts.forEach((o, i) => {
    const row = document.createElement("button");
    row.type = "button"; row.setAttribute("role", "menuitem");
    const active = i === idx;
    row.className = "aq-wrow" + (active ? " on" : "");
    row.innerHTML = `${blockie(o.value)}<span class="t"><b>${name(i)}</b><small>${short(o.value)}</small></span><span class="bal">…</span><span class="ck">${active ? ICON.check : ""}</span>`;
    row.onclick = () => {
      closeAll();
      if (!active) { sel.value = o.value; sel.dispatchEvent(new Event("change")); }
    };
    pop.appendChild(row);
  });
  const foot = document.createElement("div");
  foot.className = "aq-popfoot";
  foot.innerHTML = `<button type="button" id="swRename">${ICON.pen}Rename this wallet</button><button type="button" id="swNew">${ICON.plus}Create another wallet</button><button type="button" id="swTrack">${ICON.link}Add existing by address</button>`;
  pop.appendChild(foot);

  chip.onclick = (e) => {
    e.stopPropagation();
    const open = pop.classList.contains("aq-hidden");
    closeAll();
    if (!open) return;
    pop.classList.remove("aq-hidden"); chip.setAttribute("aria-expanded", "true");
    pop.querySelectorAll<HTMLElement>(".aq-wrow").forEach((r, i) => void loadBalance(opts[i].value, r.querySelector(".bal") as HTMLElement));
  };
  foot.querySelector("#swRename")!.addEventListener("click", () => { closeAll(); openRename(at); });
  foot.querySelector("#swNew")!.addEventListener("click", () => { closeAll(); newWallet(); });
  foot.querySelector("#swTrack")!.addEventListener("click", () => { closeAll(); $("wTrack").click(); });
  box.append(chip, pop);
}

/** Start setup directly for the same owner account, without asking again whether to open the existing wallet. */
function newWallet() {
  const a = $<HTMLSelectElement>("wSel").value;
  const owner = loadWallets().find((w) => w.wallet.toLowerCase() === a.toLowerCase())?.owner ?? "";
  startProtect(owner, { another: true });
}

function openRename(addr: string) {
  const d = drawer("Rename wallet", short(addr),
    `<label class="aq-label" for="nmIn" style="margin-top:18px">Name</label>
     <input id="nmIn" class="aq-input" maxlength="24" autocomplete="off" placeholder="For example, Savings">
     <p class="aq-small" style="margin-top:8px">Only you see this name. It is saved in this browser and in your backup file. Leave it empty to go back to the default name.</p>
     <button id="nmGo" class="aq-btn primary block" style="margin-top:16px">Save name</button>`);
  const inp = d.q<HTMLInputElement>("#nmIn");
  inp.value = getName(addr);
  setTimeout(() => { inp.focus(); inp.select(); }, 50);
  const save = () => { setName(addr, inp.value); d.close(); paintSwitch(); };
  d.q("#nmGo").onclick = save;
  inp.onkeydown = (e) => { if (e.key === "Enter") save(); };
}

export function initSwitcher() {
  const sel = $("wSel");
  new MutationObserver(paintSwitch).observe(sel, { childList: true });
  paintSwitch();

  const more = $("wMore"), menu = $("wMoreMenu");
  more.addEventListener("click", (e) => {
    e.stopPropagation();
    const open = menu.classList.contains("aq-hidden");
    closeAll();
    if (open) { menu.classList.remove("aq-hidden"); more.setAttribute("aria-expanded", "true"); }
  });
  menu.addEventListener("click", closeAll);
  $("wNew").addEventListener("click", newWallet);
  $("wRename").addEventListener("click", () => { const a = $<HTMLSelectElement>("wSel").value; if (a) openRename(a); });
  document.addEventListener("click", (e) => { if (!(e.target as HTMLElement).closest(".aq-pop,.aq-menu")) closeAll(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeAll(); });
}