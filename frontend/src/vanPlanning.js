import { classifyForecastExpense } from "./forecasting";

export const money = (value) => Math.round((Number(value) || 0) * 100) / 100;
export const chf = (value) => `CHF ${money(value).toFixed(2)}`;
export const defaultFinancePlan = { annualKm: "", annualRentalNetCHF: "0", extraReserveCHF: "0" };
export const simpleSettingsKey = "van-simple-accounting-settings-v1";
export const defaultSimpleSettings = { kmRateCHF: "0.50", reserveTargetCHF: "1000" };
export const loadSimpleSettings = () => {
  try { return { ...defaultSimpleSettings, ...JSON.parse(localStorage.getItem(simpleSettingsKey) || "{}") }; }
  catch { return defaultSimpleSettings; }
};

export const latestKnownOdometer = (trips = [], fuelEntries = []) => {
  const readings = [...trips.map((entry) => ({ km: Number(entry.end_km), date: entry.timestamp })), ...fuelEntries.filter((entry) => !entry.estimated && !entry.missed).map((entry) => ({ km: Number(entry.odometer_km), date: entry.timestamp }))].filter((entry) => Number.isFinite(entry.km) && entry.km > 0);
  return readings.sort((a, b) => b.km - a.km)[0] || null;
};
export const maintenanceCosts = (entries = []) => entries.filter((entry) => {
  if (entry.type !== "expense") return false;
  const category = String(entry.category || "").toLowerCase();
  if (category === "repairs_service" || category.includes("reparaturen")) return true;
  if (["vehicle_purchase", "interior_build", "hardware_material", "equipment"].includes(category) || category.includes("ausbau") || category.includes("material") || category.includes("anschaffung")) return false;
  return classifyForecastExpense({ ...entry, bucket: "shared_running" }) === "repairs";
});
export const linkedCostForService = (service, costs) => costs.find((cost) => cost.id === service.cost_entry_id || (cost.source_type === "maintenance" && cost.source_id === service.id));

export const serviceDueState = (entry, currentKm, today) => {
  if (entry.status === "archived") return "archived";
  const dateDue = entry.due_date && entry.due_date <= today;
  const kmDue = entry.due_km != null && currentKm != null && currentKm >= entry.due_km;
  if (dateDue || kmDue) return "due";
  if (entry.due_date || entry.due_km != null) return "scheduled";
  return entry.status === "completed" ? "completed" : "open";
};

// The existing repair reserve already covers part of the jobs. Add only its shortfall.
// This scenario never produces settlement entries or changes anyone's balance.
export const buildVanFundingPlan = ({ forecast, services = [], costs = [], plan = {}, kmRateCHF = 0.5, peopleCount = 4 }) => {
  const plannedRepairs = services.filter((entry) => entry.status === "planned" && !linkedCostForService(entry, costs) && (!entry.due_date || Number(entry.due_date.slice(0, 4)) <= forecast.year)).reduce((sum, entry) => sum + Math.max(0, Number(entry.estimated_cost_chf) || 0), 0);
  const repairAllowance = forecast.variable.find((row) => row.id === "repairs")?.remaining || 0;
  const repairTopUp = Math.max(0, plannedRepairs - repairAllowance);
  const extraReserve = Math.max(0, Number(plan.extraReserveCHF) || 0);
  const annualNeed = forecast.annualEstimate + repairTopUp + extraReserve;
  const hasKmPlan = String(plan.annualKm ?? "").trim() !== "" && Number.isFinite(Number(plan.annualKm)) && Number(plan.annualKm) >= 0;
  const usageFunding = hasKmPlan ? Number(plan.annualKm) * Math.max(0, Number(kmRateCHF) || 0) : 0;
  const rentalFunding = Math.max(0, Number(plan.annualRentalNetCHF) || 0);
  const gap = annualNeed - usageFunding - rentalFunding;
  return { plannedRepairs: money(plannedRepairs), repairTopUp: money(repairTopUp), extraReserve: money(extraReserve), annualNeed: money(annualNeed), hasKmPlan, usageFunding: money(usageFunding), rentalFunding: money(rentalFunding), gap: money(gap), monthlyPerPerson: money(Math.max(0, gap) / Math.max(1, peopleCount) / 12) };
};
