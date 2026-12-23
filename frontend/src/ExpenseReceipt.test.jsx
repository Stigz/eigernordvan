import { afterEach, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ExpenseReceipt, ReceiptPicker } from "./ExpenseReceipt";
import { receiptRequest, saveReceiptSession, startReceiptSession, validReceipt } from "./receipts";
import { translateText } from "./siteLanguage";

const base = "https://example.test";
afterEach(() => { saveReceiptSession(null); vi.unstubAllGlobals(); });

it("keeps the file controls collapsed and doesn't load any invoice on render", () => {
  const render = (attached) => renderToStaticMarkup(<ExpenseReceipt entry={{ id: "example" }} attached={attached} />);
  expect(render(true)).toContain("<summary>Receipt</summary>");
  expect(render(true)).not.toMatch(/<details open|src=|href=|type="file"/);
  expect(render(false)).toContain("Attach receipt");
  expect(renderToStaticMarkup(<ReceiptPicker />)).toContain("application/pdf");
  expect(translateText("Download receipt")).toBe("Beleg herunterladen");
});

it("limits supported types and file sizes", () => {
  expect(validReceipt({ type: "image/png", size: 1 })).toBe(true);
  expect(validReceipt({ type: "image/jpeg", size: 4194304 })).toBe(true);
  expect(validReceipt({ type: "application/pdf", size: 4194305 })).toBe(false);
  expect(validReceipt({ type: "text/html", size: 2 })).toBe(false);
});

it("does not post a second cost if the upload fails and clears credentials on lock", async () => {
  const fetch = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ expires: Date.now() + 1000, token: "test-token" }) })
    .mockResolvedValueOnce({ ok: false, status: 500 });
  vi.stubGlobal("fetch", fetch);
  await startReceiptSession(base, "test");
  const file = new Blob(["%PDF-1.7"], { type: "application/pdf" });
  await expect(receiptRequest(base, "expense", file)).rejects.toThrow();
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([base + "/receipts/session", base + "/receipts/expense"]);
  expect(fetch.mock.calls[1][1]).toMatchObject({ headers: { Authorization: "Bearer test-token" }, body: file, method: "PUT" });
  saveReceiptSession(null);
  await expect(receiptRequest(base)).rejects.toThrow("Sign in");
  expect(fetch).toHaveBeenCalledTimes(2);
});
