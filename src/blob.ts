import { getEthereum } from "./walletProvider";
import { browserSigner, localHelper } from "./pq/signer";
import { BrowserProvider, concat, toBeHex, zeroPadValue, formatEther, formatUnits } from "ethers";

export const HELPER = "http://127.0.0.1:8787";
const SEPOLIA_HEX = "0xaa36a7";
const BLOB_GAS_LIMIT = 34_000_000n;

async function connect() {
  const eth = await getEthereum();
  await new BrowserProvider(eth).send("eth_requestAccounts", []);
  await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: SEPOLIA_HEX }] });
  const provider = new BrowserProvider(eth);
  return { provider, signer: await provider.getSigner() };
}

export async function newKey(): Promise<{ key_id: string; blob_hex: string; blob_size: number }> {
  if (browserSigner()) return (await localHelper("/newkey", {})) as { key_id: string; blob_hex: string; blob_size: number };
  const r = await fetch(`${HELPER}/newkey`, { method: "POST" });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error ?? "helper error");
  return d;
}

export function blobInitCode(blobHex: string): string {
  const len = (blobHex.length - 2) / 2;
  const L = zeroPadValue(toBeHex(len), 2);
  return concat(["0x61", L, "0x600e600039", "0x61", L, "0x6000f3", blobHex]);
}

export async function preflight() {
  const { provider, signer } = await connect();
  const account = await signer.getAddress();
  const bal = await provider.getBalance(account);
  const fee = await provider.getFeeData();
  const price = fee.maxFeePerGas ?? fee.gasPrice ?? 0n;
  const worst = price * BLOB_GAS_LIMIT;
  return {
    account,
    balanceEth: formatEther(bal),
    gasPriceGwei: formatUnits(price, "gwei"),
    worstCaseEth: formatEther(worst),
    enough: bal >= worst,
  };
}

export async function deployBlob(blobHex: string, say: (s: string) => void = console.log) {
  const { provider, signer } = await connect();
  say("Deploying key blob. Confirm in MetaMask (about 32M gas)...");
  const tx = await signer.sendTransaction({ data: blobInitCode(blobHex), gasLimit: BLOB_GAS_LIMIT });
  const rc = await tx.wait();
  const addr = rc?.contractAddress;
  if (!addr) throw new Error("No contract address in the receipt.");
  say("Checking the deployed code byte for byte...");
  const code = await provider.getCode(addr);
  if (code.toLowerCase() !== blobHex.toLowerCase()) throw new Error("On-chain code differs from the blob. Do not use it.");
  return { blob: addr, tx: rc!.hash, gasUsed: rc!.gasUsed.toString() };
}
