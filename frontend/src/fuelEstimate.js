const round2 = (value) => Math.round((value + Number.EPSILON) * 100) / 100;

export const loggedKmInPeriod = (trips, startDate, endDate) => {
  if (!startDate || !endDate || endDate < startDate) return 0;
  return round2(trips.reduce((sum, trip) => {
    const date = formatZurichDateISO(trip.timestamp);
    if (date < startDate || date > endDate) return sum;
    const distance = Number(trip.delta_km ?? (Number(trip.end_km) - Number(trip.start_km)));
    return sum + (Number.isFinite(distance) && distance > 0 ? distance : 0);
  }, 0));
};

export const suggestFuelAssumptions = (entries, intervals) => {
  const measured = entries.filter((entry) => !entry.missed && !entry.estimated && entry.liters > 0 && entry.cost_chf > 0);
  const totalLiters = measured.reduce((sum, entry) => sum + entry.liters, 0);
  const price = totalLiters > 0
    ? measured.reduce((sum, entry) => sum + entry.cost_chf, 0) / totalLiters
    : 1.85;
  const trusted = intervals.filter((interval) => !interval.suspicious && interval.interval_distance_km > 0);
  const distance = trusted.reduce((sum, interval) => sum + interval.interval_distance_km, 0);
  const consumption = distance > 0
    ? trusted.reduce((sum, interval) => sum + interval.liters, 0) / distance * 100
    : 12;
  return { priceCHFPerLiter: round2(price), litersPer100Km: round2(consumption), priceFromHistory: totalLiters > 0, consumptionFromHistory: distance > 0 };
};

export const calculateFuelEstimate = ({ km, litersPer100Km, priceCHFPerLiter, paidCHF }) => {
  const distance = Number(km);
  const consumption = Number(litersPer100Km);
  const price = Number(priceCHFPerLiter);
  const paid = paidCHF === "" || paidCHF === null ? null : Number(paidCHF);
  if (!(distance > 0 && consumption > 0 && price > 0) || (paid !== null && !(paid > 0))) return null;
  const suggestedLiters = distance * consumption / 100;
  const suggestedCHF = round2(suggestedLiters * price);
  return {
    suggestedLiters: round2(suggestedLiters),
    suggestedCHF,
    savedCHF: paid === null ? null : round2(paid),
    estimatedLiters: paid === null ? round2(suggestedLiters) : round2(paid / price),
    impliedLitersPer100Km: paid === null ? round2(consumption) : round2((paid / price) / distance * 100),
  };
};
import { formatZurichDateISO } from "./dateFormatting";
