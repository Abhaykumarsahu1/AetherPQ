# AetherPQ

Quantum-exposure scanner, hybrid ECDSA + ML-DSA-44 smart wallet, and human-approved key rotation for Ethereum accounts. Built and measured on the Sepolia test network.

## What it does
1. **Scan.** Enter an address. The scanner decides whether its ECDSA public key is exposed (nonce > 0), finds the block of first exposure by binary search, and computes a 0–100% risk score from balance, exposure age and recent activity (Rust compiled to WebAssembly).
2. **Migrate.** A step-by-step flow creates a post-quantum ML-DSA-44 key, registers it on-chain, and deploys a hybrid smart wallet. Every wallet action needs **both** an ECDSA and an ML-DSA-44 signature.
3. **Use.** Deposit and send from the wallet. Each send is dual-signed and bound to the chain, the wallet and a nonce.
4. **Rotate.** Replace the post-quantum key when the policy says so (risk ≥ 3.0 of 10, or key age ≥ 90 days). A human approves every rotation.

Measured on Sepolia: one ML-DSA-44 verification is about 1.23M gas; a dual-signed transfer about 1.3–1.4M gas; `rotateKey` about 1.34M gas; registering a 20,545-byte key blob about 31.9M gas.

## Repository layout
- `src/`, `index.html`, `Scanner_Core/` — web app (Vite + TypeScript + Tailwind) and the Rust scoring core
- `wallet/src`, `wallet/test` — `SmartWallet` contract and Foundry tests
- `wallet/agent` — local helper service (`pq_service.py`) and the rotation agent
- `scripts/start.sh` — starts the helper and the web app together

## Quick start
Prerequisites: Node.js 20+, Python 3.12, an EVM browser wallet on Sepolia with a little test ETH, and a Sepolia/mainnet RPC URL (for example Alchemy).

```bash
python3 -m venv ~/pqvenv && ~/pqvenv/bin/pip install dilithium-py==1.4.0
npm install
cp .env.example .env.local      # then add your RPC URLs
npm start                       # helper + web app, open http://localhost:5173
```

Contracts (optional): install [Foundry](https://book.getfoundry.sh/), then in `wallet/` run `forge install foundry-rs/forge-std OpenZeppelin/openzeppelin-contracts@v4.9.6 --no-git` and `forge test`. The ML-DSA verifier is the open-source [Fireblocks evm-ml-dsa-verifier](https://github.com/fireblocks-labs/evm-ml-dsa-verifier); the deployed addresses used by the app are in `src/ui` and `src/migrate.ts`.

## Security notes
- This is a research prototype on a test network. It has not been independently audited. Do not use it with real funds.
- The ML-DSA secret key is generated and kept by the local helper in `~/pqkeys` (never sent anywhere, never committed). Keep `.env.local` private.
- The wallet re-checks the size and code hash of the stored post-quantum key on every call.
