export const isRental = (trip) => String(trip?.user_name || "").trim().toLowerCase() === "vermietung";

export const rentalIsResolved = (trip, people) => isRental(trip)
  && trip.rental_amount_chf !== null && trip.rental_amount_chf !== undefined
  && Number.isFinite(Number(trip.rental_amount_chf)) && Number(trip.rental_amount_chf) >= 0
  && (trip.rental_received_by === "shared_pot" || people.includes(trip.rental_received_by));

// Derived records are never saved separately: one rental always produces at most one income.
export const rentalIncomeEntries = (trips, people) => trips.filter((trip) => rentalIsResolved(trip, people)).map((trip) => ({
  id: `rental:${trip.id}`,
  type: "income",
  amount_chf: Number(trip.rental_amount_chf),
  date: trip.timestamp,
  description: "Rental payment",
  category: "rental",
  bucket: "income",
  allocation_basis: "none",
  funding_account: trip.rental_received_by === "shared_pot" ? "shared_pot" : "personal",
  paid_by: trip.rental_received_by,
  affects_live_balance: true,
}));

export const rentalSummary = (trips, people) => {
  const rentals = trips.filter(isRental);
  return {
    receivedCHF: Math.round(rentals.filter((trip) => rentalIsResolved(trip, people)).reduce((sum, trip) => sum + Number(trip.rental_amount_chf), 0) * 100) / 100,
    openCount: rentals.filter((trip) => !rentalIsResolved(trip, people)).length,
  };
};
