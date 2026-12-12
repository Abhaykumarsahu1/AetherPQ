import "./ui/theme.css";
import { initLattice } from "./ui/lattice";
import { $, short, net, show, initNav, setLastScan } from "./ui/app";
import { initProtect, startProtect } from "./ui/protect";
import { initWallet } from "./ui/wallet";
import { initToasts } from "./ui/toast";
import { initSwitcher } from "./ui/switcher";
import { inject } from "@vercel/analytics";
// Ensure your WASM package is built and in the correct location (src/pkg)
import init, { assess_wallet } from './pkg/scanner_core.js';
import { initMascot } from "./ui/mascot";

const MAINNET_RPC = (import.meta as any).env.VITE_MAINNET_RPC as string;
const SEPOLIA_RPC = (import.meta as any).env.VITE_SEPOLIA_RPC as string;
const SEPOLIA_MODE = new URLSearchParams(location.search).get("net") === "sepolia";
const RPC_URL = SEPOLIA_MODE ? SEPOLIA_RPC : MAINNET_RPC;

// ---------------------------------------------------------------------------
// RPC helpers
// ---------------------------------------------------------------------------
interface RpcResponse {
    result?: string | { timestamp?: string };
    error?: { message?: string; code?: number };
}

let rpcIdCounter = 1;

async function rpcCall(method: string, params: unknown[]): Promise<any> {
    const body = JSON.stringify({
        jsonrpc: "2.0",
        method,
        params,
        id: rpcIdCounter++,
    });

    const res = await fetch(RPC_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
    });

    const json: RpcResponse = await res.json();

    if (json.error) {
        throw new Error(`RPC error calling ${method}: ${json.error.message ?? "unknown error"}`);
    }
    if (json.result === undefined) {
        throw new Error(`RPC call to ${method} returned no result`);
    }
    return json.result;
}

function hexToBigInt(hex: string): bigint {
    return BigInt(hex ?? "0x0");
}

async function nonceAtBlock(address: string, block: bigint): Promise<bigint> {
    const blockHex = "0x" + block.toString(16);
    const result = await rpcCall("eth_getTransactionCount", [address, blockHex]);
    return hexToBigInt(result);
}

async function latestBlockNumber(): Promise<bigint> {
    const result = await rpcCall("eth_blockNumber", []);
    return hexToBigInt(result);
}

async function blockTimestamp(block: bigint): Promise<bigint> {
    const blockHex = "0x" + block.toString(16);
    const result = await rpcCall("eth_getBlockByNumber", [blockHex, false]);
    return hexToBigInt(result.timestamp);
}

// ---------------------------------------------------------------------------
// Binary Search with Live Progress Callback
// ---------------------------------------------------------------------------
async function findFirstExposureBlock(
    address: string, 
    latestBlock: bigint, 
    onProgress: (block: bigint) => void
): Promise<bigint> {
    let lo = 0n;
    let hi = latestBlock;

    while (lo < hi) {
        const mid = lo + (hi - lo) / 2n;
        onProgress(mid); 
        const nonceHere = await nonceAtBlock(address, mid);
        if (nonceHere > 0n) {
            hi = mid; 
        } else {
            lo = mid + 1n; 
        }
    }
    return lo;
}

// ---------------------------------------------------------------------------
// Phase 1: Fast Data (Balance & Nonce)
// ---------------------------------------------------------------------------
async function fetchFastData(address: string) {
    const nonceResult = await rpcCall("eth_getTransactionCount", [address, "latest"]);
    const nonce = Number(hexToBigInt(nonceResult));
    
    const balanceResult = await rpcCall("eth_getBalance", [address, "latest"]);
    const balanceEth = Number(hexToBigInt(balanceResult)) / 1e18;
    
    return { nonce, balanceEth };
}

// ---------------------------------------------------------------------------
// Phase 2: Slow Data (Archive Binary Search)
// ---------------------------------------------------------------------------
async function fetchHistoricalData(address: string, onProgress: (msg: string) => void) {
    try {
        const latestBlock = await latestBlockNumber();
        
        const firstBlock = await findFirstExposureBlock(address, latestBlock, (mid) => {
            onProgress(`Binary Search: Block ${mid.toLocaleString()}`);
        });
        
        onProgress("Calculating age...");
        const firstTs = await blockTimestamp(firstBlock);
        const nowTs = await blockTimestamp(latestBlock);
        const daysSinceFirstExposure = Number((nowTs - firstTs) / 86400n);

        onProgress("Checking 90-day activity...");
        const blocksPer90Days = BigInt(Math.floor((90 * 86400) / 12));
        const block90dAgo = latestBlock > blocksPer90Days ? latestBlock - blocksPer90Days : 0n;
        const nonce90dAgo = await nonceAtBlock(address, block90dAgo);
        
        const recentTxCountResult = await rpcCall("eth_getTransactionCount", [address, "latest"]);
        const recentTxCount = Number(hexToBigInt(recentTxCountResult)) - Number(nonce90dAgo);

        return { daysSinceFirstExposure, recentTxCount, historicalDataAvailable: true };
    } catch (err) {
        console.warn("Archive access failed:", err);
        return { daysSinceFirstExposure: null, recentTxCount: null, historicalDataAvailable: false };
    }
}

// ---------------------------------------------------------------------------
// Scan page: progressive result, Rust/WASM scoring
// ---------------------------------------------------------------------------
let scannedAddr = "";

function setGauge(pct: number, cap: string, tone: "safe" | "watch" | "alert") {
    const arc = $("gArc");
    arc.setAttribute("stroke-dashoffset", String(282.7 * (1 - Math.min(100, Math.max(0, pct)) / 100)));
    arc.setAttribute("stroke", tone === "safe" ? "#0F9D82" : tone === "watch" ? "#C98A00" : "#D9435B");
    $("gNum").textContent = Math.round(pct) + "%";
    $("gCap").textContent = cap;
}

function setFactor(id: "Bal" | "Age" | "Act", value: string, widthPct: number) {
    $("f" + id + "Val").textContent = value;
    $("f" + id + "Bar").style.width = Math.min(100, Math.max(0, widthPct)) + "%";
}

async function scanWallet(): Promise<void> {
    const input = $<HTMLInputElement>("addr");
    const btn = $<HTMLButtonElement>("scanBtn");
    const err = $("scanErr");
    const address = input.value.trim();
    err.classList.add("aq-hidden");

    const fail = (m: string) => { err.textContent = m; err.classList.remove("aq-hidden"); };
    if (!/^0x[a-fA-F0-9]{40}$/.test(address)) {
        fail("That does not look like an Ethereum address. It should start with 0x followed by 40 characters.");
        return;
    }
    if (!RPC_URL) {
        fail("No RPC URL is configured. Check VITE_MAINNET_RPC and VITE_SEPOLIA_RPC in .env.local, then restart npm start.");
        return;
    }

    btn.disabled = true;
    btn.textContent = "Checking…";
    $("howCard").classList.add("aq-hidden");
    $("resCard").classList.remove("aq-hidden");
    $<HTMLButtonElement>("protectBtn").disabled = true;
    $("resSub").textContent = short(address);
    $("resBadge").className = "aq-badge";
    $("resBadge").textContent = "Checking…";
    setGauge(0, "Checking…", "safe");
    setFactor("Bal", "…", 0);
    setFactor("Age", "…", 0);
    setFactor("Act", "…", 0);
    $("progress").textContent = "Reading the account from the blockchain…";
    $("resNote").textContent = "This usually takes a few seconds.";

    try {
        const { nonce, balanceEth } = await fetchFastData(address);
        $("fBalVal").textContent = `${balanceEth.toFixed(4)} ETH`;

        let hist: { daysSinceFirstExposure: number | null; recentTxCount: number | null; historicalDataAvailable: boolean } = {
            daysSinceFirstExposure: null,
            recentTxCount: null,
            historicalDataAvailable: false,
        };
        if (nonce > 0) {
            hist = await fetchHistoricalData(address, (msg) => { $("progress").textContent = msg; });
        }

        $("progress").textContent = "Scoring…";
        await init();
        const report = await assess_wallet({
            nonce,
            balance_eth: balanceEth,
            days_since_first_exposure: hist.daysSinceFirstExposure,
            recent_tx_count: hist.recentTxCount ?? 0,
        });

        const pct: number = report.risk_percent;
        const exposed = report.status === "Exposed";
        const tone = pct === 0 ? "safe" : pct < 30 ? "watch" : "alert";
        const cap = !exposed ? "Not exposed" : pct >= 60 ? "High risk" : pct >= 30 ? "Moderate risk" : "Low risk";
        setGauge(pct, cap, tone);
        $("progress").textContent = "";
        $("resBadge").className = "aq-badge " + (exposed ? "alert" : "safe");
        $("resBadge").textContent = exposed ? "Public key exposed" : "Not exposed";
        $("resSub").textContent = `${short(address)} · ${nonce} transaction${nonce === 1 ? "" : "s"} sent`;

        setFactor("Bal", `${balanceEth.toFixed(4)} ETH`, (report.pct_balance / 50) * 100);
        if (!exposed) {
            setFactor("Age", "Not exposed", 0);
            setFactor("Act", "Not exposed", 0);
        } else if (hist.historicalDataAvailable) {
            const n = hist.recentTxCount ?? 0;
            setFactor("Age", `${hist.daysSinceFirstExposure} day${hist.daysSinceFirstExposure === 1 ? "" : "s"}`, (report.pct_age / 30) * 100);
            setFactor("Act", `${n} transaction${n === 1 ? "" : "s"} in 90 days`, (report.pct_activity / 20) * 100);
        } else {
            setFactor("Age", "Needs an archive RPC", 0);
            setFactor("Act", "Needs an archive RPC", 0);
        }

        $("resNote").textContent = exposed
            ? `This account has sent transactions, so its public key is permanently on-chain. ${report.recommendation}`
            : `${report.recommendation} You can keep it that way, or set up a quantum-safe wallet in advance.`;

        const pb = $<HTMLButtonElement>("protectBtn");
        pb.textContent = exposed ? "Protect this account" : "Set up a quantum-safe wallet anyway";
        pb.className = "aq-btn " + (exposed ? "primary" : "ghost");
        pb.disabled = false;

        scannedAddr = address;
        setLastScan(address, pct);
    } catch (e) {
        console.error(e);
        $("resCard").classList.add("aq-hidden");
        $("howCard").classList.remove("aq-hidden");
        fail("Could not read the blockchain right now. Check your RPC settings and try again.");
    } finally {
        btn.textContent = "Check address";
        btn.disabled = false;
    }
}

// ---------------------------------------------------------------------------
// Start-up
// ---------------------------------------------------------------------------
net.scan = SEPOLIA_MODE ? "Sepolia test network" : "Ethereum mainnet";
initNav();
initProtect();
initWallet();

$("scanForm").addEventListener("submit", (e) => { e.preventDefault(); void scanWallet(); });
document.querySelectorAll<HTMLElement>("[data-fill]").forEach((c) =>
    c.addEventListener("click", () => { $<HTMLInputElement>("addr").value = c.dataset.fill!; void scanWallet(); }));
if (SEPOLIA_MODE) $("chips").classList.add("aq-hidden");
$("protectBtn").addEventListener("click", () => startProtect(scannedAddr));
show("scan");
initLattice();
initToasts();
initSwitcher();
initMascot();
inject();