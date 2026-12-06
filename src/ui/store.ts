export interface SavedWallet { wallet: string; owner: string; blob: string; keyId: string; createdAt: number; keyAt: number }
export interface Activity { type: "created" | "sent" | "deposit" | "rotated"; t: number; amt?: string; gas?: string; tx?: string; note?: string }

const K = "aetherpq.wallets";
const A = "aetherpq.activity";

export function loadWallets(): SavedWallet[] {
  try { return JSON.parse(localStorage.getItem(K) || "[]"); } catch { return []; }
}
export function saveWallet(w: SavedWallet) {
  try {
    const a = loadWallets().filter((x) => x.wallet.toLowerCase() !== w.wallet.toLowerCase());
    a.unshift(w);
    localStorage.setItem(K, JSON.stringify(a));
  } catch { /* storage unavailable: the wallet still exists on-chain */ }
}
export function loadActivity(wallet: string): Activity[] {
  try { return JSON.parse(localStorage.getItem(A) || "{}")[wallet.toLowerCase()] || []; } catch { return []; }
}
export function addActivity(wallet: string, a: Activity) {
  try {
    const all = JSON.parse(localStorage.getItem(A) || "{}");
    const k = wallet.toLowerCase();
    all[k] = [a, ...(all[k] || [])].slice(0, 30);
    localStorage.setItem(A, JSON.stringify(all));
  } catch { /* history is a convenience only */ }
}
export const ETHERSCAN = "https://sepolia.etherscan.io";


const actKey = (x: Activity) => (x.tx ? x.tx.toLowerCase() : `${x.type}|${x.t}`);
/** Add history items that are not saved yet (matched by transaction hash). Returns how many were new. */
export function mergeActivity(wallet: string, items: Activity[]): number {
  try {
    const all = JSON.parse(localStorage.getItem(A) || "{}");
    const k = wallet.toLowerCase();
    const have = new Set<string>((all[k] || []).map(actKey));
    const add = items.filter((x) => x && typeof x.t === "number" && !have.has(actKey(x)));
    if (!add.length) return 0;
    all[k] = [...(all[k] || []), ...add].sort((a: Activity, b: Activity) => b.t - a.t).slice(0, 60);
    localStorage.setItem(A, JSON.stringify(all));
    return add.length;
  } catch { return 0; }
}
export function allActivity(): Record<string, Activity[]> {
  try { return JSON.parse(localStorage.getItem(A) || "{}"); } catch { return {}; }
}
export function restoreActivity(all: unknown) {
  if (!all || typeof all !== "object") return;
  for (const [k, v] of Object.entries(all as Record<string, unknown>)) if (/^0x[0-9a-f]{40}$/.test(k) && Array.isArray(v)) mergeActivity(k, v as Activity[]);
}


const N = "aetherpq.names";
export function allNames(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(N) || "{}"); } catch { return {}; }
}
export function getName(wallet: string): string { return allNames()[wallet.toLowerCase()] || ""; }
export function setName(wallet: string, name: string) {
  try {
    const all = allNames(), n = name.trim().slice(0, 24), k = wallet.toLowerCase();
    if (n) all[k] = n; else delete all[k];
    localStorage.setItem(N, JSON.stringify(all));
  } catch { /* storage unavailable */ }
}
export function restoreNames(all: unknown) {
  if (!all || typeof all !== "object") return;
  for (const [k, v] of Object.entries(all as Record<string, unknown>)) if (/^0x[0-9a-f]{40}$/.test(k) && typeof v === "string" && !getName(k)) setName(k, v);
}