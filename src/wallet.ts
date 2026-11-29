import { BrowserProvider, Contract, ContractFactory } from "ethers";
import artifact from "./contracts/SmartWallet.json";

const VERIFIER = "0x9F4F96730Cd883bA1f1C917b1dd102C29ba82C38";
const SEPOLIA_HEX = "0xaa36a7";
const BLOB_SIZE = 20545;

export async function createWallet(blob: string, say: (s: string) => void = console.log) {
  const eth = (window as any).ethereum;
  if (!eth) throw new Error("MetaMask not found. Install it and reload.");
  await new BrowserProvider(eth).send("eth_requestAccounts", []);
  await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: SEPOLIA_HEX }] });
  const provider = new BrowserProvider(eth);
  const signer = await provider.getSigner();
  const owner = await signer.getAddress();

  say("Checking the key blob on-chain...");
  const code = await provider.getCode(blob);
  if ((code.length - 2) / 2 !== BLOB_SIZE) throw new Error("That address is not a valid key blob. Not deploying.");

  say(`Deploying wallet. ECDSA owner will be ${owner}. Confirm in MetaMask...`);
  const factory = new ContractFactory(artifact.abi, artifact.bytecode.object, signer);
  const w = await factory.deploy(owner, VERIFIER, blob, { gasLimit: 12_000_000n });
  const rc = await w.deploymentTransaction()!.wait();
  const addr = await w.getAddress();

  say("Reading the wallet state back...");
  const c = new Contract(addr, artifact.abi, provider);
  const [o, b, n] = await Promise.all([c.ecdsaSigner(), c.pkBlob(), c.nonce()]);
  if (o.toLowerCase() !== owner.toLowerCase() || b.toLowerCase() !== blob.toLowerCase() || n !== 0n) {
    throw new Error("Wallet state does not match what was deployed. Do not use it.");
  }
  return { wallet: addr, owner: o, pkBlob: b, nonce: n.toString(), tx: rc!.hash, gasUsed: rc!.gasUsed.toString() };
}
