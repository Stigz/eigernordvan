import { formatDateISO, formatSwissMonth } from "../dateFormatting";

export const sharedOwnerNames = ["Luki", "Nic", "Kayla", "Jeanne"];
export const seasonalPricingPolicy = "seasonal_v1";
export const dayPricingPolicy = "day_v1";
export const dayBaseCHF = 10;
export const dayKmRate = 0.50;
export const litersPer100Km = 13;
export const fallbackDieselPrice = { date: "2026-12-17", chf_per_liter: 2.12 };

export const validDistance = (km) => km != null && String(km).trim() !== "" && Number.isSafeInteger(Number(km)) && Number(km) >= 0;

export const estimateDiesel = (km, price) => {
  if (!validDistance(km)) return null;
  const rappenPerLiter = Math.round(price * 100);
  return Math.round(Number(km) * litersPer100Km * rappenPerLiter / 100) / 100;
};

export const calculateNightlyPricing = (startDate, endDate, fixedRate) => {
  const start = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  const breakdown = [];
  for (let date = start; date < end; date.setUTCDate(date.getUTCDate() + 1)) {
    const winter = date.getUTCMonth() >= 10 || date.getUTCMonth() <= 2;
    const season = fixedRate == null ? (winter ? "winter" : "summer") : "fixed";
    const rate = fixedRate ?? (winter ? 75 : 100);
    let group = breakdown.find((item) => item.season === season);
    if (!group) {
      group = { season, rate, nights: 0, cost: 0 };
      breakdown.push(group);
    }
    group.nights += 1;
    group.cost += rate;
  }
  return breakdown;
};

export const bookingStatusPriority = {
  open: 0,
  timed: 1,
  blocked: 2,
  booked: 3,
};

export { formatDateISO };

export const parseIsoDate = (value) => new Date(`${value}T00:00:00`);

export const monthLabel = formatSwissMonth;

export const toMonthStart = (date) => new Date(date.getFullYear(), date.getMonth(), 1);

export const addDays = (date, days) => {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
};

export const isInternalBooking = (booking) => {
  const ownerName = String(booking?.internal_owner || booking?.guest_name || "").trim();
  if (!sharedOwnerNames.includes(ownerName)) {
    return false;
  }

  const estimateTotal = Number(booking?.estimate_total ?? 0);
  const nightlyRate = Number(booking?.nightly_rate ?? 0);
  const cleaningFee = Number(booking?.cleaning_fee ?? 0);
  const dayKm = Number(booking?.day_km ?? 0);

  return estimateTotal === 0 && nightlyRate === 0 && cleaningFee === 0 && dayKm === 0;
};

export const calculateBookingPreview = (startDate, endDate, dayKm, includeCleaningFee = true, pricing = {}) => {
  const dayKmNumber = Number(dayKm);
  const sanitizedDayKm = Number.isFinite(dayKmNumber) && dayKmNumber > 0 ? dayKmNumber : 0;
  if (pricing.pricingPolicy === dayPricingPolicy) {
    const extraKmCost = Math.round(sanitizedDayKm * dayKmRate * 100) / 100;
    return {
      nights: 0, nightlyCost: 0, nightlyBreakdown: [], cleaningFee: 0, includedKm: 0,
      extraKm: sanitizedDayKm, extraKmCost, total: dayBaseCHF + extraKmCost,
    };
  }
  const rawNightlyRate = pricing.nightlyRate == null || pricing.pricingPolicy === seasonalPricingPolicy ? null : Number(pricing.nightlyRate);
  const rawCleaningFee = Number(pricing.cleaningFee ?? 100);
  const rawKmRate = Number(pricing.kmRate ?? 0.5);
  const rawIncludedKmPerDay = Number(pricing.includedKmPerDay ?? 200);
  const fixedRate = rawNightlyRate !== null && Number.isFinite(rawNightlyRate) && rawNightlyRate >= 0 ? rawNightlyRate : null;
  const cleaningFeeAmount = Number.isFinite(rawCleaningFee) && rawCleaningFee >= 0 ? rawCleaningFee : 100;
  const kmRate = Number.isFinite(rawKmRate) && rawKmRate >= 0 ? rawKmRate : 0.5;
  const includedKmPerDay = Number.isFinite(rawIncludedKmPerDay) && rawIncludedKmPerDay >= 0 ? rawIncludedKmPerDay : 200;

  const validDates = Boolean(startDate && endDate && parseIsoDate(endDate) > parseIsoDate(startDate));
  const nightlyBreakdown = validDates ? calculateNightlyPricing(startDate, endDate, fixedRate) : [];
  const nights = nightlyBreakdown.reduce((sum, item) => sum + item.nights, 0);
  const cleaningFee = includeCleaningFee ? cleaningFeeAmount : 0;
  const includedKm = nights * includedKmPerDay;
  const extraKm = Math.max(0, sanitizedDayKm - includedKm);
  const nightlyCost = nightlyBreakdown.reduce((sum, item) => sum + item.cost, 0);
  const extraKmCost = extraKm * kmRate;
  const total = validDates ? nightlyCost + cleaningFee + extraKmCost : 0;
  return { nights, includedKm, extraKm, nightlyCost, nightlyBreakdown, cleaningFee, extraKmCost, total };
};

const boundary = (date, time) => `${date}T${time || "00:00"}`;
const validClock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export const checkBookingAvailability = (startDate, endDate, bookings, ignoreId = "", slot = null) => {
  if (!startDate || !endDate) return { state: "incomplete", conflicts: [] };
  if (slot) {
    if (!slot.start_time || !slot.end_time) return { state: "incomplete", conflicts: [] };
    if (startDate !== endDate || !validClock.test(slot.start_time) || !validClock.test(slot.end_time) || slot.start_time >= slot.end_time) {
      return { state: "invalid", conflicts: [] };
    }
  } else if (!(parseIsoDate(endDate) > parseIsoDate(startDate))) {
    return { state: "invalid", conflicts: [] };
  }
  const start = boundary(startDate, slot?.start_time);
  const end = boundary(endDate, slot?.end_time);
  const conflicts = bookings.filter((booking) =>
    (!ignoreId || booking.id !== ignoreId) &&
    (booking.status === "booked" || booking.status === "blocked") &&
    start < boundary(booking.end_date, booking.end_time) && boundary(booking.start_date, booking.start_time) < end,
  );
  return { state: conflicts.length ? "unavailable" : "available", conflicts };
};

export const bookingOverlapsDay = (booking, dayIso) => booking.start_time
  ? booking.start_date === dayIso
  : booking.start_date <= dayIso && dayIso < booking.end_date;

export const buildBookingCalendarCells = (visibleBookingMonth, bookings, selection = {}) => {
  const monthStart = new Date(visibleBookingMonth.getFullYear(), visibleBookingMonth.getMonth(), 1);
  const calendarStart = addDays(monthStart, -monthStart.getDay());
  const selectedStart = selection.start_date || "";
  const selectedEnd = selection.end_date || "";
  const singleDay = selection.pricing_policy === dayPricingPolicy;
  const lastSelectedNight = singleDay ? selectedStart : selectedEnd ? formatDateISO(addDays(parseIsoDate(selectedEnd), -1)) : "";

  return Array.from({ length: 42 }, (_, index) => {
    const date = addDays(calendarStart, index);
    const iso = formatDateISO(date);
    const status = bookings.reduce((selectedStatus, booking) => {
      if (!bookingOverlapsDay(booking, iso)) {
        return selectedStatus;
      }
      const resolvedStatus = booking.status === "open_override" ? "open" : booking.start_time ? "timed" : booking.status;
      if (bookingStatusPriority[resolvedStatus] > bookingStatusPriority[selectedStatus]) {
        return resolvedStatus;
      }
      return selectedStatus;
    }, "open");
    const isSelected = selectedStart && selectedEnd && !singleDay ? selectedStart <= iso && iso < selectedEnd : iso === selectedStart;

    return {
      iso,
      date,
      day: date.getDate(),
      isCurrentMonth: date.getMonth() === monthStart.getMonth(),
      status,
      isSelected,
      isSelectionStart: selectedStart === iso,
      isSelectionEnd: lastSelectedNight === iso,
    };
  });
};

export const paymentLabel = (booking) => {
  if (isInternalBooking(booking)) {
    return "Internal";
  }

  const status = booking.payment_status || "unpaid";
  if (status === "paid" && booking.paid_by && booking.paid_to) {
    return `Paid · ${booking.paid_by} → ${booking.paid_to}`;
  }
  if (status === "partial" && booking.paid_by && booking.paid_to) {
    return `Partial · ${booking.paid_by} → ${booking.paid_to}`;
  }
  return status.charAt(0).toUpperCase() + status.slice(1);
};
