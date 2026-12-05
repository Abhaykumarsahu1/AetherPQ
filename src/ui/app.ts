import { ETHERSCAN } from "./store";

export type View = "scan" | "protect" | "wallet";
export type St = "pending" | "active" | "done" | "error";

export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
export const short = (a: string) => a.slice(0, 6) + "…" + a.slice(-4);
export const errText = (e: any): string =>
  e?.code === 4001 || e?.code === "ACTION_REJECTED"
    ? "You rejected the request in your wallet. Try again when you are ready."
    : e?.shortMessage ?? e?.message ?? String(e);

export const net = { scan: "Ethereum mainnet" };

const hooks: Partial<Record<View, Array<() => void>>> = {};
export function onView(v: View, fn: () => void) { (hooks[v] ||= []).push(fn); }

export function show(v: View) {
  document.querySelectorAll<HTMLElement>("[data-view]").forEach((s) => s.classList.toggle("aq-hidden", s.dataset.view !== v));
  const tab = v === "protect" ? "scan" : v;
  document.querySelectorAll<HTMLElement>(".aq-tab").forEach((t) => {
    if (t.dataset.go === tab) t.setAttribute("aria-current", "page"); else t.removeAttribute("aria-current");
  });
  $("netTxt").textContent = v === "scan" ? net.scan : "Sepolia test network";
  window.scrollTo(0, 0);
  hooks[v]?.forEach((f) => f());
}
export function initNav() {
  document.querySelectorAll<HTMLElement>("[data-go]").forEach((b) => b.addEventListener("click", () => show(b.dataset.go as View)));
}

export function setAccount(a?: string) {
  const p = $("acctPill");
  if (!a) { p.classList.add("aq-hidden"); return; }
  p.textContent = short(a);
  p.classList.remove("aq-hidden");
}

let lastScan: { address: string; riskPercent: number } | null = null;
export const setLastScan = (address: string, riskPercent: number) => { lastScan = { address, riskPercent }; };
export const getLastScan = () => lastScan;

export function ago(t: number): string {
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return Math.floor(s / 60) + " min ago";
  if (s < 86400) return Math.floor(s / 3600) + " h ago";
  return Math.floor(s / 86400) + " d ago";
}

/* step timeline shared by the setup and rotation flows */
export function paintSteps(ol: HTMLElement, steps: [string, string][], st: St[]) {
  ol.innerHTML = steps.map(([t, d], i) => {
    const ico = st[i] === "done" ? "✓" : st[i] === "active" ? '<i class="aq-spin"></i>' : st[i] === "error" ? "✕" : String(i + 1);
    return `<li class="aq-step ${st[i]}"><div class="aq-ico">${ico}</div><div><h3>${t}</h3><p>${d}</p>${st[i] === "active" ? '<div class="aq-log" data-log></div>' : ""}</div></li>`;
  }).join("");
}
export function setLog(ol: HTMLElement, s: string) {
  const l = ol.querySelector("[data-log]");
  if (l) l.textContent = s;
}

/* side drawer used for Send, Deposit, Rotate and Add wallet */
export function drawer(title: string, sub: string, body: string, onClose?: () => void) {
  const root = document.createElement("div");
  root.innerHTML = `<div class="aq-scrim" data-close></div><aside class="aq-drawer" role="dialog" aria-modal="true" aria-label="${title}"><button class="aq-close" data-close aria-label="Close">×</button><h2>${title}</h2><p class="aq-muted" style="margin:6px 0 0">${sub}</p>${body}</aside>`;
  document.body.appendChild(root);
  const esc = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
  const close = () => { root.remove(); document.removeEventListener("keydown", esc); onClose?.(); };
  document.addEventListener("keydown", esc);
  root.addEventListener("click", (e) => { if ((e.target as HTMLElement).closest("[data-close]")) close(); });
  const q = <T extends HTMLElement = HTMLElement>(s: string) => root.querySelector(s) as T;
  const done = (title2: string, text: string, tx?: string) => {
    const side = q("aside");
    side.innerHTML = `<button class="aq-close" data-close aria-label="Close">×</button>
      <div class="aq-ok"><div class="aq-ok-ring"><svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="#0F9D82" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></div>
      <h2 id="okT"></h2><p id="okP" class="aq-muted"></p><a id="okA" target="_blank" rel="noopener" class="aq-hidden">View transaction</a>
      <button class="aq-btn primary block" data-close>Done</button></div>`;
    q("#okT").textContent = title2;
    q("#okP").textContent = text;
    if (tx) { const a = q<HTMLAnchorElement>("#okA"); a.href = `${ETHERSCAN}/tx/${tx}`; a.classList.remove("aq-hidden"); }
  };
  return { root, q, close, done };
}

/* free Sepolia test ETH */
export const FAUCETS: [string, string][] = [
  ["Google Cloud faucet", "https://cloud.google.com/application/web3/faucet/ethereum/sepolia"],
  ["Alchemy faucet", "https://www.alchemy.com/faucets/ethereum-sepolia"],
  ["Proof-of-work faucet", "https://sepolia-faucet.pk910.de/"],
];
export function faucetLinks(): DocumentFragment {
  const f = document.createDocumentFragment();
  FAUCETS.forEach(([name, url], i) => {
    const a = document.createElement("a");
    a.href = url; a.target = "_blank"; a.rel = "noopener"; a.textContent = name;
    f.appendChild(a);
    if (i < FAUCETS.length - 1) f.appendChild(document.createTextNode(" · "));
  });
  return f;
}
