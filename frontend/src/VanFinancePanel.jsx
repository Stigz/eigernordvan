import { useEffect, useMemo, useState } from "react";
import { buildCostForecast } from "./forecasting";
import { buildVanFundingPlan, chf, loadSimpleSettings, maintenanceCosts } from "./vanPlanning";
import { formatSwissDate } from "./dateFormatting";
import "./vanWorkspace.css";

export default function VanFinancePanel({ workspace, costEntries = [], fuelEntries = [], people = [], onNavigate, costSyncStatus, fuelSyncStatus }) {
  const [plan, setPlan] = useState(() => ({ ...workspace.data.finance_plan }));
  const [dirty, setDirty] = useState(false);
  useEffect(() => { if (!dirty) setPlan({ ...workspace.data.finance_plan }); }, [workspace.data.finance_plan, dirty]);
  const changePlan = (field, value) => { setDirty(true); setPlan((old) => ({ ...old, [field]: value })); };
  const [settings] = useState(loadSimpleSettings);
  const forecast = useMemo(() => buildCostForecast(costEntries, new Date(), { fuelEntries }), [costEntries, fuelEntries]);
  const funding = buildVanFundingPlan({ forecast, services: workspace.data.entries, costs: costEntries, plan, kmRateCHF: settings.kmRateCHF, peopleCount: people.length });
  const totalFixed = forecast.fixed.reduce((sum, row) => sum + row.estimate, 0);
  const totalRepairs = forecast.variable.find((row) => row.id === "repairs")?.estimate || 0;
  const totalDiesel = forecast.variable.find((row) => row.id === "fuel")?.estimate || 0;
  const currentIncome = costEntries.filter((entry) => entry.type === "income" && !entry.historical_only && entry.affects_live_balance !== false && entry.date?.startsWith(String(forecast.year))).reduce((sum, entry) => sum + Number(entry.amount_chf || 0), 0);
  const repairCosts = maintenanceCosts(costEntries);
  const supplierStats = Object.values(workspace.data.entries.reduce((rows, entry) => {
    if (entry.status !== "completed" && entry.previous_status !== "completed") return rows;
    (entry.parts || []).forEach((part) => {
      const supplier = part.supplier || "";
      const key = `${supplier}|${part.currency}`;
      const row = rows[key] ||= { supplier, currency: part.currency, parts: 0, total: 0, missing: 0 };
      row.parts += 1;
      if (part.unit_price == null) row.missing += 1;
      else row.total += Number(part.quantity) * Number(part.unit_price);
    }); return rows;
  }, {}));
  const yearlyStats = Object.values(repairCosts.reduce((rows, cost) => {
    const year = cost.date.slice(0, 4); const row = rows[year] ||= { year, total: 0, count: 0 };
    row.total += Number(cost.amount_chf); row.count++; return rows;
  }, {})).sort((a, b) => b.year.localeCompare(a.year));
  const disabled = !workspace.loaded || workspace.status.state === "loading";
  const historyLoading = costSyncStatus?.state === "loading" || fuelSyncStatus?.state === "loading";
  const historyError = costSyncStatus?.state === "error" || fuelSyncStatus?.state === "error";
  return <div className="van-workspace">
    <section className="card">
      <header><p className="eyebrow">Finanzen</p><h1>Den Van finanzieren</h1><p className="subtitle">Ein Jahresbudget, ein gemeinsames Konto und eine verständliche Abrechnung.</p></header>
      {(historyError || historyLoading) && <div className={`status ${historyError ? "error" : "loading"}`}>{historyError ? "Ein Teil der Kostendaten fehlt. Die Übersicht ist vorläufig." : "Kostendaten werden geladen…"}</div>}
      <div className="workspace-section-heading"><h2>1. Was kostet der Van?</h2><button className="table-btn" type="button" onClick={() => onNavigate("forecast")}>Jahresbudget im Detail</button></div>
      <p className="subtitle"><span>Planungsjahr</span>: {forecast.year} · <span>Stand</span>: {formatSwissDate(forecast.asOf)}</p>
      <div className="workspace-stats">
        <article><span>Laufende Fixkosten</span><strong>{chf(totalFixed)}</strong><small>Versicherung, Steuern, TCS und Vignette</small></article>
        <article><span>Unterhalt im Jahresbudget</span><strong>{chf(totalRepairs)}</strong><small>Aus bisherigen Reparaturkosten geschätzt</small></article>
        <article><span>Diesel & Reisen</span><strong>{chf(totalDiesel)}</strong><small>Teil des jährlichen Kostenbedarfs</small></article>
      </div>
      <div className="finance-total"><div><span>Geschätzter jährlicher Kostenbedarf</span><strong>{chf(forecast.annualEstimate)}</strong></div><p>Enthält auch übrige Betriebskosten. Kauf und Ausbau, interne Überweisungen und Einnahmen werden hier nicht als Kosten mitgerechnet.</p></div>
      <div className="workspace-actions"><button type="button" className="table-btn" onClick={() => onNavigate("maintenance")}>Anstehende Reparaturen</button><button type="button" className="table-btn" onClick={() => onNavigate("costs")}>Kostenbeleg erfassen</button></div>
    </section>
    <section className="card">
      <header><h2>2. Wie decken wir das Budget?</h2><p className="subtitle">Eine Jahresplanung. Sie verändert keine Salden und löst keine Zahlungen aus.</p></header>
      {workspace.status.message && <div className={`status ${workspace.status.state}`} role="status">{workspace.status.message}{workspace.status.state === "error" && <button className="table-btn" type="button" onClick={workspace.reload}>Neu laden</button>}</div>}
      <form className="form" onSubmit={async (event) => { event.preventDefault(); await workspace.save({ ...workspace.data, finance_plan: plan }); }}>
        <div className="inline-grid two-col">
          <label className="field"><span>Erwartete eigene km pro Jahr</span><input type="number" min="0" step="1" value={plan.annualKm} onChange={(e) => changePlan("annualKm", e.target.value)} placeholder="Ohne Vermietung" required /></label>
          <label className="field"><span>Erwarteter Netto-Mietertrag pro Jahr (CHF)</span><input type="number" min="0" step="0.01" value={plan.annualRentalNetCHF} onChange={(e) => changePlan("annualRentalNetCHF", e.target.value)} /></label>
        </div>
        <p className="subtitle">Netto-Mietertrag: nach direkt vermietungsbedingten Ausgaben, die nicht bereits im Jahresbudget enthalten sind. Eine Buchung allein ist noch keine Einnahme.</p>
        <details className="workspace-details"><summary>Zusätzlichen Puffer planen</summary><label className="field"><span>Zusätzlich aufzubauende Reserve pro Jahr (CHF)</span><input type="number" min="0" step="50" value={plan.extraReserveCHF} onChange={(e) => changePlan("extraReserveCHF", e.target.value)} /></label><p className="subtitle">Dieser Puffer kommt zum jährlichen Kostenbudget dazu. Bereits vorhandenes Bankguthaben wird nicht automatisch abgezogen.</p></details>
        <div className="finance-calculation">
          <div><span>Jahresbudget</span><strong>{chf(forecast.annualEstimate)}</strong></div>
          <div><span>Zusatzbedarf für geplante Arbeiten</span><strong>{chf(funding.repairTopUp)}</strong></div>
          <div><span>Zusätzlicher Puffer</span><strong>{chf(funding.extraReserve)}</strong></div>
          <div className="finance-calculation-total"><span>Zu finanzieren</span><strong>{chf(funding.annualNeed)}</strong></div>
          <div><span>Davon eigene km-Zahlungen</span><strong>{funding.hasKmPlan ? chf(funding.usageFunding) : "km noch offen"}</strong></div>
          <div><span>Davon Netto-Mietertrag</span><strong>{chf(funding.rentalFunding)}</strong></div>
        </div>
        <p className="subtitle">Geplante Arbeiten erhöhen das Budget nur um den Betrag, der die bereits verbleibende Unterhaltsreserve übersteigt. Bereits gebuchte Rechnungen werden nicht nochmals addiert.</p>
        <p className="subtitle"><span>Verwendeter km-Satz aus der Abrechnung</span>: {chf(settings.kmRateCHF)}/km</p>
        {funding.hasKmPlan ? <div className="finance-funding-result"><span>{funding.gap > 0 ? "Noch zu decken pro Jahr" : "Geplanter Überschuss pro Jahr"}</span><strong>{chf(Math.abs(funding.gap))}</strong>{funding.gap > 0 && <p><span>Bei gleichmässiger Finanzierung</span>: <strong>{chf(funding.monthlyPerPerson)}</strong> <span>pro Person / Monat</span> · {people.length} <span>Personen</span></p>}<p>Das ist eine Planungsoption, kein neuer geschuldeter Beitrag. Tatsächliche Zahlungen werden in der Abrechnung erfasst.</p></div> : <div className="workspace-empty">Trage die erwarteten eigenen km ein, um die Finanzierungslücke zu sehen.</div>}
        <div className="form-actions"><button type="submit" className="submit" disabled={disabled}>Planung speichern</button><button type="button" className="cancel" onClick={() => onNavigate("accounting")}>Zur Abrechnung</button></div>
        <p className="subtitle">Die Planung wird gemeinsam gespeichert. Der verwendete km-Satz stammt aus der Abrechnung in diesem Browser.</p>
      </form>
    </section>
    <section className="card">
      <header><h2>3. Was ist bereits erfasst?</h2><p className="subtitle">Belege und Einnahmen aus dem bestehenden Buch; der Bankstand wird weiterhin separat geprüft.</p></header>
      <div className="workspace-stats"><article><span>Erfasste Kosten dieses Jahr</span><strong>{chf(forecast.paidOrSpent)}</strong><small>Inklusive Diesel</small></article><article><span>Gebuchte Einnahmen dieses Jahr</span><strong>{chf(currentIncome)}</strong><small>Aus Kosten & Einnahmen</small></article><article><span>Reparaturbelege insgesamt</span><strong>{repairCosts.length}</strong><small>Aktuelle und historische Belege</small></article></div>
      <div className="workspace-actions"><button type="button" className="table-btn" onClick={() => onNavigate("accounting")}>Wer zahlt wie viel?</button><button type="button" className="table-btn" onClick={() => onNavigate("serviceHistory")}>Services & Teile ansehen</button></div>
      <details className="workspace-details"><summary>Reparaturkosten nach Jahr</summary><div className="workspace-data-rows">{yearlyStats.map((row) => <div key={row.year}><strong>{row.year}</strong><span>{row.count} <span>Belege</span></span><strong>{chf(row.total)}</strong></div>)}{yearlyStats.length === 0 && <p>Noch keine Reparaturbelege erfasst.</p>}</div></details>
      <details className="workspace-details"><summary>Teilekosten nach Lieferant</summary><p className="subtitle">Nur eingetragene Teilepreise, getrennt nach Währung. Arbeitszeit, Versand und weitere Rechnungspositionen sind hier nicht enthalten.</p><div className="workspace-data-rows">{supplierStats.map((row, index) => <div key={index}><strong>{row.supplier ? <span data-no-translate>{row.supplier}</span> : "Lieferant offen"}</strong><span>{row.parts} <span>Teilepositionen</span>{row.missing > 0 && <> · {row.missing} <span>Preise offen</span></>}</span><strong>{row.currency} {row.total.toFixed(2)}</strong></div>)}{supplierStats.length === 0 && <p>Lieferanten und Teilepreise erscheinen hier nach der Erfassung.</p>}</div></details>
    </section>
    <section className="card finance-archive-note"><header><h2>4. Kauf, Ausbau & frühere Beiträge</h2><p className="subtitle">Die frühere Investition bleibt separat sichtbar. Diese Übersicht leitet daraus keine Eigentumsanteile oder neue Rückzahlungsverpflichtungen ab.</p></header><div className="workspace-actions"><button type="button" className="table-btn" onClick={() => onNavigate("historical")}>Frühere Kosten ansehen</button><button type="button" className="table-btn" onClick={() => onNavigate("accountingArchive")}>Frühere Abrechnung ansehen</button></div></section>
  </div>;
}
