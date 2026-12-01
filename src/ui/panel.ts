export function showRemediation(status: string, pct: number) {
  const panel = document.getElementById("remediationPanel");
  const b = document.getElementById("migrateBtn");
  const h = panel?.querySelector("h3") as HTMLElement | null;
  const p = panel?.querySelector("p") as HTMLElement | null;
  if (!panel || !b || !h || !p) return;
  document.getElementById("migrateStatus")?.classList.add("hidden");
  const base = "glow p-6 rounded-2xl text-center shadow-xl border ";
  h.className = "text-lg font-bold mb-2";
  p.className = "text-sm text-gray-300 mb-4";
  if (status !== "Exposed") {
    panel.className = base + "bg-gradient-to-r from-emerald-900 to-teal-900 border-emerald-500";
    h.classList.add("text-emerald-300");
    h.textContent = "✓ No action needed yet";
    p.textContent = "This address has never sent a transaction, so its public key is not on-chain. You can keep it that way, or move to a quantum-safe wallet in advance.";
    b.className = "border border-emerald-400 text-emerald-200 hover:bg-emerald-500/10 font-semibold py-2 px-6 rounded transition-colors w-full";
    b.textContent = "Create a quantum-safe wallet anyway";
  } else {
    const high = pct >= 60, mid = pct >= 30;
    panel.className = base + (high ? "bg-gradient-to-r from-red-900 to-rose-900 border-red-500" : mid ? "bg-gradient-to-r from-orange-900 to-amber-900 border-orange-500" : "bg-gradient-to-r from-yellow-900 to-amber-900 border-yellow-500");
    h.classList.add(high ? "text-red-300" : mid ? "text-orange-300" : "text-yellow-300");
    h.textContent = `⚠️ Public key exposed · ${high ? "high" : mid ? "moderate" : "low"} risk (${pct.toFixed(1)}%)`;
    p.textContent = high
      ? "Your ECDSA public key is permanently on-chain and this account carries significant value or activity. Migrating to a hybrid quantum-safe wallet is strongly recommended."
      : mid
      ? "Your ECDSA public key is permanently on-chain. Migrating to a hybrid quantum-safe wallet is recommended."
      : "Your ECDSA public key is permanently on-chain. The current risk is low, but you can migrate now to be prepared.";
    b.className = "bg-cyan-500 hover:bg-cyan-400 text-gray-900 font-bold py-3 px-6 rounded transition-colors w-full";
    b.textContent = "Migrate to a quantum-safe wallet →";
  }
  panel.classList.remove("hidden");
}
