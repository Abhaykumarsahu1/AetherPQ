import { getEthereum } from "./walletProvider";
import { browserSigner, localHelper } from "./pq/signer";
import { AbiCoder, BrowserProvider, Contract, getBytes, keccak256 } from "ethers";
import artifact from "./contracts/SmartWallet.json";

const HELPER = "http://127.0.0.1:8787";
const SEPOLIA_HEX = "0xaa36a7";

async function helper(path: string, body: object) {
  if (browserSigner()) return localHelper(path, body);
  const r = await fetch(`${HELPER}${path}`, { method: "POST", body: JSON.stringify(body) });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error ?? "helper error");
  return d;
}

export const bind = (key_id: string, blob: string) => helper("/bind", { key_id, blob });

export async function connect() {
  const eth = await getEthereum();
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
  if (rc?.status !== 1) throw new Error("The transaction was mined but reverted on-chain.");
  const after = await until(() => c.nonce() as Promise<bigint>, (n) => n === nonce + 1n);
  if (after !== nonce + 1n) throw new Error("The transaction was sent, but the wallet state has not updated yet. Refresh the wallet in a moment.");
  return { tx: rc.hash, gasUsed: rc.gasUsed.toString(), nonceBefore: nonce.toString(), nonceAfter: after.toString() };
}

export async function rotate(wallet: string, newBlob: string, expectedBlobHex?: string, say: (s: string) => void = console.log) {
  const { provider, signer } = await connect();
  const c = new Contract(wallet, artifact.abi, signer);
  const chainId = (await provider.getNetwork()).chainId;
  const nonce: bigint = await c.nonce();
  const oldBlob: string = await c.pkBlob();

  say("Checking the new key blob on-chain...");
  const code = await provider.getCode(newBlob);
  if ((code.length - 2) / 2 !== 20545) throw new Error(`New blob has ${(code.length - 2) / 2} bytes, expected 20545`);
  if (expectedBlobHex) {
    const want = expectedBlobHex.toLowerCase().replace(/^0x/, "");
    const got = code.toLowerCase().replace(/^0x/, "");
    if (got !== want && got !== "00" + want) throw new Error("New blob code does not match the key that was generated.");
  }
  const codehash = keccak256(code);

  const digest = keccak256(AbiCoder.defaultAbiCoder().encode(
    ["uint256", "address", "uint256", "string", "address", "bytes32"],
    [chainId, wallet, nonce, "ROTATE", newBlob, codehash]));

  say("Step 1/3: sign the rotation with your wallet (ECDSA). No gas...");
  const sigE = await signer.signMessage(getBytes(digest));
  say("Step 2/3: signing with the CURRENT ML-DSA key held by the local helper...");
  const { signature: sigM } = await helper("/sign", { blob: oldBlob, digest });

  say("Simulating first (free)...");
  try {
    await c.rotateKey.staticCall(newBlob, sigE, sigM);
  } catch (e) {
    throw new Error("Simulation failed, nothing was sent: " + ((e as any).shortMessage ?? e));
  }
  say("Step 3/3: sending rotateKey. Confirm in MetaMask...");
  const tx = await c.rotateKey(newBlob, sigE, sigM, { gasLimit: 3_000_000n });
  const rc = await tx.wait();
  if (rc?.status !== 1) throw new Error("The rotation was mined but reverted on-chain.");
  const after = await until(() => c.pkBlob() as Promise<string>, (x) => x.toLowerCase() === newBlob.toLowerCase());
  if (after.toLowerCase() !== newBlob.toLowerCase()) throw new Error("The rotation was sent, but the wallet state has not updated yet. Refresh the wallet in a moment.");
  return { tx: rc.hash, gasUsed: rc.gasUsed.toString(), oldBlob, newBlob: after, nonceAfter: (await c.nonce()).toString() };
}

export async function probeOldKey(wallet: string, oldBlob: string, to: string, say: (s: string) => void = console.log) {
  const { provider, signer } = await connect();
  const c = new Contract(wallet, artifact.abi, signer);
  const chainId = (await provider.getNetwork()).chainId;
  const nonce: bigint = await c.nonce();
  const digest = keccak256(AbiCoder.defaultAbiCoder().encode(
    ["uint256", "address", "uint256", "address", "uint256", "bytes"], [chainId, wallet, nonce, to, 0n, "0x"]));
  say("Signing with MetaMask and with the OLD ML-DSA key (nothing will be sent)...");
  const sigE = await signer.signMessage(getBytes(digest));
  const { signature: sigM } = await helper("/sign", { blob: oldBlob, digest });
  try {
    await c.executeTransaction.staticCall(to, 0n, "0x", sigE, sigM);
    return { rejected: false, reason: "UNEXPECTED: old key was accepted" };
  } catch (e) {
    return { rejected: true, reason: (e as any).shortMessage ?? String(e) };
  }
}

async function until<T>(read: () => Promise<T>, ok: (v: T) => boolean): Promise<T> {
  let v = await read();
  for (let i = 0; i < 8 && !ok(v); i++) { await new Promise((r) => setTimeout(r, 1500)); v = await read(); }
  return v;
}
