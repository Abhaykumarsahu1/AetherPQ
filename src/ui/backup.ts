import { drawer } from "./app";
import { Mnemonic } from "ethers";
import { encryptBackup, restoreBackup, markBackedUp, hasSeed, currentPhrase } from "../pq/signer";
import { recoverWithPhrase } from "../pq/recover";

const NOTE = "Every action needs your post-quantum key, and it lives only in this browser. If this computer is lost or the browser data is cleared, the funds in your wallet are locked for good. Save a backup now.";

function download(text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `aetherpq-key-backup-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** Six random words from the standard 2048-word list: about 66 bits, far beyond what can be guessed. */
function makePassphrase(): string {
  return Mnemonic.entropyToPhrase("0x" + Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("")).split(" ").slice(0, 6).join("-");
}

export function openBackup(onDone?: () => void) {
  let pass = makePassphrase();
  const d = drawer("Back up your key", "Do this before you add funds.",
    `<p class="aq-note" style="margin-top:18px">${NOTE}</p>
     <div id="bAuto">
       <label class="aq-label">Your passphrase</label>
       <div class="aq-pass" id="bShow"></div>
       <div class="aq-row"><button id="bCopy" class="aq-btn ghost">Copy passphrase</button><button id="bNew" class="aq-link">Make a new one</button></div>
       <label class="aq-check"><input id="bSaved" type="checkbox"> I saved this passphrase in my password manager, notes or email</label>
     </div>
     <div id="bOwn" class="aq-hidden">
       <label class="aq-label" for="bPass">Your own passphrase</label><input id="bPass" type="password" class="aq-input" autocomplete="new-password" placeholder="At least 10 characters">
       <label class="aq-label" for="bPass2">Repeat passphrase</label><input id="bPass2" type="password" class="aq-input" autocomplete="new-password">
       <p class="aq-small">Anyone who finds the file can try guesses forever, so a short or common passphrase can be broken. Longer is safer.</p>
     </div>
     <button id="bMode" class="aq-link" style="margin-top:10px">Use my own passphrase instead</button>
     <p id="bMsg" class="aq-msg" style="margin-top:14px"></p>
     <button id="bGo" class="aq-btn primary block" disabled>Download backup file</button>
     <button id="bPhrase" class="aq-link aq-hidden" style="margin-top:12px">Also show my 24-word recovery phrase</button>`);
  const go = d.q<HTMLButtonElement>("#bGo"), msg = d.q("#bMsg"), saved = d.q<HTMLInputElement>("#bSaved");
  let own = false;
  const say = (s: string, err = false) => { msg.textContent = s; msg.classList.toggle("err", err); };
  const paint = () => { d.q("#bShow").textContent = pass; };
  const gate = () => { go.disabled = own ? false : !saved.checked; };
  paint();
  saved.onchange = gate;
  d.q("#bNew").onclick = () => { pass = makePassphrase(); saved.checked = false; paint(); gate(); };
  d.q("#bCopy").onclick = async () => {
    try { await navigator.clipboard.writeText(pass); say("Passphrase copied. Paste it into your password manager now."); }
    catch { say("Your browser blocked copying. Select the words and copy them by hand.", true); }
  };
  d.q("#bMode").onclick = () => {
    own = !own;
    d.q("#bAuto").classList.toggle("aq-hidden", own);
    d.q("#bOwn").classList.toggle("aq-hidden", !own);
    d.q("#bMode").textContent = own ? "Use a generated passphrase instead (recommended)" : "Use my own passphrase instead";
    say(""); gate();
  };
  if (hasSeed()) { const b = d.q("#bPhrase"); b.classList.remove("aq-hidden"); b.onclick = () => openPhrase(); }
  go.onclick = async () => {
    let use = pass;
    if (own) {
      const p1 = d.q<HTMLInputElement>("#bPass").value, p2 = d.q<HTMLInputElement>("#bPass2").value;
      if (p1.length < 10) return say("Use a passphrase of at least 10 characters.", true);
      if (p1 !== p2) return say("The two passphrases do not match.", true);
      use = p1;
    }
    go.disabled = true; say("Encrypting…");
    try {
      download(await encryptBackup(use));
      markBackedUp();
      d.done("Backup file downloaded", "Keep the file and the passphrase in two different places. For example, put the file in your cloud drive or on a USB stick and the passphrase in your password manager. If someone finds only one of them, it is useless to them. To restore on another device, open the app, go to Wallet and choose Restore key.");
      onDone?.();
    } catch (e: any) { say(e?.message ?? String(e), true); go.disabled = false; }
  };
}

export function openPhrase() {
  const d = drawer("Your 24-word recovery phrase", "A second way back to your wallet.",
    `<p class="aq-note" style="margin-top:18px">These 24 words rebuild your post-quantum key on any device. Save them in your password manager or write them down. Anyone with the words and your wallet account can move your funds, so never share them and never type them anywhere except the Restore screen of this app. This is not your MetaMask phrase.</p>
     <div id="pBox"></div>`);
  const box = d.q("#pBox");
  const p = hasSeed() ? currentPhrase() : null;
  if (!p) {
    box.innerHTML = `<p class="aq-muted">Your current key was created before recovery phrases existed, so it has none. Rotate your key once and the new key will come with a phrase. Until then, use the backup file.</p>`;
    return;
  }
  box.innerHTML = `<button id="pShow" class="aq-btn primary block">Show my phrase</button>`;
  d.q("#pShow").onclick = () => {
    box.innerHTML = `<ol class="aq-words">${p.split(" ").map((w) => `<li>${w}</li>`).join("")}</ol>
      <div class="aq-row"><button id="pCopy" class="aq-btn ghost">Copy phrase</button></div><p id="pMsg" class="aq-msg"></p>`;
    d.q("#pCopy").onclick = async () => {
      try { await navigator.clipboard.writeText(p); d.q("#pMsg").textContent = "Copied. Paste it into your password manager."; }
      catch { d.q("#pMsg").textContent = "Your browser blocked copying. Write the words down by hand."; }
    };
  };
}

export function openRestore(onDone?: () => void) {
  const d = drawer("Restore your wallet key", "Choose how you saved it.",
    `<div class="aq-tabs2"><button id="tFile" class="on">Backup file</button><button id="tPhrase">24-word phrase</button></div>
     <div id="pFile">
       <label class="aq-label" for="rFile">Backup file</label><input id="rFile" type="file" accept=".json,application/json" class="aq-input">
       <label class="aq-label" for="rPass">Passphrase</label><input id="rPass" type="password" class="aq-input" autocomplete="current-password">
       <button id="rGo2" class="aq-btn primary block" style="margin-top:16px">Restore from file</button>
     </div>
     <div id="pPhr" class="aq-hidden">
       <label class="aq-label" for="rPhrase">Your 24 words</label>
       <textarea id="rPhrase" class="aq-input" rows="4" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="word1 word2 word3 …"></textarea>
       <p class="aq-small">Select the same wallet account that created the wallet when asked. We find your wallets for you.</p>
       <button id="rGo3" class="aq-btn primary block" style="margin-top:16px">Find my wallet</button>
     </div>
     <p id="rMsg2" class="aq-msg" style="margin-top:14px"></p>`);
  const msg = d.q("#rMsg2");
  const say = (s: string, err = false) => { msg.textContent = s; msg.classList.toggle("err", err); };
  const tab = (phrase: boolean) => {
    d.q("#pFile").classList.toggle("aq-hidden", phrase); d.q("#pPhr").classList.toggle("aq-hidden", !phrase);
    d.q("#tFile").classList.toggle("on", !phrase); d.q("#tPhrase").classList.toggle("on", phrase); say("");
  };
  d.q("#tFile").onclick = () => tab(false);
  d.q("#tPhrase").onclick = () => tab(true);

  const go = d.q<HTMLButtonElement>("#rGo2");
  go.onclick = async () => {
    const f = d.q<HTMLInputElement>("#rFile").files?.[0];
    const pass = d.q<HTMLInputElement>("#rPass").value;
    if (!f) return say("Choose your backup file first.", true);
    if (!pass) return say("Enter the passphrase you used for the backup.", true);
    go.disabled = true; say("Decrypting…");
    try {
      const r = await restoreBackup(await f.text(), pass);
      d.done("Key restored", `${r.keys} key${r.keys === 1 ? "" : "s"} and ${r.wallets} wallet${r.wallets === 1 ? "" : "s"} added to this browser. You can use your wallet here again.`);
      onDone?.();
    } catch (e: any) { say(e?.message ?? String(e), true); go.disabled = false; }
  };

  const go3 = d.q<HTMLButtonElement>("#rGo3");
  go3.onclick = async () => {
    go3.disabled = true;
    try {
      const r = await recoverWithPhrase(d.q<HTMLTextAreaElement>("#rPhrase").value, say);
      if (!r.wallets.length) {
        say(r.others
          ? "The phrase is valid, but none of this account's wallets use it. Check you typed the right words."
          : `No wallet made by ${r.owner.slice(0, 6)}…${r.owner.slice(-4)} was found. Check that this is the account that created it, and that the words are right.${r.limited ? " Only the latest 400 transactions of the account are checked." : ""}`, true);
        go3.disabled = false;
        return;
      }
      d.done("Wallet restored", `${r.wallets.length} wallet${r.wallets.length === 1 ? "" : "s"} found and ready to use on this device.${r.others ? ` ${r.others} other wallet${r.others === 1 ? "" : "s"} of this account use a different key.` : ""}`);
      onDone?.();
    } catch (e: any) { say(e?.shortMessage ?? e?.message ?? String(e), true); go3.disabled = false; }
  };
}
