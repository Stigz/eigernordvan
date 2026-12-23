import { useCallback, useEffect, useState } from "react";
import { defaultFinancePlan } from "./vanPlanning";

const emptyState = { revision: 0, entries: [], finance_plan: defaultFinancePlan };
export default function useVanWorkspace(apiBaseUrl, enabled = true) {
  const [data, setData] = useState(emptyState);
  const [status, setStatus] = useState({ state: "loading", message: "Unterhalt wird geladen…" });
  const [loaded, setLoaded] = useState(false);
  const load = useCallback(async () => {
    setLoaded(false);
    setStatus({ state: "loading", message: "Unterhalt wird geladen…" });
    try {
      if (!apiBaseUrl) throw new Error("Unterhalt benötigt eine Verbindung zum Server.");
      const response = await fetch(`${apiBaseUrl}/maintenance`);
      if (!response.ok) throw new Error("Unterhalt konnte nicht geladen werden. Bitte erneut versuchen.");
      const payload = await response.json();
      setData({ ...emptyState, ...payload, finance_plan: { ...defaultFinancePlan, ...payload.finance_plan } });
      setLoaded(true);
      setStatus({ state: "idle", message: "" });
    } catch (error) { setStatus({ state: "error", message: error.message }); }
  }, [apiBaseUrl]);
  useEffect(() => { if (enabled) load(); }, [load, enabled]);
  const save = async (next) => {
    if (!loaded || status.state === "loading") return false;
    setStatus({ state: "loading", message: "Wird gespeichert…" });
    try {
      const response = await fetch(`${apiBaseUrl}/maintenance`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...next, revision: data.revision }) });
      if (response.status === 409) throw new Error("Die Daten wurden inzwischen geändert. Bitte neu laden; deine Eingabe bleibt im Formular.");
      if (!response.ok) throw new Error("Speichern fehlgeschlagen. Deine Eingabe bleibt im Formular.");
      const saved = await response.json();
      setData(saved);
      setStatus({ state: "success", message: "Gespeichert." });
      return true;
    } catch (error) { setStatus({ state: "error", message: error.message }); return false; }
  };
  return { data, status, loaded, save, reload: load };
}
