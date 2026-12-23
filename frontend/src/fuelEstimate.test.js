import { describe, expect, it } from "vitest";
import { calculateFuelEstimate, loggedKmInPeriod, suggestFuelAssumptions } from "./fuelEstimate";

describe("missed diesel fill estimate", () => {
  it("uses logged drives in the selected Zurich date range", () => {
    const trips = [
      { timestamp: "2026-07-01T23:00:00Z", delta_km: 120 },
      { timestamp: "2026-07-09T10:00:00Z", delta_km: 280 },
      { timestamp: "2026-08-01T10:00:00Z", delta_km: 50 },
    ];
    expect(loggedKmInPeriod(trips, "2026-07-02", "2026-07-31")).toBe(400);
  });

  it("shows what approximate CHF spent implies in liters and L/100km", () => {
    expect(calculateFuelEstimate({ km: 2000, litersPer100Km: 12, priceCHFPerLiter: 2, paidCHF: "500" })).toEqual({
      suggestedLiters: 240,
      suggestedCHF: 480,
      savedCHF: 500,
      estimatedLiters: 250,
      impliedLitersPer100Km: 12.5,
    });
  });

  it("uses measured entries for assumptions but never feeds an estimate back into its own baseline", () => {
    const assumptions = suggestFuelAssumptions(
      [
        { liters: 50, cost_chf: 100 },
        { estimated: true, liters: 500, cost_chf: 500 },
      ],
      [{ liters: 60, interval_distance_km: 500 }, { liters: 20, interval_distance_km: 500, suspicious: true }],
    );
    expect(assumptions).toMatchObject({ priceCHFPerLiter: 2, litersPer100Km: 12 });
  });
});
