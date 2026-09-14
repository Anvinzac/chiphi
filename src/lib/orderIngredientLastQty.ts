/** Last confirmed wholesale qty per ingredient — local, per user. */

export type LastOrderQty = {
  value: string;
  unit: string;
  mode: "measure" | "money";
};

function storageKey(userId: string) {
  return `chiphi:order-last-qty:${userId}`;
}

function foldName(name: string) {
  return name.trim().toLowerCase();
}

function readAll(userId: string): Record<string, LastOrderQty> {
  try {
    const raw = localStorage.getItem(storageKey(userId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Record<string, LastOrderQty>;
  } catch {
    return {};
  }
}

export function getLastOrderQty(userId: string, name: string): LastOrderQty | null {
  const row = readAll(userId)[foldName(name)];
  if (!row || typeof row.value !== "string" || !row.value.trim()) return null;
  if (Number(row.value) <= 0) return null;
  return {
    value: row.value.trim(),
    unit: row.unit || "kg",
    mode: row.mode === "money" ? "money" : "measure",
  };
}

export function setLastOrderQty(userId: string, name: string, qty: LastOrderQty | null) {
  const key = foldName(name);
  if (!key) return;
  const map = readAll(userId);
  if (!qty || !qty.value.trim() || Number(qty.value) <= 0) delete map[key];
  else {
    map[key] = {
      value: qty.value.trim(),
      unit: qty.unit || "kg",
      mode: qty.mode === "money" ? "money" : "measure",
    };
  }
  try {
    localStorage.setItem(storageKey(userId), JSON.stringify(map));
  } catch {
    /* ignore quota */
  }
}

export function formatLastOrderQty(qty: LastOrderQty): string {
  return qty.mode === "money" ? `${qty.value}k` : `${qty.value}${qty.unit}`;
}
