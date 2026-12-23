import { describe, expect, it } from "vitest";
import { buildBookingCalendarCells, calculateBookingPreview, checkBookingAvailability, isInternalBooking, sharedOwnerNames } from "./bookingUtils";

describe("calculateBookingPreview", () => {
  it("can calculate zero-rate internal bookings while keeping the day count", () => {
    const preview = calculateBookingPreview("2026-07-10", "2026-07-13", 200, false, {
      nightlyRate: 0,
      cleaningFee: 0,
      kmRate: 0,
      includedKmPerDay: 0,
    });

    expect(preview).toMatchObject({ nights: 3, cleaningFee: 0, total: 0 });
  });

  it("includes 200 km per rental day and standard cleaning", () => {
    expect(calculateBookingPreview("2026-10-10", "2026-10-12", 400)).toMatchObject({
      nights: 2, includedKm: 400, extraKm: 0, nightlyCost: 200, cleaningFee: 100, total: 300,
    });
    expect(calculateBookingPreview("2026-10-10", "2026-10-12", 520)).toMatchObject({
      nights: 2, includedKm: 400, extraKm: 120, extraKmCost: 60, total: 360,
    });
  });

  it("preserves legacy all-km pricing when editing an old booking", () => {
    expect(calculateBookingPreview("2026-10-10", "2026-10-12", 120, true, { includedKmPerDay: 0 }).total).toBe(360);
  });

  it.each([
    ["2026-11-01", "2026-11-03", 150],
    ["2027-03-30", "2027-04-01", 150],
    ["2026-10-31", "2026-11-03", 250],
    ["2027-03-31", "2027-04-03", 275],
    ["2026-12-31", "2027-01-02", 150],
    ["2028-02-28", "2028-03-01", 150],
    ["2027-03-27", "2027-03-30", 225],
  ])("prices each occupied night from %s to %s, excluding the return date", (start, end, nightlyCost) => {
    const preview = calculateBookingPreview(start, end, 0);
    expect(preview.nightlyCost).toBe(nightlyCost);
    expect(preview.total).toBe(nightlyCost + 100);
    expect(preview.includedKm).toBe(preview.nights * 200);
  });

  it("shows both seasons when the stay crosses a boundary", () => {
    expect(calculateBookingPreview("2026-10-31", "2026-11-03", 700)).toMatchObject({
      nights: 3, extraKm: 100, total: 400,
      nightlyBreakdown: [
        { season: "summer", rate: 100, nights: 1, cost: 100 },
        { season: "winter", rate: 75, nights: 2, cost: 150 },
      ],
    });
  });

  it("keeps the agreed fixed rate for old winter bookings and ignores averaged rates for seasonal bookings", () => {
    expect(calculateBookingPreview("2026-11-01", "2026-11-03", 0, true, { nightlyRate: 100, pricingPolicy: "fixed" }).total).toBe(300);
    expect(calculateBookingPreview("2027-03-31", "2027-04-03", 0, true, { nightlyRate: 91.67, pricingPolicy: "seasonal_v1" }).total).toBe(375);
  });
});

describe("checkBookingAvailability", () => {
  const bookings = [
    { id: "booked", start_date: "2026-10-10", end_date: "2026-10-12", status: "booked" },
    { id: "blocked", start_date: "2026-10-15", end_date: "2026-10-17", status: "blocked" },
  ];
  it("treats checkout as free and rejects booked or blocked nights", () => {
    expect(checkBookingAvailability("2026-10-12", "2026-10-15", bookings).state).toBe("available");
    expect(checkBookingAvailability("2026-10-11", "2026-10-13", bookings).state).toBe("unavailable");
    expect(checkBookingAvailability("2026-10-16", "2026-10-18", bookings).state).toBe("unavailable");
    expect(checkBookingAvailability("2026-10-11", "2026-10-13", bookings, "booked").state).toBe("available");
  });
});

describe("isInternalBooking", () => {
  it("matches fixed Mitinhaber names only when stored as a zero-rate booking", () => {
    expect(sharedOwnerNames).toEqual(["Luki", "Nic", "Kayla", "Jeanne"]);
    expect(
      isInternalBooking({
        guest_name: "Luki",
        estimate_total: 0,
        nightly_rate: 0,
        cleaning_fee: 0,
        day_km: 0,
      }),
    ).toBe(true);
    expect(
      isInternalBooking({
        guest_name: "Luki",
        estimate_total: 100,
        nightly_rate: 100,
        cleaning_fee: 0,
        day_km: 0,
      }),
    ).toBe(false);
  });
});

describe("buildBookingCalendarCells", () => {
  it("marks the selected from/to range", () => {
    const cells = buildBookingCalendarCells(new Date("2026-07-01T00:00:00"), [], {
      start_date: "2026-07-10",
      end_date: "2026-07-13",
    });
    const selectedDays = cells.filter((cell) => cell.isSelected).map((cell) => cell.iso);

    expect(selectedDays).toEqual(["2026-07-10", "2026-07-11", "2026-07-12"]);
    expect(cells.find((cell) => cell.iso === "2026-07-10").isSelectionStart).toBe(true);
    expect(cells.find((cell) => cell.iso === "2026-07-12").isSelectionEnd).toBe(true);
  });
});

describe("day rental slots", () => {
  const date = "2027-01-17";
  const booking = { id: "a", status: "booked", start_date: date, end_date: date, start_time: "08:30", end_time: "12:00" };
  const check = (start_time, end_time, entries = [booking], ignoreId = "") =>
    checkBookingAvailability(date, date, entries, ignoreId, { start_time, end_time }).state;

  it("accepts adjacent slots, rejects overlapping ones and excludes the entry being edited", () => {
    expect(check("06:00", "08:30")).toBe("available");
    expect(check("12:00", "18:00")).toBe("available");
    expect(check("08:29", "08:31")).toBe("unavailable");
    expect(check("10:00", "10:01")).toBe("unavailable");
    expect(check("08:30", "12:00", [booking], "a")).toBe("available");
  });

  it("requires valid ordered times", () => {
    expect(check("", "12:00")).toBe("incomplete");
    expect(check("08:00", "")).toBe("incomplete");
    expect(check("10:00", "10:00")).toBe("invalid");
    expect(check("23:00", "01:00")).toBe("invalid");
    expect(check("12:00", "24:00")).toBe("invalid");
  });

  it("respects overnight and blocked dates in both directions, leaving checkout free", () => {
    for (const status of ["booked", "blocked"]) {
      const stay = { id: "b", status, start_date: "2027-01-16", end_date: "2027-01-18" };
      expect(check("00:00", "09:00", [stay])).toBe("unavailable");
      expect(check("00:00", "09:00", [{ ...stay, end_date: date }])).toBe("available");
    }
    expect(checkBookingAvailability("2027-01-16", "2027-01-18", [booking]).state).toBe("unavailable");
    expect(checkBookingAvailability("2027-01-16", date, [booking]).state).toBe("available");
  });

  it("marks a single selected day as partially occupied", () => {
    const cells = buildBookingCalendarCells(new Date(2027, 0, 1), [booking], { ...booking, pricing_policy: "day_v1" });
    expect(cells.filter((cell) => cell.isSelected)).toMatchObject([{ iso: date, status: "timed", isSelectionStart: true, isSelectionEnd: true }]);
  });
});
