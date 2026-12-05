// Phrase recovery: turn 24 words back into the keys, then find the wallets they control.
// A wallet made by this app is a contract created by its owner account, so its address follows
// from the owner address and a transaction number. We check those addresses on Sepolia, keep the
// wallets owned by the connected account, and match each wallet's current key to a key from the phrase.
import { BrowserProvider, Contract, JsonRpcProvider, getAddress, getCreateAddress } from "ethers";
import artifact from "../contracts/SmartWallet.json";
import { getEthereum } from "../walletProvider";
import { saveWallet } from "../ui/store";
import { buildBlob } from "./prepare";
import { phraseToEntropy, deriveCandidates, installRecovered } from "./signer";

const KEY_COUNT = 40;   // key numbers tried: enough for dozens of wallets and rotations
const MAX_SCAN = 400;   // most recent transactions of the account that are checked

const hex = (u: Uint8Array) => Array.from(u, (b) => b.toString(16).padStart(2, "0")).join("");

export type Recovered = { owner: string; wallets: string[]; others: number; limited: boolean };

export async function recoverWithPhrase(phrase: string, say: (s: string) => void): Promise<Recovered> {
  const ent = phraseToEntropy(phrase);
  say("Connect the account that owns the wallet…");
  const eth: any = await getEthereum();
  const accts: string[] = await new BrowserProvider(eth).send("eth_requestAccounts", []);
  if (!accts?.length) throw new Error("No account was shared by your wallet.");
  const owner = getAddress(accts[0]);

  say("Rebuilding your keys from the phrase…");
  const cands = await deriveCandidates(ent, KEY_COUNT, (n) => say(`Rebuilding your keys… ${n} of ${KEY_COUNT}`));
  const byTr = new Map(cands.map((c) => [c.tr, c]));

  const ro = new JsonRpcProvider((import.meta as any).env.VITE_SEPOLIA_RPC as string);
  const count = await ro.getTransactionCount(owner);
  const from = Math.max(0, count - MAX_SCAN);
  const mine: { wallet: string; blob: string }[] = [];
  for (let s = from; s < count; s += 20) {
    say(`Looking for your wallets… ${Math.min(count, s + 20) - from} of ${count - from} transactions`);
    const part: Promise<void>[] = [];
    for (let n = s; n < Math.min(count, s + 20); n++) {
      const addr = getCreateAddress({ from: owner, nonce: n });
      part.push((async () => {
        try {
          const c = new Contract(addr, (artifact as any).abi, ro);
          const [o, b] = await Promise.all([c.ecdsaSigner(), c.pkBlob()]);
          if (getAddress(o as string) === owner) mine.push({ wallet: addr, blob: getAddress(b as string) });
        } catch { /* not a wallet: a key blob, a plain transfer or an empty address */ }
      })());
    }
    await Promise.all(part);
  }

  say("Matching wallets to your keys…");
  const hits: { idx: number; pk: Uint8Array; sk: Uint8Array; blob: string; wallet: string }[] = [];
  for (const w of mine) {
    const code = (await ro.getCode(w.blob)).toLowerCase();
    const c = byTr.get(code.slice(4, 4 + 128));
    if (c && code === "0x" + hex(buildBlob(c.pk))) hits.push({ idx: c.idx, pk: c.pk, sk: c.sk, blob: w.blob, wallet: w.wallet });
  }
  if (hits.length) {
    await installRecovered(ent, hits);
    for (const h of hits) saveWallet({ wallet: h.wallet, owner, blob: h.blob, keyId: "", createdAt: 0, keyAt: 0 });
  }
  return { owner, wallets: hits.map((h) => h.wallet), others: mine.length - hits.length, limited: from > 0 };
}
