import { useEffect, useState } from "react";
import { allowedFiles, downloadReceipt, receiptRequest } from "./receipts";
import "./receipts.css";

export function useReceipts(base, active) {
  const [ids, setIds] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!active || !base) return;
    let current = true;
    setIds(null);
    setError("");
    receiptRequest(base).then((response) => response.json()).then(({ ids }) => {
      if (current) setIds(new Set(ids));
    }).catch((err) => {
      if (current) setError(err.message);
    });
    return () => { current = false; };
  }, [base, active]);

  const attach = async (id, file) => {
    await receiptRequest(base, id, file);
    setIds((existing) => new Set(existing).add(id));
  };
  return { ids, error, attach };
}

export function ReceiptPicker({ inputRef, disabled }) {
  return <details className="receipt-picker">
    <summary>Attach receipt (optional)</summary>
    <label>
      <span>PDF, JPG or PNG · max. 4 MB</span>
      <input type="file" ref={inputRef} accept={allowedFiles} disabled={disabled} />
    </label>
  </details>;
}

export function ExpenseReceipt({ base, entry, attached, attach }) {
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState(null);
  const [error, setError] = useState("");
  const run = async (action) => {
    setBusy(true);
    setError("");
    try { await action(); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };
  return <details className="expense-receipt">
    <summary>{attached ? "Receipt" : "Details"}</summary>
    {entry.notes && <small className="receipt-note" data-no-translate>{entry.notes}</small>}
    {attached ? <button className="table-btn" type="button" disabled={busy}
      onClick={() => run(() => downloadReceipt(base, entry.id, entry.date))}>Download receipt</button> :
      <><label><span>PDF, JPG or PNG · max. 4 MB</span>
        <input type="file" accept={allowedFiles} disabled={busy} onChange={(event) => {
          setError("");
          setFile(event.currentTarget.files?.[0] || null);
        }} />
      </label>
      <button className="table-btn" type="button" disabled={busy || !file}
        onClick={() => run(async () => { await attach(entry.id, file); setFile(null); })}>Attach receipt</button></>}
    {busy && <small role="status">…</small>}
    {error && <small role="alert">{error}</small>}
  </details>;
}
