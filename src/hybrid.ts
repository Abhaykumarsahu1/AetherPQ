import { AbiCoder, BrowserProvider, Contract, getBytes, keccak256 } from "ethers";
import artifact from "./contracts/SmartWallet.json";

const HELPER = "http://127.0.0.1:8787";
const SEPOLIA_HEX = "0xaa36a7";

async function helper(path: string, body: object) {
  const r = await fetch(`${HELPER}${path}`, { method: "POST", body: JSON.stringify(body) });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error ?? "helper error");
  return d;
}

export const bind = (key_id: string, blob: string) => helper("/bind", { key_id, blob });

async function connect() {
  const eth = (window as any).ethereum;
  if (!eth) throw new Error("MetaMask not found. Install it and reload.");
  await new BrowserProvider(eth).send("eth_requestAccounts", []);
  await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: SEPOLIA_HEX }] });
  const provider = new BrowserProvider(eth);
  return { provider, signer: await provider.getSigner() };
}

export async function execute(wallet: string, to: string, value: bigint, data = "0x", say: (s: string) => void = console.log) {
  const { provider, signer } = await connect();
  const c = new Contract(wallet, artifact.abi, signer);
  const chainId = (await provider.getNetwork()).chainId;
  const nonce: bigint = await c.nonce();
  const blob: string = await c.pkBlob();
  const digest = keccak256(AbiCoder.defaultAbiCoder().encode(
    ["uint256", "address", "uint256", "address", "uint256", "bytes"],
    [chainId, wallet, nonce, to, value, data]));

  say("Step 1/3: sign with your wallet (ECDSA). No gas for this step...");
  const sigE = await signer.signMessage(getBytes(digest));
  say("Step 2/3: signing with the ML-DSA key held by the local helper...");
  const { signature: sigM } = await helper("/sign", { blob, digest });

  say("Simulating first (free)...");
  try {
    await c.executeTransaction.staticCall(to, value, data, sigE, sigM);
  } catch (e) {
    throw new Error("Simulation failed, nothing was sent: " + ((e as any).shortMessage ?? e));
  }
  say("Step 3/3: sending. Confirm in MetaMask...");
  const tx = await c.executeTransaction(to, value, data, sigE, sigM, { gasLimit: 3_000_000n });
  const rc = await tx.wait();
  const after: bigint = await c.nonce();
  if (rc?.status !== 1 || after !== nonce + 1n) throw new Error("Transaction did not take effect.");
  return { tx: rc.hash, gasUsed: rc.gasUsed.toString(), nonceBefore: nonce.toString(), nonceAfter: after.toString() };
}
