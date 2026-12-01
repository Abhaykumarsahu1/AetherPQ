import { HELPER, newKey, deployBlob, preflight } from "../blob";
import { bind } from "../hybrid";
import { createWallet } from "../wallet";
import { saveWallet, ETHERSCAN } from "./store";

type St = "pending" | "active" | "done" | "error";
const STEPS = [
  { title: "Connect your wallet", desc: "Choose the account that will own the wallet (Sepolia test network)." },
  { title: "Generate your post-quantum key", desc: "An ML-DSA-44 key pair is made by your local helper. The secret key never leaves your machine." },
  { title: "Register the key on-chain", desc: "Stores the 20,545-byte public key as contract code (about 32M gas; a tiny cost on Sepolia)." },
  { title: "Create your smart wallet", desc: "Deploys the hybrid ECDSA + ML-DSA wallet bound to your new key." },
];

function el(html: string): HTMLElement {
  const d = document.createElement("div");
  d.innerHTML = html.trim();
  return d.firstElementChild as HTMLElement;
}
const icon = (s: St, n: number) =>
  s === "done" ? '<span class="shrink-0 w-7 h-7 rounded-full bg-emerald-500 text-gray-900 flex items-center justify-center text-sm font-bold">✓</span>'
  : s === "active" ? '<span class="shrink-0 w-7 h-7 rounded-full border-2 border-cyan-400 border-t-transparent animate-spin"></span>'
  : s === "error" ? '<span class="shrink-0 w-7 h-7 rounded-full bg-red-500 text-white flex items-center justify-center text-sm font-bold">✕</span>'
  : `<span class="shrink-0 w-7 h-7 rounded-full border border-gray-600 text-gray-400 flex items-center justify-center text-sm">${n}</span>`;

async function health() {
  try {
    const r = await fetch(`${HELPER}/health`);
    if (!r.ok) throw new Error("bad status");
  } catch {
    throw new Error("The local helper is not running. Start it with: python3 pq_service.py (in ~/aetherpq-wallet/agent).");
  }
}
const errText = (e: any) =>
  e?.code === 4001 || e?.code === "ACTION_REJECTED"
    ? "You rejected the request in your wallet. Click Retry when you are ready."
    : e?.shortMessage ?? e?.message ?? String(e);

export function initWizard(getScanned: () => string) {
  document.getElementById("migrateBtn")?.addEventListener("click", () => openWizard(getScanned()));
}

function openWizard(scanned: string) {
  if (document.getElementById("pqWizard")) return;
  const root = el(`<div id="pqWizard" class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
    <div class="w-full max-w-xl bg-gray-900 border border-cyan-500/40 rounded-2xl shadow-2xl px-6 pb-6 pt-0 max-h-[92vh] overflow-y-auto">
      <div class="sticky top-0 z-10 bg-gray-900 pt-6 pb-3 flex items-start justify-between gap-4">
        <div>
          <h2 class="text-xl font-bold text-white">Migrate to a quantum-safe wallet</h2>
          <p class="text-sm text-gray-400 mt-1">Every action needs two signatures: ECDSA (today) and ML-DSA-44 (post-quantum). Breaking one of them is not enough to move your funds.</p>
        </div>
        <button id="pqClose" class="text-gray-400 hover:text-white text-2xl leading-none" aria-label="Close">×</button>
      </div>
      <ol id="pqSteps" class="mt-5 space-y-2"></ol>
      <div id="pqNote" class="hidden mt-3 text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg p-3"></div>
      <div id="pqMsg" class="mt-4 text-sm text-gray-400 min-h-[1.5rem] break-words"></div>
      <div id="pqDone" class="hidden mt-4"></div>
      <button id="pqGo" class="mt-5 w-full bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-gray-900 font-bold py-3 rounded-lg transition-colors">Start migration</button>
    </div></div>`);
  document.body.appendChild(root);
  const q = <T extends HTMLElement>(s: string) => root.querySelector(s) as T;
  const list = q<HTMLElement>("#pqSteps"), msg = q<HTMLElement>("#pqMsg"), go = q<HTMLButtonElement>("#pqGo");
  q<HTMLElement>("#pqClose").onclick = () => root.remove();

  const st: St[] = ["pending", "pending", "pending", "pending"];
  const paint = () => {
    list.innerHTML = STEPS.map((s, i) => `<li class="flex gap-3 items-start p-3 rounded-lg border ${st[i] === "active" ? "bg-cyan-500/10 border-cyan-500/40" : st[i] === "error" ? "bg-red-500/10 border-red-500/40" : "border-transparent"}">${icon(st[i], i + 1)}<div><div class="font-semibold text-white">${s.title}</div><div class="text-xs text-gray-400">${s.desc}</div></div></li>`).join("");
  };
  const set = (i: number, s: St) => { st[i] = s; paint(); };
  const say = (s: string) => { msg.className = "mt-4 text-sm text-gray-400 min-h-[1.5rem] break-words"; msg.textContent = s; };
  paint();

  const ctx: { account?: string; key?: { key_id: string; blob_hex: string }; blob?: string; bound?: boolean } = {};

  async function run() {
    go.disabled = true;
    say("");
    try {
      if (st[0] !== "done") {
        set(0, "active");
        say("Confirm the connection in your wallet...");
        const pf = await preflight();
        if (!pf.enough) throw new Error(`Not enough Sepolia ETH on ${pf.account} (balance ${pf.balanceEth} ETH). Get some from a faucet and retry.`);
        ctx.account = pf.account;
        if (/^0x[a-fA-F0-9]{40}$/.test(scanned) && scanned.toLowerCase() !== pf.account.toLowerCase()) {
          const n = q<HTMLElement>("#pqNote");
          n.classList.remove("hidden");
          n.textContent = `You scanned ${scanned}, but the wallet will be owned by your connected account ${pf.account}, which signs the ECDSA half.`;
        }
        set(0, "done");
      }
      if (st[1] !== "done") {
        set(1, "active");
        say("Checking the local helper and generating the key...");
        await health();
        const k = await newKey();
        ctx.key = { key_id: k.key_id, blob_hex: k.blob_hex };
        set(1, "done");
      }
      if (st[2] !== "done") {
        set(2, "active");
        if (!ctx.blob) {
          const d = await deployBlob(ctx.key!.blob_hex, say);
          ctx.blob = d.blob;
        }
        say("Linking the secret key to the registered blob in the helper...");
        await bind(ctx.key!.key_id, ctx.blob);
        set(2, "done");
      }
      if (st[3] !== "done") {
        set(3, "active");
        const w = await createWallet(ctx.blob!, say);
        const now = Date.now();
        saveWallet({ wallet: w.wallet, owner: w.owner, blob: w.pkBlob, keyId: ctx.key!.key_id, createdAt: now, keyAt: now });
        set(3, "done");
        say("");
        showDone(w);
      }
    } catch (e: any) {
      const i = st.findIndex((s) => s === "active");
      if (i >= 0) set(i, "error");
      msg.className = "mt-4 text-sm text-red-400 min-h-[1.5rem] break-words";
      msg.textContent = errText(e);
      go.textContent = "Retry";
      go.disabled = false;
    }
  }

  function showDone(w: { wallet: string; owner: string; pkBlob: string; tx: string; gasUsed: string }) {
    go.classList.add("hidden");
    const d = q<HTMLElement>("#pqDone");
    d.classList.remove("hidden");
    d.innerHTML = `<div class="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4">
      <div class="text-emerald-300 font-bold text-lg">Your quantum-safe wallet is ready</div>
      <div class="text-xs text-gray-400 mt-1">Created on Sepolia. State read back from the chain and verified.</div>
      <div class="mt-3 text-xs text-gray-400">Wallet address</div>
      <div class="flex items-center gap-2"><code id="pqAddr" class="text-sm text-white break-all"></code><button id="pqCopy" class="shrink-0 text-xs border border-gray-600 hover:border-cyan-400 text-gray-300 rounded px-2 py-1">Copy</button></div>
      <div class="mt-3 grid grid-cols-2 gap-3 text-xs">
        <div><div class="text-gray-400">ECDSA owner</div><code id="pqOwn" class="text-gray-200 break-all"></code></div>
        <div><div class="text-gray-400">Post-quantum key blob</div><code id="pqBlob" class="text-gray-200 break-all"></code></div>
        <div><div class="text-gray-400">Creation gas</div><div id="pqGas" class="text-gray-200"></div></div>
        <div><div class="text-gray-400">Signatures required</div><div class="text-gray-200">ECDSA + ML-DSA-44</div></div>
      </div>
      <a id="pqScan" target="_blank" rel="noopener" class="inline-block mt-3 text-sm text-cyan-400 hover:text-cyan-300 underline">View on Etherscan</a>
    </div>
    <button id="pqOpen" class="mt-3 w-full bg-cyan-500 hover:bg-cyan-400 text-gray-900 font-bold py-3 rounded-lg">Open my wallet</button><button id="pqEnd" class="mt-2 w-full border border-gray-600 hover:border-cyan-400 text-gray-200 py-2 rounded-lg">Close</button>`;
    q<HTMLElement>("#pqAddr").textContent = w.wallet;
    q<HTMLElement>("#pqOwn").textContent = w.owner;
    q<HTMLElement>("#pqBlob").textContent = w.pkBlob;
    q<HTMLElement>("#pqGas").textContent = Number(w.gasUsed).toLocaleString();
    q<HTMLAnchorElement>("#pqScan").href = `${ETHERSCAN}/address/${w.wallet}`;
    q<HTMLElement>("#pqCopy").onclick = () => navigator.clipboard?.writeText(w.wallet);
    q<HTMLElement>("#pqEnd").onclick = () => root.remove();
    q<HTMLElement>("#pqOpen").onclick = () => { root.remove(); window.dispatchEvent(new CustomEvent("aetherpq:wallet", { detail: { wallet: w.wallet } })); };
  }

  go.onclick = run;
}
