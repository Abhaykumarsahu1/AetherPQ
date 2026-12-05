// Finds every installed wallet (EIP-6963) and lets the visitor choose, so the app never
// depends on which extension grabbed window.ethereum first (e.g. Phantom vs MetaMask).
import { drawer } from "./ui/app";

interface Info { uuid: string; name: string; icon: string; rdns: string }
interface Found { info: Info; provider: any }

const found = new Map<string, Found>();
let listening = false;
let chosen: any = null;
const KEY = "aetherpq.wallet";

function discover(ms: number): Promise<Found[]> {
  if (!listening) {
    listening = true;
    window.addEventListener("eip6963:announceProvider", (e: any) => {
      const d = e.detail;
      if (d?.info?.uuid && d.provider) found.set(d.info.uuid, d);
    });
  }
  window.dispatchEvent(new Event("eip6963:requestProvider"));
  return new Promise((r) => setTimeout(() => r([...found.values()]), ms));
}
const remembered = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
const remember = (v: string) => { try { localStorage.setItem(KEY, v); } catch { /* optional */ } };

function ask(list: Found[]): Promise<Found> {
  return new Promise((resolve, reject) => {
    const d = drawer("Choose your wallet", "Pick the wallet that holds the account you want to own this smart wallet.",
      '<div id="wList" class="aq-wlist"></div>', () => reject(new Error("No wallet selected.")));
    const box = d.q("#wList");
    for (const f of list) {
      const b = document.createElement("button");
      b.className = "aq-wopt";
      if (/^(data:image\/|https:)/.test(f.info.icon)) {
        const img = document.createElement("img");
        img.src = f.info.icon; img.alt = ""; img.width = 28; img.height = 28;
        b.appendChild(img);
      }
      const t = document.createElement("span");
      t.textContent = f.info.name;
      b.appendChild(t);
      b.onclick = () => { resolve(f); d.close(); };
      box.appendChild(b);
    }
  });
}

/** The wallet the visitor picked. Asks once, then remembers. Pass true to choose again. */
export async function getEthereum(forcePick = false): Promise<any> {
  const list = await discover(forcePick || !chosen ? 350 : 60);
  if (!list.length) {
    const w = (window as any).ethereum;
    if (!w) throw new Error("No Ethereum wallet found. Install MetaMask or another wallet and reload.");
    return w;
  }
  if (!forcePick) {
    if (chosen && list.some((f) => f.provider === chosen)) return chosen;
    const saved = remembered();
    const m = saved ? list.find((f) => f.info.rdns === saved) : undefined;
    if (m) { chosen = m.provider; return chosen; }
    if (list.length === 1) { chosen = list[0].provider; return chosen; }
  }
  const pick = await ask(list);
  chosen = pick.provider;
  remember(pick.info.rdns);
  return chosen;
}
