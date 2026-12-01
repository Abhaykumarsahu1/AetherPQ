import { Contract, JsonRpcProvider, formatEther, getAddress, isAddress, parseEther } from "ethers";
import artifact from "../contracts/SmartWallet.json";
import { connect, execute } from "../hybrid";
import { HELPER } from "../blob";
import { mountRotation } from "./rotate";
import { loadWallets, saveWallet, ETHERSCAN } from "./store";

const ro = new JsonRpcProvider((import.meta as any).env.VITE_SEPOLIA_RPC as string);
const short = (a: string) => a.slice(0, 6) + "…" + a.slice(-4);
const errText = (e: any) =>
  e?.code === 4001 || e?.code === "ACTION_REJECTED"
    ? "You rejected the request in your wallet."
    : e?.shortMessage ?? e?.message ?? String(e);

function el(html: string): HTMLElement {
  const d = document.createElement("div");
  d.innerHTML = html.trim();
  return d.firstElementChild as HTMLElement;
}
async function helperUp() {
  try { return (await fetch(`${HELPER}/health`)).ok; } catch { return false; }
}
async function readState(w: string) {
  const c = new Contract(w, artifact.abi, ro);
  const [bal, nonce, blob, owner] = await Promise.all([ro.getBalance(w), c.nonce(), c.pkBlob(), c.ecdsaSigner()]);
  return { bal: bal as bigint, nonce: (nonce as bigint).toString(), blob: blob as string, owner: owner as string };
}

export function initDashboard() {
  const b = el(`<button id="pqOpenWallet" class="fixed bottom-5 right-5 z-40 bg-gradient-to-r from-cyan-500 to-blue-500 text-gray-900 font-bold px-5 py-3 rounded-full shadow-xl hover:scale-105 transition-transform">My quantum wallet</button>`);
  document.body.appendChild(b);
  b.onclick = () => openDashboard();
  window.addEventListener("aetherpq:wallet", (e: any) => openDashboard(e.detail?.wallet));
}

function openDashboard(select?: string) {
  if (document.getElementById("pqDash")) return;
  const root = el(`<div id="pqDash" class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
   <div class="w-full max-w-xl bg-gray-900 border border-cyan-500/40 rounded-2xl shadow-2xl px-6 pb-6 pt-0 max-h-[92vh] overflow-y-auto">
    <div class="sticky top-0 z-10 bg-gray-900 pt-6 pb-3 flex items-start justify-between gap-4">
      <div><h2 class="text-xl font-bold text-white">My quantum wallet</h2>
      <p class="text-sm text-gray-400 mt-1">Every send needs your wallet signature and a post-quantum ML-DSA-44 signature.</p></div>
      <button id="dClose" class="text-gray-400 hover:text-white text-2xl leading-none" aria-label="Close">×</button>
    </div>
    <div class="mt-4 flex items-center gap-2">
      <select id="dSel" class="flex-1 bg-gray-800 border border-gray-700 text-gray-100 text-sm rounded-lg p-2"></select>
      <span id="dHelper" class="text-xs px-2 py-1 rounded-full border border-gray-600 text-gray-400">helper …</span>
    </div>
    <div id="dEmpty" class="hidden mt-4 text-sm text-gray-400 border border-dashed border-gray-700 rounded-lg p-4">No wallet yet. Scan an address and press Migrate, or track an existing wallet below.</div>
    <div id="dBody" class="hidden">
      <div class="mt-4 rounded-xl border border-gray-700 bg-gray-800/50 p-4">
        <div class="text-xs text-gray-400">Smart wallet</div>
        <div class="flex items-center gap-2"><code id="dAddr" class="text-sm text-white break-all"></code><button id="dCopy" class="shrink-0 text-xs border border-gray-600 hover:border-cyan-400 text-gray-300 rounded px-2 py-1">Copy</button></div>
        <div class="mt-3 text-3xl font-bold text-white"><span id="dBal">…</span> <span class="text-base text-gray-400">ETH</span></div>
        <div class="mt-3 grid grid-cols-2 gap-3 text-xs">
          <div><div class="text-gray-400">Owner (signs ECDSA)</div><code id="dOwner" class="text-gray-200 break-all"></code></div>
          <div><div class="text-gray-400">Post-quantum key blob</div><code id="dBlob" class="text-gray-200 break-all"></code></div>
          <div><div class="text-gray-400">Protected actions so far</div><div id="dNonce" class="text-gray-200"></div></div>
          <div><div class="text-gray-400">Key age</div><div id="dAge" class="text-gray-200"></div></div>
        </div>
        <a id="dScan" target="_blank" rel="noopener" class="inline-block mt-3 text-sm text-cyan-400 hover:text-cyan-300 underline">View on Etherscan</a>
      </div>
      <div class="mt-4 grid sm:grid-cols-2 gap-3">
        <div class="rounded-xl border border-gray-700 p-4">
          <div class="font-semibold text-white">Deposit</div>
          <div class="text-xs text-gray-400 mb-2">From your connected account into the wallet.</div>
          <input id="dDepAmt" class="w-full bg-gray-800 border border-gray-700 rounded-lg p-2 text-sm text-white" placeholder="Amount in ETH, e.g. 0.005" />
          <button id="dDep" class="mt-2 w-full bg-gray-700 hover:bg-gray-600 text-white font-semibold py-2 rounded-lg">Deposit</button>
        </div>
        <div class="rounded-xl border border-gray-700 p-4">
          <div class="font-semibold text-white">Send</div>
          <div class="text-xs text-gray-400 mb-2">Dual-signed: ECDSA + ML-DSA-44.</div>
          <input id="dTo" class="w-full bg-gray-800 border border-gray-700 rounded-lg p-2 text-sm text-white" placeholder="Recipient address 0x…" />
          <input id="dAmt" class="mt-2 w-full bg-gray-800 border border-gray-700 rounded-lg p-2 text-sm text-white" placeholder="Amount in ETH" />
          <button id="dSend" class="mt-2 w-full bg-cyan-500 hover:bg-cyan-400 text-gray-900 font-bold py-2 rounded-lg">Send securely</button>
        </div>
      </div>
      <div id="dMsg" class="mt-4 text-sm text-gray-400 break-words min-h-[1.5rem]"></div>
    </div>
    <details class="mt-4 text-sm text-gray-400"><summary class="cursor-pointer">Track an existing wallet</summary>
      <div class="mt-2 flex gap-2"><input id="dTrack" class="flex-1 bg-gray-800 border border-gray-700 rounded-lg p-2 text-sm text-white" placeholder="Wallet address 0x…" /><button id="dTrackBtn" class="border border-gray-600 hover:border-cyan-400 text-gray-200 rounded-lg px-3">Add</button></div>
    </details>
   </div></div>`);
  document.body.appendChild(root);
  const q = <T extends HTMLElement>(s: string) => root.querySelector(s) as T;
  q<HTMLElement>("#dClose").onclick = () => root.remove();
  const sel = q<HTMLSelectElement>("#dSel"), msg = q<HTMLElement>("#dMsg");
  let current = select ?? loadWallets()[0]?.wallet ?? "";
  let owner = "", bal = 0n;

  const say = (s: string, kind: "info" | "ok" | "err" = "info", tx?: string) => {
    msg.className = "mt-4 text-sm break-words min-h-[1.5rem] " + (kind === "err" ? "text-red-400" : kind === "ok" ? "text-emerald-300" : "text-gray-400");
    msg.textContent = s;
    if (tx) {
      const a = document.createElement("a");
      a.href = `${ETHERSCAN}/tx/${tx}`; a.target = "_blank"; a.rel = "noopener";
      a.className = "ml-2 underline text-cyan-400"; a.textContent = "view transaction";
      msg.appendChild(a);
    }
  };
  const fillSelect = () => {
    const ws = loadWallets();
    sel.innerHTML = "";
    ws.forEach((w) => { const o = document.createElement("option"); o.value = w.wallet; o.textContent = short(w.wallet); if (w.wallet.toLowerCase() === current.toLowerCase()) o.selected = true; sel.appendChild(o); });
  };
  async function refresh() {
    fillSelect();
    const none = !current;
    q<HTMLElement>("#dEmpty").classList.toggle("hidden", !none);
    q<HTMLElement>("#dBody").classList.toggle("hidden", none);
    if (none) return;
    q<HTMLElement>("#dAddr").textContent = current;
    q<HTMLAnchorElement>("#dScan").href = `${ETHERSCAN}/address/${current}`;
    q<HTMLElement>("#dBal").textContent = "…";
    try {
      const s = await readState(current);
      owner = s.owner; bal = s.bal;
      q<HTMLElement>("#dBal").textContent = formatEther(s.bal);
      q<HTMLElement>("#dOwner").textContent = s.owner;
      q<HTMLElement>("#dBlob").textContent = s.blob;
      q<HTMLElement>("#dNonce").textContent = s.nonce;
      const w = loadWallets().find((x) => x.wallet.toLowerCase() === current.toLowerCase());
      q<HTMLElement>("#dAge").textContent = w && w.keyAt ? `${Math.floor((Date.now() - w.keyAt) / 86400000)} days` : "unknown (added manually)";
      rot.update(current);
    } catch (e: any) {
      say("Could not read this wallet: " + errText(e), "err");
    }
  }
  helperUp().then((ok) => {
    const h = q<HTMLElement>("#dHelper");
    h.textContent = ok ? "helper online" : "helper offline";
    h.className = "text-xs px-2 py-1 rounded-full border " + (ok ? "border-emerald-500 text-emerald-300" : "border-red-500 text-red-300");
  });
  sel.onchange = () => { current = sel.value; say(""); refresh(); };
  q<HTMLElement>("#dCopy").onclick = () => navigator.clipboard?.writeText(current);

  q<HTMLElement>("#dTrackBtn").onclick = async () => {
    const v = q<HTMLInputElement>("#dTrack").value.trim();
    try {
      if (!isAddress(v)) throw new Error("That is not a valid address.");
      const addr = getAddress(v);
      const s = await readState(addr);
      saveWallet({ wallet: addr, owner: s.owner, blob: s.blob, keyId: "", createdAt: 0, keyAt: 0 });
      current = addr; say("Wallet added.", "ok"); await refresh();
    } catch (e: any) { say("Could not add it: " + errText(e), "err"); }
  };

  q<HTMLButtonElement>("#dDep").onclick = async () => {
    const btn = q<HTMLButtonElement>("#dDep");
    btn.disabled = true;
    try {
      const amt = parseEther(q<HTMLInputElement>("#dDepAmt").value.trim() || "0");
      if (amt <= 0n) throw new Error("Enter an amount greater than zero.");
      const { signer } = await connect();
      say("Confirm the deposit in your wallet...");
      const tx = await signer.sendTransaction({ to: current, value: amt });
      say("Waiting for confirmation...");
      const rc = await tx.wait();
      say("Deposit confirmed.", "ok", rc?.hash);
      await refresh();
    } catch (e: any) { say(errText(e), "err"); }
    btn.disabled = false;
  };

  q<HTMLButtonElement>("#dSend").onclick = async () => {
    const btn = q<HTMLButtonElement>("#dSend");
    btn.disabled = true;
    try {
      const to = q<HTMLInputElement>("#dTo").value.trim();
      if (!isAddress(to)) throw new Error("Enter a valid recipient address.");
      const value = parseEther(q<HTMLInputElement>("#dAmt").value.trim() || "0");
      if (value <= 0n) throw new Error("Enter an amount greater than zero.");
      if (value > bal) throw new Error("That is more than the wallet balance. Deposit first.");
      if (!(await helperUp())) throw new Error("The local helper is offline. Start it with: python3 pq_service.py");
      const { signer } = await connect();
      const me = await signer.getAddress();
      if (me.toLowerCase() !== owner.toLowerCase()) throw new Error(`Connect the owner account ${owner} in your wallet to send from this smart wallet.`);
      const r = await execute(current, getAddress(to), value, "0x", (s) => say(s));
      say(`Sent ${formatEther(value)} ETH. Protected action ${r.nonceBefore} → ${r.nonceAfter}, gas ${Number(r.gasUsed).toLocaleString()}.`, "ok", r.tx);
      await refresh();
    } catch (e: any) { say(errText(e), "err"); }
    btn.disabled = false;
  };

  const rot = mountRotation(root, () => current, () => refresh());
  refresh();
}
