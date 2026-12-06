import { browserSigner } from "../pq/signer";
import { HELPER, newKey, deployBlob, preflight } from "../blob";
import { bind } from "../hybrid";
import { createWallet } from "../wallet";
import { saveWallet, addActivity, loadWallets, type SavedWallet } from "./store";
import { $, show, short, errText, paintSteps, setLog, setAccount, faucetLinks, drawer, type St } from "./app";
import { openWallet } from "./wallet";

const STEPS: [string, string][] = [
  ["Connect your wallet", "Choose the account that will own the new wallet."],
  ["Create your post-quantum key", "A new ML-DSA-44 key pair is created and kept on this device. Nothing secret is sent anywhere."],
  ["Register the key on-chain", "Confirm in your wallet. This is the larger of the two transactions."],
  ["Issue your wallet", "Deploys the hybrid wallet and checks it against the chain."],
];

let scanned = "";
let running = false;
let another = false;
let st: St[] = ["pending", "pending", "pending", "pending"];
let ctx: { account?: string; key?: { key_id: string; blob_hex: string }; blob?: string } = {};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const steps = () => $("pSteps");
const set = (i: number, s: St) => { st[i] = s; paintSteps(steps(), STEPS, st); };
const say = (s: string) => setLog(steps(), s);

async function health() {
  if (browserSigner()) return;
  try {
    const r = await fetch(`${HELPER}/health`);
    if (!r.ok) throw new Error("bad status");
  } catch {
    throw new Error("The signing helper is not running. Start the app with npm start, or run python3 pq_service.py in the agent folder.");
  }
}

/** The connected account already owns a wallet made here: let the person open it or deliberately make another. */
function askExisting(w: SavedWallet, n: number): Promise<"open" | "new" | "cancel"> {
  return new Promise((res) => {
    let picked = false;
    const d = drawer("You already have a wallet", `This account already owns ${n === 1 ? "a wallet" : n + " wallets"} made here, the latest is ${short(w.wallet)}.`,
      `<p class="aq-note" style="margin-top:18px">Most people only need one. A second wallet gets its own key and its own balance.</p>
       <button id="xOpen" class="aq-btn primary block">Open my wallet</button>
       <button id="xNew" class="aq-btn ghost block" style="margin-top:10px">Create another anyway</button>`,
      () => { if (!picked) res("cancel"); });
    d.q("#xOpen").onclick = () => { picked = true; d.close(); res("open"); };
    d.q("#xNew").onclick = () => { picked = true; d.close(); res("new"); };
  });
}

export function startProtect(addr: string, opts: { another?: boolean } = {}) {
  if (running) { show("protect"); return; }
  scanned = addr;
  st = ["pending", "pending", "pending", "pending"];
  ctx = {};
  another = !!opts.another;
  const note = $("pNote");
  if (another) { note.textContent = "This makes a new wallet next to your existing one. It gets its own post-quantum key and its own balance."; note.classList.remove("aq-hidden"); }
  else note.classList.add("aq-hidden");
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
      if (!pf.enough) {
        const fe: any = new Error(`Your account ${short(pf.account)} has ${Number(pf.balanceEth).toFixed(4)} Sepolia ETH. Setup reserves up to ${Number(pf.worstCaseEth).toFixed(4)} ETH for gas, and only the gas actually used is charged. Get free test ETH and try again.`);
        fe.faucet = true;
        throw fe;
      }
      ctx.account = pf.account;
      setAccount(pf.account);
      if (/^0x[a-fA-F0-9]{40}$/.test(scanned) && scanned.toLowerCase() !== pf.account.toLowerCase()) {
        const n = $("pNote");
        n.textContent = `You scanned ${scanned}, but the new wallet will be owned by your connected account ${pf.account}, which signs the ECDSA half.`;
        n.classList.remove("aq-hidden");
      }
      const mine = loadWallets().filter((x) => x.owner.toLowerCase() === pf.account.toLowerCase());
            if (mine.length && !another) {
        const pick = await askExisting(mine[0], mine.length);
        if (pick !== "new") {
          running = false;
          if (pick === "open") { openWallet(mine[0].wallet); return; }
          set(0, "pending"); say("");
          go.disabled = false;
          return;
        }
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
    if (e?.faucet) { m.append(" "); m.appendChild(faucetLinks()); }
    m.classList.remove("aq-hidden");
    go.textContent = "Try again";
    go.disabled = false;
  }
  running = false;
}
