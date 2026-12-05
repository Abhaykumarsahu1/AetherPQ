// Browser port of evm-ml-dsa-verifier/prepare/prepare.py (+ mldsa_min.py).
// Builds the 20,545-byte public-key blob from a 1312-byte ML-DSA-44 public key.
// Self-contained: includes its own SHAKE (Keccak-f[1600]) so it has no dependencies.

const Q = 8380417;
const N = 256;
const D = 13;
const K = 4;
const L = 4;
const ZETA = 1753;
export const PK_SIZE = 1312;
export const BLOB_SIZE = 20545;

/* ------------------------------------------------------------- SHAKE (Keccak) */
const M64 = (1n << 64n) - 1n;
const rotl = (x: bigint, n: number) => n === 0 ? x : ((x << BigInt(n)) | (x >> BigInt(64 - n))) & M64;
const ROTC = [1, 3, 6, 10, 15, 21, 28, 36, 45, 55, 2, 14, 27, 41, 56, 8, 25, 43, 62, 18, 39, 61, 20, 44];
const PILN = [10, 7, 11, 17, 18, 3, 5, 16, 8, 21, 24, 4, 15, 23, 19, 13, 12, 2, 20, 14, 22, 9, 6, 1];
const RC: bigint[] = (() => {
  const out: bigint[] = [];
  let R = 1;
  for (let r = 0; r < 24; r++) {
    let c = 0n;
    for (let j = 0; j < 7; j++) {
      R = ((R << 1) ^ ((R >> 7) * 0x71)) % 256;
      if (R & 2) c ^= 1n << BigInt((1 << j) - 1);
    }
    out.push(c);
  }
  return out;
})();

function keccakF(st: bigint[]) {
  const bc: bigint[] = new Array(5).fill(0n);
  for (let r = 0; r < 24; r++) {
    for (let i = 0; i < 5; i++) bc[i] = st[i] ^ st[i + 5] ^ st[i + 10] ^ st[i + 15] ^ st[i + 20];
    for (let i = 0; i < 5; i++) {
      const t = bc[(i + 4) % 5] ^ rotl(bc[(i + 1) % 5], 1);
      for (let j = 0; j < 25; j += 5) st[j + i] ^= t;
    }
    let t = st[1];
    for (let i = 0; i < 24; i++) {
      const j = PILN[i];
      const b0 = st[j];
      st[j] = rotl(t, ROTC[i]);
      t = b0;
    }
    for (let j = 0; j < 25; j += 5) {
      for (let i = 0; i < 5; i++) bc[i] = st[j + i];
      for (let i = 0; i < 5; i++) st[j + i] ^= (~bc[(i + 1) % 5] & M64) & bc[(i + 2) % 5];
    }
    st[0] ^= RC[r];
  }
}

function shake(data: Uint8Array, outLen: number, rate: number): Uint8Array {
  const st: bigint[] = new Array(25).fill(0n);
  const absorb = (block: Uint8Array) => {
    for (let i = 0; i < rate / 8; i++) {
      let lane = 0n;
      for (let b = 7; b >= 0; b--) lane = (lane << 8n) | BigInt(block[i * 8 + b]);
      st[i] ^= lane;
    }
    keccakF(st);
  };
  let off = 0;
  while (data.length - off >= rate) { absorb(data.subarray(off, off + rate)); off += rate; }
  const last = new Uint8Array(rate);
  last.set(data.subarray(off));
  last[data.length - off] ^= 0x1f;
  last[rate - 1] ^= 0x80;
  absorb(last);
  const out = new Uint8Array(outLen);
  let o = 0;
  for (;;) {
    for (let i = 0; i < rate && o < outLen; i++) out[o++] = Number((st[i >> 3] >> BigInt(8 * (i & 7))) & 0xffn);
    if (o >= outLen) return out;
    keccakF(st);
  }
}
export const shake128 = (d: Uint8Array, n: number) => shake(d, n, 168);
export const shake256 = (d: Uint8Array, n: number) => shake(d, n, 136);

/* ------------------------------------------------------------------- ML-DSA math */
const brv8 = (i: number) => { let r = 0; for (let b = 0; b < 8; b++) if (i & (1 << b)) r |= 1 << (7 - b); return r; };
const mulmod = (a: number, b: number) => Number((BigInt(a) * BigInt(b)) % BigInt(Q));
const powmod = (b: number, e: number) => { let r = 1; let x = b % Q; let k = e; while (k > 0) { if (k & 1) r = mulmod(r, x); x = mulmod(x, x); k >>= 1; } return r; };
const ZETAS = Array.from({ length: 256 }, (_, i) => powmod(ZETA, brv8(i)));

function ntt(a: number[]): number[] {
  const w = a.slice();
  let m = 0;
  for (let len = 128; len >= 1; len >>= 1) {
    for (let start = 0; start < N; start += 2 * len) {
      m += 1;
      const z = ZETAS[m];
      for (let j = start; j < start + len; j++) {
        const t = mulmod(z, w[j + len]);
        w[j + len] = (w[j] - t + Q) % Q;
        w[j] = (w[j] + t) % Q;
      }
    }
  }
  return w;
}

function rejNttPoly(seed: Uint8Array): number[] {
  let want = 3 * N + 96;
  for (;;) {
    const buf = shake128(seed, want);
    const out: number[] = [];
    let i = 0;
    while (i + 3 <= buf.length && out.length < N) {
      const v = buf[i] | (buf[i + 1] << 8) | ((buf[i + 2] & 0x7f) << 16);
      i += 3;
      if (v < Q) out.push(v);
    }
    if (out.length === N) return out;
    want *= 2;
  }
}

function expandA(rho: Uint8Array): number[][][] {
  const A: number[][][] = [];
  for (let i = 0; i < K; i++) {
    const row: number[][] = [];
    for (let j = 0; j < L; j++) {
      const seed = new Uint8Array(34);
      seed.set(rho); seed[32] = j; seed[33] = i;
      row.push(rejNttPoly(seed));
    }
    A.push(row);
  }
  return A;
}

function pkDecode(pk: Uint8Array): { rho: Uint8Array; t1: number[][] } {
  if (pk.length !== PK_SIZE) throw new Error(`ML-DSA-44 public key must be ${PK_SIZE} bytes, got ${pk.length}`);
  const t1: number[][] = [];
  let off = 32;
  for (let p = 0; p < K; p++) {
    const poly: number[] = [];
    for (let i = 0; i < N; i++) {
      const bit = 10 * i;
      const byte = off + (bit >> 3);
      const v = (pk[byte] | (pk[byte + 1] << 8) | ((pk[byte + 2] ?? 0) << 16)) >> (bit & 7);
      poly.push(v & 0x3ff);
    }
    t1.push(poly);
    off += 320;
  }
  return { rho: pk.slice(0, 32), t1 };
}

function compact32(c: number[], out: Uint8Array, at: number): number {
  for (let w = 0; w < 32; w++) {
    for (let s = 0; s < 8; s++) {
      const v = c[8 * w + s];
      const p = at + w * 32 + (32 - 4 * (s + 1));
      out[p] = (v >>> 24) & 0xff; out[p + 1] = (v >>> 16) & 0xff; out[p + 2] = (v >>> 8) & 0xff; out[p + 3] = v & 0xff;
    }
  }
  return at + 1024;
}

/** The 20,545-byte blob that the on-chain verifier reads with EXTCODECOPY. */
export function buildBlob(pk: Uint8Array): Uint8Array {
  const { rho, t1 } = pkDecode(pk);
  const A = expandA(rho);
  const t1hat = t1.map((row) => ntt(row.map((c) => (c * (1 << D)) % Q)));
  const blob = new Uint8Array(BLOB_SIZE);
  blob[0] = 0;
  blob.set(shake256(pk, 64), 1);
  let at = 65;
  for (let i = 0; i < 4; i++) at = compact32(t1hat[i], blob, at);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) at = compact32(A[i][j], blob, at);
  if (at !== BLOB_SIZE) throw new Error("internal error: blob size " + at);
  return blob;
}
