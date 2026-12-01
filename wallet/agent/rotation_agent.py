#!/usr/bin/env python3
"""AetherPQ risk-adaptive ML-DSA key rotation agent.

The agent PROPOSES a rotation from a rule-based policy; a human approves and
provides the ECDSA signature (keystore password). It never rotates on its own.

Env: RPC_URL, WALLET.   Needs: foundry (cast, forge), dilithium-py, ~/evm-ml-dsa-verifier
"""
import argparse, json, os, subprocess, sys, time, urllib.request

CHAIN_ID = 11155111
BLOB_SIZE = 20545
PK_SIZE = 1312
HOME = os.path.expanduser("~")
KEYS = os.path.join(HOME, "pqkeys")
VERIFIER_REPO = os.path.join(HOME, "evm-ml-dsa-verifier")
STATE = os.path.join(KEYS, "agent_state.json")
LOG = os.path.join(KEYS, "rotation_log.jsonl")
ACCOUNT = "sepolia-test"


# ---------------------------------------------------------------- policy (pure)
def norm(v, cap):
    r = max(v, 0.0) / cap
    return 10.0 * r / (1.0 + r)


def risk_score(balance_eth, exposure_days, recent_tx):
    """Same formula as Tool 1. Weights are judgement-based, not fitted to data."""
    return 0.5 * norm(balance_eth, 5) + 0.3 * norm(exposure_days, 365) + 0.2 * norm(recent_tx, 20)


def decide(score, key_age_days, thr_score=3.0, max_age_days=90.0):
    reasons = []
    if score >= thr_score:
        reasons.append(f"risk score {score:.2f} >= threshold {thr_score}")
    if key_age_days >= max_age_days:
        reasons.append(f"key age {key_age_days:.0f} d >= max {max_age_days:.0f} d")
    return (len(reasons) > 0, reasons)


# ---------------------------------------------------------------- helpers
def rpc(method, params):
    req = urllib.request.Request(
        os.environ["RPC_URL"],
        data=json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode(),
        headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as r:
        out = json.load(r)
    if "error" in out:
        raise RuntimeError(out["error"])
    return out["result"]


def cast(*args, interactive=False):
    """Run cast; stderr stays on the terminal so the keystore prompt is visible."""
    p = subprocess.run(["cast", *args], stdout=subprocess.PIPE, text=True,
                       stderr=None if interactive else subprocess.DEVNULL)
    if p.returncode != 0:
        raise RuntimeError(f"cast {' '.join(args[:2])} failed")
    return p.stdout.strip()


def load_state():
    try:
        with open(STATE) as f:
            return json.load(f)
    except FileNotFoundError:
        return {"current_sk": os.path.join(KEYS, "test.sk.hex"), "rotated_at": None}


def save_state(s):
    with open(STATE, "w") as f:
        json.dump(s, f, indent=2)


def die(msg):
    print(f"\nABORTED: {msg}")
    sys.exit(1)


# ---------------------------------------------------------------- rotation
def rotate(wallet, state, reasons, score):
    from dilithium_py.ml_dsa import ML_DSA_44 as M

    tag = time.strftime("%Y%m%d-%H%M%S")

    print("\n[1/7] Generating a fresh ML-DSA-44 key (FIPS 204 KeyGen)")
    pk, sk = M.keygen()
    if len(pk) != PK_SIZE:
        die(f"public key is {len(pk)} bytes, expected {PK_SIZE}")
    probe = b"aetherpq self-test"
    if not M.verify(pk, probe, M.sign(sk, probe)):
        die("offline sign/verify self-test failed")
    pk_path, sk_path = (os.path.join(KEYS, f"key_{tag}.{x}.hex") for x in ("pk", "sk"))
    with open(pk_path, "w") as f:
        f.write(pk.hex())
    fd = os.open(sk_path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(sk.hex())

    print("[2/7] Building the expanded-key blob (Fireblocks prepare.py)")
    p = subprocess.run(["python3", "prepare/prepare.py", pk.hex()], cwd=VERIFIER_REPO,
                       stdout=subprocess.PIPE, text=True)
    if p.returncode != 0:
        die("prepare.py failed")
    blob_hex = p.stdout.strip()
    blob_hex = blob_hex[2:] if blob_hex.startswith("0x") else blob_hex
    blob = bytes.fromhex(blob_hex)
    if len(blob) != BLOB_SIZE or blob[0] != 0x00:
        die(f"blob is {len(blob)} bytes / prefix {blob[:1].hex()}, expected {BLOB_SIZE} bytes starting 00")
    rel = f"deployments/agent_{tag}.hex"
    with open(os.path.join(VERIFIER_REPO, rel), "w") as f:
        f.write(blob_hex)

    print("[3/7] Deploying the blob (about 32M gas; keystore password prompt follows)")
    env = dict(os.environ, FOUNDRY_PROFILE="script", PK_BLOB_PATH=rel)
    subprocess.run(["forge", "script", "script/DeployPkBlob.s.sol:DeployPkBlob",
                    "--rpc-url", os.environ["RPC_URL"], "--account", ACCOUNT,
                    "--gas-estimate-multiplier", "1000", "--broadcast"],
                   cwd=VERIFIER_REPO, env=env, check=True)
    runfile = os.path.join(VERIFIER_REPO, "broadcast/DeployPkBlob.s.sol", str(CHAIN_ID), "run-latest.json")
    with open(runfile) as f:
        txs = json.load(f)["transactions"]
    new_blob = next(t["contractAddress"] for t in reversed(txs) if t.get("contractAddress"))
    with open(os.path.join(KEYS, "newblob.txt"), "w") as f:
        f.write(f"NEWBLOB={new_blob}\n")
    print(f"      new blob: {new_blob}")

    print("[4/7] Validating the deployed blob byte-for-byte (SAFETY.md S1)")
    code = bytes.fromhex(rpc("eth_getCode", [new_blob, "latest"])[2:])
    if code != blob:
        die(f"on-chain code ({len(code)} B) differs from prepare(pk) ({len(blob)} B); NOT rotating")
    new_hash = cast("keccak", "0x" + code.hex())

    print("[5/7] Building the rotation message")
    nonce = cast("call", wallet, "nonce()(uint256)", "--rpc-url", os.environ["RPC_URL"]).split()[0]
    enc = cast("abi-encode", "f(uint256,address,uint256,string,address,bytes32)",
               str(CHAIN_ID), wallet, nonce, "ROTATE", new_blob, new_hash)
    digest = cast("keccak", enc)

    print("[6/7] Signing: ECDSA (your keystore) + ML-DSA (current key)")
    sig_e = cast("wallet", "sign", "--account", ACCOUNT, digest, interactive=True)
    with open(state["current_sk"]) as f:
        old_sk = bytes.fromhex(f.read().strip())
    sig_m = "0x" + M.sign(old_sk, bytes.fromhex(digest[2:])).hex()   # empty context

    print("[7/7] Submitting rotateKey")
    out = json.loads(cast("send", wallet, "rotateKey(address,bytes,bytes)", new_blob, sig_e, sig_m,
                          "--account", ACCOUNT, "--rpc-url", os.environ["RPC_URL"],
                          "--gas-limit", "3000000", "--json", interactive=True))
    ok = str(out.get("status")) in ("0x1", "1", "1 (success)")
    now = cast("call", wallet, "pkBlob()(address)", "--rpc-url", os.environ["RPC_URL"]).strip()
    if not ok or now.lower() != new_blob.lower():
        die(f"rotation tx did not take effect (status={out.get('status')}, pkBlob={now})")

    state.update(current_sk=sk_path, current_blob=new_blob, rotated_at=time.time())
    save_state(state)
    rec = {"time": time.strftime("%Y-%m-%d %H:%M:%S"), "score": round(score, 3), "reasons": reasons,
           "new_blob": new_blob, "tx": out.get("transactionHash"), "gasUsed": out.get("gasUsed")}
    with open(LOG, "a") as f:
        f.write(json.dumps(rec) + "\n")
    print(f"\nROTATED. tx {rec['tx']}  gasUsed {rec['gasUsed']}\nnew secret key: {sk_path}")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--balance-eth", type=float, help="override; default = live wallet balance")
    ap.add_argument("--exposure-days", type=float, default=0.0, help="from Tool 1")
    ap.add_argument("--recent-tx", type=float, default=0.0, help="from Tool 1")
    ap.add_argument("--key-age-days", type=float, default=0.0, help="used only if no rotation recorded yet")
    ap.add_argument("--threshold", type=float, default=3.0)
    ap.add_argument("--max-age-days", type=float, default=90.0)
    ap.add_argument("--dry-run", action="store_true", help="evaluate the policy only")
    ap.add_argument("--force", action="store_true", help="demo: propose a rotation even if policy says no")
    a = ap.parse_args()

    wallet = os.environ.get("WALLET") or die("set WALLET")
    if "RPC_URL" not in os.environ:
        die("set RPC_URL")
    state = load_state()
    bal = a.balance_eth
    if bal is None:
        bal = int(rpc("eth_getBalance", [wallet, "latest"]), 16) / 1e18
    age = (time.time() - state["rotated_at"]) / 86400 if state.get("rotated_at") else a.key_age_days

    score = risk_score(bal, a.exposure_days, a.recent_tx)
    go, reasons = decide(score, age, a.threshold, a.max_age_days)
    print(f"wallet {wallet}\nbalance {bal:.6f} ETH | exposure {a.exposure_days:.0f} d | recent tx {a.recent_tx:.0f} | key age {age:.1f} d")
    print(f"risk score {score:.2f}/10 (threshold {a.threshold}) -> {'ROTATE' if go else 'no rotation needed'}")
    for r in reasons:
        print("  reason:", r)
    if a.dry_run or not (go or a.force):
        return
    if a.force and not go:
        reasons = ["forced by operator"]
    if input("\nPropose rotation now? A new blob deploy costs about 32M gas. Approve? [y/N] ").strip().lower() != "y":
        print("declined; nothing changed")
        return
    rotate(wallet, state, reasons, score)


if __name__ == "__main__":
    main()