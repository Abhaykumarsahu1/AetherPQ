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
