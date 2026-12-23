import { describe, expect, it } from "vitest";
import { buildSimpleAccounting } from "./simpleAccounting";
import { calculateAccountingProjection } from "./accounting";
import { rentalSummary } from "./rentalIncome";

const people = ["Nic", "Luki", "Kayla", "Jeanne"];
const rental = { id: "rental1", user_name: "Vermietung", delta_km: 30, timestamp: "2026-10-20T12:00:00Z" };

describe("rental payments", () => {
  it("keeps old and incomplete rentals open without assuming a km price", () => {
    const trips = [rental, { ...rental, rental_amount_chf: 15 }];
    const result = buildSimpleAccounting({ people, trips });
    expect(result.rental).toEqual({ receivedCHF: 0, openCount: 2 });
    expect(result.incomeCHF).toBe(0);
    expect(result.kmChargesCHF).toBe(0);
  });

  it.each(people)("includes CHF 15 held by %s in settlement and reserve", (recipient) => {
    const trips = [{ ...rental, rental_amount_chf: 15, rental_received_by: recipient }];
    const result = buildSimpleAccounting({ people, trips });
    expect(result.rental).toEqual({ receivedCHF: 15, openCount: 0 });
    expect(result.kmChargesCHF).toBe(0);
    expect(result.reserveAfterSettlementCHF).toBe(15);
    expect(result.trackedPotCashCHF).toBe(0);
    expect(result.people.find((person) => person.person === recipient)).toMatchObject({ incomeHeldCHF: 15, balanceCHF: -15 });
  });

  it("counts payments into the shared pot without charging an owner", () => {
    const result = buildSimpleAccounting({ people, trips: [{ ...rental, rental_amount_chf: 15, rental_received_by: "shared_pot" }] });
    expect(result.incomeCHF).toBe(15);
    expect(result.trackedPotCashCHF).toBe(15);
    expect(result.people.every((person) => person.balanceCHF === 0)).toBe(true);
  });

  it("allows explicit zero, reopening, editing and deletion without stale income", () => {
    const trip = { ...rental, rental_amount_chf: 0, rental_received_by: "Nic" };
    expect(rentalSummary([trip], people)).toEqual({ receivedCHF: 0, openCount: 0 });
    const total = (trips) => buildSimpleAccounting({ people, trips }).incomeCHF;
    expect(total([{ ...trip, rental_amount_chf: 25 }])).toBe(25);
    expect(total([{ ...trip, rental_amount_chf: null, rental_received_by: "" }])).toBe(0);
    expect(total([])).toBe(0);
  });

  it("includes received income in the final projection only in the rental period", () => {
    const trips = [{ ...rental, rental_amount_chf: 15, rental_received_by: "Nic" }];
    const baseline = calculateAccountingProjection({ people, period: "2026-10", trips: [] });
    const result = calculateAccountingProjection({ people, period: "2026-10", trips });
    expect(result.sharedPot.external_income_chf - baseline.sharedPot.external_income_chf).toBe(15);
    expect(result.settlementBalances.Nic - baseline.settlementBalances.Nic).toBe(-15);
    const next = calculateAccountingProjection({ people, period: "2026-11", trips });
    expect(next.sharedPot.external_income_chf).toBe(0);
  });
});
