// Rebuild a wallet's history (created, deposits, sends, key rotations) from the public Sepolia explorer,
// so the Activity list survives clearing the browser. Uses Blockscout's open API: no key needed.
import { Interface, JsonRpcProvider, formatEther } from "ethers";
import artifact from "../contracts/SmartWallet.json";
import { mergeActivity, type Activity } from "./store";

const BS = "https://eth-sepolia.blockscout.com/api/v2";
const ro = new JsonRpcProvider((import.meta as any).env.VITE_SEPOLIA_RPC as string);

async function pages(path: string, max = 4): Promise<any[]> {
  let out: any[] = [], q = "";
  for (let i = 0; i < max; i++) {
    const r = await fetch(`${BS}${path}${q ? "?" + q : ""}`);
    if (!r.ok) throw new Error(`Blockscout answered ${r.status}`);
    const j = await r.json();
    out = out.concat(j.items ?? []);
    if (!j.next_page_params) break;
    q = new URLSearchParams(Object.entries(j.next_page_params).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)])).toString();
  }
  return out;
}

/** Returns how many entries were added to this browser's Activity list. */
export async function syncHistory(wallet: string): Promise<number> {
  try {
    const w = wallet.toLowerCase();
    const iface = new Interface((artifact as any).abi);
    const [txs, logs] = await Promise.all([pages(`/addresses/${wallet}/transactions`), pages(`/addresses/${wallet}/logs`)]);
    const when = new Map<string, number>();
    const items: Activity[] = [];

    for (const t of txs) {
      const ts = Date.parse(t.timestamp);
      if (!ts || !t.hash) continue;
      when.set(String(t.hash).toLowerCase(), ts);
      if (t.status === "error") continue;
      const to = String(t.to?.hash ?? "").toLowerCase(), from = String(t.from?.hash ?? "").toLowerCase();
      if (String(t.created_contract?.hash ?? "").toLowerCase() === w) items.push({ type: "created", t: ts, tx: t.hash });
      else if (to === w && from !== w && BigInt(t.value ?? "0") > 0n) items.push({ type: "deposit", t: ts, amt: formatEther(BigInt(t.value)), tx: t.hash });
    }

    const events: { name: string; args: any; tx: string; block: number }[] = [];
    for (const l of logs) {
      try {
        const p = iface.parseLog({ topics: (l.topics ?? []).filter(Boolean), data: l.data });
        const tx = String(l.transaction_hash ?? "");
        if (p && tx) events.push({ name: p.name, args: p.args, tx, block: Number(l.block_number) });
      } catch { /* not one of this wallet's events */ }
    }
    const rotatedTx = new Set(events.filter((e) => e.name === "KeyRotated").map((e) => e.tx.toLowerCase()));
    for (const e of events) {
      let ts = when.get(e.tx.toLowerCase());
      if (!ts && e.block) ts = (((await ro.getBlock(e.block))?.timestamp ?? 0) as number) * 1000;
      if (!ts) continue;
      if (e.name === "KeyRotated") items.push({ type: "rotated", t: ts, tx: e.tx });
      else if (e.name === "TransactionExecuted" && !rotatedTx.has(e.tx.toLowerCase())) items.push({ type: "sent", t: ts, amt: formatEther(e.args.value as bigint), tx: e.tx });
    }
    console.info("[history] found", items.length, "entries");
    return mergeActivity(wallet, items);
  } catch (e) { console.warn("[history]", e); return 0; }
}