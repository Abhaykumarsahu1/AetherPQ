// Browser-side ML-DSA-44 signer. Same job as the local Python helper:
//   /newkey -> create a key pair and the 20,545-byte on-chain blob
//   /bind   -> remember which key belongs to which deployed blob
//   /sign   -> sign a 32-byte digest
// Secret keys are kept in this browser's localStorage. Back them up.
import { ml_dsa44 } from "@noble/post-quantum/ml-dsa.js";
import { Mnemonic } from "ethers";
import { buildBlob, PK_SIZE, shake256 } from "./prepare";
import { loadWallets, saveWallet, allActivity, restoreActivity, allNames, restoreNames } from "../ui/store";

const KEYS = "aetherpq.keys";      // key_id -> { sk, pk, at }
const MAP = "aetherpq.keymap";     // blob address (lowercase) -> key_id

const SEED = "aetherpq.seed";      // 32 random bytes (hex) behind the 24-word recovery phrase
const NEXT = "aetherpq.seedNext";  // next unused key index for that seed

type KeyRec = { sk: string; pk: string; at: number; idx?: number };
const enc = new TextEncoder(), dec = new TextDecoder();

/** Browser signing is the default. Add ?signer=helper to the URL to use the local Python helper instead. */
export const browserSigner = () => new URLSearchParams(location.search).get("signer") !== "helper";

const toHex = (u: Uint8Array) => Array.from(u, (b) => b.toString(16).padStart(2, "0")).join("");
function fromHex(h: string): Uint8Array {
  const s = h.startsWith("0x") ? h.slice(2) : h;
  if (s.length % 2 || /[^0-9a-fA-F]/.test(s)) throw new Error("bad hex");
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(2 * i, 2 * i + 2), 16);
  return out;
}

function read<T>(k: string): Record<string, T> {
  try { return JSON.parse(localStorage.getItem(k) || "{}"); } catch { return {}; }
}
function write(k: string, v: unknown) {
  try { localStorage.setItem(k, JSON.stringify(v)); }
  catch { throw new Error("This browser blocked storage, so the key cannot be saved. Allow site data (or leave private mode) and try again."); }
}

function signMsg(sk: Uint8Array, pk: Uint8Array, msg: Uint8Array): Uint8Array {
  const A = ml_dsa44 as any;
  let sig: Uint8Array | undefined;
  try { sig = A.sign(msg, sk); if (!A.verify(sig, msg, pk)) sig = undefined; } catch { sig = undefined; }
  if (!sig) { sig = A.sign(sk, msg); if (!A.verify(pk, msg, sig)) throw new Error("signature self-check failed"); }
  return sig as Uint8Array;
}

/* ------------------------------------------------ seed and recovery phrase */
function getSeed(): Uint8Array | null {
  try {
    const h = localStorage.getItem(SEED);
    return h && /^[0-9a-f]{64}$/.test(h) ? fromHex(h) : null;
  } catch { return null; }
}
function nextIdx(): number { try { return Math.max(0, Number(localStorage.getItem(NEXT)) || 0); } catch { return 0; } }
function setSeed(ent: Uint8Array, next: number) {
  try { localStorage.setItem(SEED, toHex(ent)); localStorage.setItem(NEXT, String(next)); }
  catch { throw new Error("This browser blocked storage, so the key cannot be saved. Allow site data (or leave private mode) and try again."); }
}
async function sha256(u: Uint8Array): Promise<Uint8Array> { return new Uint8Array(await crypto.subtle.digest("SHA-256", u as BufferSource)); }
async function fingerprint(ent: Uint8Array): Promise<string> { return toHex(await sha256(ent)).slice(0, 8); }

/** Key number idx of this seed. Always the same key for the same seed and number. */
async function deriveKey(ent: Uint8Array, idx: number) {
  const tag = enc.encode("aetherpq/ml-dsa-44/v1");
  const m = new Uint8Array(tag.length + 32 + 4);
  m.set(tag); m.set(ent, tag.length);
  new DataView(m.buffer).setUint32(tag.length + 32, idx);
  const seed = await sha256(m);
  const A = ml_dsa44 as any;
  const kp = A.keygen(seed);
  const again = A.keygen(seed);
  if (toHex(kp.publicKey) !== toHex(again.publicKey)) throw new Error("This browser cannot create recoverable keys. Try a current version of Chrome, Brave, Edge or Firefox.");
  return { pk: kp.publicKey as Uint8Array, sk: kp.secretKey as Uint8Array };
}

/** True when this browser has a recovery phrase behind its keys. */
export function hasSeed(): boolean { return !!getSeed(); }
/** The 24 words for this browser's keys, or null when its keys were created before phrases existed. */
export function currentPhrase(): string | null {
  const e = getSeed();
  return e ? Mnemonic.entropyToPhrase("0x" + toHex(e)) : null;
}
/** Words typed by a person back to 32 bytes. Throws a plain-language error for anything that is not our 24-word phrase. */
export function phraseToEntropy(phrase: string): Uint8Array {
  const words = phrase.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length !== 24) throw new Error(`A recovery phrase has 24 words and you entered ${words.length}. This is not your MetaMask phrase. Never type that one here.`);
  try { return fromHex(Mnemonic.phraseToEntropy(words.join(" "))); }
  catch { throw new Error("That phrase is not valid. Check each word and their order."); }
}
/** Keys 0..count-1 of a seed, with the 64-byte hash (tr) that identifies each key inside its on-chain blob. */
export async function deriveCandidates(ent: Uint8Array, count: number, tick?: (i: number) => void) {
  const out: { idx: number; pk: Uint8Array; sk: Uint8Array; tr: string }[] = [];
  for (let i = 0; i < count; i++) {
    const k = await deriveKey(ent, i);
    out.push({ idx: i, ...k, tr: toHex(shake256(k.pk, 64)) });
    if (i % 4 === 3) { tick?.(i + 1); await new Promise((r) => setTimeout(r, 0)); }
  }
  return out;
}
/** Save keys found by phrase recovery. The seed is adopted only if this browser has none, so a different phrase is never overwritten. */
export async function installRecovered(ent: Uint8Array, hits: { idx: number; pk: Uint8Array; sk: Uint8Array; blob: string }[]) {
  const fp = await fingerprint(ent);
  const keys = read<KeyRec>(KEYS), map = read<string>(MAP);
  for (const h of hits) {
    const id = `sd${fp}_${h.idx}`;
    keys[id] = { sk: toHex(h.sk), pk: toHex(h.pk), at: Date.now(), idx: h.idx };
    map[h.blob.toLowerCase()] = id;
  }
  write(KEYS, keys); write(MAP, map);
  if (!getSeed() && hits.length) setSeed(ent, Math.max(...hits.map((h) => h.idx)) + 1);
  markBackedUp();
}

async function newKeyLocal() {
  let ent = getSeed();
  if (!ent) { ent = crypto.getRandomValues(new Uint8Array(32)); setSeed(ent, 0); }
  const idx = nextIdx();
  const { pk, sk } = await deriveKey(ent, idx);
  if (pk.length !== PK_SIZE) throw new Error(`public key is ${pk.length} bytes`);
  const probe = new TextEncoder().encode("aetherpq self-test");
  signMsg(sk, pk, probe);
  const blob = buildBlob(pk);
  const key_id = `sd${await fingerprint(ent)}_${idx}`;
  const all = read<KeyRec>(KEYS);
  all[key_id] = { sk: toHex(sk), pk: toHex(pk), at: Date.now(), idx };
  write(KEYS, all);
  if (!read<KeyRec>(KEYS)[key_id]) throw new Error("The key could not be read back from browser storage. Do not continue.");
  try { localStorage.setItem(NEXT, String(idx + 1)); } catch { /* seed already saved */ }
  return { key_id, blob_hex: "0x" + toHex(blob), blob_size: blob.length };
}

function bindLocal(key_id: string, blob: string) {
  if (!/^0x[0-9a-fA-F]{40}$/.test(blob)) throw new Error("bad blob address");
  if (!read<KeyRec>(KEYS)[key_id]) throw new Error("unknown key id");
  const m = read<string>(MAP);
  m[blob.toLowerCase()] = key_id;
  write(MAP, m);
  return { ok: true };
}

function signLocal(blob: string, digest: string) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(digest)) throw new Error("digest must be exactly 32 bytes");
  const id = read<string>(MAP)[blob.toLowerCase()];
  const rec = id ? read<KeyRec>(KEYS)[id] : undefined;
  if (!rec) throw new Error("This browser has no post-quantum key for this wallet. Restore your key backup file to use it here.");
  const sig = signMsg(fromHex(rec.sk), fromHex(rec.pk), fromHex(digest));
  return { signature: "0x" + toHex(sig) };
}

/** Same call shape as the Python helper, so existing code only needs one switch. */
export async function localHelper(path: string, body: any): Promise<any> {
  if (path === "/newkey") return await newKeyLocal();
  if (path === "/bind") return bindLocal(String(body.key_id), String(body.blob));
  if (path === "/sign") return signLocal(String(body.blob), String(body.digest));
  throw new Error("unknown signer call " + path);
}

/** True if this browser holds the post-quantum key for the wallet's current key blob. */
export function hasKeyFor(blob: string): boolean {
  const id = read<string>(MAP)[blob.toLowerCase()];
  return !!(id && read<KeyRec>(KEYS)[id]);
}

/* ---------------------------------------------------------------- backup */
const LAST = "aetherpq.lastBackup";
function b64(u: Uint8Array): string { let s = ""; for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]); return btoa(s); }
function unb64(s: string): Uint8Array { const t = atob(s); const u = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) u[i] = t.charCodeAt(i); return u; }

function exportPlain(): string {
  return JSON.stringify({ app: "aetherpq", version: 2, exportedAt: new Date().toISOString(), keys: read<KeyRec>(KEYS), keymap: read<string>(MAP), wallets: loadWallets(), seed: getSeed() ? toHex(getSeed()!) : null, seedNext: nextIdx(), activity: allActivity(), names: allNames() });
}
function importPlain(text: string): { keys: number; wallets: number } {
  const j = JSON.parse(text);
  if (j?.app !== "aetherpq" || typeof j.keys !== "object" || typeof j.keymap !== "object") throw new Error("This is not an AetherPQ key backup.");
  const probe = enc.encode("aetherpq restore check");
  const keys = read<KeyRec>(KEYS), map = read<string>(MAP);
  let n = 0;
  for (const [id, r] of Object.entries<KeyRec>(j.keys)) {
    signMsg(fromHex(r.sk), fromHex(r.pk), probe); // throws if the key pair does not work
    if (!keys[id]) n++;
    keys[id] = { sk: r.sk, pk: r.pk, at: r.at ?? Date.now() };
  }
  for (const [b, id] of Object.entries<string>(j.keymap)) if (keys[id] && /^0x[0-9a-f]{40}$/.test(b)) map[b] = id;
  write(KEYS, keys); write(MAP, map);
  if (typeof j.seed === "string" && /^[0-9a-f]{64}$/.test(j.seed) && !getSeed()) setSeed(fromHex(j.seed), Math.max(0, Number(j.seedNext) || 0));
  restoreActivity(j.activity);
  restoreNames(j.names);
  let w = 0;
  const have = new Set(loadWallets().map((x) => x.wallet.toLowerCase()));
  for (const x of Array.isArray(j.wallets) ? j.wallets : []) {
    if (/^0x[0-9a-fA-F]{40}$/.test(x?.wallet ?? "") && !have.has(x.wallet.toLowerCase())) {
      saveWallet({ wallet: x.wallet, owner: String(x.owner ?? ""), blob: String(x.blob ?? ""), keyId: String(x.keyId ?? ""), createdAt: Number(x.createdAt) || 0, keyAt: Number(x.keyAt) || 0 });
      w++;
    }
  }
  return { keys: n, wallets: w };
}

async function kdf(pass: string, salt: Uint8Array, iterations: number) {
  const base = await crypto.subtle.importKey("raw", enc.encode(pass), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt: salt as BufferSource, iterations, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

/** Encrypted backup file contents (AES-256-GCM, key from your passphrase). Call markBackedUp() once the file is saved. */
export async function encryptBackup(pass: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12)), iterations = 600000;
  const key = await kdf(pass, salt, iterations);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv as BufferSource }, key, enc.encode(exportPlain())));
  return JSON.stringify({ app: "aetherpq", format: "encrypted-backup", version: 2, kdf: "PBKDF2-SHA256", iterations, salt: b64(salt), iv: b64(iv), data: b64(ct) }, null, 2);
}

/** Restore keys and wallets from a backup file. Returns how many keys and wallets were new to this browser. */
export async function restoreBackup(text: string, pass: string): Promise<{ keys: number; wallets: number }> {
  let j: any;
  try { j = JSON.parse(text); } catch { throw new Error("That file is not a valid AetherPQ backup."); }
  if (j?.app !== "aetherpq" || j.format !== "encrypted-backup") throw new Error("That file is not an AetherPQ encrypted backup.");
  let plain: string;
  try {
    const key = await kdf(pass, unb64(j.salt), Number(j.iterations) || 600000);
    plain = dec.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(j.iv) as BufferSource }, key, unb64(j.data) as BufferSource));
  } catch { throw new Error("Wrong passphrase, or the file is damaged."); }
  const r = importPlain(plain);
  markBackedUp();
  return r;
}

export function markBackedUp() { try { localStorage.setItem(LAST, String(Date.now())); } catch { /* reminder only */ } }

/** True when this browser holds a key that has not been saved to a backup file yet. */
export function needsBackup(): boolean {
  const ks = Object.values(read<KeyRec>(KEYS));
  if (!ks.length) return false;
  let last = 0;
  try { last = Number(localStorage.getItem(LAST)) || 0; } catch { /* treat as never */ }
  return ks.some((k) => (k.at ?? 0) > last);
}
