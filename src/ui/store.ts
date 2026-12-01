export interface SavedWallet { wallet: string; owner: string; blob: string; keyId: string; createdAt: number; keyAt: number }
const K = "aetherpq.wallets";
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
export const ETHERSCAN = "https://sepolia.etherscan.io";
