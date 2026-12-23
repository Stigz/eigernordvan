import { useState } from "react";
import { formatSwissDate, formatSwissTimestampDate, formatZurichDateISO } from "./dateFormatting";
import { chf, latestKnownOdometer, linkedCostForService, maintenanceCosts, serviceDueState } from "./vanPlanning";
import "./vanWorkspace.css";

const blankForm = { title: "", status: "planned", date: "", odometer_km: "", due_date: "", due_km: "", estimated_cost_chf: "", cost_entry_id: "", workshop: "", invoice_reference: "", notes: "", parts: [] };
const dueLabels = { due: "Fällig laut Vorgabe", scheduled: "Termin vorgemerkt", completed: "Erledigt", open: "Termin offen", archived: "Archiviert" };
const optionalNumber = (value) => value === "" || value == null ? undefined : Number(value);
const PartFields = ({ part, onChange, onRemove }) => <div className="maintenance-part-fields">
  <label className="field"><span>Teil / Material</span><input value={part.name} onChange={(e) => onChange("name", e.target.value)} required maxLength={200} /></label>
  <label className="field"><span>Teilenummer</span><input value={part.part_number} onChange={(e) => onChange("part_number", e.target.value)} maxLength={200} /></label>
  <label className="field"><span>Gekauft bei</span><input value={part.supplier} onChange={(e) => onChange("supplier", e.target.value)} maxLength={200} /></label>
  <label className="field"><span>Anzahl</span><input type="number" min="0.001" step="any" value={part.quantity} onChange={(e) => onChange("quantity", e.target.value)} required /></label>
  <label className="field"><span>Preis pro Stück</span><input type="number" min="0" step="0.01" value={part.unit_price} onChange={(e) => onChange("unit_price", e.target.value)} /></label>
  <label className="field"><span>Währung</span><select value={part.currency} onChange={(e) => onChange("currency", e.target.value)}><option>CHF</option><option>EUR</option></select></label>
  <button className="table-btn" type="button" onClick={onRemove}>Teil entfernen</button>
</div>;

export default function MaintenancePanel({ workspace, costEntries = [], trips = [], fuelEntries = [], view = "maintenance", onNavigate, onRecordCost }) {
  const { data, status, loaded, save, reload } = workspace;
  const [form, setForm] = useState(blankForm);
  const [editId, setEditId] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [formError, setFormError] = useState("");
  const [search, setSearch] = useState("");
  const [showAllCosts, setShowAllCosts] = useState(false);
  const [showOtherInvoices, setShowOtherInvoices] = useState(false);
  const knownKm = latestKnownOdometer(trips, fuelEntries);
  const today = formatZurichDateISO(new Date());
  const year = today.slice(0, 4);
  const repairCosts = maintenanceCosts(costEntries);
  const yearlyCosts = repairCosts.filter((cost) => cost.date?.startsWith(year));
  const repairIds = new Set(repairCosts.map((cost) => cost.id));
  const linkedIds = new Set(data.entries.map((entry) => linkedCostForService(entry, costEntries)?.id).filter(Boolean));
  const matchesSearch = (item) => JSON.stringify(item).toLowerCase().includes(search.trim().toLowerCase());
  const costHistory = repairCosts.filter((cost) => !linkedIds.has(cost.id) && matchesSearch(cost)).sort((a, b) => b.date.localeCompare(a.date));
  const isArchive = view === "maintenanceArchive";
  const isHistory = view === "serviceHistory";
  const services = data.entries.filter((entry) => (isArchive ? entry.status === "archived" : entry.status !== "archived" && (isHistory ? entry.status === "completed" : entry.status === "planned" || entry.due_date || entry.due_km != null)) && (!isHistory || matchesSearch(entry))).sort((a, b) => String(isHistory ? b.date : a.due_date || "9999").localeCompare(String(isHistory ? a.date : b.due_date || "9999")));
  const dueCount = data.entries.filter((entry) => serviceDueState(entry, knownKm?.km, today) === "due").length;
  const startForm = (entry) => {
    setEditId(entry?.id || ""); setFormError("");
    setForm(entry ? { ...blankForm, ...entry, odometer_km: entry.odometer_km ?? "", due_km: entry.due_km ?? "", estimated_cost_chf: entry.estimated_cost_chf ?? "", parts: (entry.parts || []).map((part) => ({ ...part, unit_price: part.unit_price ?? "" })) } : { ...blankForm, status: isHistory ? "completed" : "planned", date: isHistory ? today : "" });
    setShowForm(true);
  };
  const update = (event) => setForm((old) => ({ ...old, [event.target.name]: event.target.value }));
  const submit = async (event) => {
    event.preventDefault();
    if (!form.title.trim()) return;
    const entry = { ...form, id: editId || crypto.randomUUID(), title: form.title.trim(), odometer_km: optionalNumber(form.odometer_km), due_km: optionalNumber(form.due_km), estimated_cost_chf: optionalNumber(form.estimated_cost_chf), parts: form.parts.map((part) => ({ ...part, quantity: Number(part.quantity), unit_price: optionalNumber(part.unit_price) })) };
    if (entry.cost_entry_id && data.entries.some((other) => other.id !== editId && linkedCostForService(other, costEntries)?.id === entry.cost_entry_id)) { setFormError("Dieser Beleg ist bereits mit einem anderen Service verknüpft."); return; }
    const entries = editId ? data.entries.map((old) => old.id === editId ? entry : old) : [...data.entries, entry];
    if (await save({ ...data, entries })) { setShowForm(false); setForm(blankForm); setEditId(""); setFormError(""); }
  };
  const archive = async (entry) => { await save({ ...data, entries: data.entries.map((old) => old.id === entry.id ? { ...old, previous_status: isArchive ? undefined : old.status, status: isArchive ? old.previous_status || "planned" : "archived" } : old) }); };
  const disabled = !loaded || status.state === "loading";
  return <div className="van-workspace">
    <section className="card">
      <header className="workspace-page-header"><div><p className="eyebrow">Eiger Nordvan</p><h1>{isArchive ? "Archivierte Arbeiten" : isHistory ? "Servicehistorie" : "Unterhalt & Reparaturen"}</h1><p className="subtitle">{isHistory ? "Service, Teile und Rechnungen an einem Ort." : isArchive ? "Abgelegte Arbeiten bleiben mit ihren Angaben erhalten." : "Was steht an, was wurde gemacht und wie viel kostet es?"}</p></div>{!isArchive && <button type="button" className="submit" disabled={disabled} onClick={() => startForm()}>Eintrag hinzufügen</button>}</header>
      {status.message && <div className={`status ${status.state}`} role="status">{status.message}{status.state === "error" && <button type="button" className="table-btn" onClick={reload}>Neu laden</button>}</div>}
      {!isHistory && !isArchive && <>
        <div className="van-identity"><strong data-no-translate>Mercedes-Benz Sprinter 316 CDI 4x4</strong><span>Diesel · Camperausbau</span><p>Modell aus den bisherigen Fahrzeugunterlagen. Serviceintervalle werden aus deinen Unterlagen ergänzt.</p><details><summary>Fahrzeugdaten & Unterlagen</summary><p><span>Kauf / Übergabe laut Kaufunterlagen</span>: 2020 · 258’500 km</p><p><span>Versicherung laut bisherigen Unterlagen</span>: <span data-no-translate>TCS / Baloise</span></p><p>Aktuelle Police, Fahrzeugausweis, letzte MFK und Serviceheft können ergänzt werden. Deckung und Selbstbehalt sind noch zu bestätigen.</p></details></div>
        <div className="workspace-stats">
          <article><span>Letzter erfasster Kilometerstand</span><strong>{knownKm ? `${knownKm.km.toLocaleString("de-CH")} km` : "Noch nicht erfasst"}</strong><small>{knownKm?.date ? formatSwissTimestampDate(knownKm.date) : ""}</small></article>
          <article><span>Fällige Arbeiten</span><strong>{dueCount}</strong><small>Nur anhand eingetragener Termine oder km</small></article>
          <article><span>Reparaturkosten dieses Jahr</span><strong>{chf(yearlyCosts.reduce((sum, cost) => sum + Number(cost.amount_chf), 0))}</strong><small>{year}</small></article>
        </div>
        <div className="workspace-note"><strong>Aktuell offen: Türen / Karosserie</strong><p>Der besprochene Schaden ist vorgemerkt. Offerte, Reparaturweg und Versicherungsbeitrag sind noch offen; es ist noch kein Betrag budgetiert.</p><div className="workspace-actions"><button className="table-btn" type="button" disabled={disabled} onClick={() => { startForm(); setForm({ ...blankForm, title: "Türen / Karosserie prüfen", notes: "Besprochener Schaden: Offerte, Reparaturweg und Versicherungsbeitrag noch offen." }); }}>Arbeit planen</button><button className="table-btn" type="button" onClick={() => onNavigate("finance")}>Finanzierung ansehen</button></div></div>
      </>}

      {showForm && <form className="form maintenance-form" onSubmit={submit}>
        <h2>{editId ? "Service bearbeiten" : "Service oder Arbeit erfassen"}</h2>
        <div className="inline-grid two-col"><label className="field"><span>Arbeit / Service</span><input name="title" value={form.title} onChange={update} required maxLength={200} /></label><label className="field"><span>Status</span><select name="status" value={form.status} onChange={update}><option value="planned">Geplant</option><option value="completed">Erledigt</option><option value="archived">Archiviert</option></select></label></div>
        {form.status === "completed" && <div className="inline-grid two-col"><label className="field"><span>Servicedatum</span><input type="date" name="date" value={form.date} onChange={update} required /></label><label className="field"><span>KM beim Service</span><input type="number" min="0" step="1" name="odometer_km" value={form.odometer_km} onChange={update} /></label></div>}
        <details className="workspace-details" open={form.status === "planned"}><summary>Termin & Budget</summary><div className="inline-grid two-col"><label className="field"><span>{form.status === "completed" ? "Nächster Service spätestens am" : "Geplant bis"}</span><input type="date" name="due_date" value={form.due_date} onChange={update} /></label><label className="field"><span>{form.status === "completed" ? "Nächster Service spätestens bei KM" : "Fällig bei KM"}</span><input type="number" min="0" step="1" name="due_km" value={form.due_km} onChange={update} /></label>{form.status === "planned" && <label className="field"><span>Geschätztes Budget (CHF)</span><input type="number" min="0" step="0.01" name="estimated_cost_chf" value={form.estimated_cost_chf} onChange={update} /></label>}</div><p className="subtitle">Wenn Datum und km eingetragen sind, gilt die zuerst erreichte Grenze. Ohne Unterlagen bleibt der Termin offen.</p></details>
        <details className="workspace-details" open={form.status === "completed"}><summary>Werkstatt, Rechnung & Teile</summary>
          <div className="inline-grid two-col"><label className="field"><span>Werkstatt / ausgeführt von</span><input name="workshop" value={form.workshop} onChange={update} maxLength={200} /></label><label className="field"><span>Rechnungsnummer / Belegreferenz</span><input name="invoice_reference" value={form.invoice_reference} onChange={update} maxLength={200} /></label></div>
          <label className="field"><span>Vorhandenen Kostenbeleg verknüpfen</span><select name="cost_entry_id" value={form.cost_entry_id} onChange={update}><option value="">Noch kein Beleg verknüpft</option>{costEntries.filter((cost) => cost.type === "expense" && (showOtherInvoices || repairIds.has(cost.id) || cost.id === form.cost_entry_id) && (!linkedIds.has(cost.id) || cost.id === form.cost_entry_id)).sort((a, b) => b.date.localeCompare(a.date)).map((cost) => <option key={cost.id} value={cost.id} data-no-translate>{`${formatSwissDate(cost.date)} · ${cost.description} · ${chf(cost.amount_chf)}`}</option>)}</select></label>
          <label className="checkbox-row"><input type="checkbox" checked={showOtherInvoices} onChange={(event) => setShowOtherInvoices(event.target.checked)} /><span>Auch andere Kostenbelege anzeigen</span></label><p className="subtitle">Der verknüpfte Beleg zählt einmal in der Abrechnung. Teilepreise sind Details zur Rechnung.</p>
          {form.parts.map((part, index) => <PartFields key={index} part={part} onChange={(field, value) => setForm((old) => ({ ...old, parts: old.parts.map((item, i) => i === index ? { ...item, [field]: value } : item) }))} onRemove={() => setForm((old) => ({ ...old, parts: old.parts.filter((_, i) => i !== index) }))} />)}
          <button type="button" className="table-btn" onClick={() => setForm((old) => ({ ...old, parts: [...old.parts, { name: "", part_number: "", supplier: "", quantity: "1", unit_price: "", currency: "CHF" }] }))}>Teil hinzufügen</button>
        </details>
        <label className="field"><span>Notizen / Quelle</span><textarea name="notes" value={form.notes} onChange={update} rows="3" maxLength={10000} /></label>
        {formError && <div className="status error" role="alert">{formError}</div>}
        <div className="form-actions"><button type="submit" className="submit" disabled={disabled}>Speichern</button><button type="button" className="cancel" onClick={() => setShowForm(false)}>Abbrechen</button></div>
      </form>}

      <div className="workspace-section-heading"><h2>{isHistory ? "Erfasste Services" : isArchive ? "Abgelegte Einträge" : "Anstehende Arbeiten"}</h2>{!isArchive && <button className="table-btn" type="button" onClick={() => onNavigate(isHistory ? "maintenance" : "serviceHistory")}>{isHistory ? "Unterhalt ansehen" : "Servicehistorie ansehen"}</button>}</div>
      {isHistory && <label className="field"><span>Service, Teilenummer oder Lieferant suchen</span><input type="search" value={search} onChange={(event) => { setSearch(event.target.value); setShowAllCosts(false); }} placeholder="Auch Werkstatt und Belegreferenz" /></label>}
      {services.length === 0 && loaded && <div className="workspace-empty"><strong>{isHistory ? search ? "Keine passenden Services" : "Bereit für deine Serviceunterlagen" : isArchive ? "Keine archivierten Arbeiten" : "Noch keine Arbeiten geplant"}</strong><p>{isHistory ? "Datum, km, Werkstatt, Teile, Teilenummern, Lieferanten und Preise können ergänzt werden. Bereits erfasste Kosten stehen unten." : "Einträge erscheinen hier, sobald du sie erfasst."}</p></div>}
      <div className="maintenance-list">{services.map((service) => {
        const cost = linkedCostForService(service, costEntries);
        const due = serviceDueState(service, knownKm?.km, today);
        return <article className="maintenance-record" key={service.id}>
          <div className="maintenance-record-heading"><h3 data-no-translate>{service.title}</h3><span className={`workspace-badge ${due}`}>{dueLabels[due]}</span></div>
          <div className="maintenance-record-meta">{service.date && <span>{formatSwissDate(service.date)}</span>}{service.odometer_km != null && <span>{service.odometer_km.toLocaleString("de-CH")} km</span>}{service.workshop && <span data-no-translate>{service.workshop}</span>}</div>
          {(service.due_date || service.due_km != null) && <p className="subtitle"><span>Nächster Termin / Grenze</span>: {service.due_date && formatSwissDate(service.due_date)}{service.due_date && service.due_km != null && " · "}{service.due_km != null && `${service.due_km.toLocaleString("de-CH")} km`}</p>}
          <p>{cost ? <><span>Gebuchte Kosten</span>: <strong>{chf(cost.amount_chf)}</strong> · <span>Bezahlt von</span>: <span data-no-translate>{cost.funding_account === "shared_pot" ? "shared_pot" : cost.paid_by}</span></> : <><span>{service.cost_entry_id ? "Verknüpfter Beleg fehlt" : "Noch kein Kostenbeleg verknüpft"}</span>{service.status === "planned" && service.estimated_cost_chf != null && <> · <span>Budget</span>: <strong>{chf(service.estimated_cost_chf)}</strong></>}</>}</p>
          {(service.parts?.length > 0 || service.notes || service.invoice_reference) && <details className="workspace-details"><summary>Teile & Details ansehen</summary>{service.invoice_reference && <p><span>Belegreferenz</span>: <span data-no-translate>{service.invoice_reference}</span></p>}{service.parts?.map((part, index) => <div key={index} className="maintenance-part" data-no-translate><strong>{part.name}</strong><span>{part.part_number || "—"} · {part.supplier || "—"}</span><span>{part.quantity} × {part.unit_price == null ? "—" : `${part.currency} ${Number(part.unit_price).toFixed(2)}`}{part.unit_price != null && ` = ${part.currency} ${(part.quantity * part.unit_price).toFixed(2)}`}</span></div>)}{service.notes && <p className="maintenance-note-text" data-no-translate>{service.notes}</p>}</details>}
          <div className="workspace-actions"><button type="button" className="table-btn" disabled={disabled} onClick={() => startForm(service)}>Bearbeiten</button>{cost ? <button type="button" className="table-btn" onClick={() => onNavigate("accounting")}>Zur Abrechnung</button> : service.status === "completed" && !isArchive && <button type="button" className="table-btn" onClick={() => onRecordCost(service)}>Kostenbeleg erfassen</button>}<button type="button" className="table-btn" disabled={disabled} onClick={() => archive(service)}>{isArchive ? "Wieder einplanen" : "Archivieren"}</button></div>
        </article>;
      })}</div>
      {isHistory && <section className="workspace-section"><h2>Bereits erfasste Reparaturkosten</h2><p className="subtitle">Kostenbelege aus dem bisherigen Buch. Sie belegen einen Betrag; Servicedetails und Teilenummern fehlen noch.</p><div className="maintenance-list">{(showAllCosts ? costHistory : costHistory.slice(0, 8)).map((cost) => <article className="maintenance-cost-record" key={cost.id}><div><small>{formatSwissDate(cost.date)}</small><strong data-no-translate>{cost.description}</strong><small>{cost.historical_only ? "Historischer Beleg" : "Aktueller Beleg"}</small></div><strong>{chf(cost.amount_chf)}</strong><button className="table-btn" type="button" disabled={disabled} onClick={() => { startForm(); setForm({ ...blankForm, title: cost.description, status: "completed", date: cost.date, cost_entry_id: cost.id, notes: cost.notes || "" }); }}>Servicedetails ergänzen</button></article>)}{costHistory.length > 8 && <button type="button" className="table-btn" onClick={() => setShowAllCosts((value) => !value)}>{showAllCosts ? "Weniger anzeigen" : "Alle Reparaturbelege anzeigen"}</button>}{costHistory.length === 0 && <p className="subtitle">Keine weiteren Reparaturbelege vorhanden.</p>}</div></section>}
    </section>
  </div>;
}
