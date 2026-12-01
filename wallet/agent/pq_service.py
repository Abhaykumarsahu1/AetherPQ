#!/usr/bin/env python3
"""AetherPQ local helper: /health /assess /newkey. 127.0.0.1 only."""
import json, os, subprocess, sys, time
from http.server import BaseHTTPRequestHandler, HTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from rotation_agent import risk_score, decide, KEYS, VERIFIER_REPO, PK_SIZE, BLOB_SIZE

PORT = 8787
ORIGINS = {"http://localhost:5173", "http://127.0.0.1:5173"}
HOSTS = {f"127.0.0.1:{PORT}", f"localhost:{PORT}"}


def band(s):
    return "low" if s < 3 else "moderate" if s <= 6 else "high"


def new_key():
    from dilithium_py.ml_dsa import ML_DSA_44 as M
    pk, sk = M.keygen()
    if len(pk) != PK_SIZE:
        raise RuntimeError(f"public key is {len(pk)} bytes")
    probe = b"aetherpq self-test"
    if not M.verify(pk, probe, M.sign(sk, probe)):
        raise RuntimeError("sign/verify self-test failed")
    key_id = "web_" + time.strftime("%Y%m%d-%H%M%S")
    with open(os.path.join(KEYS, f"{key_id}.pk.hex"), "w") as f:
        f.write(pk.hex())
    fd = os.open(os.path.join(KEYS, f"{key_id}.sk.hex"), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(sk.hex())
    p = subprocess.run(["python3", "prepare/prepare.py", pk.hex()], cwd=VERIFIER_REPO,
                       stdout=subprocess.PIPE, text=True)
    if p.returncode != 0:
        raise RuntimeError("prepare.py failed")
    h = p.stdout.strip()
    h = h[2:] if h.startswith("0x") else h
    blob = bytes.fromhex(h)
    if len(blob) != BLOB_SIZE or blob[0] != 0:
        raise RuntimeError(f"blob is {len(blob)} bytes, expected {BLOB_SIZE} starting 00")
    return {"key_id": key_id, "blob_hex": "0x" + h, "blob_size": len(blob)}


import re
KEYMAP = os.path.join(KEYS, "keymap.json")


def _load_map():
    try:
        with open(KEYMAP) as f:
            return json.load(f)
    except FileNotFoundError:
        return {}


def bind_key(key_id, blob):
    if not re.fullmatch(r"[A-Za-z0-9_-]+", key_id) or not os.path.exists(os.path.join(KEYS, key_id + ".sk.hex")):
        raise ValueError("unknown key_id")
    if not re.fullmatch(r"0x[0-9a-fA-F]{40}", blob):
        raise ValueError("bad blob address")
    m = _load_map()
    m[blob.lower()] = key_id
    with open(KEYMAP, "w") as f:
        json.dump(m, f, indent=2)
    return {"ok": True}


def sign_digest(blob, digest):
    from dilithium_py.ml_dsa import ML_DSA_44 as M
    if not re.fullmatch(r"0x[0-9a-fA-F]{64}", digest):
        raise ValueError("digest must be exactly 32 bytes")
    key_id = _load_map().get(blob.lower())
    if not key_id:
        raise ValueError("no secret key is bound to that blob")
    with open(os.path.join(KEYS, key_id + ".sk.hex")) as f:
        sk = bytes.fromhex(f.read().strip())
    with open(os.path.join(KEYS, key_id + ".pk.hex")) as f:
        pk = bytes.fromhex(f.read().strip())
    msg = bytes.fromhex(digest[2:])
    sig = M.sign(sk, msg)
    if not M.verify(pk, msg, sig):
        raise RuntimeError("signature self-check failed")
    return {"signature": "0x" + sig.hex()}


class Handler(BaseHTTPRequestHandler):
    def reply(self, code, obj=None):
        body = json.dumps(obj or {}).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        origin = self.headers.get("Origin")
        if origin in ORIGINS:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Vary", "Origin")
        self.end_headers()
        self.wfile.write(body)

    def allowed(self):
        origin = self.headers.get("Origin")
        return self.headers.get("Host") in HOSTS and (origin is None or origin in ORIGINS)

    def do_OPTIONS(self):
        self.reply(200 if self.allowed() else 403)

    def do_GET(self):
        if not self.allowed():
            return self.reply(403, {"error": "forbidden"})
        if self.path == "/health":
            return self.reply(200, {"ok": True})
        self.reply(404, {"error": "not found"})

    def do_POST(self):
        if not self.allowed():
            return self.reply(403, {"error": "forbidden"})
        try:
            n = int(self.headers.get("Content-Length", 0))
            data = json.loads(self.rfile.read(n) or b"{}")
            if self.path == "/assess":
                s = risk_score(float(data["balance_eth"]), float(data["exposure_days"]), float(data["recent_tx"]))
                go, reasons = decide(s, float(data.get("key_age_days", 0)))
                return self.reply(200, {"score": round(s, 3), "band": band(s), "rotate": go, "reasons": reasons})
            if self.path == "/newkey":
                return self.reply(200, new_key())
            if self.path == "/bind":
                return self.reply(200, bind_key(str(data["key_id"]), str(data["blob"])))
            if self.path == "/sign":
                return self.reply(200, sign_digest(str(data["blob"]), str(data["digest"])))
            self.reply(404, {"error": "not found"})
        except (KeyError, ValueError) as e:
            self.reply(400, {"error": f"bad input: {e}"})
        except RuntimeError as e:
            self.reply(500, {"error": str(e)})


if __name__ == "__main__":
    print(f"AetherPQ helper on http://127.0.0.1:{PORT}  (Ctrl+C to stop)")
    HTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
