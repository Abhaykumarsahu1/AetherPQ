<div align="center">

<img src="public/favicon.svg" width="72" alt="AetherPQ logo" />

# AetherPQ

**Is your Ethereum account safe from quantum computers?**<br/>
Scan any address, then move to a smart wallet that needs two signatures: ECDSA and the post-quantum ML-DSA.

[**Live demo**](https://aetherpq.vercel.app) &nbsp;|&nbsp; [How it works](#how-it-works) &nbsp;|&nbsp; [Run it locally](#run-it-locally) &nbsp;|&nbsp; [FAQ](#faq)

![Network: Sepolia testnet](https://img.shields.io/badge/network-Sepolia%20testnet-5B3DF5)
![Status: research prototype](https://img.shields.io/badge/status-research%20prototype-orange)
![Audit: none](https://img.shields.io/badge/audit-none-lightgrey)
![License: MIT](https://img.shields.io/badge/license-MIT-green)

</div>

> **Research prototype.** AetherPQ runs on the Sepolia testnet, it has not been audited, and it must not be used with real funds.

<!-- Add a screenshot or a short GIF here, for example: -->
<!-- ![AetherPQ scan page](docs/scan.png) -->

---

## Contents

- [The problem](#the-problem)
- [What AetherPQ does](#what-aetherpq-does)
- [Try it in two minutes](#try-it-in-two-minutes)
- [How it works](#how-it-works)
- [Security model](#security-model)
- [Recovery](#recovery)
- [Run it locally](#run-it-locally)
- [Project layout](#project-layout)
- [FAQ](#faq)
- [Limitations](#limitations)
- [Roadmap](#roadmap)
- [About](#about)
- [License](#license)

## The problem

Ethereum accounts sign transactions with ECDSA. Shor's algorithm, run on a large enough quantum computer, can recover a private key from its public key.

An account reveals its public key the first time it sends a transaction, and that key stays on chain forever. So:

- An account that has **sent** a transaction is exposed to a future quantum attacker.
- An account that has **only received** funds has not revealed its key yet.

NIST has standardised post-quantum signatures (ML-DSA, formerly Dilithium), but Ethereum accounts cannot verify them natively. AetherPQ shows a path that works on Ethereum today, with no protocol change.

## What AetherPQ does

| | Feature | What you get |
|---|---|---|
| 1 | **Quantum-exposure scanner** | Paste any address. See whether its public key is already on chain, for how long, and how much value sits behind it. The scoring engine is Rust compiled to WebAssembly and runs in your browser. |
| 2 | **Hybrid smart wallet** | A wallet where every action needs two valid signatures: your normal ECDSA signature and an ML-DSA-44 signature. |
| 3 | **Send and deposit** | Move test ETH in and out. Each send is signed twice, in your wallet and with the post-quantum key in your browser. |
| 4 | **Key rotation** | Replace the post-quantum key without changing the wallet address. Every rotation is an on-chain event, and a key-health ring shows when the next one is due. |
| 5 | **Backup and recovery** | An encrypted backup file, or a 24-word phrase that restores every wallet and rotation. |
| 6 | **Many wallets** | Create, name and switch between several wallets under one account. |
| 7 | **Rebuilt history** | Activity is rebuilt from chain data, so clearing your browser does not erase it. |

The scan score combines three factors: **balance (50%)**, **time exposed (30%)** and **recent activity (20%)**. An account that has never sent a transaction scores 0.

## Try it in two minutes

1. Open the [live demo](https://aetherpq.vercel.app). On the **Scan** page, press "a busy account" and check the address. This step needs no wallet.
2. To try the wallet, connect a wallet such as MetaMask on **Sepolia** with a **throwaway account**. Get free test ETH from a Sepolia faucet.
3. Choose **Protect this account**, then **Start setup**. Your wallet asks you to confirm twice.
4. **Deposit** some test ETH, **Send** a payment, then **Rotate key**.
5. Download the backup, clear your site data, and restore it to see recovery work.

> The site is new, so MetaMask may show a caution screen on the wallet step. See the [FAQ](#why-does-metamask-show-a-warning).

## How it works

```mermaid
flowchart LR
    A[Scan an address] --> B{Public key<br/>on chain?}
    B -- yes --> C[Exposed: score from balance,<br/>time exposed, activity]
    B -- no --> D[Not exposed yet]
    C --> E[Create hybrid wallet]
    D --> E
    E --> F[Every action needs<br/>ECDSA + ML-DSA]
    F --> G[Rotate the PQ key<br/>on a schedule]
```

### The AND combiner

The wallet executes an action only if **both** checks pass:

1. an ECDSA signature from the owner account, and
2. an ML-DSA-44 signature from the wallet's current post-quantum key.

An attacker has to break both schemes at once. While ECDSA holds, it protects you. After a quantum computer exists, ML-DSA does.

### Key as code

An ML-DSA-44 public key is large, and checking a signature against it on chain is expensive. AetherPQ stores the expanded public key as the **bytecode of a small contract** (the "blob") and reads it from there, which is much cheaper than contract storage.

```
blob (20,545 bytes) = 0x00 | tr (64) | t1hat (4,096) | Ahat (16,384)
```

`tr = SHAKE256(pk, 64)` is a hash that identifies the key. Rotating means deploying a new blob and pointing the wallet at it. Two events record what happens:

```solidity
event KeyRotated(address indexed oldBlob, address indexed newBlob, bytes32 newCodehash, uint256 timestamp);
event TransactionExecuted(address indexed to, uint256 value, bytes data);
```

### Keys in your browser

Post-quantum keys are generated and used in the browser. They come from one hidden 32-byte seed, so key number `i` is always the same for the same seed:

```
key_i = ML-DSA-keygen( SHA-256( "aetherpq/ml-dsa-44/v1" || seed || u32be(i) ) )
```

The 24-word recovery phrase is that seed written as BIP-39 words, so one phrase covers all your wallets and every rotation.

### Stack

| Part | Technology |
|---|---|
| Frontend | Vite, TypeScript, ethers v6, hand-written CSS with light and dark themes |
| Scanner | Rust compiled to WebAssembly (`src/pkg`) |
| Post-quantum signatures | ML-DSA-44 (FIPS 204) |
| Contracts | Solidity hybrid smart wallet and key-blob contracts on Sepolia |
| Chain data | Alchemy RPC, Blockscout API for history |
| Hosting | Vercel |

## Security model

**What it protects against:** a future attacker with a quantum computer who can derive ECDSA private keys from public keys. Because both signatures are required, forging only the ECDSA signature is not enough.

**What it does not protect against:**
- Bugs in the contracts or the browser code. The project is **unaudited**.
- Malware on your computer, or someone who gets both your wallet and your browser's key storage.
- Losing your backup and your phrase together.
- Attacks on the chain itself, such as consensus failures.

**Good practices built in**
- Every action is checked against two signatures.
- A backup file alone cannot move funds, because the ECDSA signature is still required.
- The backup uses AES-256-GCM, with the key derived from a generated passphrase using PBKDF2-SHA256 (600,000 iterations).
- The app never asks for a seed phrase or a private key for your Ethereum account. Transactions are signed in your own wallet.
- RPC keys in the public build are restricted to the site's domain.

## Recovery

Losing browser data must not mean losing funds.

| Method | How it works | Notes |
|---|---|---|
| **Encrypted backup** | Download a file protected by a generated 6-word passphrase. It holds your seed, wallets, names and activity. | Keep the file and the passphrase in two different places. |
| **24-word phrase** | Connect the owner account. The app derives candidate keys and matches them against the wallets that account deployed. | Assumes each wallet was deployed directly by the owner account. |

Wallets created before seeded keys existed have no phrase until their next rotation. Use the backup file for those.

## Run it locally

You need Node 18 or newer. A Rust toolchain is only needed to rebuild the scanner.

```bash
git clone https://github.com/Abhaykumarsahu1/AetherPQ.git
cd AetherPQ
npm install
```

Create a `.env` file in the project root:

```
VITE_SEPOLIA_RPC=https://eth-sepolia.g.alchemy.com/v2/YOUR_KEY
VITE_MAINNET_RPC=https://eth-mainnet.g.alchemy.com/v2/YOUR_KEY
```

Start the dev server and open the printed address:

```bash
npm run dev
```

Build for production with `npm run build`. The output goes to `dist/`.

> Everything starting with `VITE_` is compiled into the public JavaScript. Use a dedicated RPC key with an allowed-domain list, never a key you use elsewhere.

**Rebuilding the scanner.** The compiled scanner lives in `src/pkg/` and is committed on purpose, so hosts without a Rust toolchain (such as Vercel) can build the site. To rebuild it, run `wasm-pack build` in the scanner crate, copy the output into `src/pkg/`, and delete the `.gitignore` that wasm-pack writes there.

## Project layout

```
AetherPQ/
├── public/          favicon and static files
├── src/
│   ├── pq/          ML-DSA keys, signing, backup and phrase recovery
│   ├── ui/          screens, drawers, theme, wallet switcher, history
│   ├── pkg/         compiled Rust/WebAssembly scanner
│   └── main.ts      app entry
├── index.html
└── README.md
```

<!-- Add your Solidity and Rust crate folders here to match your repo. -->

## FAQ

### Why does MetaMask show a warning?

AetherPQ is a brand-new site on a shared hosting domain, and it asks you to connect a wallet and sign transactions. Automated security tools cannot tell a research demo from an attack by those signals alone, so they can flag new sites. It is a fair default for a wallet, so please do not click past warnings casually.

What to do: the **scan page needs no wallet**. For the wallet flow, use a **throwaway account with only free Sepolia test ETH**, and never connect an account that holds real funds to a new site. The code is open source, so you can read exactly what it does.

### Is it safe to use with real money?
No. It runs on a testnet and has not been audited.

### Why not just wait for Ethereum to add post-quantum signatures?
Protocol changes take years. A smart wallet works today, and it lets people try the idea, measure its cost and find the problems early.

### Does it cost more gas than a normal wallet?
Yes. Verifying ML-DSA on chain is expensive. Storing the key as contract bytecode keeps it as low as I could get it, but each action costs more than a plain transfer.

### What happens if I lose my browser data?
Restore from your backup file or your 24-word phrase. See [Recovery](#recovery).


## Roadmap

- [ ] CREATE2 factory, so wallet addresses are predictable and recovery does not depend on the deployer
- [ ] Hardware or browser-extension signer for the ML-DSA key
- [ ] Passkey-based recovery
- [ ] Independent security audit before any mainnet use
- [ ] A custom domain for the demo

## License

MIT