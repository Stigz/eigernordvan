import { isRental, rentalIsResolved, rentalSummary } from "./rentalIncome";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import AccountingDashboard from "./AccountingDashboard";
import { messageFromApiPayload } from "./apiMessages";
import { BackupDownloadCard } from "./BackupDownloadCard";
import CostForecastPanel from "./CostForecastPanel";
import MaintenancePanel from "./MaintenancePanel";
import VanFinancePanel from "./VanFinancePanel";
import WorkspaceNavigation from "./WorkspaceNavigation";
import useVanWorkspace from "./useVanWorkspace";
import { viewFromHash } from "./navigation";
import {
  accountingBucketLabelMap,
  accountingBucketOptions,
  allocationBasisLabelMap,
  allocationBasisOptions,
  fundingAccountLabelMap,
  fundingAccountOptions,
  inferAccountingBucket,
  normalizeCostEntryForAccounting,
} from "./accounting";
import BookingPanel from "./booking/BookingPanel";
import { convertToChf, fetchEurToChfRate } from "./currency";
import { calculateFuelEstimate, loggedKmInPeriod, suggestFuelAssumptions } from "./fuelEstimate";
import {
  formatDateISO,
  formatSwissDate,
  formatSwissDateTime,
  formatSwissMonth,
  formatSwissTimestampDate,
  formatZurichDateISO,
} from "./dateFormatting";
import {
  buildFuelEfficiencyIntervals,
  compareFuelEntriesByTime,
  findNeighboringKnownFills,
  fuelEfficiencyStatus,
  modeledFuelIntervalForEstimate,
} from "./fuelTracking";
import { buildKmModeOptions, namePresets } from "./quickIntakeFlow";
import SimpleAccountingPanel from "./SimpleAccountingPanel";
import { dialogText } from "./siteLanguage";
import { ExpenseReceipt, ReceiptPicker, useReceipts } from "./ExpenseReceipt";
import { validReceipt } from "./receipts";
import { buildDieselPersonTotals, buildKmPersonTotals } from "./simpleAccounting";

const apiUrl = import.meta.env.VITE_API_URL;

const normalizeApiBaseUrl = (value) => {
  if (typeof value !== "string") {
    return "";
  }

  const trimmed = value.trim();
  if (!trimmed || trimmed === "undefined" || trimmed === "null") {
    return "";
  }

  return trimmed.endsWith("/") ? trimmed.slice(0, -1) : trimmed;
};

const initialForm = {
  rental_note: "",
  rental_amount_chf: "",
  rental_received_by: "",
  user_name: "",
  start_km: "",
  end_km: "",
  date: formatZurichDateISO(new Date()),
};

const parseOptionalNumberInput = (value) => {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
};

const initialGasForm = {
  user_name: "",
  liters: "",
  cost_amount: "",
  cost_currency: "CHF",
  odometer_km: "",
  missed: false,
  partial: false,
  date: formatZurichDateISO(new Date()),
  note: "",
};

const initialEstimateForm = () => ({
  user_name: "",
  period_start: `${formatZurichDateISO(new Date()).slice(0, 7)}-01`,
  period_end: formatZurichDateISO(new Date()),
  distance_km: "",
  price_chf_per_liter: "",
  liters_per_100km: "",
  paid_chf: "",
  note: "",
});

const CurrencyConversionNote = ({ amount, currency, exchangeRate, onRetry }) => {
  if (currency !== "EUR") {
    return null;
  }

  const amountCHF = convertToChf(amount, currency, exchangeRate.rate);
  if (exchangeRate.state === "loading" || exchangeRate.state === "idle") {
    return <p className="currency-conversion">Loading the latest EUR to CHF rate...</p>;
  }
  if (exchangeRate.state === "error") {
    return (
      <p className="currency-conversion error">
        {exchangeRate.message}{" "}
        <button type="button" className="inline-link" onClick={onRetry}>
          Retry
        </button>
      </p>
    );
  }

  return (
    <p className="currency-conversion success">
      1 EUR = {exchangeRate.rate.toFixed(4)} CHF
      {exchangeRate.date ? ` (${formatSwissDate(exchangeRate.date)})` : ""}
      {amountCHF !== null && Number(amount) > 0 ? ` · EUR ${Number(amount).toFixed(2)} = CHF ${amountCHF.toFixed(2)}` : ""}
    </p>
  );
};

const corePeople = ["Nic", "Luki", "Kayla", "Jeanne"];
const sharedPotParticipant = { id: "shared_pot", label: "Shared pot" };
const transferParties = [...corePeople.map((person) => ({ id: person, label: person })), sharedPotParticipant];
const formatTransferParty = (value) => transferParties.find((party) => party.id === value)?.label || value;

const initialCostForm = {
  date: "",
  type: "expense",
  amount_chf: "",
  description: "",
  category: "general",
  paid_by: "Nic",
  participants: corePeople,
  from_person: "Nic",
  to_person: "shared_pot",
  bucket: "shared_running",
  funding_account: "personal",
  allocation_basis: "equal",
  notes: "",
  historical_only: false,
};

const costCategories = [
  { id: "vehicle_purchase", label: "Vehicle purchase" },
  { id: "repairs_service", label: "Repairs & service" },
  { id: "registration_fees", label: "Registration & road fees" },
  { id: "insurance", label: "Insurance" },
  { id: "taxes", label: "Taxes" },
  { id: "fuel_energy", label: "Fuel & energy" },
  { id: "hardware_material", label: "Hardware & material" },
  { id: "interior_build", label: "Interior build" },
  { id: "equipment", label: "Equipment & accessories" },
  { id: "trip_payout", label: "Trip payout / reimbursement" },
  { id: "settlement", label: "Internal settlement" },
  { id: "general", label: "General" },
];

const categoryLabelMap = Object.fromEntries(costCategories.map((category) => [category.id, category.label]));

const inferCostCategory = (description, type) => {
  const normalized = String(description || "").toLowerCase();
  if (type === "transfer") {
    return "settlement";
  }
  if (
    normalized.includes("sprinter") ||
    normalized.includes("fahrzeug") ||
    normalized.includes("van kauf") ||
    normalized.includes("purchase")
  ) {
    return "vehicle_purchase";
  }
  if (
    normalized.includes("werkstatt") ||
    normalized.includes("repar") ||
    normalized.includes("brems") ||
    normalized.includes("handbrems") ||
    normalized.includes("mech") ||
    normalized.includes("pneus") ||
    normalized.includes("batterie")
  ) {
    return "repairs_service";
  }
  if (
    normalized.includes("strassenverkehrsamt") ||
    normalized.includes("tagesschild") ||
    normalized.includes("tageschild") ||
    normalized.includes("autobahn")
  ) {
    return "registration_fees";
  }
  if (normalized.includes("versicherung") || normalized.includes("tcs")) {
    return "insurance";
  }
  if (normalized.includes("steuer")) {
    return "taxes";
  }
  if (normalized.includes("benzin") || normalized.includes("diesel") || normalized.includes("tank")) {
    return "fuel_energy";
  }
  if (
    normalized.includes("holz") ||
    normalized.includes("bauhaus") ||
    normalized.includes("landi") ||
    normalized.includes("schraub") ||
    normalized.includes("kabel") ||
    normalized.includes("brunox") ||
    normalized.includes("farbe") ||
    normalized.includes("epoxy") ||
    normalized.includes("material")
  ) {
    return "hardware_material";
  }
  if (
    normalized.includes("bett") ||
    normalized.includes("lattenrost") ||
    normalized.includes("futon") ||
    normalized.includes("table") ||
    normalized.includes("terrassenholz")
  ) {
    return "interior_build";
  }
  if (
    normalized.includes("solar") ||
    normalized.includes("inverter") ||
    normalized.includes("charger") ||
    normalized.includes("heizung") ||
    normalized.includes("kühlschrank") ||
    normalized.includes("detektor") ||
    normalized.includes("wassertank")
  ) {
    return "equipment";
  }
  if (normalized.includes("auszahlung") || normalized.includes("trip")) {
    return "trip_payout";
  }
  return "general";
};

const parseIsoDate = (value) => new Date(`${value}T00:00:00`);

const monthLabel = formatSwissMonth;

const fuelStorageKey = "van_fuel_entries_v1";
const workStorageKey = "van_work_planner_v1";
const workPeople = corePeople;
const initialWorkEntryForm = {
  person: workPeople[0],
  month: formatDateISO(new Date()).slice(0, 7),
  days: "",
  work_notes: "",
};
const costStorageKey = "van_costs_v1";
const boardColumns = ["Backlog", "In Progress", "Done"];
const workStatuses = ["backlog", "in_progress", "done"];
const migrateBoardStatus = (status) => {
  if (status === "review") {
    return "in_progress";
  }
  return workStatuses.includes(status) ? status : "backlog";
};

const boardColumnToStatus = {
  Backlog: "backlog",
  "In Progress": "in_progress",
  Review: "in_progress",
  Done: "done",
};

const statusToBoardColumn = {
  backlog: "Backlog",
  in_progress: "In Progress",
  done: "Done",
};

const normalizeFuelEntry = (entry) => {
  const liters = Number(entry?.liters);
  const costCHF = Number(entry?.cost_chf ?? entry?.fuel_cost_chf);
  const id = typeof entry?.id === "string" ? entry.id : "";
  const userName = typeof entry?.user_name === "string" ? entry.user_name.trim() : "";
  const timestamp = typeof entry?.timestamp === "string" ? entry.timestamp : "";
  const note = typeof entry?.note === "string" ? entry.note.trim() : "";
  const missed = Boolean(entry?.missed || entry?.event_type === "fuel_missed");
  const partial = Boolean(entry?.partial || entry?.event_type === "fuel_partial" || entry?.event_type === "fuel_partial_updated");
  const estimated = Boolean(entry?.estimated || entry?.event_type === "fuel_estimated" || entry?.event_type === "fuel_estimated_updated");
  const hasOdometerValue = entry?.odometer_km !== null && entry?.odometer_km !== undefined && entry?.odometer_km !== "";
  const parsedOdometerKM = hasOdometerValue ? Number(entry.odometer_km) : null;
  const odometerKM = parsedOdometerKM === 0 ? null : parsedOdometerKM;

  if (!id || !userName || !timestamp) {
    return null;
  }
  if (!Number.isFinite(liters) || !Number.isFinite(costCHF)) {
    return null;
  }
  if (odometerKM !== null && !Number.isFinite(odometerKM)) {
    return null;
  }

  return {
    ...entry,
    id,
    user_name: userName,
    liters,
    cost_chf: costCHF,
    odometer_km: odometerKM,
    missed,
    partial,
    estimated,
    note,
    timestamp,
  };
};

const parseFuelEntries = () => {
  if (typeof window === "undefined") {
    return [];
  }

  try {
    const raw = localStorage.getItem(fuelStorageKey);
    const parsed = JSON.parse(raw || "[]");
    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed.map(normalizeFuelEntry).filter(Boolean);
  } catch (_error) {
    return [];
  }
};

const saveFuelEntries = (entries) => {
  localStorage.setItem(fuelStorageKey, JSON.stringify(entries));
};

const emptyWorkState = {
  entries: [],
};

const cloneEmptyWorkState = () => ({
  entries: [],
});

const normalizeWorkEntry = (entry) => {
  const id = typeof entry?.id === "string" && entry.id.trim() ? entry.id : crypto.randomUUID();
  const person = typeof entry?.person === "string" && entry.person.trim() ? entry.person.trim() : workPeople[0];
  const month = typeof entry?.month === "string" && /^\d{4}-\d{2}$/.test(entry.month) ? entry.month : formatDateISO(new Date()).slice(0, 7);
  const days = Number(entry?.days || 0);
  const createdAt = typeof entry?.created_at === "string" ? entry.created_at : new Date().toISOString();
  return {
    id,
    person,
    month,
    days: Number.isFinite(days) && days >= 0 ? Math.round(days * 2) / 2 : 0,
    work_notes: typeof entry?.work_notes === "string" ? entry.work_notes : typeof entry?.notes === "string" ? entry.notes : "",
    created_at: createdAt,
    updated_at: typeof entry?.updated_at === "string" ? entry.updated_at : createdAt,
  };
};

const monthFromDate = (dateLike) => {
  if (typeof dateLike === "string" && /^\d{4}-\d{2}/.test(dateLike)) {
    return dateLike.slice(0, 7);
  }
  return formatDateISO(new Date()).slice(0, 7);
};

const legacyWorkItemToEntry = (item) => {
  const loggedHours = loggedHoursForItem(item);
  const estimatedHours = estimateHoursForItem(item);
  const days = Math.round(((loggedHours || estimatedHours) / 8) * 2) / 2;
  return normalizeWorkEntry({
    id: item?.id,
    person: item?.owner || item?.person,
    month: monthFromDate(item?.updated_at || item?.created_at || item?.due_date || item?.start_date),
    days,
    work_notes: item?.title || "",
    created_at: item?.created_at,
    updated_at: item?.updated_at,
  });
};

const parseWorkStateFromPayload = (payload) => {
  if (!payload || typeof payload !== "object") {
    return cloneEmptyWorkState();
  }
  if (Array.isArray(payload.entries)) {
    return { entries: payload.entries.map(normalizeWorkEntry) };
  }
  if (Array.isArray(payload.items)) {
    return { entries: payload.items.map(legacyWorkItemToEntry) };
  }
  const legacyItems = [];
  if (Array.isArray(payload.tasks)) legacyItems.push(...payload.tasks);
  if (Array.isArray(payload.todos)) legacyItems.push(...payload.todos);
  if (Array.isArray(payload.board)) legacyItems.push(...payload.board);
  return { entries: legacyItems.map(legacyWorkItemToEntry) };
};

const parseWorkState = () => {
  if (typeof window === "undefined") {
    return emptyWorkState;
  }

  try {
    const raw = localStorage.getItem(workStorageKey);
    const parsed = JSON.parse(raw || "null");
    return parseWorkStateFromPayload(parsed);
  } catch (_error) {
    return cloneEmptyWorkState();
  }
};

const saveWorkState = (state) => {
  const entries = Array.isArray(state?.entries) ? state.entries.map(normalizeWorkEntry) : [];
  localStorage.setItem(workStorageKey, JSON.stringify({ entries }));
};

const workMonthLabel = (month) => {
  if (!/^\d{4}-\d{2}$/.test(String(month || ""))) {
    return "Unknown month";
  }
  return monthLabel(parseIsoDate(`${month}-01`));
};

const parseCostState = () => {
  if (typeof window === "undefined") {
    return { entries: [] };
  }
  try {
    const raw = localStorage.getItem(costStorageKey);
    const parsed = JSON.parse(raw || "{\"entries\":[]}");
    if (!Array.isArray(parsed?.entries)) {
      return { entries: [] };
    }
    return {
      entries: parsed.entries.map((entry) =>
        normalizeCostEntryForAccounting({
          ...entry,
          category: entry?.category || inferCostCategory(entry?.description, entry?.type),
        }),
      ),
    };
  } catch (_error) {
    return { entries: [] };
  }
};

const saveCostState = (state) => {
  const entries = Array.isArray(state?.entries) ? state.entries.map(normalizeCostEntryForAccounting) : [];
  localStorage.setItem(costStorageKey, JSON.stringify({ entries }));
};

const sumTimeEntryHours = (entries) =>
  entries.reduce((sum, entry) => {
    const hours = Number(entry.hours || 0);
    return sum + (Number.isFinite(hours) ? hours : 0);
  }, 0);

const estimateHoursForItem = (item) => {
  const rootEstimate = Number(item?.estimate_hours || 0) || 0;
  const subtaskEstimate = (item?.subtasks || []).reduce((sum, subtask) => sum + (Number(subtask?.estimate_hours || 0) || 0), 0);
  return rootEstimate + subtaskEstimate;
};

const loggedHoursForItem = (item) => {
  const rootLogged = sumTimeEntryHours(item?.time_entries || []);
  const subtaskLogged = (item?.subtasks || []).reduce((sum, subtask) => sum + sumTimeEntryHours(subtask?.time_entries || []), 0);
  return rootLogged + subtaskLogged;
};

const varianceHoursForItem = (item) => loggedHoursForItem(item) - estimateHoursForItem(item);

const buildEfficiencyLinePath = (points, width, height, padding) => {
  if (points.length === 0) {
    return "";
  }

  const minY = Math.min(...points.map((point) => point.efficiency));
  const maxY = Math.max(...points.map((point) => point.efficiency));
  const yRange = maxY - minY || 1;
  const xRange = points.length - 1 || 1;

  return points
    .map((point, index) => {
      const x = padding + (index / xRange) * (width - padding * 2);
      const normalizedY = (point.efficiency - minY) / yRange;
      const y = height - padding - normalizedY * (height - padding * 2);
      return `${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join(" ");
};

const accountingPeople = [
  { id: crypto.randomUUID(), name: "Nic", km_used: 3200, nights_used: 18, work_hours: 42, extra_payments: 2000 },
  { id: crypto.randomUUID(), name: "Kayla", km_used: 2100, nights_used: 12, work_hours: 26, extra_payments: 600 },
  { id: crypto.randomUUID(), name: "Luk", km_used: 1450, nights_used: 9, work_hours: 14, extra_payments: 350 },
  { id: crypto.randomUUID(), name: "Jeanne", km_used: 1850, nights_used: 11, work_hours: 20, extra_payments: 500 },
];

const accountingInitialSettings = {
  km_rate_chf: 0.62,
  night_rate_chf: 25,
  work_hour_rate_chf: 20,
  yearly_van_costs_chf: 2000,
  monthly_payment_chf: 50,
};

const accountingPersonPalette = ["#2563eb", "#7c3aed", "#db2777", "#16a34a", "#ea580c", "#0891b2"];

const toAccountingNumber = (value) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const accountingRound2 = (value) => Math.round(value * 100) / 100;
const formatChf = (value) => `${toAccountingNumber(value).toFixed(2)} CHF`;

const describePieArc = (cx, cy, radius, startAngle, endAngle) => {
  const start = {
    x: cx + radius * Math.cos(startAngle),
    y: cy + radius * Math.sin(startAngle),
  };
  const end = {
    x: cx + radius * Math.cos(endAngle),
    y: cy + radius * Math.sin(endAngle),
  };
  const largeArcFlag = endAngle - startAngle > Math.PI ? 1 : 0;
  return `M ${cx} ${cy} L ${start.x} ${start.y} A ${radius} ${radius} 0 ${largeArcFlag} 1 ${end.x} ${end.y} Z`;
};

const PieChart = ({ title, slices }) => {
  const size = 148;
  const radius = 60;
  const cx = size / 2;
  const cy = size / 2;
  const total = slices.reduce((sum, slice) => sum + toAccountingNumber(slice.value), 0);
  let angle = -Math.PI / 2;

  const segments = slices
    .filter((slice) => toAccountingNumber(slice.value) > 0)
    .map((slice) => {
      const value = toAccountingNumber(slice.value);
      const delta = total > 0 ? (value / total) * Math.PI * 2 : 0;
      const start = angle;
      const end = angle + delta;
      angle = end;
      return { ...slice, value, path: describePieArc(cx, cy, radius, start, end), percentage: total > 0 ? (value / total) * 100 : 0 };
    });

  return (
    <article className="split-pie-card">
      <h4>{title}</h4>
      <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${title} split pie chart`}>
        <circle cx={cx} cy={cy} r={radius} fill="#e2e8f0" />
        {segments.map((segment) => (
          <path key={`${title}-${segment.name}`} d={segment.path} fill={segment.color} />
        ))}
        <circle cx={cx} cy={cy} r={30} fill="#ffffff" />
      </svg>
      <ul>
        {segments.map((segment) => (
          <li key={`${title}-legend-${segment.name}`}>
            <span className="legend-dot" style={{ backgroundColor: segment.color }} />
            <span>{segment.name}</span>
            <strong>{segment.percentage.toFixed(1)}%</strong>
          </li>
        ))}
      </ul>
    </article>
  );
};

const WaterfallChart = ({ name, values, finalBalance }) => {
  const chartHeight = 220;
  const stepWidth = 84;
  const stepGap = 34;
  const leftPad = 36;
  const rightPad = 18;
  const topPad = 24;
  const bottomPad = 48;
  const chartWidth = leftPad + rightPad + stepWidth * values.length + stepGap * (values.length - 1);

  let running = 0;
  const segments = values.map((step) => {
    if (step.kind === "total") {
      return { ...step, start: 0, end: step.value };
    }
    const start = running;
    running += step.value;
    return { ...step, start, end: running };
  });

  const yValues = [0, ...segments.flatMap((segment) => [segment.start, segment.end]), finalBalance];
  const min = Math.min(...yValues, 0);
  const max = Math.max(...yValues, 0);
  const range = max - min || 1;
  const toY = (value) => topPad + ((max - value) / range) * (chartHeight - topPad - bottomPad);
  const baselineY = toY(0);

  return (
    <svg className="waterfall-chart" viewBox={`0 0 ${chartWidth} ${chartHeight}`} role="img" aria-label={`${name} annual balance waterfall`}>
      <line x1={leftPad - 12} y1={baselineY} x2={chartWidth - rightPad + 8} y2={baselineY} className="waterfall-zero-line" />
      {segments.map((segment, index) => {
        const x = leftPad + index * (stepWidth + stepGap);
        const yStart = toY(segment.start);
        const yEnd = toY(segment.end);
        const y = Math.min(yStart, yEnd);
        const barHeight = Math.max(4, Math.abs(yStart - yEnd));
        const isPositive = segment.value >= 0;
        const isTotal = segment.kind === "total";
        const className = isTotal
          ? "waterfall-total"
          : segment.tone === "km"
            ? "waterfall-km"
            : segment.tone === "nights"
              ? "waterfall-nights"
              : isPositive
                ? "waterfall-positive"
                : "waterfall-negative";

        return (
          <Fragment key={`${segment.label}-${index}`}>
            {!isTotal && index > 0 ? (
              <line
                x1={x - stepGap + 8}
                y1={toY(segments[index - 1].end)}
                x2={x}
                y2={toY(segment.start)}
                className="waterfall-connector"
              />
            ) : null}
            <rect x={x} y={y} width={stepWidth} height={barHeight} rx="8" className={className} />
            <text x={x + stepWidth / 2} y={Math.max(14, y - 8)} textAnchor="middle" className="waterfall-value">
              {`${segment.value >= 0 ? "+" : "−"}${Math.abs(segment.value).toFixed(0)}`}
            </text>
            <text x={x + stepWidth / 2} y={chartHeight - 16} textAnchor="middle" className="waterfall-label">
              {segment.label}
            </text>
          </Fragment>
        );
      })}
    </svg>
  );
};

const VanAccountingSandbox = () => {
  const [people, setPeople] = useState(accountingPeople);
  const [settings, setSettings] = useState(accountingInitialSettings);

  const results = useMemo(() => {
    const totalUseCost = people.reduce((sum, person) => {
      const useCost =
        toAccountingNumber(person.km_used) * toAccountingNumber(settings.km_rate_chf) +
        toAccountingNumber(person.nights_used) * toAccountingNumber(settings.night_rate_chf);
      return sum + useCost;
    }, 0);

    return people.map((person) => {
      const kmCost = toAccountingNumber(person.km_used) * toAccountingNumber(settings.km_rate_chf);
      const nightCost = toAccountingNumber(person.nights_used) * toAccountingNumber(settings.night_rate_chf);
      const useCost = kmCost + nightCost;
      const workCredit = toAccountingNumber(person.work_hours) * toAccountingNumber(settings.work_hour_rate_chf);
      const extraPayments = toAccountingNumber(person.extra_payments);
      const paymentsMade = extraPayments + toAccountingNumber(settings.monthly_payment_chf) * 12;
      const usageShare = totalUseCost > 0 ? useCost / totalUseCost : 0;
      const yearlyCostShare = toAccountingNumber(settings.yearly_van_costs_chf) * usageShare;
      const annualBalance = workCredit + paymentsMade - useCost - yearlyCostShare;

      return {
        ...person,
        kmCost: accountingRound2(kmCost),
        nightCost: accountingRound2(nightCost),
        usageSharePct: accountingRound2(usageShare * 100),
        workCredit: accountingRound2(workCredit),
        paymentsMade: accountingRound2(paymentsMade),
        useCost: accountingRound2(useCost),
        yearlyCostShare: accountingRound2(yearlyCostShare),
        annualBalance: accountingRound2(annualBalance),
      };
    });
  }, [people, settings]);

  const setPersonValue = (id, field, value) => {
    setPeople((current) => current.map((person) => (person.id === id ? { ...person, [field]: value } : person)));
  };

  const maxBalanceMagnitude = Math.max(1, ...results.map((result) => Math.abs(result.annualBalance)));
  const pieCategories = [
    { key: "km_used", title: "Kilometers used" },
    { key: "nights_used", title: "Nights used" },
    { key: "useCost", title: "Use cost split" },
    { key: "yearlyCostShare", title: "Yearly cost share split" },
  ];

  return (
    <section className="card accounting-card simple-accounting annual-balance-dashboard">
      <header>
        <p className="eyebrow">Van accounting</p>
        <h2>Annual balance</h2>
        <p className="subtitle">See what each person put in, took out, and where their annual balance lands.</p>
      </header>

      <section className="summary-grid accounting-settings-grid compact-settings">
        <label className="field"><span>Kilometer rate (CHF)</span><input type="number" step="0.01" value={settings.km_rate_chf} onChange={(event) => setSettings((current) => ({ ...current, km_rate_chf: event.target.value }))} /></label>
        <label className="field"><span>Night rate (CHF)</span><input type="number" step="0.01" value={settings.night_rate_chf} onChange={(event) => setSettings((current) => ({ ...current, night_rate_chf: event.target.value }))} /></label>
        <label className="field"><span>Work hour rate (CHF)</span><input type="number" step="0.01" value={settings.work_hour_rate_chf} onChange={(event) => setSettings((current) => ({ ...current, work_hour_rate_chf: event.target.value }))} /></label>
        <label className="field"><span>Yearly van costs (CHF)</span><input type="number" step="0.01" value={settings.yearly_van_costs_chf} onChange={(event) => setSettings((current) => ({ ...current, yearly_van_costs_chf: event.target.value }))} /></label>
        <label className="field"><span>Monthly payment (CHF)</span><input type="number" step="0.01" value={settings.monthly_payment_chf} onChange={(event) => setSettings((current) => ({ ...current, monthly_payment_chf: event.target.value }))} /></label>
      </section>

      <p className="monthly-note">Includes CHF 50/month basic contribution for each person.</p>

      <section className="accounting-person-grid">
        {results.map((result) => {
          const waterfallValues = [
            { label: "Work credit", value: result.workCredit },
            { label: "Payments made", value: result.paymentsMade },
            { label: "Km cost", value: -result.kmCost, tone: "km" },
            { label: "Night cost", value: -result.nightCost, tone: "nights" },
            { label: "Share of yearly van costs", value: -result.yearlyCostShare },
            { label: "Annual balance", value: result.annualBalance, kind: "total" },
          ];
          return (
            <article key={result.id} className="accounting-person-card clean-card">
              <header>
                <strong>{result.name}</strong>
                <span className={result.annualBalance >= 0 ? "balance-positive" : "balance-negative"}>{formatChf(result.annualBalance)}</span>
              </header>

              <div className="person-input-grid">
                <label className="field"><span>Kilometers</span><input type="number" value={result.km_used} onChange={(event) => setPersonValue(result.id, "km_used", event.target.value)} /></label>
                <label className="field"><span>Nights</span><input type="number" value={result.nights_used} onChange={(event) => setPersonValue(result.id, "nights_used", event.target.value)} /></label>
                <label className="field"><span>Work hours</span><input type="number" value={result.work_hours} onChange={(event) => setPersonValue(result.id, "work_hours", event.target.value)} /></label>
                <label className="field"><span>Extra payments</span><input type="number" value={result.extra_payments} onChange={(event) => setPersonValue(result.id, "extra_payments", event.target.value)} /></label>
              </div>

              <WaterfallChart name={result.name} values={waterfallValues} finalBalance={result.annualBalance} />

              <footer className="card-footer-metrics">
                <span>Work: {formatChf(result.workCredit)}</span>
                <span>Payments: {formatChf(result.paymentsMade)}</span>
                <span>Use: {formatChf(result.useCost)}</span>
                <span>Km: {formatChf(result.kmCost)}</span>
                <span>Nights: {formatChf(result.nightCost)}</span>
                <span>Yearly costs: {formatChf(result.yearlyCostShare)}</span>
                <span>Usage share: {result.usageSharePct.toFixed(2)}%</span>
              </footer>
              <details className="calculation-details person-details">
                <summary>Show calculation details</summary>
                <ul className="formula-list">
                  <li>Km cost = km × km rate</li>
                  <li>Night cost = nights × night rate</li>
                  <li>Use cost = km cost + night cost</li>
                  <li>Work credit = hours × rate</li>
                  <li>Payments = extra payments + monthly payment × 12</li>
                  <li>Usage share = use cost ÷ total use cost</li>
                  <li>Yearly cost share = yearly van costs × usage share</li>
                  <li>Annual balance = work + payments - use - yearly costs</li>
                </ul>
              </details>
            </article>
          );
        })}
      </section>

      <section className="accounting-visual simple-chart group-balance-chart">
        <h3>Annual balances</h3>
        <div className="chart-list group-bars">
          {results.map((result) => (
            <div key={`balance-${result.id}`} className="chart-row annual-balance-row">
              <span className="chart-month">{result.name}</span>
              <div className="chart-track neutral diverging">
                <div className="zero-line" />
                <div
                  className={`chart-bar ${result.annualBalance >= 0 ? "positive" : "negative"}`}
                  style={{
                    width: `${(Math.abs(result.annualBalance) / maxBalanceMagnitude) * 50}%`,
                    marginLeft: result.annualBalance >= 0 ? "50%" : `${50 - (Math.abs(result.annualBalance) / maxBalanceMagnitude) * 50}%`,
                  }}
                />
              </div>
              <span className={`chart-value ${result.annualBalance >= 0 ? "balance-positive" : "balance-negative"}`}>{formatChf(result.annualBalance)}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="accounting-visual simple-chart split-pies-grid">
        <h3>Split between people by category</h3>
        <div className="split-pies-list">
          {pieCategories.map((category) => (
            <PieChart
              key={category.key}
              title={category.title}
              slices={results.map((result, index) => ({
                name: result.name,
                value: result[category.key],
                color: accountingPersonPalette[index % accountingPersonPalette.length],
              }))}
            />
          ))}
        </div>
      </section>
    </section>
  );
};

export default function App({ mode = "workspace" }) {
  const isLogging = mode === "logging";
  const [activeView, setActiveView] = useState(() => viewFromHash(window.location.hash.replace("#workspace/", "#")));
  const showQuickIntake = isLogging;
  useEffect(() => {
    if (!isLogging) window.history.replaceState(null, "", `#workspace/${activeView}`);
  }, [activeView, isLogging]);
  useEffect(() => {
    const followHash = () => {
      if (window.location.hash.startsWith("#workspace/")) setActiveView(viewFromHash(window.location.hash.replace("#workspace/", "#")));
    };
    window.addEventListener("hashchange", followHash);
    return () => window.removeEventListener("hashchange", followHash);
  }, []);
  const [form, setForm] = useState(initialForm);
  const [status, setStatus] = useState({ state: "idle", message: "" });
  const [trips, setTrips] = useState([]);
  const [editId, setEditId] = useState("");
  const [tableState, setTableState] = useState({ state: "loading", message: "Loading entries..." });
  const [openTrip, setOpenTrip] = useState(null);
  const [gasForm, setGasForm] = useState(initialGasForm);
  const [gasStatus, setGasStatus] = useState({ state: "idle", message: "" });
  const [gasEditId, setGasEditId] = useState("");
  const [showDieselEstimate, setShowDieselEstimate] = useState(false);
  const [estimateEditId, setEstimateEditId] = useState("");
  const [estimateForm, setEstimateForm] = useState(initialEstimateForm);
  const [estimateStatus, setEstimateStatus] = useState({ state: "idle", message: "" });
  const [gasEntries, setGasEntries] = useState(() => parseFuelEntries());
  const [gasTableState, setGasTableState] = useState({ state: "loading", message: "Loading fuel entries..." });
  const [workState, setWorkState] = useState(() => parseWorkState());
  const [workEntryForm, setWorkEntryForm] = useState(initialWorkEntryForm);
  const [workFilters, setWorkFilters] = useState({ person: "all", month: "all" });
  const [workSyncStatus, setWorkSyncStatus] = useState({ state: "idle", message: "" });
  const [isWorkLoaded, setIsWorkLoaded] = useState(false);
  const [costState, setCostState] = useState(() => parseCostState());
  const [costForm, setCostForm] = useState(() => ({ ...initialCostForm, date: formatDateISO(new Date()) }));
  const [costFilters, setCostFilters] = useState({ scope: "current", year: "all", category: "all", person: "all", type: "all" });
  const [costSyncStatus, setCostSyncStatus] = useState({ state: "idle", message: "" });
  const [isCostHydratedFromServer, setIsCostHydratedFromServer] = useState(false);
  const [intakeContext, setIntakeContext] = useState({ people: [], open_trip: null, suggested_start_km: null });
  const [quickIntakePerson, setQuickIntakePerson] = useState("");
  const [quickIntakeAction, setQuickIntakeAction] = useState("km");
  const [quickIntakeKmMode, setQuickIntakeKmMode] = useState("end");
  const [quickIntakeStage, setQuickIntakeStage] = useState("person");
  const [quickIntakeForm, setQuickIntakeForm] = useState({
    start_km: "",
    end_km: "",
    liters: "",
    cost_amount: "",
    cost_currency: "CHF",
    odometer_km: "",
    partial: false,
    date: formatZurichDateISO(new Date()),
  });
  const [quickIntakeStatus, setQuickIntakeStatus] = useState({ state: "idle", message: "" });
  const [eurToChf, setEurToChf] = useState({ state: "idle", rate: null, date: "", message: "" });
  const skipNextWorkPersistRef = useRef(false);

  const apiBaseUrl = useMemo(() => normalizeApiBaseUrl(apiUrl), []);
  const receiptInput = useRef(null);
  const receipts = useReceipts(apiBaseUrl, activeView === "costs" && !isLogging);
  const vanWorkspace = useVanWorkspace(apiBaseUrl, !isLogging);
  const latestEndKm = useMemo(
    () => (trips.length === 0 ? null : Math.max(...trips.map((trip) => trip.end_km))),
    [trips],
  );
  const quickIntakePeople = namePresets;
  const kmModeOptions = useMemo(() => buildKmModeOptions(Boolean(openTrip)), [openTrip]);
  const usesEurForDiesel = gasForm.cost_currency === "EUR" || quickIntakeForm.cost_currency === "EUR";

  const loadEurToChfRate = async () => {
    setEurToChf((current) => ({ ...current, state: "loading", message: "Loading current exchange rate..." }));
    try {
      const result = await fetchEurToChfRate();
      setEurToChf({ state: "success", ...result, message: "" });
    } catch (_error) {
      setEurToChf({ state: "error", rate: null, date: "", message: "Exchange rate unavailable. Try again or use CHF." });
    }
  };

  useEffect(() => {
    if (usesEurForDiesel && eurToChf.state === "idle") {
      loadEurToChfRate();
    }
  }, [usesEurForDiesel, eurToChf.state]);

  const tableTrips = useMemo(
    () =>
      [...trips].sort((a, b) => {
        if (b.end_km === a.end_km) {
          return new Date(b.timestamp) - new Date(a.timestamp);
        }
        return b.end_km - a.end_km;
      }),
    [trips],
  );

  const kmPersonTotals = useMemo(() => buildKmPersonTotals(trips, corePeople), [trips]);
  const rentalTotals = useMemo(() => rentalSummary(trips, corePeople), [trips]);
  const dieselPersonTotals = useMemo(() => buildDieselPersonTotals(gasEntries, corePeople), [gasEntries]);

  const tableRows = useMemo(() => {
    const ascending = [...trips].sort((a, b) => {
      if (a.start_km === b.start_km) {
        return new Date(a.timestamp) - new Date(b.timestamp);
      }
      return a.start_km - b.start_km;
    });

    const rows = [];
    ascending.forEach((trip, index) => {
      rows.push({ type: "trip", trip });
      const next = ascending[index + 1];
      if (next && next.start_km > trip.end_km) {
        rows.push({
          type: "gap",
          id: `${trip.id}-${next.id}`,
          start_km: trip.end_km,
          end_km: next.start_km,
        });
      }
    });

    return rows.reverse();
  }, [trips]);

  const sortedGasEntries = useMemo(
    () => [...gasEntries].sort((a, b) => compareFuelEntriesByTime(b, a)),
    [gasEntries],
  );

  const editingGasEntry = useMemo(
    () => gasEntries.find((entry) => entry.id === gasEditId) || null,
    [gasEntries, gasEditId],
  );
  const cannotConvertRecordedFillToMissed = Boolean(editingGasEntry && !editingGasEntry.missed);
  const gasFillType = gasForm.missed ? "missed" : gasForm.partial ? "partial" : "full";

  const conflictMap = useMemo(() => {
    const map = new Map();
    const ascendingTrips = [...trips].sort((a, b) => {
      if (a.start_km === b.start_km) {
        return a.end_km - b.end_km;
      }
      return a.start_km - b.start_km;
    });

    ascendingTrips.forEach((trip, index) => {
      const conflicts = [];
      if (trip.end_km <= trip.start_km) {
        conflicts.push("End must be above start.");
      }

      const previous = ascendingTrips[index - 1];
      if (previous) {
        if (trip.start_km > previous.end_km) {
          conflicts.push(`Gap: ${previous.end_km.toFixed(1)} → ${trip.start_km.toFixed(1)} km missing.`);
        } else if (trip.start_km < previous.end_km) {
          conflicts.push(`Overlap with previous range ending ${previous.end_km.toFixed(1)}.`);
        }
      }
      map.set(trip.id, conflicts);
    });

    return map;
  }, [trips]);

  const fuelEfficiencyIntervals = useMemo(() => {
    return buildFuelEfficiencyIntervals(gasEntries, trips);
  }, [trips, gasEntries]);

  const fuelIntervalsByEntryId = useMemo(
    () => new Map(fuelEfficiencyIntervals.map((interval) => [interval.id, interval])),
    [fuelEfficiencyIntervals],
  );

  const suspiciousFuelIntervals = useMemo(
    () => fuelEfficiencyIntervals.filter((interval) => interval.suspicious),
    [fuelEfficiencyIntervals],
  );

  const fuelEntriesWithoutOdometer = useMemo(
    () => gasEntries.filter((entry) => !entry.missed && !entry.estimated && entry.odometer_km === null),
    [gasEntries],
  );

  const trustedFuelEfficiencyIntervals = useMemo(
    () => fuelEfficiencyIntervals.filter((interval) => !interval.suspicious),
    [fuelEfficiencyIntervals],
  );

  const estimateAssumptions = useMemo(
    () => suggestFuelAssumptions(gasEntries, trustedFuelEfficiencyIntervals),
    [gasEntries, trustedFuelEfficiencyIntervals],
  );
  const loggedPeriodKm = useMemo(
    () => loggedKmInPeriod(trips, estimateForm.period_start, estimateForm.period_end),
    [trips, estimateForm.period_start, estimateForm.period_end],
  );
  const estimateDistanceKm = estimateForm.distance_km === "" ? loggedPeriodKm : Number(estimateForm.distance_km);
  const estimatePreview = calculateFuelEstimate({
    km: estimateDistanceKm,
    litersPer100Km: estimateForm.liters_per_100km || estimateAssumptions.litersPer100Km,
    priceCHFPerLiter: estimateForm.price_chf_per_liter || estimateAssumptions.priceCHFPerLiter,
    paidCHF: estimateForm.paid_chf,
  });

  const missedFuelImpacts = useMemo(() => {
    return gasEntries
      .map((entry) => {
        if (!entry.missed) {
          return null;
        }
        const { previous, next } = findNeighboringKnownFills(entry, gasEntries);

        return {
          id: entry.id,
          timestamp: entry.timestamp,
          user_name: entry.user_name,
          odometer_km: entry.odometer_km,
          note: entry.note,
          skipped_from_odometer_km: previous?.odometer_km ?? null,
          resumes_to_odometer_km: next?.odometer_km ?? null,
        };
      })
      .filter(Boolean);
  }, [gasEntries]);

  const insightSummaryCards = useMemo(() => {
    const latestInterval = trustedFuelEfficiencyIntervals.at(-1) || null;
    const days30Ago = Date.now() - 30 * 24 * 60 * 60 * 1000;
    const last30Intervals = trustedFuelEfficiencyIntervals.filter(
      (item) => new Date(item.timestamp).getTime() >= days30Ago,
    );

    const avg = (items, key) => {
      if (items.length === 0) {
        return null;
      }
      return items.reduce((sum, item) => sum + item[key], 0) / items.length;
    };

    return [
      {
        label: "Latest efficiency",
        value: latestInterval ? `${latestInterval.km_per_liter.toFixed(2)} km/l` : "—",
        hint: latestInterval
          ? `${latestInterval.interval_distance_km.toFixed(1)} km interval`
          : "Need at least 2 fuel events",
      },
      {
        label: "30-day avg km/l",
        value: last30Intervals.length ? `${avg(last30Intervals, "km_per_liter")?.toFixed(2)} km/l` : "—",
        hint: `${last30Intervals.length} intervals included`,
      },
      {
        label: "30-day L/100km",
        value: last30Intervals.length ? `${avg(last30Intervals, "liters_per_100km")?.toFixed(2)}` : "—",
        hint: "Lower is better",
      },
      {
        label: "30-day CHF/100km",
        value: last30Intervals.length ? `CHF ${avg(last30Intervals, "cost_per_100km")?.toFixed(2)}` : "—",
        hint: "Fuel cost intensity",
      },
      {
        label: "Forgotten fills",
        value: String(missedFuelImpacts.length),
        hint: missedFuelImpacts.length ? "Affected calculations skipped" : "None recorded",
      },
      {
        label: "Missing odometers",
        value: String(fuelEntriesWithoutOdometer.length),
        hint: fuelEntriesWithoutOdometer.length ? "Receipts saved; calculations skipped" : "All recorded",
      },
      {
        label: "Check needed",
        value: suspiciousFuelIntervals.length ? `! ${suspiciousFuelIntervals.length}` : "0",
        hint: suspiciousFuelIntervals.length ? "Excluded from summary averages" : "No unlikely intervals",
      },
    ];
  }, [
    trustedFuelEfficiencyIntervals,
    missedFuelImpacts.length,
    fuelEntriesWithoutOdometer.length,
    suspiciousFuelIntervals.length,
  ]);

  const efficiencyTrend = useMemo(() => {
    const trendPoints = [...trustedFuelEfficiencyIntervals]
      .sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp))
      .map((item) => ({
        id: item.id,
        timestamp: item.timestamp,
        efficiency: item.km_per_liter,
      }));

    const svgWidth = 700;
    const svgHeight = 220;
    const padding = 24;
    return {
      points: trendPoints,
      linePath: buildEfficiencyLinePath(trendPoints, svgWidth, svgHeight, padding),
      width: svgWidth,
      height: svgHeight,
      padding,
    };
  }, [trustedFuelEfficiencyIntervals]);

  const sortedWorkEntries = useMemo(
    () =>
      [...(workState.entries || [])].sort((a, b) => {
        if (a.month !== b.month) {
          return b.month.localeCompare(a.month);
        }
        return a.person.localeCompare(b.person) || new Date(b.updated_at || 0) - new Date(a.updated_at || 0);
      }),
    [workState.entries],
  );

  const workMonthOptions = useMemo(() => {
    const months = new Set((workState.entries || []).map((entry) => entry.month).filter(Boolean));
    months.add(formatDateISO(new Date()).slice(0, 7));
    return [...months].sort((a, b) => b.localeCompare(a));
  }, [workState.entries]);

  const filteredWorkEntries = useMemo(
    () =>
      sortedWorkEntries.filter((entry) => {
        if (workFilters.person !== "all" && entry.person !== workFilters.person) {
          return false;
        }
        if (workFilters.month !== "all" && entry.month !== workFilters.month) {
          return false;
        }
        return true;
      }),
    [sortedWorkEntries, workFilters],
  );

  const workSummary = useMemo(() => {
    const totalDays = (workState.entries || []).reduce((sum, entry) => sum + Number(entry.days || 0), 0);
    const byPerson = Object.fromEntries(workPeople.map((person) => [person, 0]));
    (workState.entries || []).forEach((entry) => {
      if (byPerson[entry.person] === undefined) {
        byPerson[entry.person] = 0;
      }
      byPerson[entry.person] += Number(entry.days || 0);
    });
    return { totalDays, byPerson };
  }, [workState.entries]);

  const sortedCostEntries = useMemo(
    () =>
      [...(costState.entries || [])].sort((a, b) => {
        if (a.date !== b.date) {
          return b.date.localeCompare(a.date);
        }
        return new Date(b.updated_at || b.created_at || 0) - new Date(a.updated_at || a.created_at || 0);
      }),
    [costState.entries],
  );

  const costYearOptions = useMemo(() => {
    const years = new Set();
    (costState.entries || []).forEach((entry) => {
      const year = String(entry?.date || "").slice(0, 4);
      if (/^\d{4}$/.test(year)) {
        years.add(year);
      }
    });
    return [...years].sort((a, b) => b.localeCompare(a));
  }, [costState.entries]);

  const filteredCostEntries = useMemo(
    () =>
      sortedCostEntries.filter((entry) => {
        const isHistorical = Boolean(entry.historical_only || entry.historical);
        if (costFilters.scope === "current" && isHistorical) {
          return false;
        }
        if (costFilters.scope === "historical" && !isHistorical) {
          return false;
        }
        if (costFilters.type !== "all" && entry.type !== costFilters.type) {
          return false;
        }
        if (costFilters.category !== "all" && entry.category !== costFilters.category) {
          return false;
        }
        if (costFilters.year !== "all" && String(entry.date || "").slice(0, 4) !== costFilters.year) {
          return false;
        }
        if (costFilters.person !== "all") {
          if (entry.type === "transfer") {
            return entry.from_person === costFilters.person || entry.to_person === costFilters.person;
          }
          const participants = Array.isArray(entry.participants) ? entry.participants : [];
          return entry.paid_by === costFilters.person || participants.includes(costFilters.person);
        }
        return true;
      }),
    [sortedCostEntries, costFilters],
  );

  const categoryTotals = useMemo(() => {
    const totals = {};
    filteredCostEntries.forEach((entry) => {
      if (entry.type === "transfer") {
        return;
      }
      const category = entry.category || "general";
      totals[category] = (totals[category] || 0) + Number(entry.amount_chf || 0);
    });
    return Object.entries(totals)
      .sort(([, a], [, b]) => b - a)
      .map(([category, amount]) => ({ category, amount }));
  }, [filteredCostEntries]);

  const historicalYearTotals = useMemo(() => {
    const totals = {};
    (costState.entries || []).forEach((entry) => {
      if (!entry.historical_only) {
        return;
      }
      const year = String(entry.date || "").slice(0, 4) || "unknown";
      totals[year] = (totals[year] || 0) + Number(entry.amount_chf || 0);
    });
    return Object.entries(totals)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([year, amount]) => ({ year, amount }));
  }, [costState.entries]);

  const costSummary = useMemo(() => {
    const balances = Object.fromEntries(workPeople.map((person) => [person, 0]));
    let totalExpense = 0;
    let totalIncome = 0;
    let historicalTotal = 0;
    let historicalCount = 0;
    let settlementCount = 0;

    (costState.entries || []).forEach((entry) => {
      const isHistorical = Boolean(entry.historical_only || entry.historical);
      if (isHistorical) {
        historicalCount += 1;
        historicalTotal += Number(entry.amount_chf || 0);
        return;
      }
      const amount = Number(entry.amount_chf || 0);
      if (!Number.isFinite(amount) || amount <= 0) {
        return;
      }
      if (entry.type === "expense") {
        totalExpense += amount;
        const participants = Array.isArray(entry.participants) && entry.participants.length ? entry.participants : [entry.paid_by];
        const share = amount / participants.length;
        participants.forEach((participant) => {
          if (balances[participant] !== undefined) {
            balances[participant] -= share;
          }
        });
        if (balances[entry.paid_by] !== undefined) {
          balances[entry.paid_by] += amount;
        }
      } else if (entry.type === "income") {
        totalIncome += amount;
        const participants = Array.isArray(entry.participants) && entry.participants.length ? entry.participants : [entry.paid_by];
        const share = amount / participants.length;
        participants.forEach((participant) => {
          if (balances[participant] !== undefined) {
            balances[participant] += share;
          }
        });
        if (balances[entry.paid_by] !== undefined) {
          balances[entry.paid_by] -= amount;
        }
      } else if (entry.type === "transfer") {
        settlementCount += 1;
        if (balances[entry.from_person] !== undefined) {
          balances[entry.from_person] += amount;
        }
        if (balances[entry.to_person] !== undefined) {
          balances[entry.to_person] -= amount;
        }
      }
    });

    return {
      totalExpense,
      totalIncome,
      netProjectCost: totalExpense - totalIncome,
      historicalTotal,
      historicalCount,
      settlementCount,
      balances,
    };
  }, [costState.entries]);

  const loadTrips = async () => {
    if (!apiBaseUrl) {
      setTableState({
        state: "error",
        message: "Missing VITE_API_URL configuration. Set it to your API Gateway URL and rebuild.",
      });
      return;
    }

    setTableState({ state: "loading", message: "Loading entries..." });

    try {
      const response = await fetch(`${apiBaseUrl}/trips`);
      const payload = await response.json();

      if (!response.ok) {
        setTableState({ state: "error", message: payload.error || "Could not load trip history." });
        return;
      }

      setTrips(Array.isArray(payload.items) ? payload.items : []);
      setTableState({ state: "success", message: "" });
    } catch (_error) {
      setTableState({ state: "error", message: "Network error while loading history." });
    }
  };

  const loadOpenTrip = async () => {
    if (!apiBaseUrl) {
      return;
    }
    try {
      const response = await fetch(`${apiBaseUrl}/trip/open`);
      const payload = await response.json();
      if (!response.ok) {
        return;
      }
      setOpenTrip(payload.item || null);
    } catch (_error) {
      setOpenTrip(null);
    }
  };

  const loadFuelEntries = async () => {
    if (!apiBaseUrl) {
      return;
    }
    try {
      setGasTableState({ state: "loading", message: "Loading fuel entries..." });
      const response = await fetch(`${apiBaseUrl}/fuel`);
      const payload = await response.json();
      if (!response.ok) {
        setGasTableState({ state: "error", message: payload.error || "Could not load fuel entries." });
        return;
      }
      setGasEntries(Array.isArray(payload.items) ? payload.items.map(normalizeFuelEntry).filter(Boolean) : []);
      setGasTableState({ state: "success", message: "" });
    } catch (_error) {
      setGasTableState({ state: "error", message: "Network error while loading fuel history." });
    }
  };

  const loadIntakeContext = async () => {
    if (!apiBaseUrl) {
      return;
    }
    try {
      const response = await fetch(`${apiBaseUrl}/intake/context`);
      const payload = await response.json();
      if (!response.ok) {
        return;
      }
      setIntakeContext({
        people: Array.isArray(payload.people) ? payload.people : [],
        open_trip: payload.open_trip || null,
        suggested_start_km: Number.isFinite(Number(payload.suggested_start_km)) ? Number(payload.suggested_start_km) : null,
      });
    } catch (_error) {
      // keep best-effort intake context silent
    }
  };

  useEffect(() => {
    loadTrips();
    loadOpenTrip();
    loadFuelEntries();
    loadIntakeContext();
  }, []);


  useEffect(() => {
    if (editId) {
      return;
    }
    if (openTrip) {
      setForm((prev) => ({
        ...prev,
        user_name: prev.user_name || openTrip.user_name || "",
        start_km: String(openTrip.start_km.toFixed(1)),
      }));
      return;
    }
    if (latestEndKm !== null) {
      setForm((prev) => ({ ...prev, start_km: prev.start_km || String(latestEndKm.toFixed(1)) }));
    }
  }, [latestEndKm, editId, openTrip]);

  useEffect(() => {
    if (openTrip) {
      setQuickIntakeKmMode("end");
      setQuickIntakeForm((prev) => ({ ...prev, start_km: String(openTrip.start_km.toFixed(1)) }));
    } else if (latestEndKm !== null) {
      setQuickIntakeForm((prev) => ({ ...prev, start_km: prev.start_km || String(latestEndKm.toFixed(1)) }));
    }
  }, [openTrip, latestEndKm]);

  useEffect(() => {
    saveFuelEntries(gasEntries);
  }, [gasEntries]);

  useEffect(() => {
    saveWorkState(workState);
  }, [workState]);

  useEffect(() => {
    saveCostState(costState);
  }, [costState]);

  useEffect(() => {
    const loadWorkFromApi = async () => {
      if (!apiBaseUrl) {
        setIsWorkLoaded(true);
        return;
      }

      try {
        setWorkSyncStatus({ state: "loading", message: "Loading work workspace..." });
        const response = await fetch(`${apiBaseUrl}/work`);
        const payload = await response.json();
        if (!response.ok) {
          setWorkSyncStatus({ state: "error", message: payload.error || "Could not load work workspace." });
          setIsWorkLoaded(true);
          return;
        }
        const migrated = parseWorkStateFromPayload(payload);
        skipNextWorkPersistRef.current = true;
        setWorkState(migrated);
        saveWorkState(migrated);
        setWorkSyncStatus({ state: "success", message: "Work workspace synced." });
      } catch (_error) {
        setWorkSyncStatus({ state: "error", message: "Network error while loading work workspace." });
      } finally {
        setIsWorkLoaded(true);
      }
    };

    if (!isLogging) loadWorkFromApi();
  }, [apiBaseUrl, isLogging]);

  const persistWorkStateToApi = async (nextState, { skipNextLocalPersist = false } = {}) => {
    const response = await fetch(`${apiBaseUrl}/work`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(nextState),
    });
    const payload = await response.json();
    if (!response.ok) {
      return { ok: false, message: messageFromApiPayload(payload, "Could not save work workspace.") };
    }
    if (skipNextLocalPersist) {
      skipNextWorkPersistRef.current = true;
    }
    return { ok: true, payload };
  };

  useEffect(() => {
    const persistWorkToApi = async () => {
      if (isLogging || !apiBaseUrl || !isWorkLoaded) {
        return;
      }
      if (skipNextWorkPersistRef.current) {
        skipNextWorkPersistRef.current = false;
        return;
      }

      try {
        const result = await persistWorkStateToApi(workState);
        if (!result.ok) {
          setWorkSyncStatus({ state: "error", message: result.message });
          return;
        }
        setWorkSyncStatus({ state: "success", message: "Work workspace saved." });
      } catch (_error) {
        setWorkSyncStatus({ state: "error", message: "Network error while saving work workspace." });
      }
    };
    persistWorkToApi();
  }, [apiBaseUrl, isWorkLoaded, workState, isLogging]);

  useEffect(() => {
    const loadCostsFromApi = async () => {
      if (!apiBaseUrl) {
        setIsCostHydratedFromServer(true);
        return;
      }

      try {
        setCostSyncStatus({ state: "loading", message: "Loading cost workspace..." });
        const response = await fetch(`${apiBaseUrl}/costs`);
        const payload = await response.json();
        if (!response.ok) {
          setCostSyncStatus({ state: "error", message: payload.error || "Could not load cost workspace." });
          return;
        }
        const nextState = {
          entries: Array.isArray(payload.entries)
            ? payload.entries.map((entry) =>
                normalizeCostEntryForAccounting({
                  ...entry,
                  category: entry?.category || inferCostCategory(entry?.description, entry?.type),
                }),
              )
            : [],
        };
        setCostState(nextState);
        saveCostState(nextState);
        setCostSyncStatus({ state: "success", message: "Cost workspace synced." });
        setIsCostHydratedFromServer(true);
      } catch (_error) {
        setCostSyncStatus({ state: "error", message: "Network error while loading cost workspace." });
        setIsCostHydratedFromServer(false);
      }
    };

    if (!isLogging) loadCostsFromApi();
  }, [apiBaseUrl, isLogging]);

  const handleChange = (event) => {
    const { name, value } = event.target;
    setForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleGasChange = (event) => {
    const { name, value } = event.target;
    setGasForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleGasFillTypeChange = (event) => {
    const fillType = event.target.value;
    setGasForm((prev) => ({
      ...prev,
      missed: fillType === "missed",
      partial: fillType === "partial",
    }));
    setGasStatus({ state: "idle", message: "" });
  };

  const handleWorkEntryFormChange = (event) => {
    const { name, value } = event.target;
    setWorkEntryForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleWorkFilterChange = (event) => {
    const { name, value } = event.target;
    setWorkFilters((prev) => ({ ...prev, [name]: value }));
  };

  const handleCostFormChange = (event) => {
    const { name, value, type, checked } = event.target;
    if (name === "historical_only") {
      setCostForm((prev) => ({ ...prev, historical_only: checked }));
      return;
    }
    if (name === "participants") {
      setCostForm((prev) => {
        const participants = new Set(prev.participants || []);
        if (checked) {
          participants.add(value);
        } else {
          participants.delete(value);
        }
        return { ...prev, participants: [...participants] };
      });
      return;
    }
    setCostForm((prev) => {
      const next = { ...prev, [name]: type === "number" ? value : value };
      if (name === "type" && value === "transfer") {
        return {
          ...next,
          category: "settlement",
          bucket: "settlement",
          funding_account: "personal",
          allocation_basis: "none",
          to_person: next.to_person || "shared_pot",
        };
      }
      if (name === "type" || name === "category") {
        const inferredBucket = inferAccountingBucket({
          ...next,
          category: next.category || inferCostCategory(next.description, next.type),
        });
        return {
          ...next,
          bucket: inferredBucket,
          allocation_basis: inferredBucket === "usage" ? "km_night_usage" : inferredBucket === "income" ? "none" : "equal",
        };
      }
      return next;
    });
  };

  const handleCostFilterChange = (event) => {
    const { name, value } = event.target;
    setCostFilters((prev) => ({ ...prev, [name]: value }));
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setStatus({ state: "loading", message: "Logging trip..." });

    try {
      if (!apiBaseUrl) {
        setStatus({
          state: "error",
          message: "Missing VITE_API_URL configuration. Set it to your API Gateway URL and rebuild.",
        });
        return;
      }

      const isEditing = Boolean(editId);
      const targetUrl = isEditing ? `${apiBaseUrl}/trip/${editId}` : `${apiBaseUrl}/trip`;

      const startKm = parseOptionalNumberInput(form.start_km);
      const endKm = parseOptionalNumberInput(form.end_km);
      if (isRental(form) && String(form.rental_amount_chf || "").trim() !== "" && endKm === null) {
        setStatus({ state: "error", message: "Add an end odometer to save the rental payment." });
        return;
      }
      const response = await fetch(targetUrl, {
        method: isEditing ? "PUT" : "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          ...(isRental(form) && String(form.rental_amount_chf || "").trim() !== "" && endKm !== null ? { rental_amount_chf: parseOptionalNumberInput(form.rental_amount_chf), rental_received_by: form.rental_received_by } : {}),
          ...(isRental(form) ? { rental_note: form.rental_note || "" } : {}),
          user_name: form.user_name.trim(),
          date: form.date,
          ...(startKm !== null ? { start_km: startKm } : {}),
          ...(endKm !== null ? { end_km: endKm } : {}),
        }),
      });

      const payload = await response.json();

      if (!response.ok) {
        setStatus({ state: "error", message: messageFromApiPayload(payload, "Something went wrong.") });
        return;
      }

      const isOpenTrip = payload.is_open || payload.event_type === "trip_manual_open";
      const message = isOpenTrip
        ? "Trip start saved. Add an end odometer later to close it."
        : isRental(form)
          ? String(form.rental_amount_chf || "").trim() !== ""
            ? `Rental saved · CHF ${Number(form.rental_amount_chf).toFixed(2)} received`
            : "Rental saved · payment open"
          : `Saved. Distance: ${payload.delta_km.toFixed(1)} km · Cost: CHF ${payload.trip_cost_chf.toFixed(2)}`;
      setStatus({ state: "success", message });
      setEditId("");
      setForm((prev) => ({ ...initialForm, user_name: prev.user_name, date: formatZurichDateISO(new Date()) }));
      await loadTrips();
      await loadOpenTrip();
    } catch (_error) {
      setStatus({ state: "error", message: "Network error. Please try again." });
    }
  };

  const handleGasSubmit = async (event) => {
    event.preventDefault();
    const isEditingGas = Boolean(gasEditId);
    const enteredCost = Number(gasForm.cost_amount);
    const convertedCostCHF = gasForm.missed ? 0 : convertToChf(enteredCost, gasForm.cost_currency, eurToChf.rate);
    const odometerInput = gasForm.odometer_km.trim();
    const odometerKM = odometerInput === "" ? null : Number(odometerInput);
    const entry = {
      user_name: gasForm.user_name.trim(),
      liters: gasForm.missed ? 0 : Number(gasForm.liters),
      cost_chf: convertedCostCHF,
      odometer_km: odometerKM,
      missed: Boolean(gasForm.missed),
      partial: Boolean(gasForm.partial),
      date: gasForm.date,
      note: gasForm.note.trim(),
    };

    if (!entry.user_name) {
      setGasStatus({ state: "error", message: "Enter a name." });
      return;
    }
    if (entry.missed && entry.odometer_km !== null && (!Number.isFinite(entry.odometer_km) || entry.odometer_km <= 0)) {
      setGasStatus({ state: "error", message: "Leave the odometer blank, or enter a value greater than 0." });
      return;
    }
    if (!entry.missed && entry.odometer_km !== null && (!Number.isFinite(entry.odometer_km) || entry.odometer_km <= 0)) {
      setGasStatus({ state: "error", message: "Leave the odometer blank, or enter a value greater than 0." });
      return;
    }
    if (!entry.missed && (entry.liters <= 0 || enteredCost <= 0)) {
      setGasStatus({ state: "error", message: "Enter valid liters and cost values." });
      return;
    }
    if (!entry.missed && entry.cost_chf === null) {
      setGasStatus({ state: "error", message: "Wait for the EUR to CHF exchange rate, or choose CHF." });
      return;
    }
    if (!apiBaseUrl) {
      setGasStatus({ state: "error", message: "Missing API URL configuration." });
      return;
    }
    setGasStatus({ state: "loading", message: isEditingGas ? "Updating fuel entry..." : "Saving fuel entry..." });
    try {
      const response = await fetch(isEditingGas ? `${apiBaseUrl}/fuel/${gasEditId}` : `${apiBaseUrl}/fuel`, {
        method: isEditingGas ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          user_name: entry.user_name,
          liters: entry.liters,
          fuel_cost_chf: entry.cost_chf,
          odometer_km: entry.odometer_km,
          missed: entry.missed,
          partial: entry.partial,
          date: entry.date,
          note: entry.note,
        }),
      });
      const payload = await response.json();
      if (!response.ok) {
        setGasStatus({ state: "error", message: payload.error || "Could not save fuel entry." });
        return;
      }
      setGasStatus({
        state: "success",
        message: entry.missed
          ? isEditingGas
            ? "Missed fill marker updated."
            : "Missed fill marked. The affected efficiency interval will be skipped."
          : entry.partial
            ? isEditingGas
              ? "Partial fill updated. Liters and cost are preserved."
              : "Partial fill saved. It will be carried into the next full-fill interval."
          : isEditingGas
            ? "Fuel entry updated."
            : "Fuel entry added.",
      });
      setGasEditId("");
      setGasForm((prev) => ({ ...initialGasForm, user_name: prev.user_name, date: formatZurichDateISO(new Date()) }));
      await loadFuelEntries();
      await loadIntakeContext();
    } catch (_error) {
      setGasStatus({ state: "error", message: `Network error while ${isEditingGas ? "updating" : "saving"} fuel entry.` });
    }
  };

  const handleEstimateSubmit = async (event) => {
    event.preventDefault();
    const person = estimateForm.user_name.trim();
    const price = Number(estimateForm.price_chf_per_liter || estimateAssumptions.priceCHFPerLiter);
    const consumption = Number(estimateForm.liters_per_100km || estimateAssumptions.litersPer100Km);
    if (!person || !estimateForm.period_start || !estimateForm.period_end || estimateForm.period_end < estimateForm.period_start) {
      setEstimateStatus({ state: "error", message: "Choose a person and a valid date range." });
      return;
    }
    if (!estimatePreview || !(estimatePreview.savedCHF > 0)) {
      setEstimateStatus({ state: "error", message: "Enter the CHF spent, and check the km, price and consumption." });
      return;
    }
    if (!apiBaseUrl) {
      setEstimateStatus({ state: "error", message: "Missing API URL configuration." });
      return;
    }
    setEstimateStatus({ state: "loading", message: "Saving period estimate..." });
    try {
      const response = await fetch(estimateEditId ? `${apiBaseUrl}/fuel/${estimateEditId}` : `${apiBaseUrl}/fuel`, {
        method: estimateEditId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          user_name: person,
          date: estimateForm.period_end,
          period_start: estimateForm.period_start,
          period_end: estimateForm.period_end,
          distance_km: estimateDistanceKm,
          price_chf_per_liter: price,
          liters_per_100km: consumption,
          fuel_cost_chf: estimatePreview.savedCHF,
          liters: estimatePreview.estimatedLiters,
          estimated: true,
          note: estimateForm.note.trim(),
        }),
      });
      const payload = await response.json();
      if (!response.ok) {
        setEstimateStatus({ state: "error", message: messageFromApiPayload(payload, "Could not save estimate.") });
        return;
      }
      setEstimateEditId("");
      setEstimateForm((current) => ({ ...initialEstimateForm(), user_name: current.user_name }));
      setEstimateStatus({ state: "success", message: "Diesel spending saved. Litres remain marked as estimated." });
      await loadFuelEntries();
    } catch (_error) {
      setEstimateStatus({ state: "error", message: "Network error while saving estimate." });
    }
  };

  const handleEditEstimate = (entry) => {
    setShowDieselEstimate(true);
    setEstimateEditId(entry.id);
    setGasEditId("");
    setEstimateForm({
      user_name: entry.user_name,
      period_start: entry.period_start || formatZurichDateISO(entry.timestamp),
      period_end: entry.period_end || formatZurichDateISO(entry.timestamp),
      distance_km: String(entry.distance_km || ""),
      price_chf_per_liter: String(entry.price_chf_per_liter || ""),
      liters_per_100km: String(entry.liters_per_100km || ""),
      paid_chf: String(entry.cost_chf),
      note: entry.note || "",
    });
    setEstimateStatus({ state: "idle", message: "" });
    window.setTimeout(() => document.getElementById("missed-diesel-fills")?.scrollIntoView({ behavior: "smooth" }), 0);
  };

  const handleEdit = (trip) => {
    setActiveView("km");
    setEditId(trip.id);
    setForm({
      rental_note: trip.rental_note || "",
      rental_amount_chf: trip.rental_amount_chf == null ? "" : String(trip.rental_amount_chf),
      rental_received_by: trip.rental_received_by || "",
      user_name: trip.user_name,
      start_km: String(trip.start_km.toFixed(1)),
      end_km: String(trip.end_km.toFixed(1)),
      date: formatZurichDateISO(trip.timestamp),
    });
    setStatus({ state: "idle", message: "" });
  };

  const handleFillGap = (gap) => {
    setActiveView("km");
    setEditId("");
    setForm({
      ...initialForm,
      user_name: "",
      start_km: String(gap.start_km.toFixed(1)),
      end_km: String(gap.end_km.toFixed(1)),
      date: formatZurichDateISO(new Date()),
    });
    setStatus({
      state: "success",
      message: "Gap prefilled. Add the tour name and confirm with Submit.",
    });
  };

  const handleCancelEdit = () => {
    setEditId("");
    setForm((prev) => ({ ...initialForm, user_name: prev.user_name, date: formatZurichDateISO(new Date()) }));
  };

  const handleDelete = async (trip) => {
    const shouldDelete = window.confirm(dialogText(`Delete trip from ${trip.start_km.toFixed(1)} to ${trip.end_km.toFixed(1)} km?`));
    if (!shouldDelete) {
      return;
    }

    try {
      const response = await fetch(`${apiBaseUrl}/trip/${trip.id}`, { method: "DELETE" });
      const payload = await response.json();
      if (!response.ok) {
        setStatus({ state: "error", message: messageFromApiPayload(payload, "Could not delete this trip.") });
        return;
      }
      if (editId === trip.id) {
        handleCancelEdit();
      }
      setStatus({ state: "success", message: "Trip deleted." });
      await loadTrips();
    } catch (_error) {
      setStatus({ state: "error", message: "Network error while deleting trip." });
    }
  };

  const handleEditGas = (entry) => {
    if (entry.estimated) {
      handleEditEstimate(entry);
      return;
    }
    setShowDieselEstimate(false);
    setGasEditId(entry.id);
    setGasForm({
      user_name: entry.user_name,
      liters: String(entry.liters.toFixed(2)),
      cost_amount: entry.missed ? "" : String(entry.cost_chf.toFixed(2)),
      cost_currency: "CHF",
      odometer_km: entry.odometer_km === null ? "" : String(entry.odometer_km.toFixed(1)),
      missed: Boolean(entry.missed),
      partial: Boolean(entry.partial),
      date: formatZurichDateISO(entry.timestamp),
      note: entry.note || "",
    });
    setGasStatus({ state: "idle", message: "" });
  };

  const handleCancelGasEdit = () => {
    setGasEditId("");
    setGasForm((prev) => ({ ...initialGasForm, user_name: prev.user_name, date: formatZurichDateISO(new Date()) }));
    setGasStatus({ state: "idle", message: "" });
  };

  const handleAddWorkEntry = async (event) => {
    event.preventDefault();
    const days = Number(workEntryForm.days);
    if (!workEntryForm.person || !workEntryForm.month || !Number.isFinite(days) || days < 0) {
      setWorkSyncStatus({ state: "error", message: "Choose a person, month, and a valid day amount." });
      return;
    }
    if (days * 2 !== Math.round(days * 2)) {
      setWorkSyncStatus({ state: "error", message: "Days must be entered in half-day steps, like 0.5, 1, or 1.5." });
      return;
    }
    if (!workEntryForm.work_notes.trim()) {
      setWorkSyncStatus({ state: "error", message: "Add a short note about what was worked on." });
      return;
    }

    const now = new Date().toISOString();
    const entry = normalizeWorkEntry({
      id: crypto.randomUUID(),
      person: workEntryForm.person,
      month: workEntryForm.month,
      days,
      work_notes: workEntryForm.work_notes.trim(),
      created_at: now,
      updated_at: now,
    });
    const nextState = { entries: [entry, ...(workState.entries || [])] };
    if (apiBaseUrl && !isWorkLoaded) {
      setWorkSyncStatus({ state: "error", message: "Work workspace is still loading. Try again in a moment." });
      return;
    }
    if (apiBaseUrl) {
      setWorkSyncStatus({ state: "loading", message: "Saving work entry..." });
      try {
        const result = await persistWorkStateToApi(nextState, { skipNextLocalPersist: true });
        if (!result.ok) {
          setWorkSyncStatus({ state: "error", message: result.message });
          return;
        }
      } catch (_error) {
        setWorkSyncStatus({ state: "error", message: "Network error while saving work entry." });
        return;
      }
    }
    setWorkState(nextState);
    setWorkEntryForm((prev) => ({ ...initialWorkEntryForm, person: prev.person, month: prev.month }));
    setWorkSyncStatus({ state: "success", message: "Work entry added." });
  };

  const handleDeleteWorkEntry = async (entryId) => {
    const nextState = { entries: (workState.entries || []).filter((entry) => entry.id !== entryId) };
    if (apiBaseUrl && !isWorkLoaded) {
      setWorkSyncStatus({ state: "error", message: "Work workspace is still loading. Try again in a moment." });
      return;
    }
    if (apiBaseUrl) {
      setWorkSyncStatus({ state: "loading", message: "Deleting work entry..." });
      try {
        const result = await persistWorkStateToApi(nextState, { skipNextLocalPersist: true });
        if (!result.ok) {
          setWorkSyncStatus({ state: "error", message: result.message });
          return;
        }
      } catch (_error) {
        setWorkSyncStatus({ state: "error", message: "Network error while deleting work entry." });
        return;
      }
    }
    setWorkState(nextState);
    setWorkSyncStatus({ state: "success", message: "Work entry deleted." });
  };

  const handleCostSubmit = async (event) => {
    event.preventDefault();
    if (costSyncStatus.state === "loading") return;
    const receipt = receiptInput.current?.files?.[0];
    if (receipt && !validReceipt(receipt)) {
      setCostSyncStatus({ state: "error", message: "Choose a PDF, JPG or PNG up to 4 MB." });
      return;
    }
    if (costForm.source_id && costState.entries.some((entry) => entry.source_type === "maintenance" && entry.source_id === costForm.source_id)) {
      setCostSyncStatus({ state: "error", message: "Für diesen Service ist bereits ein Kostenbeleg erfasst." });
      return;
    }
    const amount = Number(costForm.amount_chf);
    if (!Number.isFinite(amount) || amount <= 0) {
      setCostSyncStatus({ state: "error", message: "Amount must be greater than 0." });
      return;
    }
    if (!costForm.description.trim()) {
      setCostSyncStatus({ state: "error", message: "Description is required." });
      return;
    }
    if (costForm.type !== "transfer" && (!Array.isArray(costForm.participants) || costForm.participants.length === 0)) {
      setCostSyncStatus({ state: "error", message: "Select at least one participant." });
      return;
    }
    if (costForm.type === "transfer" && costForm.from_person === costForm.to_person) {
      setCostSyncStatus({ state: "error", message: "Choose two different sides for the transfer." });
      return;
    }

    const now = new Date().toISOString();
    const entry = normalizeCostEntryForAccounting({
      id: crypto.randomUUID(),
      date: costForm.date,
      type: costForm.type,
      amount_chf: amount,
      description: costForm.description.trim(),
      category: costForm.category.trim() || inferCostCategory(costForm.description, costForm.type),
      paid_by: costForm.type === "transfer" ? "" : costForm.paid_by,
      participants: costForm.type === "transfer" ? [] : costForm.participants,
      from_person: costForm.type === "transfer" ? costForm.from_person : "",
      to_person: costForm.type === "transfer" ? costForm.to_person : "",
      bucket: costForm.type === "transfer" ? "settlement" : costForm.bucket,
      funding_account: costForm.type === "transfer" ? "personal" : costForm.funding_account,
      allocation_basis: costForm.type === "transfer" ? "none" : costForm.allocation_basis,
      source_type: costForm.source_id && costForm.type === "expense" ? "maintenance" : "manual",
      source_id: costForm.type === "expense" ? costForm.source_id || "" : "",
      historical_only: Boolean(costForm.historical_only),
      notes: costForm.notes.trim(),
      created_at: now,
      updated_at: now,
    });

    let savedEntry = entry;
    if (apiBaseUrl && !isCostHydratedFromServer) {
      setCostSyncStatus({ state: "error", message: "Cost workspace is still loading. Try again in a moment." });
      return;
    }
    if (apiBaseUrl) {
      setCostSyncStatus({ state: "loading", message: "Saving cost entry..." });
      try {
        const response = await fetch(`${apiBaseUrl}/costs`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(entry),
        });
        const payload = await response.json();
        if (!response.ok) {
          setCostSyncStatus({ state: "error", message: messageFromApiPayload(payload, "Could not save cost entry to backend.") });
          return;
        }
        savedEntry = normalizeCostEntryForAccounting(payload);
      } catch (_error) {
        setCostSyncStatus({ state: "error", message: "Network error while saving cost entry to backend." });
        return;
      }
    }
    setCostState((prev) => ({ entries: [savedEntry, ...(prev.entries || [])] }));
    if (receiptInput.current) receiptInput.current.value = "";
    setCostForm((prev) => ({
      ...initialCostForm,
      date: formatDateISO(new Date()),
      paid_by: prev.paid_by,
      participants: prev.participants,
      bucket: prev.bucket,
      funding_account: prev.funding_account,
      allocation_basis: prev.allocation_basis,
    }));
    if (receipt) {
      try {
        await receipts.attach(savedEntry.id, receipt);
      } catch {
        setCostSyncStatus({ state: "error", message: "Expense saved. Upload failed. Attach the receipt to the saved expense below." });
        return;
      }
    }
    setCostSyncStatus({ state: "success", message: receipt ? "Expense and receipt saved." : "Cost entry saved." });
  };

  const handleDeleteCostEntry = async (id) => {
    if (apiBaseUrl && !isCostHydratedFromServer) {
      setCostSyncStatus({ state: "error", message: "Cost workspace is still loading. Try again in a moment." });
      return;
    }
    if (apiBaseUrl) {
      setCostSyncStatus({ state: "loading", message: "Deleting cost entry..." });
      try {
        const response = await fetch(`${apiBaseUrl}/costs/${encodeURIComponent(id)}`, {
          method: "DELETE",
        });
        const payload = await response.json();
        if (!response.ok) {
          setCostSyncStatus({ state: "error", message: messageFromApiPayload(payload, "Could not delete cost entry in backend.") });
          return;
        }
      } catch (_error) {
        setCostSyncStatus({ state: "error", message: "Network error while deleting cost entry in backend." });
        return;
      }
    }
    setCostState((prev) => ({ entries: (prev.entries || []).filter((entry) => entry.id !== id) }));
    setCostSyncStatus({ state: "success", message: "Cost entry deleted." });
  };

  const handleImportHistoricalDataset = async () => {
    const raw = window.prompt(dialogText("Paste lines as: description<TAB>amount (one per line)."));
    if (!raw) {
      return;
    }
    const lines = raw
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);

    const importedEntries = lines
      .map((line) => line.split("\t").map((part) => part.trim()))
      .filter((parts) => parts.length >= 2)
      .map((parts, index) => {
        const description = parts[0];
        const amount = Number(String(parts[1]).replace(/[^0-9.-]/g, ""));
        if (!description || !Number.isFinite(amount)) {
          return null;
        }
        const now = new Date().toISOString();
        return normalizeCostEntryForAccounting({
          id: crypto.randomUUID(),
          date: formatDateISO(new Date(Date.now() - index * 86400000)),
          type: amount < 0 ? "income" : "expense",
          amount_chf: Math.abs(amount),
          description,
          category: inferCostCategory(description, amount < 0 ? "income" : "expense"),
          paid_by: "Nic",
          participants: [...workPeople],
          from_person: "",
          to_person: "",
          bucket: amount < 0 ? "income" : "historical_investment",
          funding_account: "personal",
          allocation_basis: amount < 0 ? "none" : "equal",
          source_type: "raw_paste",
          historical_only: true,
          notes: "Imported from raw historical paste",
          created_at: now,
          updated_at: now,
        });
      })
      .filter(Boolean);

    if (importedEntries.length === 0) {
      setCostSyncStatus({ state: "error", message: "No valid lines found. Use: description<TAB>amount" });
      return;
    }

    let savedEntries = importedEntries;
    if (apiBaseUrl && !isCostHydratedFromServer) {
      setCostSyncStatus({ state: "error", message: "Cost workspace is still loading. Try again in a moment." });
      return;
    }
    if (apiBaseUrl) {
      setCostSyncStatus({ state: "loading", message: `Importing ${importedEntries.length} entries...` });
      savedEntries = [];
      try {
        for (const entry of importedEntries) {
          const response = await fetch(`${apiBaseUrl}/costs`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(entry),
          });
          const payload = await response.json();
          if (!response.ok) {
            if (savedEntries.length > 0) {
              setCostState((prev) => ({ entries: [...savedEntries, ...(prev.entries || [])] }));
            }
            const prefix = savedEntries.length > 0 ? `${savedEntries.length} entries were saved before the import stopped. ` : "";
            setCostSyncStatus({
              state: "error",
              message: `${prefix}${messageFromApiPayload(payload, "Could not import all entries to backend.")}`,
            });
            return;
          }
          savedEntries.push(normalizeCostEntryForAccounting(payload));
        }
      } catch (_error) {
        if (savedEntries.length > 0) {
          setCostState((prev) => ({ entries: [...savedEntries, ...(prev.entries || [])] }));
        }
        setCostSyncStatus({ state: "error", message: "Network error while importing entries to backend." });
        return;
      }
    }
    setCostState((prev) => ({ entries: [...savedEntries, ...(prev.entries || [])] }));
    setCostSyncStatus({ state: "success", message: `Imported ${savedEntries.length} historical entries with categories.` });
  };

  const resetQuickIntake = (changePerson = false) => {
    setQuickIntakeStage(changePerson ? "person" : "action");
    if (changePerson) setQuickIntakePerson("");
    setQuickIntakeStatus({ state: "idle", message: "" });
    setQuickIntakeForm({ start_km: openTrip ? String(openTrip.start_km) : latestEndKm !== null ? String(latestEndKm) : "", end_km: "", liters: "", cost_amount: "", cost_currency: "CHF", odometer_km: "", partial: false, date: formatZurichDateISO(new Date()) });
  };

  const submitQuickIntake = async (event) => {
    event.preventDefault();
    const normalizedPerson = quickIntakePerson.trim();
    if (!normalizedPerson) {
      setQuickIntakeStatus({ state: "error", message: "Please choose or enter a person first." });
      return;
    }
    if (!apiBaseUrl) {
      setQuickIntakeStatus({ state: "error", message: "Missing API URL configuration." });
      return;
    }

    if (quickIntakeStatus.state === "loading") return;
    if (quickIntakeAction === "gas") {
      const liters = Number(quickIntakeForm.liters);
      const enteredCost = Number(quickIntakeForm.cost_amount);
      const costCHF = convertToChf(enteredCost, quickIntakeForm.cost_currency, eurToChf.rate);
      const odometer = parseOptionalNumberInput(quickIntakeForm.odometer_km);
      if (!(liters > 0 && enteredCost > 0 && odometer !== null && odometer >= 0)) {
        setQuickIntakeStatus({ state: "error", message: "For diesel, enter liters, total cost, and odometer." });
        return;
      }
      if (costCHF === null) {
        setQuickIntakeStatus({ state: "error", message: "Wait for the EUR to CHF exchange rate, or choose CHF." });
        return;
      }
      setQuickIntakeStatus({ state: "loading", message: "Saving diesel entry..." });
      try {
        const response = await fetch(`${apiBaseUrl}/fuel`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            user_name: normalizedPerson,
            liters,
            fuel_cost_chf: costCHF,
            odometer_km: odometer,
            partial: quickIntakeForm.partial,
            date: quickIntakeForm.date,
          }),
        });
        const payload = await response.json();
        if (!response.ok) {
          setQuickIntakeStatus({ state: "error", message: messageFromApiPayload(payload, "Could not save diesel entry.") });
          return;
        }
      } catch (_error) {
        setQuickIntakeStatus({ state: "error", message: "Network error while saving diesel entry." });
        return;
      }
      setQuickIntakeStatus({ state: "success", message: "Diesel saved. You can add another entry or switch sections above." });
      await loadFuelEntries();
      await loadIntakeContext();
      setQuickIntakeStage("done");
      return;
    }

    const startKm = parseOptionalNumberInput(quickIntakeForm.start_km);
    const endKm = parseOptionalNumberInput(quickIntakeForm.end_km);
    const hasOpenTrip = Boolean(openTrip);
    if (["start", "both"].includes(quickIntakeKmMode) && startKm === null) {
      setQuickIntakeStatus({ state: "error", message: "Enter a start odometer to log trip start." });
      return;
    }
    if (["end", "both"].includes(quickIntakeKmMode) && endKm === null) {
      setQuickIntakeStatus({ state: "error", message: "Enter an end odometer to close trip." });
      return;
    }
    if (!hasOpenTrip && quickIntakeKmMode === "end" && startKm === null) {
      setQuickIntakeStatus({
        state: "error",
        message: "No open trip found. Enter start + end or switch to start-only mode.",
      });
      return;
    }

    setQuickIntakeStatus({ state: "loading", message: "Saving KM entry..." });
    try {
      const response = await fetch(`${apiBaseUrl}/trip`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          user_name: normalizedPerson,
          date: quickIntakeForm.date,
          ...(quickIntakeKmMode === "start" ? { start_km: startKm } : {}),
          ...(quickIntakeKmMode === "end" ? { end_km: endKm } : {}),
          ...(quickIntakeKmMode === "both" ? { start_km: startKm, end_km: endKm } : {}),
        }),
      });
      const payload = await response.json();
      if (!response.ok) {
        setQuickIntakeStatus({ state: "error", message: messageFromApiPayload(payload, "Could not save KM entry.") });
        return;
      }
      setQuickIntakeStatus({
        state: "success",
        message: payload.is_open ? "Trip start saved. Come back after driving to enter the end odometer." : "Trip saved. You can add another entry or switch sections above.",
      });
      await loadTrips();
      await loadOpenTrip();
      await loadIntakeContext();
      setQuickIntakeStage("done");
    } catch (_error) {
      setQuickIntakeStatus({ state: "error", message: "Network error while saving KM entry." });
    }
  };

  return (
    <div className="page">
      <datalist id="name-presets">
        {namePresets.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      {showQuickIntake && (
        <section className="quick-intake-shell">
          <div className="quick-intake-card">
            <p className="eyebrow">Log fuel & kilometres</p>
            <h1>Record a drive or a fill-up</h1>
            <p className="subtitle">Choose your name, then enter a drive or a fuel receipt. No account or passcode needed.</p>
            <form className="form" onSubmit={submitQuickIntake}>
              {quickIntakeStage === "person" && (
                <>
                  <p className="eyebrow">Step 1</p>
                  <h3 className="quick-intake-step-title">Who is logging?</h3>
                  <div className="quick-choice-grid">
                    {quickIntakePeople.slice(0, 8).map((name) => (
                      <button
                        key={name}
                        type="button"
                        className={`quick-choice ${quickIntakePerson === name ? "active" : ""}`}
                        onClick={() => {
                          setQuickIntakePerson(name);
                          setQuickIntakeStage("action");
                          setQuickIntakeStatus({ state: "idle", message: "" });
                        }}
                      >
                        {name}
                      </button>
                    ))}
                  </div>
                  <label className="field">
                    <span>Or type a new person</span>
                    <input
                      type="text"
                      list="name-presets"
                      value={quickIntakePerson}
                      onChange={(event) => setQuickIntakePerson(event.target.value)}
                      placeholder="Type name"
                      required
                    />
                  </label>
                  <div className="form-actions">
                    <button
                      type="button"
                      className="submit"
                      onClick={() => {
                        if (!quickIntakePerson.trim()) {
                          setQuickIntakeStatus({ state: "error", message: "Pick or type a person first." });
                          return;
                        }
                        setQuickIntakeStage("action");
                        setQuickIntakeStatus({ state: "idle", message: "" });
                      }}
                    >
                      Continue
                    </button>
                  </div>
                </>
              )}

              {quickIntakeStage === "action" && (
                <>
                  <p className="eyebrow">Step 2</p>
                  <h3 className="quick-intake-step-title">{`What should we log for ${quickIntakePerson}?`}</h3>
                  <div className="quick-choice-grid two-up">
                    <button
                      type="button"
                      className={`quick-choice ${quickIntakeAction === "km" ? "active" : ""}`}
                      onClick={() => {
                        setQuickIntakeAction("km");
                        setQuickIntakeStage("kmMode");
                      }}
                    >
                      <strong>New drive</strong>
                      <small>Enter the odometer before or after driving</small>
                    </button>
                    <button
                      type="button"
                      className={`quick-choice ${quickIntakeAction === "gas" ? "active" : ""}`}
                      onClick={() => {
                        setQuickIntakeAction("gas");
                        setQuickIntakeStage("details");
                      }}
                    >
                      <strong>Tank fill</strong>
                      <small>Use the litres, total price and odometer from your fill-up</small>
                    </button>
                  </div>
                  <div className="form-actions">
                    <button type="button" className="cancel" onClick={() => setQuickIntakeStage("person")}>
                      Back
                    </button>
                  </div>
                </>
              )}

              {quickIntakeStage === "kmMode" && (
                <>
                  <p className="eyebrow">Step 3</p>
                  <h3 className="quick-intake-step-title">When are you logging the drive?</h3>
                  <div className="quick-choice-grid">
                    {kmModeOptions.map((option) => (
                      <button
                        key={option.id}
                        type="button"
                        className={`quick-choice ${quickIntakeKmMode === option.id ? "active" : ""}`}
                        onClick={() => {
                          setQuickIntakeKmMode(option.id);
                          setQuickIntakeStage("details");
                        }}
                      >
                        <strong>{option.label}</strong>
                        <small>{option.description}</small>
                      </button>
                    ))}
                  </div>
                  <div className="form-actions">
                    <button type="button" className="cancel" onClick={() => setQuickIntakeStage("action")}>
                      Back
                    </button>
                  </div>
                </>
              )}

              {quickIntakeStage === "details" && (
                <>
                  <p className="eyebrow">Final step</p>
                  <h3 className="quick-intake-step-title">{quickIntakeAction === "km" ? "Enter the odometer reading" : "Enter your fuel receipt"}</h3>
                  <p className="subtitle">{quickIntakePerson}</p>
                  <label className="field"><span>Date</span><input type="date" value={quickIntakeForm.date} onChange={(event) => setQuickIntakeForm((prev) => ({ ...prev, date: event.target.value }))} required /></label>
                  {quickIntakeAction === "km" ? (
                    <>
                      {(quickIntakeKmMode === "start" || quickIntakeKmMode === "both") && (
                        <label className="field">
                          <span>Start KM</span>
                          <input
                            type="number"
                            inputMode="decimal"
                            min="0"
                            step="0.1"
                            value={quickIntakeForm.start_km}
                            onChange={(event) => setQuickIntakeForm((prev) => ({ ...prev, start_km: event.target.value }))}
                            required
                            placeholder={
                              intakeContext?.suggested_start_km !== null ? `Suggested: ${Number(intakeContext.suggested_start_km).toFixed(1)}` : "Enter start KM"
                            }
                          />
                        </label>
                      )}
                      {(quickIntakeKmMode === "end" || quickIntakeKmMode === "both") && (
                        <label className="field">
                          <span>End KM</span>
                          <input
                            type="number"
                            inputMode="decimal"
                            min="0"
                            step="0.1"
                            value={quickIntakeForm.end_km}
                            onChange={(event) => setQuickIntakeForm((prev) => ({ ...prev, end_km: event.target.value }))}
                            required
                            placeholder="Enter end KM"
                          />
                        </label>
                      )}
                      {openTrip && <p className="subtitle">Open drive from {openTrip.start_km.toFixed(1)} km detected.</p>}
                    </>
                  ) : (
                    <>
                      <label className="field">
                        <span>Liters</span>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={quickIntakeForm.liters}
                          onChange={(event) => setQuickIntakeForm((prev) => ({ ...prev, liters: event.target.value }))}
                          required
                        />
                      </label>
                      <div className="inline-grid diesel-cost-fields">
                        <label className="field">
                          <span>Total diesel cost</span>
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={quickIntakeForm.cost_amount}
                            onChange={(event) => setQuickIntakeForm((prev) => ({ ...prev, cost_amount: event.target.value }))}
                            required
                          />
                        </label>
                        <label className="field">
                          <span>Currency</span>
                          <select
                            value={quickIntakeForm.cost_currency}
                            onChange={(event) => setQuickIntakeForm((prev) => ({ ...prev, cost_currency: event.target.value }))}
                          >
                            <option value="CHF">CHF</option>
                            <option value="EUR">EUR</option>
                          </select>
                        </label>
                      </div>
                      <CurrencyConversionNote
                        amount={quickIntakeForm.cost_amount}
                        currency={quickIntakeForm.cost_currency}
                        exchangeRate={eurToChf}
                        onRetry={loadEurToChfRate}
                      />
                      <label className="field">
                        <span>Odometer KM</span>
                        <input
                          type="number"
                          min="0"
                          step="0.1"
                          value={quickIntakeForm.odometer_km}
                          onChange={(event) => setQuickIntakeForm((prev) => ({ ...prev, odometer_km: event.target.value }))}
                          required
                        />
                      </label>
                    </>
                  )}
                  {quickIntakeAction === "gas" && <label className="field"><span>Tank fill</span><select value={quickIntakeForm.partial ? "partial" : "full"} onChange={(event) => setQuickIntakeForm((prev) => ({ ...prev, partial: event.target.value === "partial" }))}><option value="full">Full tank</option><option value="partial">Partial fill</option></select></label>}
                  <div className="form-actions">
                    <button
                      type="button"
                      className="cancel"
                      onClick={() => setQuickIntakeStage(quickIntakeAction === "km" ? "kmMode" : "action")}
                    >
                      Back
                    </button>
                    <button type="submit" className="submit" disabled={quickIntakeStatus.state === "loading"}>
                      {quickIntakeStatus.state === "loading" ? "Saving…" : "Save entry"}
                    </button>
                  </div>
                </>
              )}
              {quickIntakeStage === "done" && <div className="form-actions"><button type="button" className="submit" onClick={() => resetQuickIntake()}>Add another entry</button><button type="button" className="cancel" onClick={() => resetQuickIntake(true)}>Change person</button></div>}
            </form>
            {quickIntakeStatus.state !== "idle" && <div className={`status ${quickIntakeStatus.state}`} role="status">{quickIntakeStatus.message}</div>}
          </div>
        </section>
      )}
      {!isLogging && <main className="layout layout-stack">
        <BackupDownloadCard apiBaseUrl={apiBaseUrl}>
          <WorkspaceNavigation activeView={activeView} onNavigate={setActiveView} />
        </BackupDownloadCard>

        {["maintenance", "serviceHistory", "maintenanceArchive"].includes(activeView) && <MaintenancePanel workspace={vanWorkspace} costEntries={costState.entries} trips={trips} fuelEntries={gasEntries} view={activeView} onNavigate={setActiveView} onRecordCost={(service) => {
          setCostForm({ ...initialCostForm, date: service.date || formatZurichDateISO(new Date()), description: service.title, category: "repairs_service", source_id: service.id, notes: service.invoice_reference || "" });
          setActiveView("costs");
        }} />}

        {activeView === "finance" && <VanFinancePanel workspace={vanWorkspace} costEntries={costState.entries} fuelEntries={gasEntries} people={workPeople} onNavigate={setActiveView} costSyncStatus={costSyncStatus} fuelSyncStatus={gasTableState} />}

        {activeView === "km" && (
          <div className="panel-grid">
            <section className="card">
              <header>
                <p className="eyebrow">Van usage</p>
                <h1>Log Trip</h1>
                <p className="subtitle">Simple logging keeps the habit strong. No photos, no logins, just trust.</p>
              </header>

              <form className="form" onSubmit={handleSubmit}>
                <label className="field">
                  <span>User name</span>
                  <input
                    type="text"
                    name="user_name"
                    list="name-presets"
                    placeholder="e.g. Alex"
                    value={form.user_name}
                    onChange={handleChange}
                    required
                  />
                </label>

                <label className="field">
                  <span>Date</span>
                  <input type="date" name="date" value={form.date} onChange={handleChange} required />
                </label>

                <label className="field">
                  <span>Start odometer (km)</span>
                  <input
                    type="number"
                    name="start_km"
                    inputMode="decimal"
                    min="0"
                    step="0.1"
                    placeholder="12345"
                    value={form.start_km}
                    onChange={handleChange}
                  />
                </label>

                <label className="field">
                  <span>End odometer (km)</span>
                  <input
                    type="number"
                    name="end_km"
                    inputMode="decimal"
                    min="0"
                    step="0.1"
                    placeholder="12399"
                    value={form.end_km}
                    onChange={handleChange}
                  />
                </label>
                {isRental(form) && <fieldset className="form">
                  <legend>Rental payment</legend>
                  <p className="field-hint">Record the actual payment for this rental. Leave it open until the amount and recipient are known. Rental km are excluded from owner charges.</p>
                  <label className="field"><span>Renter / reference (optional)</span>
                    <input name="rental_note" type="text" maxLength="1000" placeholder="e.g. Roman" value={form.rental_note || ""} onChange={handleChange} />
                  </label>
                  <label className="field"><span>Amount received (CHF)</span>
                    <input name="rental_amount_chf" type="number" min="0" step="0.01" placeholder="e.g. 15" value={form.rental_amount_chf || ""} onChange={handleChange} />
                  </label>
                  <label className="field"><span>Received by</span><select name="rental_received_by" value={form.rental_received_by || ""} onChange={handleChange} required={String(form.rental_amount_chf || "").trim() !== ""}>
                    <option value="">Choose recipient</option>
                    {corePeople.map((person) => <option key={person} value={person}>{person}</option>)}
                    <option value="shared_pot">Shared pot</option>
                  </select></label>
                  <p className="field-hint">Leave the amount empty to keep this rental open. To record CHF 15 from Roman, enter 15, choose who received it, and add Roman as the reference.</p>
                </fieldset>}
                <div className="form-actions">
                  <button className="submit" type="submit" disabled={status.state === "loading"}>
                    {status.state === "loading" ? "Saving..." : editId ? "Update entry" : "Submit"}
                  </button>
                  {editId && (
                    <button className="cancel" type="button" onClick={handleCancelEdit}>
                      Cancel edit
                    </button>
                  )}
                </div>
              </form>

              {status.state !== "idle" && <div className={`status ${status.state}`}>{status.message}</div>}

              <footer className="footer">
                <p>
                  Future additions like OCR or fuel costs will attach as new ledger events, keeping history intact.
                </p>
              </footer>
            </section>

            <section className="card table-card">
              <header>
                <p className="eyebrow">Ledger</p>
                <h2>Trip history</h2>
              </header>

              <div className="summary-grid compact-summary-grid person-ledger-totals">
                {kmPersonTotals.people.map((person) => (
                  <article className="summary-card compact-summary-card" key={person.person}>
                    <p className="summary-label">{person.person}</p>
                    <p className="summary-value">{person.km.toFixed(1)} km</p>
                    <p className="summary-hint">{`${person.trips} ${person.trips === 1 ? "trip" : "trips"}`}</p>
                  </article>
                ))}
                <article className="summary-card compact-summary-card excluded-total-card">
                  <p className="summary-label">Vermietung</p>
                  <p className="summary-value">{kmPersonTotals.excludedKm.toFixed(1)} km</p>
                  <p className="summary-hint">{`CHF ${rentalTotals.receivedCHF.toFixed(2)} received · ${rentalTotals.openCount} open`}</p>
                </article>
              </div>

              {tableState.state === "error" ? (
                <div className="status error">{tableState.message}</div>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Date/time (Zurich)</th>
                        <th>User</th>
                        <th>Start</th>
                        <th>End</th>
                        <th>Δ km</th>
                        <th>Charge / rental income (CHF)</th>
                        <th>Conflicts</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {tableRows.length === 0 ? (
                        <tr>
                          <td colSpan="8" className="empty-cell">
                            {tableState.state === "loading" ? "Loading..." : "No entries yet."}
                          </td>
                        </tr>
                      ) : (
                        tableRows.map((row) =>
                          row.type === "gap" ? (
                            <tr key={row.id}>
                              <td colSpan="8">
                                <div className="row-actions">
                                  <span>
                                    <strong>Fill usage history gap:</strong> {row.start_km.toFixed(1)} → {row.end_km.toFixed(1)} km
                                  </span>
                                  <button type="button" className="table-btn" onClick={() => handleFillGap(row)}>
                                    Add missing trip
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ) : (
                            <tr key={row.trip.id}>
                              <td>{formatSwissDateTime(row.trip.timestamp)}</td>
                              <td>{row.trip.user_name}</td>
                              <td>{row.trip.start_km.toFixed(1)}</td>
                              <td>{row.trip.end_km.toFixed(1)}</td>
                              <td>{row.trip.delta_km.toFixed(1)}</td>
                              <td>{isRental(row.trip) ? rentalIsResolved(row.trip, corePeople)
                                ? <><strong>CHF {Number(row.trip.rental_amount_chf).toFixed(2)}</strong><br /><small>{row.trip.rental_received_by === "shared_pot" ? "Shared pot" : row.trip.rental_received_by}</small></>
                                : <strong className="fuel-warning">Payment open</strong>
                                : row.trip.trip_cost_chf.toFixed(2)}{isRental(row.trip) && row.trip.rental_note && <><br /><small>{row.trip.rental_note}</small></>}</td>
                              <td>
                                {conflictMap.get(row.trip.id)?.length ? (
                                  <ul className="conflict-list">
                                    {conflictMap.get(row.trip.id).map((conflict) => (
                                      <li key={conflict}>{conflict}</li>
                                    ))}
                                  </ul>
                                ) : (
                                  <span className="conflict-ok">OK</span>
                                )}
                              </td>
                              <td>
                                <div className="row-actions">
                                  <button type="button" className="table-btn" onClick={() => handleEdit(row.trip)}>
                                    {isRental(row.trip) ? "Edit rental / payment" : "Edit"}
                                  </button>
                                  <button type="button" className="table-btn danger" onClick={() => handleDelete(row.trip)}>
                                    Delete
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ),
                        )
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        )}

        {activeView === "gas" && (
          <div className="panel-grid">
            {!showDieselEstimate && <section className="card">
              <header>
                <p className="eyebrow">Diesel ledger</p>
                <h1>{gasEditId ? "Edit diesel entry" : "Record diesel fill"}</h1>
                <p className="subtitle">Save what you know. Missing information will never create a fake efficiency result.</p>
              </header>
              <button type="button" className="diesel-fallback-button" onClick={() => { setGasEditId(""); setShowDieselEstimate(true); }}>
                Forgot a fill? Estimate from CHF <span aria-hidden="true">→</span>
              </button>
              <form className="form" onSubmit={handleGasSubmit}>
                <label className="field">
                  <span>User name</span>
                  <input
                    type="text"
                    name="user_name"
                    list="name-presets"
                    placeholder="e.g. Alex"
                    value={gasForm.user_name}
                    onChange={handleGasChange}
                    required
                  />
                </label>

                <label className="field">
                  <span>Date</span>
                  <input type="date" name="date" value={gasForm.date} onChange={handleGasChange} required />
                </label>

                <label className="field">
                  <span>Fill type</span>
                  <select value={gasFillType} onChange={handleGasFillTypeChange}>
                    <option value="full">Full tank</option>
                    <option value="partial">Partial tank</option>
                    <option value="missed" disabled={cannotConvertRecordedFillToMissed}>
                      Forgotten fill (no amount known)
                    </option>
                  </select>
                  <small className="field-hint">
                    {cannotConvertRecordedFillToMissed
                      ? "This saved receipt can be full or partial. Add a forgotten fill as a new entry."
                      : gasFillType === "partial"
                        ? "Liters and cost are kept and combined with the next full tank for efficiency."
                        : gasFillType === "missed"
                          ? "Use this only when no CHF amount is known. If you know approximate spending, use Missed diesel fills."
                          : "The normal choice when the tank was filled completely."}
                  </small>
                </label>
                {!gasForm.missed && (
                  <Fragment>
                    <label className="field">
                      <span>Liters</span>
                      <input
                        type="number"
                        name="liters"
                        inputMode="decimal"
                        min="0"
                        step="0.01"
                        placeholder="40.00"
                        value={gasForm.liters}
                        onChange={handleGasChange}
                        required
                      />
                    </label>
                    <div className="inline-grid diesel-cost-fields">
                      <label className="field">
                        <span>Total diesel cost</span>
                        <input
                          type="number"
                          name="cost_amount"
                          inputMode="decimal"
                          min="0"
                          step="0.01"
                          placeholder="80.00"
                          value={gasForm.cost_amount}
                          onChange={handleGasChange}
                          required
                        />
                      </label>
                      <label className="field">
                        <span>Currency</span>
                        <select name="cost_currency" value={gasForm.cost_currency} onChange={handleGasChange}>
                          <option value="CHF">CHF</option>
                          <option value="EUR">EUR</option>
                        </select>
                      </label>
                    </div>
                    <CurrencyConversionNote
                      amount={gasForm.cost_amount}
                      currency={gasForm.cost_currency}
                      exchangeRate={eurToChf}
                      onRetry={loadEurToChfRate}
                    />
                  </Fragment>
                )}
                <label className="field">
                  <span>Odometer (km, optional)</span>
                  <input
                    type="number"
                    name="odometer_km"
                    inputMode="decimal"
                    min="0"
                    step="0.1"
                    placeholder="Leave blank if unknown"
                    value={gasForm.odometer_km}
                    onChange={handleGasChange}
                  />
                  <small className="field-hint">
                    {gasForm.missed
                      ? "Add it if known. Otherwise the date is used to skip the affected calculation."
                      : "Optional. Without it, the receipt is still saved and the affected calculation is skipped."}
                  </small>
                </label>
                <label className="field">
                  <span>Note (optional)</span>
                  <textarea
                    name="note"
                    rows="3"
                    placeholder={gasForm.missed ? "Optional: roughly where or when it happened" : "e.g. Diesel station, receipt, or context"}
                    value={gasForm.note}
                    onChange={handleGasChange}
                  />
                </label>

                <div className="form-actions">
                  <button className="submit" type="submit">
                    {gasStatus.state === "loading"
                      ? "Saving..."
                      : gasEditId
                        ? "Update diesel entry"
                        : gasForm.missed
                          ? "Save missed fill"
                          : gasForm.partial
                            ? "Save partial fill"
                            : "Save diesel entry"}
                  </button>
                  {gasEditId && (
                    <button type="button" className="ghost" onClick={handleCancelGasEdit}>
                      Cancel edit
                    </button>
                  )}
                </div>
              </form>
              {gasStatus.state !== "idle" && <div className={`status ${gasStatus.state}`}>{gasStatus.message}</div>}
            </section>}

            {showDieselEstimate && <section className="card" id="missed-diesel-fills">
              <button type="button" className="diesel-back-button" onClick={() => { setShowDieselEstimate(false); setEstimateEditId(""); setEstimateForm(initialEstimateForm()); setEstimateStatus({ state: "idle", message: "" }); }}>
                <span aria-hidden="true">←</span> Back to regular fill
              </button>
              <header>
                <p className="eyebrow">Missing tank receipts</p>
                <h2>{estimateEditId ? "Edit period estimate" : "Estimate diesel for a period"}</h2>
                <p className="subtitle">For fills without receipts: enter the amount spent. Litres and consumption stay marked as estimates.</p>
              </header>
              <form className="form" onSubmit={handleEstimateSubmit}>
                <label className="field">
                  <span>Who paid?</span>
                  <input type="text" list="name-presets" value={estimateForm.user_name} onChange={(event) => setEstimateForm((current) => ({ ...current, user_name: event.target.value }))} required />
                </label>
                <div className="inline-grid">
                  <label className="field">
                    <span>From</span>
                    <input type="date" value={estimateForm.period_start} onChange={(event) => setEstimateForm((current) => ({ ...current, period_start: event.target.value }))} required />
                  </label>
                  <label className="field">
                    <span>To</span>
                    <input type="date" min={estimateForm.period_start} value={estimateForm.period_end} onChange={(event) => setEstimateForm((current) => ({ ...current, period_end: event.target.value }))} required />
                  </label>
                </div>
                <label className="field">
                  <span>Approximate amount spent (CHF)</span>
                  <input type="number" min="0.01" step="0.01" value={estimateForm.paid_chf} onChange={(event) => setEstimateForm((current) => ({ ...current, paid_chf: event.target.value }))} required />
                  <small className="field-hint">Use the amount he remembers, such as CHF 500. If unknown, use the km-based suggestion. Accounting records it on the period end date.</small>
                </label>
                {estimatePreview?.savedCHF && <div className="diesel-estimate-result">
                  <strong>Estimated litres and consumption</strong>
                  <p>{`CHF ${estimatePreview.savedCHF.toFixed(2)} ÷ diesel price ≈ ${estimatePreview.estimatedLiters.toFixed(2)} L. Across ${estimateDistanceKm.toFixed(1)} km, that implies ${estimatePreview.impliedLitersPer100Km.toFixed(2)} L/100 km.`}</p>
                  <small>This period entry is excluded from measured efficiency.</small>
                </div>}
                <details className="diesel-estimate-options">
                  <summary>Adjust km, price or consumption</summary>
                  <label className="field">
                    <span>Distance (km)</span>
                    <input type="number" min="0.1" step="0.1" placeholder={String(loggedPeriodKm)} value={estimateForm.distance_km} onChange={(event) => setEstimateForm((current) => ({ ...current, distance_km: event.target.value }))} />
                    <small className="field-hint">{loggedPeriodKm.toFixed(1)} km from logged drives in this period. Leave blank to use that figure, or correct it here.</small>
                  </label>
                  <div className="inline-grid">
                  <label className="field">
                    <span>Diesel price (CHF/L)</span>
                    <input type="number" min="0.01" step="0.01" placeholder={String(estimateAssumptions.priceCHFPerLiter)} value={estimateForm.price_chf_per_liter} onChange={(event) => setEstimateForm((current) => ({ ...current, price_chf_per_liter: event.target.value }))} />
                    <small className="field-hint">{estimateAssumptions.priceFromHistory ? "Suggested from recorded fills" : "Starter estimate"}</small>
                  </label>
                  <label className="field">
                    <span>Consumption (L/100 km)</span>
                    <input type="number" min="0.01" step="0.01" placeholder={String(estimateAssumptions.litersPer100Km)} value={estimateForm.liters_per_100km} onChange={(event) => setEstimateForm((current) => ({ ...current, liters_per_100km: event.target.value }))} />
                    <small className="field-hint">{estimateAssumptions.consumptionFromHistory ? "Suggested from reliable full tank intervals" : "Starter estimate"}</small>
                  </label>
                  </div>
                </details>
                <p className="field-hint">
                  {estimatePreview
                    ? `Suggestion: ${estimatePreview.suggestedLiters.toFixed(2)} L × CHF ${Number(estimateForm.price_chf_per_liter || estimateAssumptions.priceCHFPerLiter).toFixed(2)} = CHF ${estimatePreview.suggestedCHF.toFixed(2)}.`
                    : "Enter a distance greater than zero to see a suggestion."}
                </p>
                <label className="field">
                  <span>Note (optional)</span>
                  <textarea rows="2" value={estimateForm.note} onChange={(event) => setEstimateForm((current) => ({ ...current, note: event.target.value }))} placeholder="What the amount covers" />
                </label>
                <div className="form-actions">
                  <button className="submit" type="submit" disabled={estimateStatus.state === "loading"}>{estimateEditId ? "Update period estimate" : "Save diesel spending"}</button>
                  {estimatePreview && <button type="button" className="ghost" onClick={() => setEstimateForm((current) => ({ ...current, paid_chf: String(estimatePreview.suggestedCHF) }))}>Use suggested CHF</button>}
                  {estimateEditId && <button type="button" className="ghost" onClick={() => { setEstimateEditId(""); setEstimateForm(initialEstimateForm()); setEstimateStatus({ state: "idle", message: "" }); }}>Cancel edit</button>}
                </div>
              </form>
              {estimateStatus.state !== "idle" && <div className={`status ${estimateStatus.state}`}>{estimateStatus.message}</div>}
            </section>}

            <section className="card table-card">
              <header>
                <p className="eyebrow">Fuel table</p>
                <h2>Diesel history</h2>
              </header>

              <div className="summary-grid compact-summary-grid person-ledger-totals">
                {dieselPersonTotals.people.map((person) => (
                  <article className="summary-card compact-summary-card" key={person.person}>
                    <p className="summary-label">{person.person}</p>
                    <p className="summary-value">CHF {person.paidCHF.toFixed(2)}</p>
                    <p className="summary-hint">{`${person.liters.toFixed(2)} L${person.estimatedEntries ? " (includes estimates)" : ""} · ${person.fills} ${person.fills === 1 ? "entry" : "entries"}`}</p>
                  </article>
                ))}
              </div>

              {gasTableState.state === "error" ? (
                <div className="status error">{gasTableState.message}</div>
              ) : (
                <div className="table-wrap">
                  <table className="fuel-history-table">
                    <thead>
                      <tr>
                        <th>Date/time (Zurich)</th>
                        <th>User</th>
                        <th>Type</th>
                        <th>Liters</th>
                        <th>CHF</th>
                        <th>Odometer</th>
                        <th>CHF/L</th>
                        <th>Efficiency</th>
                        <th>Note</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sortedGasEntries.length === 0 ? (
                        <tr>
                          <td colSpan="10" className="empty-cell">
                            {gasTableState.state === "loading" ? "Loading..." : "No fuel entries yet."}
                          </td>
                        </tr>
                      ) : (
                        sortedGasEntries.map((entry) => {
                          const interval = fuelIntervalsByEntryId.get(entry.id);
                          const hasMissingOdometer = !entry.missed && !entry.estimated && entry.odometer_km === null;
                          const modeledEstimate = entry.estimated ? modeledFuelIntervalForEstimate(entry, gasEntries) : null;
                          return (
                            <tr key={entry.id} className={interval?.suspicious || hasMissingOdometer ? "fuel-row-warning" : ""}>
                              <td data-label="Date/time (Zurich)">{formatSwissDateTime(entry.timestamp)}</td>
                              <td data-label="User">{entry.user_name}</td>
                              <td className="fuel-type-cell" data-label="Type">{entry.estimated ? `Period estimate ${entry.period_start || ""}–${entry.period_end || ""}` : entry.missed ? "Forgotten fill" : entry.partial ? "Partial tank" : "Full tank"}</td>
                              <td data-label="Liters">{entry.missed ? "—" : entry.estimated ? `~${entry.liters.toFixed(2)}` : entry.liters.toFixed(2)}</td>
                              <td data-label="CHF">{entry.missed ? "—" : entry.cost_chf.toFixed(2)}</td>
                              <td data-label="Odometer">{entry.odometer_km === null ? "—" : entry.odometer_km.toFixed(1)}</td>
                              <td data-label="CHF/L">{entry.missed ? "—" : entry.estimated ? `~${entry.price_chf_per_liter?.toFixed(2) || (entry.cost_chf / entry.liters).toFixed(2)}` : (entry.cost_chf / entry.liters).toFixed(2)}</td>
                              <td className="fuel-efficiency-cell" data-label="Efficiency">
                                {entry.estimated ? (
                                  <span>
                                    {modeledEstimate
                                      ? `~${modeledEstimate.litersPer100Km.toFixed(2)} L/100 km incl. recorded fills · ~${(entry.liters / entry.distance_km * 100).toFixed(2)} from missed fills`
                                      : `~${(entry.liters / entry.distance_km * 100).toFixed(2)} additional L/100 km from missed fills`}
                                  </span>
                                ) : hasMissingOdometer ? (
                                  <span className="fuel-warning">! No odometer · calculation skipped</span>
                                ) : interval?.suspicious ? (
                                  <span className="fuel-warning">
                                    ! {interval.liters_per_100km.toFixed(2)} L/100 km · check forgotten/partial fill or km
                                  </span>
                                ) : interval ? (
                                  <span>
                                    {interval.liters_per_100km.toFixed(2)} L/100 km
                                    {interval.partial_fill_count > 0 ? ` · includes ${interval.partial_fill_count} partial` : ""}
                                  </span>
                                ) : (
                                  fuelEfficiencyStatus(entry)
                                )}
                              </td>
                              <td className={`note-cell ${entry.note ? "" : "fuel-note-empty"}`} data-label="Note">
                                {entry.note ? (
                                  <details className="fuel-note-details">
                                    <summary>
                                      <span className="fuel-note-preview" data-no-translate="" aria-hidden="true">{entry.note}</span>
                                      <span className="fuel-note-open-label">Show full note</span>
                                      <span className="fuel-note-close-label">Hide note</span>
                                    </summary>
                                    <div className="fuel-note-full" data-no-translate="">{entry.note}</div>
                                  </details>
                                ) : "—"}
                              </td>
                              <td data-label="Actions">
                                <div className="row-actions">
                                  <button
                                    type="button"
                                    className="table-btn"
                                    onClick={() => handleEditGas(entry)}
                                  >
                                    Edit
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        )}

        {activeView === "booking" && (
          <BookingPanel
            apiBaseUrl={apiBaseUrl}
            canViewBookingDetails={true}
            people={workPeople}
          />
        )}

        {activeView === "costs" && (
          <div className="panel-grid">
            <section className="card">
              <header>
                <p className="eyebrow">Shared finance</p>
                <h1>Costs & income ledger</h1>
                <p className="subtitle">Track expenses, income, and settlements with shared participants.</p>
              </header>

              <form className="form" onSubmit={handleCostSubmit}>
                {costForm.source_id && <div className="workspace-note"><strong>Beleg für einen Service</strong><p>Nach dem Speichern wird dieser Kostenbeleg automatisch mit dem Service verknüpft.</p><button type="button" className="table-btn" onClick={() => setCostForm((previous) => ({ ...previous, source_id: "" }))}>Verknüpfung aufheben</button></div>}
                <label className="field">
                  <span>Date</span>
                  <input type="date" name="date" value={costForm.date} onChange={handleCostFormChange} required />
                </label>
                <label className="field">
                  <span>Type</span>
                  <select name="type" value={costForm.type} onChange={handleCostFormChange}>
                    <option value="expense">Expense</option>
                    <option value="income">Income</option>
                    <option value="transfer">Settlement transfer</option>
                  </select>
                </label>
                <label className="field">
                  <span>Amount (CHF)</span>
                  <input
                    type="number"
                    name="amount_chf"
                    min="0.01"
                    step="0.01"
                    value={costForm.amount_chf}
                    onChange={handleCostFormChange}
                    required
                  />
                </label>
                <label className="field">
                  <span>Description</span>
                  <input name="description" value={costForm.description} onChange={handleCostFormChange} required />
                </label>
                <label className="field">
                  <span>Category</span>
                  <select name="category" value={costForm.category} onChange={handleCostFormChange}>
                    {costCategories.map((category) => (
                      <option key={category.id} value={category.id}>
                        {category.label}
                      </option>
                    ))}
                  </select>
                </label>
                {costForm.type !== "transfer" && (
                  <div className="inline-grid">
                    <label className="field">
                      <span>Accounting bucket</span>
                      <select name="bucket" value={costForm.bucket} onChange={handleCostFormChange}>
                        {accountingBucketOptions.map((bucket) => (
                          <option key={bucket.id} value={bucket.id}>
                            {bucket.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="field">
                      <span>Paid from</span>
                      <select name="funding_account" value={costForm.funding_account} onChange={handleCostFormChange}>
                        {fundingAccountOptions.map((account) => (
                          <option key={account.id} value={account.id}>
                            {account.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="field">
                      <span>Allocation</span>
                      <select name="allocation_basis" value={costForm.allocation_basis} onChange={handleCostFormChange}>
                        {allocationBasisOptions.map((basis) => (
                          <option key={basis.id} value={basis.id}>
                            {basis.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                )}
                {costForm.type === "transfer" ? (
                  <div className="inline-grid">
                    <label className="field">
                      <span>From</span>
                      <select name="from_person" value={costForm.from_person} onChange={handleCostFormChange}>
                        {transferParties.map((party) => (
                          <option key={party.id} value={party.id}>
                            {party.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="field">
                      <span>To</span>
                      <select name="to_person" value={costForm.to_person} onChange={handleCostFormChange}>
                        {transferParties.map((party) => (
                          <option key={party.id} value={party.id}>
                            {party.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                ) : (
                  <>
                    <label className="field">
                      <span>Paid by</span>
                      <select name="paid_by" value={costForm.paid_by} onChange={handleCostFormChange}>
                        {workPeople.map((person) => (
                          <option key={person} value={person}>
                            {person}
                          </option>
                        ))}
                      </select>
                    </label>
                    <fieldset className="field">
                      <span>Participants</span>
                      <div className="filter-row">
                        {workPeople.map((person) => (
                          <label key={person} className="checkline">
                            <input
                              type="checkbox"
                              name="participants"
                              value={person}
                              checked={(costForm.participants || []).includes(person)}
                              onChange={handleCostFormChange}
                            />
                            <span>{person}</span>
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  </>
                )}
                <label className="field">
                  <span>Notes</span>
                  <input name="notes" value={costForm.notes} onChange={handleCostFormChange} placeholder="Optional" />
                </label>
                {costForm.type === "expense" && apiBaseUrl && (receipts.error
                  ? <p className="subtitle" role="status">{receipts.error}</p>
                  : <ReceiptPicker inputRef={receiptInput} disabled={!receipts.ids || costSyncStatus.state === "loading"} />)}
                <label className="checkline">
                  <input
                    type="checkbox"
                    name="historical_only"
                    checked={Boolean(costForm.historical_only)}
                    onChange={handleCostFormChange}
                  />
                  <span>Historical/audit only (exclude from live settlement decisions)</span>
                </label>
                <div className="form-actions">
                  <button className="submit" type="submit" disabled={costSyncStatus.state === "loading"}>
                    Add cost entry
                  </button>
                  <button className="cancel" type="button" onClick={handleImportHistoricalDataset}>
                    Import raw lines
                  </button>
                </div>
              </form>
              {costSyncStatus.state !== "idle" && <div className={`status ${costSyncStatus.state}`}>{costSyncStatus.message}</div>}
            </section>

            <section className="card table-card">
              <header>
                <p className="eyebrow">Summary</p>
                <h2>Net position</h2>
              </header>
              <div className="summary-grid compact-summary-grid">
                <article className="summary-card compact-summary-card">
                  <p className="summary-label">Current expenses</p>
                  <p className="summary-value">CHF {costSummary.totalExpense.toFixed(2)}</p>
                </article>
                <article className="summary-card compact-summary-card">
                  <p className="summary-label">Current income</p>
                  <p className="summary-value">CHF {costSummary.totalIncome.toFixed(2)}</p>
                </article>
                <article className="summary-card compact-summary-card">
                  <p className="summary-label">Current net</p>
                  <p className="summary-value">CHF {costSummary.netProjectCost.toFixed(2)}</p>
                  <p className="summary-hint">Historical/audit rows excluded.</p>
                </article>
                <article className="summary-card compact-summary-card">
                  <p className="summary-label">Historical/audit</p>
                  <p className="summary-value">CHF {costSummary.historicalTotal.toFixed(2)}</p>
                  <p className="summary-hint">{costSummary.historicalCount} rows kept separate</p>
                </article>
              </div>
              <div className="inline-grid two-col">
                <label className="field">
                  <span>Show</span>
                  <select name="scope" value={costFilters.scope} onChange={handleCostFilterChange}>
                    <option value="current">Current running/income</option>
                    <option value="historical">Historical/audit</option>
                    <option value="all">All records</option>
                  </select>
                </label>
                <label className="field">
                  <span>Filter year</span>
                  <select name="year" value={costFilters.year} onChange={handleCostFilterChange}>
                    <option value="all">All years</option>
                    {costYearOptions.map((year) => (
                      <option key={year} value={year}>
                        {year}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Filter category</span>
                  <select name="category" value={costFilters.category} onChange={handleCostFilterChange}>
                    <option value="all">All categories</option>
                    {costCategories.map((category) => (
                      <option key={category.id} value={category.id}>
                        {category.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Filter person</span>
                  <select name="person" value={costFilters.person} onChange={handleCostFilterChange}>
                    <option value="all">All people</option>
                    {workPeople.map((person) => (
                      <option key={person} value={person}>
                        {person}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Filter type</span>
                  <select name="type" value={costFilters.type} onChange={handleCostFilterChange}>
                    <option value="all">All types</option>
                    <option value="expense">Expense</option>
                    <option value="income">Income</option>
                    <option value="transfer">Transfer</option>
                  </select>
                </label>
              </div>
              <div className="chart-list">
                {categoryTotals.length === 0 ? (
                  <p className="subtitle">No category totals for the selected filters.</p>
                ) : (
                  categoryTotals.slice(0, 8).map((item) => {
                    const maxValue = Math.max(...categoryTotals.map((row) => row.amount), 1);
                    return (
                      <div key={item.category} className="chart-row">
                        <span className="chart-month">{categoryLabelMap[item.category] || item.category}</span>
                        <div className="chart-track">
                          <div className="chart-bar" style={{ width: `${(item.amount / maxValue) * 100}%` }} />
                        </div>
                        <span className="chart-value">CHF {item.amount.toFixed(2)}</span>
                      </div>
                    );
                  })
                )}
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Person</th>
                      <th>Balance (CHF)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {workPeople.map((person) => (
                      <tr key={person}>
                        <td>{person}</td>
                        <td>{costSummary.balances[person].toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Type</th>
                      <th>Description</th>
                      <th>Category</th>
                      <th>Accounting</th>
                      <th>Amount</th>
                      <th>Details</th>
                      <th>Flags</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredCostEntries.length === 0 ? (
                      <tr>
                        <td colSpan="9" className="empty-cell">
                          No cost entries yet.
                        </td>
                      </tr>
                    ) : (
                      filteredCostEntries.map((entry) => (
                        <tr key={entry.id}>
                          <td>{formatSwissDate(entry.date)}</td>
                          <td>{entry.type}</td>
                          <td>
                            <span data-no-translate="">{entry.description}</span>
                            {entry.type === "expense" && receipts.ids && <ExpenseReceipt base={apiBaseUrl}
                              entry={entry} attached={receipts.ids.has(entry.id)} attach={receipts.attach} />}
                          </td>
                          <td>{categoryLabelMap[entry.category] || entry.category}</td>
                          <td>
                            {(accountingBucketLabelMap[entry.bucket] || entry.bucket) ?? "—"}
                            <br />
                            <small>
                              {fundingAccountLabelMap[entry.funding_account] || entry.funding_account} ·{" "}
                              {allocationBasisLabelMap[entry.allocation_basis] || entry.allocation_basis}
                            </small>
                          </td>
                          <td>{Number(entry.amount_chf).toFixed(2)}</td>
                          <td>
                            {entry.type === "transfer"
                              ? `${formatTransferParty(entry.from_person)} → ${formatTransferParty(entry.to_person)}`
                              : `${entry.paid_by} · ${(entry.participants || []).join(", ")}`}
                          </td>
                          <td>{entry.historical_only || entry.historical ? "Historical" : "Live"}</td>
                          <td>
                            <button type="button" className="table-btn danger" onClick={() => handleDeleteCostEntry(entry.id)}>
                              Delete
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}

        {activeView === "historical" && (
          <div className="panel-grid">
            <section className="card">
              <header>
                <p className="eyebrow">History</p>
                <h1>Historical costs</h1>
                <p className="subtitle">Simple yearly totals and category distribution from imported historical rows.</p>
              </header>
              <div className="summary-grid compact-summary-grid">
                <article className="summary-card compact-summary-card">
                  <p className="summary-label">Historical entries</p>
                  <p className="summary-value">{costSummary.historicalCount}</p>
                </article>
                <article className="summary-card compact-summary-card">
                  <p className="summary-label">Historical total</p>
                  <p className="summary-value">
                    CHF {historicalYearTotals.reduce((sum, item) => sum + item.amount, 0).toFixed(2)}
                  </p>
                </article>
              </div>
              <div className="chart-list">
                {historicalYearTotals.length === 0 ? (
                  <p className="subtitle">No historical rows yet. Use “Import raw lines” in the Costs view.</p>
                ) : (
                  historicalYearTotals.map((item) => {
                    const maxValue = Math.max(...historicalYearTotals.map((row) => row.amount), 1);
                    return (
                      <div key={item.year} className="chart-row">
                        <span className="chart-month">{item.year}</span>
                        <div className="chart-track">
                          <div className="chart-bar" style={{ width: `${(item.amount / maxValue) * 100}%` }} />
                        </div>
                        <span className="chart-value">CHF {item.amount.toFixed(2)}</span>
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          </div>
        )}

        {activeView === "forecast" && (
          <CostForecastPanel
            costEntries={costState.entries}
            fuelEntries={gasEntries}
            costSyncStatus={costSyncStatus}
            fuelSyncStatus={gasTableState}
          />
        )}

        {activeView === "work" && (
          <div className="panel-grid">
            <section className="card">
              <header>
                <p className="eyebrow">Work log</p>
                <h1>Monthly van work</h1>
                <p className="subtitle">Each of the four of us can log a month, approximate days including half days, and what was worked on.</p>
              </header>
              {workSyncStatus.state !== "idle" && <div className={`status ${workSyncStatus.state}`}>{workSyncStatus.message}</div>}
              <form className="form" onSubmit={handleAddWorkEntry}>
                <div className="inline-grid four-col">
                  <label className="field">
                    <span>Person</span>
                    <select name="person" value={workEntryForm.person} onChange={handleWorkEntryFormChange}>
                      {workPeople.map((person) => (
                        <option key={person} value={person}>
                          {person}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Month</span>
                    <input type="month" name="month" value={workEntryForm.month} onChange={handleWorkEntryFormChange} required />
                  </label>
                  <label className="field">
                    <span>Approx. days</span>
                    <input
                      type="number"
                      min="0"
                      step="0.5"
                      name="days"
                      value={workEntryForm.days}
                      onChange={handleWorkEntryFormChange}
                      placeholder="e.g. 1.5"
                      required
                    />
                  </label>
                </div>
                <label className="field">
                  <span>What did you work on?</span>
                  <textarea
                    name="work_notes"
                    value={workEntryForm.work_notes}
                    onChange={handleWorkEntryFormChange}
                    placeholder="Example: insulated side walls, fixed wiring, built bed frame..."
                    rows="4"
                    required
                  />
                </label>
                <button className="submit" type="submit">
                  Add monthly work
                </button>
              </form>
            </section>

            <section className="card">
              <header>
                <p className="eyebrow">Summary</p>
                <h2>Days by person</h2>
              </header>
              <div className="summary-grid compact-summary-grid">
                <article className="summary-card compact-summary-card">
                  <p className="summary-label">Total work</p>
                  <p className="summary-value">{workSummary.totalDays.toFixed(1)} days</p>
                  <p className="summary-hint">All logged monthly entries.</p>
                </article>
                {workPeople.map((person) => (
                  <article key={person} className="summary-card compact-summary-card">
                    <p className="summary-label">{person}</p>
                    <p className="summary-value">{(workSummary.byPerson[person] || 0).toFixed(1)} days</p>
                    <p className="summary-hint">Approximate van build work.</p>
                  </article>
                ))}
              </div>
            </section>

            <section className="card full-span">
              <header>
                <p className="eyebrow">Entries</p>
                <h2>Monthly work history</h2>
              </header>
              <div className="inline-grid two-col">
                <label className="field">
                  <span>Filter person</span>
                  <select name="person" value={workFilters.person} onChange={handleWorkFilterChange}>
                    <option value="all">All people</option>
                    {workPeople.map((person) => (
                      <option key={person} value={person}>
                        {person}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Filter month</span>
                  <select name="month" value={workFilters.month} onChange={handleWorkFilterChange}>
                    <option value="all">All months</option>
                    {workMonthOptions.map((month) => (
                      <option key={month} value={month}>
                        {workMonthLabel(month)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Month</th>
                      <th>Person</th>
                      <th>Days</th>
                      <th>Worked on</th>
                      <th>Updated</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredWorkEntries.length === 0 ? (
                      <tr>
                        <td colSpan="6" className="empty-cell">
                          No work entries yet.
                        </td>
                      </tr>
                    ) : (
                      filteredWorkEntries.map((entry) => (
                        <tr key={entry.id}>
                          <td>{workMonthLabel(entry.month)}</td>
                          <td>{entry.person}</td>
                          <td>{Number(entry.days || 0).toFixed(1)}</td>
                          <td className="notes-cell" data-no-translate="">{entry.work_notes}</td>
                          <td>{formatSwissTimestampDate(entry.updated_at)}</td>
                          <td>
                            <button type="button" className="table-btn danger" onClick={() => handleDeleteWorkEntry(entry.id)}>
                              Delete
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}

        {activeView === "insights" && (
          <section className="card insights-panel">
            <header>
              <p className="eyebrow">Insights</p>
              <h2>Fuel efficiency overview</h2>
              <p className="subtitle">Efficiency intervals are derived from ordered fuel events and trip ranges.</p>
            </header>

            <div className="summary-grid compact-summary-grid">
              {insightSummaryCards.map((card) => (
                <article key={card.label} className="summary-card compact-summary-card">
                  <p className="summary-label">{card.label}</p>
                  <p className="summary-value">{card.value}</p>
                  <p className="summary-hint">{card.hint}</p>
                </article>
              ))}
            </div>

            <div className="summary-grid compact-summary-grid">
              <article className="summary-card compact-summary-card">
                <p className="summary-label">Work logged</p>
                <p className="summary-value">{workSummary.totalDays.toFixed(1)} days</p>
                <p className="summary-hint">Approximate monthly van work across everyone.</p>
              </article>
              {workPeople.map((person) => (
                <article key={person} className="summary-card compact-summary-card">
                  <p className="summary-label">{person}</p>
                  <p className="summary-value">{(workSummary.byPerson[person] || 0).toFixed(1)} days</p>
                  <p className="summary-hint">Logged in the simplified work tracker.</p>
                </article>
              ))}
            </div>

            {missedFuelImpacts.length > 0 && (
              <div className="status loading">
                Forgotten fills automatically skip the affected efficiency calculation. An approximate odometer is helpful,
                but the date is enough when it is unknown.
              </div>
            )}

            {fuelEntriesWithoutOdometer.length > 0 && (
              <div className="status loading">
                {`${fuelEntriesWithoutOdometer.length} saved receipt${fuelEntriesWithoutOdometer.length === 1 ? " has" : "s have"} no odometer. Liters and cost are kept, and the affected efficiency calculation is automatically skipped.`}
              </div>
            )}

            {suspiciousFuelIntervals.length > 0 && (
              <div className="status fuel-warning-status">
                ! {suspiciousFuelIntervals.length} efficiency interval{suspiciousFuelIntervals.length === 1 ? " is" : "s are"}
                {" "}below 10 L/100 km. Check for a forgotten fill, a partial tank, or an incorrect odometer. These intervals are
                shown below but excluded from the summary and trend.
              </div>
            )}

            <div className="line-chart-shell" role="img" aria-label="Line chart showing fuel efficiency trend in km per liter">
              {efficiencyTrend.points.length < 2 ? (
                <p className="subtitle">Add at least two valid fuel intervals to see an efficiency trend line.</p>
              ) : (
                <>
                  <svg viewBox={`0 0 ${efficiencyTrend.width} ${efficiencyTrend.height}`} className="line-chart">
                    <polyline points={efficiencyTrend.linePath} className="line-chart-path" />
                    {efficiencyTrend.points.map((point, index) => {
                      const minY = Math.min(...efficiencyTrend.points.map((item) => item.efficiency));
                      const maxY = Math.max(...efficiencyTrend.points.map((item) => item.efficiency));
                      const yRange = maxY - minY || 1;
                      const xRange = efficiencyTrend.points.length - 1 || 1;
                      const x =
                        efficiencyTrend.padding +
                        (index / xRange) * (efficiencyTrend.width - efficiencyTrend.padding * 2);
                      const normalizedY = (point.efficiency - minY) / yRange;
                      const y =
                        efficiencyTrend.height -
                        efficiencyTrend.padding -
                        normalizedY * (efficiencyTrend.height - efficiencyTrend.padding * 2);
                      return <circle key={point.id} cx={x} cy={y} r="4" className="line-chart-dot" />;
                    })}
                  </svg>
                  <div className="line-chart-legend">
                    <span>{formatSwissTimestampDate(efficiencyTrend.points[0].timestamp)}</span>
                    <span>{formatSwissTimestampDate(efficiencyTrend.points.at(-1).timestamp)}</span>
                  </div>
                </>
              )}
            </div>

            {missedFuelImpacts.length > 0 && (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Forgotten fill date/time (Zurich)</th>
                      <th>User</th>
                      <th>Marker km</th>
                      <th>Skipped from km</th>
                      <th>Resumes at km</th>
                      <th>Note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...missedFuelImpacts]
                      .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
                      .map((item) => (
                        <tr key={item.id}>
                          <td>{formatSwissDateTime(item.timestamp)}</td>
                          <td>{item.user_name}</td>
                          <td>{item.odometer_km === null ? "—" : item.odometer_km.toFixed(1)}</td>
                          <td>{item.skipped_from_odometer_km === null ? "—" : item.skipped_from_odometer_km.toFixed(1)}</td>
                          <td>{item.resumes_to_odometer_km === null ? "Awaiting next fill" : item.resumes_to_odometer_km.toFixed(1)}</td>
                          <td className="note-cell" data-no-translate="">{item.note || "—"}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Fuel date/time (Zurich)</th>
                    <th>User</th>
                    <th>From km</th>
                    <th>To km</th>
                    <th>Δ km</th>
                    <th>km/l</th>
                    <th>L/100km</th>
                    <th>CHF/100km</th>
                    <th>Check</th>
                  </tr>
                </thead>
                <tbody>
                  {fuelEfficiencyIntervals.length === 0 ? (
                    <tr>
                      <td colSpan="9" className="empty-cell">
                        No efficiency intervals yet.
                      </td>
                    </tr>
                  ) : (
                    [...fuelEfficiencyIntervals]
                      .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
                      .map((item) => (
                        <tr key={item.id} className={item.suspicious ? "fuel-row-warning" : ""}>
                          <td>{formatSwissDateTime(item.timestamp)}</td>
                          <td>{item.user_name}</td>
                          <td>{item.from_odometer_km.toFixed(1)}</td>
                          <td>{item.to_odometer_km.toFixed(1)}</td>
                          <td>{item.interval_distance_km.toFixed(1)}</td>
                          <td>{item.km_per_liter.toFixed(2)}</td>
                          <td className={item.suspicious ? "fuel-warning" : ""}>
                            {item.suspicious ? "! " : ""}{item.liters_per_100km.toFixed(2)}
                          </td>
                          <td>{item.cost_per_100km.toFixed(2)}</td>
                          <td>
                            {item.suspicious ? (
                              <span className="fuel-warning">! Check missed/partial fill or km</span>
                            ) : item.partial_fill_count > 0 ? (
                              `${item.partial_fill_count} partial fill${item.partial_fill_count === 1 ? "" : "s"} included`
                            ) : (
                              "OK"
                            )}
                          </td>
                        </tr>
                      ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {activeView === "accounting" && (
          <SimpleAccountingPanel
            costEntries={costState.entries}
            trips={trips}
            fuelEntries={gasEntries}
            people={workPeople}
            onNavigate={setActiveView}
          />
        )}

        {activeView === "accountingArchive" && (
          <AccountingDashboard
            apiBaseUrl={apiBaseUrl}
            costEntries={costState.entries}
            trips={trips}
            fuelEntries={gasEntries}
            workEntries={workState.entries}
            people={workPeople}
          />
        )}
      </main>}
    </div>
  );
}
