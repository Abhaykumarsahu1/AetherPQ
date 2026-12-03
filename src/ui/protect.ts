import { HELPER, newKey, deployBlob, preflight } from "../blob";
import { bind } from "../hybrid";
import { createWallet } from "../wallet";
import { saveWallet, addActivity } from "./store";
import { $, show, errText, paintSteps, setLog, setAccount, type St } from "./app";
import { openWallet } from "./wallet";

const STEPS: [string, string][] = [
  ["Connect your wallet", "Choose the account that will own the new wallet."],
  ["Create your post-quantum key", "An ML-DSA-44 key pair is made by the signing helper on this computer. The secret key never leaves it."],
  ["Register the key on-chain", "Confirm in your wallet. This is the larger of the two transactions."],
  ["Issue your wallet", "Deploys the hybrid wallet and checks it against the chain."],
];

let scanned = "";
let running = false;
let st: St[] = ["pending", "pending", "pending", "pending"];
let ctx: { account?: string; key?: { key_id: string; blob_hex: string }; blob?: string } = {};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const steps = () => $("pSteps");
const set = (i: number, s: St) => { st[i] = s; paintSteps(steps(), STEPS, st); };
const say = (s: string) => setLog(steps(), s);

async function health() {
  try {
    const r = await fetch(`${HELPER}/health`);
    if (!r.ok) throw new Error("bad status");
  } catch {
    throw new Error("The signing helper is not running. Start the app with npm start, or run python3 pq_service.py in the agent folder.");
  }
}

export function startProtect(addr: string) {
  if (running) { show("protect"); return; }
  scanned = addr;
  st = ["pending", "pending", "pending", "pending"];
  ctx = {};
  $("pNote").classList.add("aq-hidden");
  $("pMsg").classList.add("aq-hidden");
  const go = $<HTMLButtonElement>("pGo");
  go.textContent = "Start setup";
  go.disabled = false;
  go.classList.remove("aq-hidden");
  paintSteps(steps(), STEPS, st);
  show("protect");
}

export function initProtect() { $("pGo").onclick = run; }

async function run() {
  if (running) return;
  running = true;
  const go = $<HTMLButtonElement>("pGo");
  go.disabled = true;
  $("pMsg").classList.add("aq-hidden");
  try {
    if (st[0] !== "done") {
      set(0, "active");
      say("Confirm the connection in your wallet…");
      const pf = await preflight();
      if (!pf.enough) throw new Error(`Not enough Sepolia ETH on ${pf.account} (balance ${pf.balanceEth} ETH). Get some from a faucet and try again.`);
      ctx.account = pf.account;
      setAccount(pf.account);
      if (/^0x[a-fA-F0-9]{40}$/.test(scanned) && scanned.toLowerCase() !== pf.account.toLowerCase()) {
        const n = $("pNote");
        n.textContent = `You scanned ${scanned}, but the new wallet will be owned by your connected account ${pf.account}, which signs the ECDSA half.`;
        n.classList.remove("aq-hidden");
      }
      set(0, "done");
    }
    if (st[1] !== "done") {
      set(1, "active");
      say("Checking the signing helper and creating the key…");
      await health();
      const k = await newKey();
      ctx.key = { key_id: k.key_id, blob_hex: k.blob_hex };
      set(1, "done");
    }
    if (st[2] !== "done") {
      set(2, "active");
      if (!ctx.blob) ctx.blob = (await deployBlob(ctx.key!.blob_hex, say)).blob;
      say("Linking the secret key to the registered key…");
      await bind(ctx.key!.key_id, ctx.blob);
      set(2, "done");
    }
    if (st[3] !== "done") {
      set(3, "active");
      const w = await createWallet(ctx.blob!, say);
      const now = Date.now();
      saveWallet({ wallet: w.wallet, owner: w.owner, blob: w.pkBlob, keyId: ctx.key!.key_id, createdAt: now, keyAt: now });
      addActivity(w.wallet, { type: "created", t: now, gas: String(w.gasUsed), tx: w.tx });
      set(3, "done");
      say("");
      go.classList.add("aq-hidden");
      await sleep(900);
      running = false;
      openWallet(w.wallet, { issued: true });
      return;
    }
  } catch (e: any) {
    const i = st.findIndex((s) => s === "active");
    if (i >= 0) set(i, "error");
    const m = $("pMsg");
    m.textContent = errText(e);
    m.classList.remove("aq-hidden");
    go.textContent = "Try again";
    go.disabled = false;
  }
  running = false;
}
