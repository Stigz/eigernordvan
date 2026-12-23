import { describe, expect, it } from "vitest";
import { buildCostForecast, classifyForecastExpense } from "./forecasting";

const expense = (date, amount_chf, description, category, bucket = "shared_running") => ({
  date,
  type: "expense",
  amount_chf,
  description,
  category,
  bucket,
});

describe("classifyForecastExpense", () => {
  it("separates recurring bills from irregular running costs", () => {
    expect(classifyForecastExpense(expense("2026-01-01", 1165, "Versicherung Balois", "general"))).toBe("insurance");
    expect(classifyForecastExpense(expense("2026-01-01", 700, "Steuern 2026", "general"))).toBe("taxes");
    expect(classifyForecastExpense(expense("2026-04-01", 40, "E-Vignette", "general"))).toBe("vignette");
    expect(classifyForecastExpense(expense("2026-06-01", 103, "Auspuffrohr", "general"))).toBe("repairs");
  });

  it("excludes investments, income, and transfers", () => {
    expect(classifyForecastExpense(expense("2026-03-01", 50, "Sofa", "interior_build", "van_investment"))).toBeNull();
    expect(classifyForecastExpense(expense("2021-03-01", 50, "Rostschutz", "Ausbau & Material", "historical_investment"))).toBeNull();
    expect(classifyForecastExpense({ ...expense("2026-03-01", 50, "Rental", "general"), type: "income" })).toBeNull();
    expect(classifyForecastExpense({ ...expense("2026-03-01", 50, "Settlement", "general"), type: "transfer" })).toBeNull();
  });
});

describe("buildCostForecast", () => {
  it("uses recurring history and marks a near-matching current invoice as paid", () => {
    const entries = [
      expense("2023-01-01", 1197, "Insurance 2023", "insurance"),
      expense("2024-12-01", 1165, "Insurance paid", "insurance"),
      expense("2026-01-01", 1165, "Versicherung Balois", "insurance"),
      expense("2025-12-01", 102, "TCS Versicherung", "insurance"),
    ];
    const forecast = buildCostForecast(entries, new Date("2026-09-04T12:00:00Z"));
    const insurance = forecast.fixed.find((row) => row.id === "insurance");
    const tcs = forecast.fixed.find((row) => row.id === "tcs");

    expect(insurance.estimate).toBe(1165);
    expect(insurance.remaining).toBe(0);
    expect(insurance.isPaid).toBe(true);
    expect(tcs.estimate).toBe(102);
    expect(tcs.remaining).toBe(102);
    expect(tcs.dueDate).toBe("2026-12-31");
  });

  it("averages five complete years for variable reserves and never forecasts below current spend", () => {
    const entries = [
      expense("2021-06-01", 1000, "Repair", "repairs_service"),
      expense("2023-06-01", 2000, "Repair", "repairs_service"),
      expense("2026-06-01", 800, "Repair", "repairs_service"),
    ];
    const forecast = buildCostForecast(entries, new Date("2026-09-04T12:00:00Z"));
    const repairs = forecast.variable.find((row) => row.id === "repairs");

    expect(repairs.estimate).toBe(800);
    expect(repairs.actual).toBe(800);
    expect(repairs.remaining).toBe(0);
  });

  it("includes the separate fuel log, avoids exact ledger duplicates, and annualises current fuel spend", () => {
    const entries = [expense("2026-04-20", 100, "Diesel", "fuel_energy", "usage")];
    const fuelEntries = [
      { id: "same", timestamp: "2026-04-20T10:00:00Z", fuel_cost_chf: 100, missed: false },
      { id: "new", timestamp: "2026-08-20T10:00:00Z", fuel_cost_chf: 200, missed: false },
    ];
    const forecast = buildCostForecast(entries, new Date("2026-09-04T12:00:00Z"), { fuelEntries });
    const fuel = forecast.variable.find((row) => row.id === "fuel");

    expect(fuel.actual).toBe(300);
    expect(fuel.estimate).toBe(400);
    expect(fuel.remaining).toBe(100);
    expect(forecast.fuelEntryCount).toBe(1);
  });
});
