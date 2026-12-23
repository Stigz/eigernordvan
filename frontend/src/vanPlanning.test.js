import { describe, expect, it } from "vitest";
import { buildVanFundingPlan, latestKnownOdometer, linkedCostForService, maintenanceCosts, serviceDueState } from "./vanPlanning";
import { navigationGroupForView, navigationGroups, viewFromHash } from "./navigation";
import { buildBackupExcelFile } from "./backupExcel";

const forecast = { year: 2026, annualEstimate: 5000, variable: [{ id: "repairs", remaining: 600 }] };
describe("van upkeep and financing", () => {
  it("adds only repair costs beyond the existing allowance and excludes already invoiced or later-year work", () => {
    const services = [
      { id: "doors", status: "planned", estimated_cost_chf: 1000 },
      { id: "paid", status: "planned", estimated_cost_chf: 2000, cost_entry_id: "invoice" },
      { id: "later", status: "planned", due_date: "2027-05-01", estimated_cost_chf: 3000 },
      { id: "archived", status: "archived", estimated_cost_chf: 4000 },
    ];
    const plan = buildVanFundingPlan({ forecast, services, costs: [{ id: "invoice" }], plan: { annualKm: "6000", annualRentalNetCHF: "1200", extraReserveCHF: "600" }, kmRateCHF: 0.5, peopleCount: 4 });
    expect(plan).toMatchObject({ plannedRepairs: 1000, repairTopUp: 400, annualNeed: 6000, usageFunding: 3000, rentalFunding: 1200, gap: 1800, monthlyPerPerson: 37.5 });
  });
  it("recognises invoices created from a service without counting them twice", () => {
    const service = { id: "service", status: "planned", estimated_cost_chf: 2000 };
    const costs = [{ id: "invoice", type: "expense", source_type: "maintenance", source_id: "service" }];
    expect(linkedCostForService(service, costs)?.id).toBe("invoice");
    expect(buildVanFundingPlan({ forecast, services: [service], costs }).repairTopUp).toBe(0);
  });
  it("distinguishes unknown expected km from a deliberate zero and allows a surplus", () => {
    expect(buildVanFundingPlan({ forecast, plan: { annualKm: "" } }).hasKmPlan).toBe(false);
    expect(buildVanFundingPlan({ forecast, plan: { annualKm: "0" } }).hasKmPlan).toBe(true);
    expect(buildVanFundingPlan({ forecast, plan: { annualKm: "12000" } }).gap).toBe(-1000);
  });
  it("uses whichever entered maintenance limit is reached first, with no invented interval", () => {
    expect(serviceDueState({ status: "planned" }, 320575, "2026-10-04")).toBe("open");
    expect(serviceDueState({ status: "completed", due_date: "2027-01-01", due_km: 320000 }, 320575, "2026-10-04")).toBe("due");
    expect(serviceDueState({ status: "completed", due_date: "2026-10-01", due_km: 330000 }, 320575, "2026-10-04")).toBe("due");
    expect(serviceDueState({ status: "archived", due_date: "2020-01-01" }, 320575, "2026-10-04")).toBe("archived");
  });
  it("takes the latest known odometer from fills and trips, excluding estimated fills", () => {
    expect(latestKnownOdometer([{ end_km: 320217 }], [{ odometer_km: 320575 }, { estimated: true, odometer_km: 500000 }])?.km).toBe(320575);
  });
  it("finds old repair invoices even when excluded from current accounting", () => {
    expect(maintenanceCosts([{ id: "old", type: "expense", amount_chf: 1200, description: "Bremsen Werkstatt", bucket: "historical_investment", historical_only: true }, { id: "van", type: "expense", amount_chf: 18000, description: "Fahrzeugkauf", bucket: "van_investment", category: "vehicle_purchase" }, { id: "bed", type: "expense", amount_chf: 40, description: "Lattenrost", category: "Ausbau & Material" }]).map((entry) => entry.id)).toEqual(["old"]);
  });
  it("keeps every existing view reachable and puts legacy accounting in the archive", () => {
    expect(navigationGroups.flatMap((group) => group.views.map((view) => view.id))).toEqual(expect.arrayContaining(["km", "gas", "booking", "costs", "forecast", "historical", "work", "insights", "accounting", "accountingArchive"]));
    expect(navigationGroupForView("accountingArchive").id).toBe("archive");
    expect(navigationGroupForView("accounting").id).toBe("finance");
    expect(viewFromHash("#maintenance")).toBe("maintenance");
    expect(viewFromHash("#finance")).toBe("finance");
    expect(viewFromHash("#missing")).toBe("km");
  });
  it("exports service parts and financing assumptions in the downloadable backup", async () => {
    const { blob } = buildBackupExcelFile({ maintenance: { entries: [{ id: "service", parts: [{ part_number: "A123", supplier: "Supplier", currency: "EUR", unit_price: 35 }] }], finance_plan: { annualKm: "6000" } } });
    const xml = await blob.text();
    expect(xml).toContain('Worksheet ss:Name="maintenance"');
    expect(xml).toContain('Worksheet ss:Name="maintenance_parts"');
    expect(xml).toContain("A123"); expect(xml).toContain("Supplier");
    expect(xml).toContain('Worksheet ss:Name="van_finance_plan"');
    expect(xml).toContain("6000");
  });
});
