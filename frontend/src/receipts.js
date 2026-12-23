const storageKey = "eigernordvan-receipts";
let session;
export function saveReceiptSession(value) {
  session = value;
  try {
    if (value) window.sessionStorage.setItem(storageKey, JSON.stringify(value));
    else window.sessionStorage.removeItem(storageKey);
  } catch { /* In-memory access still works for this page. */ }
}

export function receiptToken() {
  try { session ??= JSON.parse(window.sessionStorage.getItem(storageKey)); } catch { /* unavailable */ }
  return session?.expires > Date.now() ? session.token : "";
}

export async function startReceiptSession(base, passcode) {
  saveReceiptSession(null);
  if (!base) return;
  const url = new URL(base.replace(/\/$/, "") + "/receipts/session");
  if (url.protocol !== "https:" && url.hostname !== "localhost") return;
  const response = await fetch(url.href, {
    method: "POST", redirect: "error", headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(10000),
    body: JSON.stringify({ passcode }),
  });
  if (response.ok) saveReceiptSession(await response.json());
}

export const fileTypes = { "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg" };
export const allowedFiles = Object.keys(fileTypes).join(",");
export const validReceipt = (file) => file?.size > 0 && file.size <= 4 * 1024 * 1024 && Object.hasOwn(fileTypes, file.type);

export async function receiptRequest(base, id = "", file = null) {
  const token = receiptToken();
  if (!token) throw new Error("Sign in again to access receipts.");
  if (file && !validReceipt(file)) throw new Error("Choose a PDF, JPG or PNG up to 4 MB.");
  const headers = { Authorization: "Bearer " + token };
  if (file) headers["Content-Type"] = file.type;
  const response = await fetch(base + "/receipts" + (id ? "/" + encodeURIComponent(id) : ""), {
    headers, method: file ? "PUT" : "GET", body: file, cache: "no-store", redirect: "error",
  });
  if (response.status === 401) {
    saveReceiptSession(null);
    throw new Error("Sign in again to access receipts.");
  }
  if (response.status === 409) throw new Error("A receipt already exists. Refresh to see it.");
  if ([413, 415].includes(response.status)) throw new Error("Choose a PDF, JPG or PNG up to 4 MB.");
  if (!response.ok) throw new Error("Could not access the receipt. Try again.");
  return response;
}

export async function downloadReceipt(base, id, date) {
  const blob = await (await receiptRequest(base, id)).blob();
  if (!validReceipt(blob)) throw new Error("Could not access the receipt. Try again.");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "Beleg-" + date + "-" + id.slice(0, 8) + "." + fileTypes[blob.type];
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}
