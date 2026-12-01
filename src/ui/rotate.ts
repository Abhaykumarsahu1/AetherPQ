import { JsonRpcProvider, Contract } from "ethers";
import artifact from "../contracts/SmartWallet.json";
import { newKey, deployBlob, preflight, HELPER } from "../blob";
import { bind, rotate } from "../hybrid";
import { loadWallets, saveWallet, ETHERSCAN } from "./store";

const MAX_AGE_DAYS = 90, RISK_T = 3.0;
const ro = new JsonRpcProvider((import.meta as any).env.VITE_SEPOLIA_RPC as string);
const el = (html: string) => { const d = document.createElement("div"); d.innerHTML = html.trim(); return d.firstElementChild as HTMLElement; };
const errText = (e: any) =>
  e?.code === 4001 || e?.code === "ACTION_REJECTED" ? "You rejected the request in your wallet. Click Retry when you are ready."
  : e?.shortMessage ?? e?.message ?? String(e);

export function mountRotation(root: HTMLElement, getCurrent: () => string, onDone: () => void) {
  const card = el(`<div class="mt-4 rounded-xl border border-gray-700 p-4">
    <div class="flex items-center justify-between gap-2"><div class="font-semibold text-white">Key rotation</div><span id="rChip" class="text-xs px-2 py-1 rounded-full border border-gray-600 text-gray-400">…</span></div>
    <div class="text-xs text-gray-400 mt-1">Policy: rotate when the risk score reaches ${RISK_T.toFixed(1)} or the key is ${MAX_AGE_DAYS} days old. A human approves every rotation.</div>
    <div class="mt-3 h-2 bg-gray-800 rounded-full overflow-hidden"><div id="rBar" class="h-full bg-cyan-500 transition-all" style="width:0%"></div></div>
    <div id="rInfo" class="mt-2 text-xs text-gray-400"></div>
    <button id="rBtn" class="mt-3 w-full border border-cyan-500 text-cyan-300 hover:bg-cyan-500/10 font-semibold py-2 rounded-lg">Rotate key…</button>
  </div>`);
  root.querySelector("#dMsg")!.insertAdjacentElement("beforebegin", card);
  const q = (s: string) => card.querySelector(s) as HTMLElement;

  function update(wallet: string) {
    const w = loadWallets().find((x) => x.wallet.toLowerCase() === wallet.toLowerCase());
    const age = w && w.keyAt ? Math.floor((Date.now() - w.keyAt) / 86400000) : null;
    let risk: number | null = null;
    const scanned = (document.getElementById("wallet") as HTMLInputElement | null)?.value.trim().toLowerCase();
    const rs = parseFloat(document.getElementById("riskScore")?.textContent ?? "") / 10; // the page shows a percentage; the policy uses the 0-10 score
    if (w && scanned && scanned === w.owner.toLowerCase() && !isNaN(rs)) risk = rs;
    const due = (age !== null && age >= MAX_AGE_DAYS) || (risk !== null && risk >= RISK_T);
    const chip = q("#rChip");
    chip.textContent = due ? "Rotation due" : age === null ? "Age unknown" : "Not due";
    chip.className = "text-xs px-2 py-1 rounded-full border " + (due ? "border-amber-400 text-amber-300" : age === null ? "border-gray-600 text-gray-400" : "border-emerald-500 text-emerald-300");
    (q("#rBar") as HTMLElement).style.width = age === null ? "0%" : Math.min(100, (age / MAX_AGE_DAYS) * 100) + "%";
    q("#rInfo").textContent = (age === null ? "Key age unknown." : `Key age: ${age} of ${MAX_AGE_DAYS} days.`) +
      (risk !== null ? ` Latest scan risk for the owner: ${risk.toFixed(2)} of 10 (threshold ${RISK_T.toFixed(1)}).` : " Scan the owner address to include the risk score.");
  }
  q("#rBtn").onclick = () => openApproval(getCurrent(), onDone);
  return { update };
}

function openApproval(wallet: string, onDone: () => void) {
  if (!wallet || document.getElementById("pqRot")) return;
  const STEPS = [
    ["Check wallet and helper", "Your connected account must be the owner, and the local helper must be running."],
    ["Generate the new post-quantum key", "A fresh ML-DSA-44 key pair is made by your local helper."],
    ["Register the new key on-chain", "Stores the new 20,545-byte key as contract code (about 32M gas; a tiny cost on Sepolia)."],
    ["Authorise and rotate", "You sign the rotation with your wallet; the helper signs with the CURRENT ML-DSA key; then rotateKey is sent."],
  ];
  const ov = el(`<div id="pqRot" class="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
   <div class="w-full max-w-xl bg-gray-900 border border-amber-400/40 rounded-2xl shadow-2xl px-6 pb-6 pt-0 max-h-[92vh] overflow-y-auto">
    <div class="sticky top-0 z-10 bg-gray-900 pt-6 pb-3 flex items-start justify-between gap-4"><div><h2 class="text-xl font-bold text-white">Rotate your post-quantum key</h2>
    <p class="text-sm text-gray-400 mt-1">The wallet keeps its address and funds. Only the ML-DSA key changes, and the old key stops working as soon as the rotation is confirmed.</p></div>
    <button id="rClose" class="text-gray-400 hover:text-white text-2xl leading-none" aria-label="Close">×</button></div>
    <ol id="rSteps" class="mt-5 space-y-2"></ol>
    <label class="mt-4 flex items-start gap-2 text-sm text-gray-200"><input id="rOk" type="checkbox" class="mt-1" /><span>I approve rotating the key of wallet <code id="rAddr" class="break-all"></code>.</span></label>
    <div id="rMsg" class="mt-3 text-sm text-gray-400 min-h-[1.5rem] break-words"></div>
    <div id="rDone" class="hidden mt-3"></div>
    <button id="rGo" disabled class="mt-4 w-full bg-amber-400 hover:bg-amber-300 disabled:opacity-40 text-gray-900 font-bold py-3 rounded-lg">Approve and rotate</button>
   </div></div>`);
  document.body.appendChild(ov);
  const q = <T extends HTMLElement>(s: string) => ov.querySelector(s) as T;
  q("#rAddr").textContent = wallet;
  q("#rClose").onclick = () => ov.remove();
  const ok = q<HTMLInputElement>("#rOk"), go = q<HTMLButtonElement>("#rGo"), msg = q("#rMsg");
  ok.onchange = () => (go.disabled = !ok.checked);

  type St = "pending" | "active" | "done" | "error";
  const st: St[] = ["pending", "pending", "pending", "pending"];
  const icon = (s: St, n: number) =>
    s === "done" ? '<span class="shrink-0 w-7 h-7 rounded-full bg-emerald-500 text-gray-900 flex items-center justify-center text-sm font-bold">✓</span>'
    : s === "active" ? '<span class="shrink-0 w-7 h-7 rounded-full border-2 border-amber-300 border-t-transparent animate-spin"></span>'
    : s === "error" ? '<span class="shrink-0 w-7 h-7 rounded-full bg-red-500 text-white flex items-center justify-center text-sm font-bold">✕</span>'
    : `<span class="shrink-0 w-7 h-7 rounded-full border border-gray-600 text-gray-400 flex items-center justify-center text-sm">${n}</span>`;
  const paint = () => {
    q("#rSteps").innerHTML = STEPS.map((s, i) => `<li class="flex gap-3 items-start p-3 rounded-lg border ${st[i] === "active" ? "bg-amber-400/10 border-amber-400/40" : st[i] === "error" ? "bg-red-500/10 border-red-500/40" : "border-transparent"}">${icon(st[i], i + 1)}<div><div class="font-semibold text-white">${s[0]}</div><div class="text-xs text-gray-400">${s[1]}</div></div></li>`).join("");
  };
  const set = (i: number, s: St) => { st[i] = s; paint(); };
  const say = (s: string) => { msg.className = "mt-3 text-sm text-gray-400 min-h-[1.5rem] break-words"; msg.textContent = s; };
  paint();

  const ctx: { key?: { key_id: string; blob_hex: string }; blob?: string } = {};
  go.onclick = async () => {
    go.disabled = true; ok.disabled = true; say("");
    try {
      if (st[0] !== "done") {
        set(0, "active");
        say("Confirm the connection in your wallet...");
        const pf = await preflight();
        const c = new Contract(wallet, artifact.abi, ro);
        const owner: string = await c.ecdsaSigner();
        if (owner.toLowerCase() !== pf.account.toLowerCase()) throw new Error(`Connect the owner account ${owner} in your wallet.`);
        if (!pf.enough) throw new Error("Not enough Sepolia ETH for the key registration.");
        try { if (!(await fetch(`${HELPER}/health`)).ok) throw 0; } catch { throw new Error("The local helper is not running. Start it with: python3 pq_service.py"); }
        set(0, "done");
      }
      if (st[1] !== "done") {
        set(1, "active"); say("Generating the new key...");
        const k = await newKey(); ctx.key = { key_id: k.key_id, blob_hex: k.blob_hex };
        set(1, "done");
      }
      if (st[2] !== "done") {
        set(2, "active");
        if (!ctx.blob) ctx.blob = (await deployBlob(ctx.key!.blob_hex, say)).blob;
        say("Linking the new secret key to its blob in the helper...");
        await bind(ctx.key!.key_id, ctx.blob);
        set(2, "done");
      }
      if (st[3] !== "done") {
        set(3, "active");
        const r = await rotate(wallet, ctx.blob!, ctx.key!.blob_hex, say);
        const w = loadWallets().find((x) => x.wallet.toLowerCase() === wallet.toLowerCase());
        const now = Date.now();
        saveWallet({ wallet, owner: w?.owner ?? "", blob: r.newBlob, keyId: ctx.key!.key_id, createdAt: w?.createdAt ?? 0, keyAt: now });
        set(3, "done"); say("");
        const d = q("#rDone"); d.classList.remove("hidden");
        d.innerHTML = `<div class="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4"><div class="text-emerald-300 font-bold text-lg">Key rotated</div>
          <div class="mt-2 text-xs text-gray-400">Old key blob</div><code id="rOld" class="text-xs text-gray-200 break-all"></code>
          <div class="mt-2 text-xs text-gray-400">New key blob (now active)</div><code id="rNew" class="text-xs text-gray-200 break-all"></code>
          <div class="mt-2 text-xs text-gray-400">rotateKey gas</div><div id="rGas" class="text-sm text-gray-200"></div>
          <a id="rTx" target="_blank" rel="noopener" class="inline-block mt-2 text-sm text-cyan-400 underline">View transaction</a></div>
          <button id="rEnd" class="mt-3 w-full border border-gray-600 hover:border-cyan-400 text-gray-200 py-2 rounded-lg">Close</button>`;
        q("#rOld").textContent = r.oldBlob; q("#rNew").textContent = r.newBlob;
        q("#rGas").textContent = Number(r.gasUsed).toLocaleString();
        (q("#rTx") as HTMLAnchorElement).href = `${ETHERSCAN}/tx/${r.tx}`;
        q("#rEnd").onclick = () => ov.remove();
        go.classList.add("hidden");
        onDone();
      }
    } catch (e: any) {
      const i = st.findIndex((s) => s === "active");
      if (i >= 0) set(i, "error");
      msg.className = "mt-3 text-sm text-red-400 min-h-[1.5rem] break-words";
      msg.textContent = errText(e);
      go.textContent = "Retry"; go.disabled = false;
    }
  };
}
