export const navigationGroups = [
  { id: "usage", label: "Nutzung", views: [{ id: "km", label: "KM" }, { id: "gas", label: "Diesel" }, { id: "insights", label: "Auswertung" }] },
  { id: "booking", label: "Buchung", views: [{ id: "booking", label: "Buchung" }] },
  { id: "maintenance", label: "Unterhalt", views: [{ id: "maintenance", label: "Übersicht" }, { id: "serviceHistory", label: "Servicehistorie" }, { id: "work", label: "Eigenarbeit" }] },
  { id: "finance", label: "Finanzen", views: [{ id: "finance", label: "Übersicht" }, { id: "accounting", label: "Abrechnung" }, { id: "costs", label: "Belege & Kosten" }, { id: "forecast", label: "Jahresbudget" }] },
  { id: "archive", label: "Archiv", views: [{ id: "historical", label: "Frühere Kosten" }, { id: "maintenanceArchive", label: "Archivierte Arbeiten" }, { id: "accountingArchive", label: "Frühere Abrechnung" }] },
];

export const navigationGroupForView = (view) => navigationGroups.find((group) => group.views.some((item) => item.id === view)) || navigationGroups[0];
export const viewFromHash = (hash) => {
  const view = String(hash || "").replace(/^#/, "");
  return navigationGroups.some((group) => group.views.some((item) => item.id === view)) ? view : "km";
};
