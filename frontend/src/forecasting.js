const normalizeText = (value) =>
  String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

const includesAny = (value, terms) => terms.some((term) => value.includes(term));

export const fixedForecastGroups = [
  { id: "insurance", label: "Vehicle insurance", fallbackDueMonth: 1 },
  { id: "taxes", label: "Vehicle taxes", fallbackDueMonth: 1 },
  { id: "tcs", label: "TCS cover / membership", fallbackDueMonth: 12 },
  { id: "vignette", label: "Motorway vignette", fallbackDueMonth: 4 },
];

export const variableForecastGroups = [
  { id: "repairs", label: "Repairs & maintenance" },
  { id: "fees", label: "Registration & inspection fees" },
  { id: "fuel", label: "Fuel & travel", annualizeCurrent: true },
  { id: "other_running", label: "Other running costs" },
];

export const classifyForecastExpense = (entry) => {
  const amount = Number(entry?.amount_chf);
  if (entry?.type !== "expense" || !Number.isFinite(amount) || amount <= 0) {
    return null;
  }

  const description = normalizeText(entry.description);
  const category = normalizeText(entry.category);
  const bucket = normalizeText(entry.bucket);

  if (["historical_investment", "van_investment", "private_ignore", "settlement"].includes(bucket)) {
    return null;
  }

  if (includesAny(description, ["steuer", "vehicle tax"]) || category === "taxes") {
    return "taxes";
  }
  if (description.includes("tcs")) {
    return "tcs";
  }
  if (
    includesAny(description, ["versicherung", "insurance", "balois", "vollkasko"]) ||
    category === "insurance"
  ) {
    return "insurance";
  }
  if (
    includesAny(description, ["vignette", "autobahnkleber", "autobahn etiquette"]) ||
    category === "vignette"
  ) {
    return "vignette";
  }
  if (
    includesAny(description, [
      "strassenverkehrsamt",
      "fuhrerausweis",
      "prufung",
      "tagesschild",
      "tageschild",
      "registration",
    ]) ||
    category === "registration_fees"
  ) {
    return "fees";
  }
  if (
    includesAny(description, [
      "repar",
      "unterhalt",
      "werkstatt",
      "service",
      "brems",
      "handbrems",
      "batterie",
      "pneu",
      "auspuff",
      "getriebe",
      "ol wechsel",
      "oel wechsel",
      "dieselfilter",
      "rost",
    ]) ||
    category === "repairs_service" ||
    category.includes("reparaturen")
  ) {
    return "repairs";
  }
  if (
    includesAny(description, ["benzin", "diesel", "treibstoff", "propan", "tankfullung"]) ||
    category === "fuel_energy" ||
    category.includes("treibstoff")
  ) {
    return "fuel";
  }

  const isRunningCost = bucket === "shared_running" || bucket === "usage";
  if (isRunningCost || category === "general") {
    return "other_running";
  }
  return null;
};

const roundMoney = (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;

const median = (values) => {
  if (!values.length) {
    return 0;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
};

const dateYear = (entry) => Number(String(entry?.date || "").slice(0, 4));
const dateMonth = (entry) => Number(String(entry?.date || "").slice(5, 7));

const endOfMonthIso = (year, month) => {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
};

const latestEntry = (entries) =>
  [...entries].sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")))[0] || null;

const annualTotalsForGroup = (classifiedEntries, groupId) => {
  const totals = new Map();
  classifiedEntries.forEach(({ entry, group }) => {
    if (group !== groupId) {
      return;
    }
    const year = dateYear(entry);
    if (!Number.isInteger(year)) {
      return;
    }
    totals.set(year, (totals.get(year) || 0) + Number(entry.amount_chf));
  });
  return totals;
};

const estimateFixedGroup = ({ definition, totals, groupEntries, currentYear }) => {
  const previousNonZero = [...totals.entries()]
    .filter(([year, amount]) => year < currentYear && amount > 0)
    .sort(([a], [b]) => b - a)
    .slice(0, 3);
  const previousAmounts = previousNonZero.map(([, amount]) => amount);
  const historicalEstimate = median(previousAmounts);
  const actual = totals.get(currentYear) || 0;
  const actualLooksComplete = historicalEstimate > 0 && actual >= historicalEstimate * 0.95;
  const estimate = actualLooksComplete ? actual : Math.max(actual, historicalEstimate);
  const remaining = Math.max(estimate - actual, 0);
  const currentEntries = groupEntries.filter((entry) => dateYear(entry) === currentYear);
  const latestRelevant = latestEntry(currentEntries.length ? currentEntries : groupEntries);
  const dueMonth = dateMonth(latestRelevant) || definition.fallbackDueMonth;
  const dueDate = remaining <= 0 && latestEntry(currentEntries)?.date
    ? latestEntry(currentEntries).date
    : endOfMonthIso(currentYear, dueMonth);

  return {
    ...definition,
    hasEstimate: estimate > 0,
    estimate: roundMoney(estimate),
    actual: roundMoney(actual),
    remaining: roundMoney(remaining),
    dueDate,
    isPaid: estimate > 0 && remaining < 0.01,
    basis: previousNonZero.length
      ? `Median of ${previousNonZero.map(([year]) => year).sort().join(", ")}`
      : actual > 0
        ? `${currentYear} actual only`
        : "No matching history",
  };
};

const estimateVariableGroup = ({ definition, totals, currentYear, lookbackYears, elapsedMonths }) => {
  const completedYears = Array.from({ length: lookbackYears }, (_, index) => currentYear - lookbackYears + index);
  const completedAmounts = completedYears.map((year) => totals.get(year) || 0);
  const historicalAverage = completedAmounts.reduce((sum, amount) => sum + amount, 0) / completedAmounts.length;
  const actual = totals.get(currentYear) || 0;
  const currentRunRate = definition.annualizeCurrent && actual > 0 ? (actual / elapsedMonths) * 12 : 0;
  const estimate = Math.max(actual, historicalAverage, currentRunRate);
  const usesRunRate = currentRunRate > historicalAverage && currentRunRate >= actual;

  return {
    ...definition,
    estimate: roundMoney(estimate),
    actual: roundMoney(actual),
    remaining: roundMoney(Math.max(estimate - actual, 0)),
    dueDate: endOfMonthIso(currentYear, 12),
    isPaid: false,
    basis: usesRunRate
      ? `${currentYear} spend annualised from ${elapsedMonths} months`
      : `${lookbackYears}-year average (${completedYears[0]}–${completedYears.at(-1)})`,
  };
};

export const buildCostForecast = (entries, asOfDate = new Date(), options = {}) => {
  const currentYear = asOfDate.getFullYear();
  const lookbackYears = options.lookbackYears || 5;
  const costEntries = Array.isArray(entries) ? entries : [];
  const existingFuelKeys = new Set(
    costEntries
      .filter((entry) => classifyForecastExpense(entry) === "fuel")
      .map((entry) => `${String(entry.date || "").slice(0, 10)}|${Number(entry.amount_chf).toFixed(2)}`),
  );
  const fuelEntries = (Array.isArray(options.fuelEntries) ? options.fuelEntries : [])
    .filter((entry) => !entry?.missed)
    .map((entry) => {
      const amount = Number(entry?.cost_chf ?? entry?.fuel_cost_chf);
      const date = String(entry?.timestamp || entry?.date || "").slice(0, 10);
      return {
        id: `fuel:${entry?.id || `${date}:${amount}`}`,
        date,
        type: "expense",
        amount_chf: amount,
        description: "Fuel log",
        category: "fuel_energy",
        bucket: "usage",
      };
    })
    .filter((entry) => {
      const key = `${entry.date}|${Number(entry.amount_chf).toFixed(2)}`;
      return entry.date && Number.isFinite(entry.amount_chf) && entry.amount_chf > 0 && !existingFuelKeys.has(key);
    });
  const classifiedEntries = [...costEntries, ...fuelEntries]
    .map((entry) => ({ entry, group: classifyForecastExpense(entry) }))
    .filter(({ group }) => group);

  const totalsByGroup = new Map(
    [...fixedForecastGroups, ...variableForecastGroups].map((definition) => [
      definition.id,
      annualTotalsForGroup(classifiedEntries, definition.id),
    ]),
  );

  const fixed = fixedForecastGroups.map((definition) => {
    const groupEntries = classifiedEntries
      .filter(({ group }) => group === definition.id)
      .map(({ entry }) => entry);
    return estimateFixedGroup({
      definition,
      totals: totalsByGroup.get(definition.id),
      groupEntries,
      currentYear,
    });
  });

  const variable = variableForecastGroups.map((definition) =>
    estimateVariableGroup({
      definition,
      totals: totalsByGroup.get(definition.id),
      currentYear,
      lookbackYears,
      elapsedMonths: asOfDate.getMonth() + 1,
    }),
  );

  const sumRows = (rows, field) => roundMoney(rows.reduce((sum, row) => sum + row[field], 0));
  const allRows = [...fixed, ...variable];
  const annualEstimate = sumRows(allRows, "estimate");
  const paidOrSpent = sumRows(allRows, "actual");
  const remaining = sumRows(allRows, "remaining");
  const monthsRemaining = Math.max(1, 12 - asOfDate.getMonth());

  const years = Array.from({ length: lookbackYears + 1 }, (_, index) => currentYear - lookbackYears + index);
  const history = years.map((year) => {
    const fixedAmount = roundMoney(
      fixedForecastGroups.reduce((sum, definition) => sum + (totalsByGroup.get(definition.id).get(year) || 0), 0),
    );
    const variableAmount = roundMoney(
      variableForecastGroups.reduce((sum, definition) => sum + (totalsByGroup.get(definition.id).get(year) || 0), 0),
    );
    return {
      year,
      fixed: fixedAmount,
      variable: variableAmount,
      total: roundMoney(fixedAmount + variableAmount),
      isCurrentYear: year === currentYear,
    };
  });

  return {
    asOf: `${currentYear}-${String(asOfDate.getMonth() + 1).padStart(2, "0")}-${String(asOfDate.getDate()).padStart(2, "0")}`,
    year: currentYear,
    fixed,
    variable,
    history,
    annualEstimate,
    paidOrSpent,
    remaining,
    fixedRemaining: sumRows(fixed, "remaining"),
    variableRemaining: sumRows(variable, "remaining"),
    monthlyReserve: roundMoney(remaining / monthsRemaining),
    monthsRemaining,
    classifiedEntryCount: classifiedEntries.length,
    fuelEntryCount: fuelEntries.length,
  };
};
