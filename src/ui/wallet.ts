import { getEthereum } from "../walletProvider";
import { browserSigner, needsBackup } from "../pq/signer";
import { openBackup, openRestore } from "./backup";
import { Contract, JsonRpcProvider, formatEther, getAddress, isAddress, parseEther } from "ethers";
import artifact from "../contracts/SmartWallet.json";
import { connect, execute, rotate, bind } from "../hybrid";
import { newKey, deployBlob, preflight, HELPER } from "../blob";
import { syncHistory } from "./history";
import { loadWallets, saveWallet, loadActivity, addActivity, ETHERSCAN, type SavedWallet } from "./store";
import { $, short, errText, onView, show, drawer, paintSteps, setLog, ago, setAccount, getLastScan, faucetLinks, type St } from "./app";

const MAX_AGE_DAYS = 90, RISK_PCT = 30, DAY = 86400000;
const ro = new JsonRpcProvider((import.meta as any).env.VITE_SEPOLIA_RPC as string);

type Opts = { issued?: boolean; rotated?: boolean };
let current = "", owner = "", bal = 0n;
let pending: Opts = {};

const fmtEth = (b: bigint) => Number(formatEther(b)).toFixed(4);
const mmyy = (t: number) => new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
const synced = new Set<string>();
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

async function helperUp() {
  if (browserSigner()) return true;
  try { return (await fetch(`${HELPER}/health`)).ok; } catch { return false; }
}
async function readState(w: string) {
  const c = new Contract(w, artifact.abi, ro);
  const [b, nonce, blob, own] = await Promise.all([ro.getBalance(w), c.nonce(), c.pkBlob(), c.ecdsaSigner()]);
  return { bal: b as bigint, nonce: (nonce as bigint).toString(), blob: blob as string, owner: own as string };
}

/** Opens the wallet that holds funds; with equal balances, the newest one. */
async function richest(ws: SavedWallet[]): Promise<string> {
  if (ws.length < 2) return ws[0]?.wallet ?? "";
  try {
    const bals = await Promise.all(ws.map((w) => ro.getBalance(w.wallet)));
    let best = 0;
    bals.forEach((b, i) => { if (b > bals[best]) best = i; });
    return ws[best].wallet;
  } catch { return ws[0].wallet; }
}

function parseAmt(s: string): bigint {
  let v: bigint;
  try { v = parseEther(s.trim() || "0"); } catch { throw new Error("Enter the amount as a number, for example 0.005."); }
  if (v <= 0n) throw new Error("Enter an amount greater than zero.");
  return v;
}

export function openWallet(addr?: string, opts: Opts = {}) {
  if (addr) current = addr;
  pending = opts;
  show("wallet");
}

export function initWallet() {
  onView("wallet", () => { const o = pending; pending = {}; void render(o); });
  const card = $("card");
  const flip = () => card.classList.toggle("flip");
  card.addEventListener("click", flip);
  card.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); flip(); } });
  card.addEventListener("mousemove", (e) => {
    const r = card.getBoundingClientRect();
    card.style.setProperty("--sx", ((e.clientX - r.left) / r.width) * 100 + "%");
  });
  $("acctPill").title = "Click to switch wallet";
  $("acctPill").onclick = async () => {
    try {
      const eth = await getEthereum(true);
      const accs: string[] = await eth.request({ method: "eth_requestAccounts" });
      setAccount(accs[0]);
    } catch { /* picker closed */ }
  };
  $("bSend").onclick = openSend;
  const afterBackup = () => paintBackup();
  $("wBackupBtn").onclick = () => openBackup(afterBackup);
  $("wBackupLink").onclick = () => openBackup(afterBackup);
  $("wRestore").onclick = () => openRestore(() => openWallet());
  $("wRestore0").onclick = () => openRestore(() => openWallet());
    $("wCopy").onclick = async () => {
    try {
      await navigator.clipboard.writeText(current);
      const b = $("wCopy"), l = b.querySelector("span")!;
      b.classList.add("ok"); l.textContent = "Copied";
      setTimeout(() => { b.classList.remove("ok"); l.textContent = "Copy address"; }, 1500);
    } catch { /* clipboard blocked */ }
  };
  $("bDep").onclick = openDeposit;
  $("bRot").onclick = openRotate;
  $("wTrack").onclick = openTrack;
  $("wTrack0").onclick = openTrack;
  $<HTMLSelectElement>("wSel").onchange = (e) => { current = (e.target as HTMLSelectElement).value; void render({}); };
}

/* ------------------------------------------------------------------ render */
async function render(opts: Opts) {
  const ws = loadWallets();
    if (!ws.some((w) => same(w.wallet, current))) current = await richest(ws);
  $("wEmpty").classList.toggle("aq-hidden", !!current);
  $("wMain").classList.toggle("aq-hidden", !current);
  if (!current) return;
  const at = current;
  const rec = ws.find((w) => same(w.wallet, at))!;

  const sel = $<HTMLSelectElement>("wSel");
  sel.innerHTML = "";
  ws.forEach((w) => {
    const o = document.createElement("option");
    o.value = w.wallet; o.textContent = short(w.wallet); o.selected = same(w.wallet, at);
    sel.appendChild(o);
  });
  sel.classList.toggle("aq-hidden", ws.length < 2);

  paintCard(rec, opts);
  paintBanner(opts);
  paintBackup();
  if ((opts.issued || opts.rotated) && browserSigner() && needsBackup()) setTimeout(() => openBackup(() => paintBackup()), 1500);
  paintHealth(rec);
  paintActivity();
  if (!synced.has(at.toLowerCase())) { synced.add(at.toLowerCase()); void syncHistory(at).then((n) => { if (n && same(at, current)) paintActivity(); }); }
  $("wBal").textContent = "…";
  $("wErr").classList.add("aq-hidden");

  helperUp().then((ok) => {
    $("hDot").className = "aq-dot" + (ok ? "" : " off");
    $("hTxt").textContent = ok ? (browserSigner() ? "Browser signer ready" : "Signing helper online") : "Signing helper offline. Start the app with npm start.";
  });

  try {
    const s = await readState(at);
    if (!same(at, current)) return;
    owner = s.owner; bal = s.bal;
    $("wBal").textContent = fmtEth(s.bal);
    $("cBlob").textContent = s.blob;
    $("cNonce").textContent = s.nonce;
  } catch (e: any) {
    if (!same(at, current)) return;
    $("wBal").textContent = "—";
    const m = $("wErr");
    m.textContent = "Could not read this wallet from the chain: " + errText(e);
    m.classList.remove("aq-hidden");
  }
}
function refreshSoon() {
  void render({});
  setTimeout(() => { if (!$("v-wallet").classList.contains("aq-hidden")) void render({}); }, 4000);
}

function paintCard(rec: SavedWallet, opts: Opts) {
  const h = current.slice(2);
  $("cNum").textContent = `0x${h.slice(0, 4)} ${h.slice(4, 8)} ${h.slice(8, 12)} …${h.slice(-4)}`;
  $("cOwner").textContent = rec.owner ? short(rec.owner) : "—";
  $("cRot").textContent = rec.keyAt ? mmyy(rec.keyAt + MAX_AGE_DAYS * DAY) : "—";
  $("cBlob").textContent = rec.blob || "—";
  $("cNonce").textContent = "…";
  $("card").classList.remove("flip");
  const wrap = $("cardWrap");
  wrap.classList.remove("issued");
  void wrap.offsetWidth;
  if (opts.issued || opts.rotated) wrap.classList.add("issued");
}

function paintBackup() {
  $("wBackup").classList.toggle("aq-hidden", !(browserSigner() && needsBackup()));
  $("wBackupLink").classList.toggle("aq-hidden", !browserSigner());
}

function paintBanner(opts: Opts) {
  const b = $("wBanner");
  if (!opts.issued && !opts.rotated) { b.classList.add("aq-hidden"); return; }
  $("wBannerH").textContent = opts.issued ? "You are protected." : "Key rotated. You are safe again.";
  $("wBannerT").textContent = opts.issued
    ? "Moving funds from this wallet now needs a classical and a post-quantum signature."
    : "Your wallet has a fresh post-quantum key. The old key no longer works.";
  b.classList.remove("aq-hidden");
}

function ringSvg(frac: number, color: string, big: string, small: string) {
  const C = 276.46;
  return `<svg width="104" height="104" viewBox="0 0 104 104" role="img" aria-label="${big} ${small}"><circle cx="52" cy="52" r="44" fill="none" stroke="#E7EAF2" stroke-width="10"/><circle cx="52" cy="52" r="44" fill="none" style="stroke:${color}" stroke-width="10" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${(C * (1 - frac)).toFixed(1)}" transform="rotate(-90 52 52)"/><text x="52" y="52" text-anchor="middle" font-family="Bricolage Grotesque,sans-serif" font-weight="700" font-size="24" fill="#131A33">${big}</text><text x="52" y="68" text-anchor="middle" font-size="10" fill="#7C86A2">${small}</text></svg>`;
}

function paintHealth(rec: SavedWallet) {
  const age = rec.keyAt ? Math.floor((Date.now() - rec.keyAt) / DAY) : null;
  const ls = getLastScan();
  const risk = ls && rec.owner && same(ls.address, rec.owner) ? ls.riskPercent : null;
  const dueAge = age !== null && age >= MAX_AGE_DAYS;
  const dueRisk = risk !== null && risk >= RISK_PCT;
  const due = dueAge || dueRisk;
  const frac = age === null ? 0 : Math.min(1, age / MAX_AGE_DAYS);
  const color = due ? "var(--alert)" : frac > 0.7 ? "var(--watch)" : "var(--safe)";
  $("kRing").innerHTML = ringSvg(frac, color, age === null ? "?" : String(age), "of 90 days");
  const t = $("kTitle");
  t.textContent = due ? "Rotation due" : age === null ? "Key age unknown" : "Healthy";
  t.style.color = due ? "var(--alert)" : age === null ? "var(--ink-2)" : "var(--safe)";
  $("kText").textContent = dueAge
    ? `Your key is ${age} days old. Rotate it now.`
    : dueRisk
    ? `Your latest scan shows ${risk!.toFixed(0)}% risk, above the ${RISK_PCT}% limit. Rotate it now.`
    : age === null
    ? "This wallet was added manually. Rotate the key to start the 90-day clock."
    : `Rotate by ${new Date(rec.keyAt + MAX_AGE_DAYS * DAY).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}, or sooner if your risk rises above ${RISK_PCT}%.`;
  $("bRot").className = "aq-btn " + (due ? "primary" : "ghost");
}

function paintActivity() {
  const ul = $("wAct");
  ul.innerHTML = "";
  const items = loadActivity(current);
  if (!items.length) {
    const li = document.createElement("li");
    li.className = "aq-small";
    li.style.gridTemplateColumns = "1fr";
    li.textContent = "Nothing yet. Deposit some test ETH to get started.";
    ul.appendChild(li);
    return;
  }
  const meta = {
    created: ["✓", "", "Wallet created", "Hybrid wallet issued"],
    sent: ["↑", "", "Sent", "Dual-signed"],
    deposit: ["↓", "in", "Deposit", ""],
    rotated: ["⟲", "key", "Key rotated", "New key active"],
  } as const;
  for (const a of items) {
    const [ic, cls, label, sub0] = meta[a.type];
    const li = document.createElement("li");
    const i = document.createElement("div");
    i.className = "i " + cls; i.textContent = ic;
    const mid = document.createElement("div");
    if (a.tx) {
      const l = document.createElement("a");
      l.href = `${ETHERSCAN}/tx/${a.tx}`; l.target = "_blank"; l.rel = "noopener"; l.textContent = label;
      mid.appendChild(l);
    } else mid.appendChild(document.createTextNode(label));
    const sm = document.createElement("small");
    sm.textContent = [a.note ?? sub0, a.gas ? `${(Number(a.gas) / 1e6).toFixed(2)}M gas` : "", ago(a.t)].filter(Boolean).join(" · ");
    mid.appendChild(sm);
    const amt = document.createElement("div");
    amt.className = "amt";
    amt.textContent = a.type === "sent" ? `−${a.amt} ETH` : a.type === "deposit" ? `+${a.amt} ETH` : "—";
    li.append(i, mid, amt);
    ul.appendChild(li);
  }
}
/** Lets only digits and one decimal point through, with up to 18 decimals. */
function numeric(el: HTMLInputElement) {
  el.addEventListener("input", () => {
    let v = el.value.replace(/,/g, ".").replace(/[^0-9.]/g, "");
    const i = v.indexOf(".");
    if (i !== -1) v = v.slice(0, i + 1) + v.slice(i + 1).replace(/\./g, "").slice(0, 18);
    if (v !== el.value) el.value = v;
  });
}
/* ----------------------------------------------------------------- drawers */
function openDeposit() {
  if (!current) return;
  const d = drawer("Deposit", "Add test ETH from your connected account into this wallet.",
    `<label class="aq-label" for="dAmt">Amount (ETH)</label><input id="dAmt" class="aq-input" placeholder="0.005" inputmode="decimal" autocomplete="off">
     <p class="aq-small" style="margin:10px 0 22px">Your wallet will ask you to confirm.</p>
     <p id="dMsg" class="aq-msg"></p><button id="dGo" class="aq-btn primary block">Deposit</button>`);
  const go = d.q<HTMLButtonElement>("#dGo"), msg = d.q("#dMsg");
  const say = (s: string, err = false) => { msg.textContent = s; msg.classList.toggle("err", err); };
    numeric(d.q<HTMLInputElement>("#dAmt"));
  go.onclick = async () => {
    go.disabled = true; say("");
    try {
      const amt = parseAmt(d.q<HTMLInputElement>("#dAmt").value);
      const { signer } = await connect();
      const me = await signer.getAddress();
      setAccount(me);
      say("Confirm the deposit in your wallet…");
      const tx = await signer.sendTransaction({ to: current, value: amt });
      say("Waiting for confirmation…");
      const rc = await tx.wait();
      const hash = rc?.hash ?? tx.hash;
      addActivity(current, { type: "deposit", t: Date.now(), amt: formatEther(amt), tx: hash, note: "From " + short(me) });
      d.done("Deposit confirmed", `${formatEther(amt)} ETH is now in your wallet.`, hash);
      refreshSoon();
    } catch (e: any) { say(errText(e), true); go.disabled = false; }
  };
}

function openSend() {
  if (!current) return;
  const d = drawer("Send", "You sign twice: once in your wallet, and once with the post-quantum key on this computer.",
    `<label class="aq-label" for="sTo">Recipient</label><input id="sTo" class="aq-input" placeholder="0x…" spellcheck="false" autocomplete="off">
     <label class="aq-label" for="sAmt">Amount (ETH)</label><input id="sAmt" class="aq-input" placeholder="0.001" inputmode="decimal" autocomplete="off">
     <p class="aq-small" style="margin:10px 0 22px">Available: ${fmtEth(bal)} ETH</p>
     <p id="sMsg" class="aq-msg"></p><button id="sGo" class="aq-btn primary block">Send securely</button>`);
  const go = d.q<HTMLButtonElement>("#sGo"), msg = d.q("#sMsg");
  const say = (s: string, err = false) => { msg.textContent = s; msg.classList.toggle("err", err); };
    numeric(d.q<HTMLInputElement>("#sAmt"));
  go.onclick = async () => {
    go.disabled = true; say("");
    try {
      const to = d.q<HTMLInputElement>("#sTo").value.trim();
      if (!isAddress(to)) throw new Error("Enter a valid recipient address.");
      const value = parseAmt(d.q<HTMLInputElement>("#sAmt").value);
      if (value > bal) throw new Error("That is more than the wallet balance. Deposit first.");
      if (!(await helperUp())) throw new Error("The signing helper is offline. Start the app with npm start.");
      const { signer } = await connect();
      const me = await signer.getAddress();
      setAccount(me);
      if (!same(me, owner)) throw new Error(`Connect the owner account ${owner} in your wallet to send from this smart wallet.`);
      const r = await execute(current, getAddress(to), value, "0x", (s: string) => say(s));
      addActivity(current, { type: "sent", t: Date.now(), amt: formatEther(value), gas: String(r.gasUsed), tx: r.tx, note: "Dual-signed to " + short(to) });
      d.done("Sent", `${formatEther(value)} ETH sent. Both signatures were verified on-chain (protected action ${r.nonceBefore} → ${r.nonceAfter}).`, r.tx);
      refreshSoon();
    } catch (e: any) { say(errText(e), true); go.disabled = false; }
  };
}

function openTrack() {
  const d = drawer("Add an existing wallet", "Paste the address of a hybrid wallet you already created.",
    `<label class="aq-label" for="tAddr">Wallet address</label><input id="tAddr" class="aq-input" placeholder="0x…" spellcheck="false" autocomplete="off">
     <p id="tMsg" class="aq-msg" style="margin-top:14px"></p><button id="tGo" class="aq-btn primary block">Add wallet</button>`);
  const go = d.q<HTMLButtonElement>("#tGo"), msg = d.q("#tMsg");
  go.onclick = async () => {
    go.disabled = true; msg.textContent = ""; msg.classList.remove("err");
    try {
      const v = d.q<HTMLInputElement>("#tAddr").value.trim();
      if (!isAddress(v)) throw new Error("That is not a valid address.");
      const addr = getAddress(v);
      const s = await readState(addr);
      saveWallet({ wallet: addr, owner: s.owner, blob: s.blob, keyId: "", createdAt: 0, keyAt: 0 });
      d.close();
      openWallet(addr);
    } catch (e: any) {
      msg.textContent = "Could not add it: " + errText(e); msg.classList.add("err"); go.disabled = false;
    }
  };
}

function openRotate() {
  if (!current) return;
  const wallet = current;
  const STEPS: [string, string][] = [
    ["Check your wallet and helper", "Your connected account must be the owner, and the signing helper must be running."],
    ["Create a new post-quantum key", "A fresh ML-DSA-44 key pair is made on this computer."],
    ["Register the new key on-chain", "Confirm in your wallet. This is the larger of the two transactions."],
    ["Approve and switch keys", "You sign with your wallet, the current post-quantum key signs on this computer, and the wallet switches to the new key."],
  ];
  const d = drawer("Rotate your key", "The wallet keeps its address and funds. Only the post-quantum key changes, and the old key stops working once the switch is confirmed.",
    `<ol id="rSteps" class="aq-steps" style="margin-top:26px"></ol>
     <label class="aq-check"><input id="rOk" type="checkbox"><span>I approve rotating the key of <span id="rAddr" class="aq-mono"></span></span></label>
     <p id="rMsg" class="aq-msg"></p><button id="rGo" class="aq-btn primary block" disabled>Approve and rotate</button>`);
  const ol = d.q("#rSteps"), ok = d.q<HTMLInputElement>("#rOk"), go = d.q<HTMLButtonElement>("#rGo"), msg = d.q("#rMsg");
  d.q("#rAddr").textContent = short(wallet);
  ok.onchange = () => { go.disabled = !ok.checked; };
  const st: St[] = ["pending", "pending", "pending", "pending"];
  const set = (i: number, s: St) => { st[i] = s; paintSteps(ol, STEPS, st); };
  const say = (s: string) => setLog(ol, s);
  paintSteps(ol, STEPS, st);
  const ctx: { key?: { key_id: string; blob_hex: string }; blob?: string } = {};

  go.onclick = async () => {
    go.disabled = true; ok.disabled = true;
    msg.textContent = ""; msg.classList.remove("err");
    try {
      if (st[0] !== "done") {
        set(0, "active"); say("Confirm the connection in your wallet…");
        const pf = await preflight();
        setAccount(pf.account);
        const own: string = await new Contract(wallet, artifact.abi, ro).ecdsaSigner();
        if (!same(own, pf.account)) throw new Error(`Connect the owner account ${own} in your wallet.`);
        if (!pf.enough) { const fe: any = new Error(`Your account has ${Number(pf.balanceEth).toFixed(4)} Sepolia ETH. Registering a key reserves up to ${Number(pf.worstCaseEth).toFixed(4)} ETH for gas (only what is used is charged). Get free test ETH and try again.`); fe.faucet = true; throw fe; }
        if (!(await helperUp())) throw new Error("The signing helper is not running. Start the app with npm start.");
        set(0, "done");
      }
      if (st[1] !== "done") {
        set(1, "active"); say("Creating the new key…");
        const k = await newKey();
        ctx.key = { key_id: k.key_id, blob_hex: k.blob_hex };
        set(1, "done");
      }
      if (st[2] !== "done") {
        set(2, "active");
        if (!ctx.blob) ctx.blob = (await deployBlob(ctx.key!.blob_hex, say)).blob;
        say("Linking the new secret key to the registered key…");
        await bind(ctx.key!.key_id, ctx.blob);
        set(2, "done");
      }
      if (st[3] !== "done") {
        set(3, "active");
        const r = await rotate(wallet, ctx.blob!, ctx.key!.blob_hex, say);
        const old = loadWallets().find((x) => same(x.wallet, wallet));
        const now = Date.now();
        saveWallet({ wallet, owner: old?.owner ?? "", blob: r.newBlob, keyId: ctx.key!.key_id, createdAt: old?.createdAt ?? 0, keyAt: now });
        addActivity(wallet, { type: "rotated", t: now, gas: String(r.gasUsed), tx: r.tx });
        set(3, "done");
        d.close();
        openWallet(wallet, { rotated: true });
      }
    } catch (e: any) {
      const i = st.findIndex((s) => s === "active");
      if (i >= 0) set(i, "error");
      msg.textContent = errText(e); msg.classList.add("err");
      if (e?.faucet) { msg.append(" "); msg.appendChild(faucetLinks()); }
      go.textContent = "Try again"; go.disabled = false;
    }
  };
}
