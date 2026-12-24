import { useEffect, useMemo, useState } from "react";
import { messageFromApiPayload } from "../apiMessages";
import { formatSwissDate } from "../dateFormatting";
import { dialogText } from "../siteLanguage";
import {
  addDays,
  buildBookingCalendarCells,
  calculateBookingPreview,
  checkBookingAvailability,
  dayBaseCHF,
  dayKmRate,
  dayPricingPolicy,
  estimateDiesel,
  fallbackDieselPrice,
  validDistance,
  formatDateISO,
  isInternalBooking,
  monthLabel,
  parseIsoDate,
  paymentLabel,
  sharedOwnerNames,
  seasonalPricingPolicy,
  toMonthStart,
} from "./bookingUtils";
import BookingDates from "./BookingDates";
import BookingPrice, { RentalAmount } from "./BookingPrice";
import "./bookingPanel.css";

export const insuranceConfirmation = "I confirm that my private liability insurance covers driving other people’s vehicles (“Lenker fremder Fahrzeuge”).";

const initialBookingForm = {
  booking_type: "guest",
  internal_owner: sharedOwnerNames[0],
  start_date: "",
  end_date: "",
  start_time: "",
  end_time: "",
  status: "booked",
  guest_name: "",
  day_km: "",
  included_km_per_day: 200,
  include_cleaning_fee: true,
  pricing_policy: seasonalPricingPolicy,
  nightly_rate: undefined,
  cleaning_fee: 100,
  km_rate: 0.5,
  payment_status: "unpaid",
  paid_by: "",
  paid_to: "",
  notes: "",
  insurance_confirmed: false,
};

const bookingFormFromRecord = (booking) => {
  const isInternal = isInternalBooking(booking);

  return {
    booking_type: booking.status === "blocked" ? "block" : isInternal ? "internal" : booking.pricing_policy === dayPricingPolicy ? "day" : "guest",
    internal_owner: isInternal ? booking.guest_name || sharedOwnerNames[0] : sharedOwnerNames[0],
    start_date: booking.start_date || "",
    end_date: booking.end_date || "",
    start_time: booking.start_time || "",
    end_time: booking.end_time || "",
    status: isInternal ? "booked" : booking.status || "booked",
    guest_name: isInternal ? "" : booking.guest_name || "",
    day_km: isInternal || booking.km_pending || booking.status === "blocked" ? "" : String(booking.day_km ?? 0),
    included_km_per_day: booking.included_km_per_day ?? 0,
    include_cleaning_fee: isInternal ? false : booking.cleaning_fee_included ?? Number(booking.cleaning_fee || 0) > 0,
    pricing_policy: booking.pricing_policy || "fixed",
    nightly_rate: booking.nightly_rate ?? 100,
    cleaning_fee: Number(booking.cleaning_fee) > 0 ? Number(booking.cleaning_fee) : 100,
    km_rate: booking.km_rate ?? 0.5,
    payment_status: isInternal ? "unpaid" : booking.payment_status || "unpaid",
    paid_by: isInternal ? "" : booking.paid_by || "",
    paid_to: isInternal ? "" : booking.paid_to || "",
    notes: booking.notes || "",
  };
};

const sortBookingsByDate = (items) =>
  [...items].sort((left, right) => {
    if ((left.start_date || "") === (right.start_date || "")) {
      return (left.start_time || "").localeCompare(right.start_time || "") || (left.id || "").localeCompare(right.id || "");
    }
    return (left.start_date || "").localeCompare(right.start_date || "");
  });

export default function BookingPanel({ apiBaseUrl, canViewBookingDetails = false, people = [], photo = null }) {
  const [bookingForm, setBookingForm] = useState(initialBookingForm);
  const [bookingStage, setBookingStage] = useState("estimate");
  const [confirmedDayRental, setConfirmedDayRental] = useState(false);
  const [bookingEditId, setBookingEditId] = useState("");
  const [bookingStatus, setBookingStatus] = useState({ state: "idle", message: "" });
  const [dieselPrice, setDieselPrice] = useState(fallbackDieselPrice);
  const [bookings, setBookings] = useState([]);
  const [bookingTableState, setBookingTableState] = useState({ state: "loading", message: "Loading bookings..." });
  const [bookingMonth, setBookingMonth] = useState(() => toMonthStart(new Date()));

  const visibleBookingMonth = useMemo(() => toMonthStart(bookingMonth), [bookingMonth]);
  const isDayRental = bookingForm.booking_type === "day";
  const isInternalForm = bookingForm.booking_type === "internal";
  const isBlockForm = bookingForm.booking_type === "block";
  const isNoChargeForm = isInternalForm || isBlockForm;
  const bookingPreview = useMemo(
    () =>
      calculateBookingPreview(
        bookingForm.start_date,
        bookingForm.end_date,
        isNoChargeForm && bookingStage === "manage" ? 0 : bookingForm.day_km,
        isNoChargeForm && bookingStage === "manage" ? false : bookingForm.include_cleaning_fee,
        isNoChargeForm && bookingStage === "manage"
          ? { nightlyRate: 0, cleaningFee: 0, kmRate: 0, includedKmPerDay: 0 }
          : { includedKmPerDay: bookingForm.included_km_per_day, pricingPolicy: bookingForm.pricing_policy, nightlyRate: bookingForm.nightly_rate, cleaningFee: bookingForm.cleaning_fee, kmRate: bookingForm.km_rate },
      ),
    [bookingForm.start_date, bookingForm.end_date, bookingForm.day_km, bookingForm.include_cleaning_fee, bookingForm.included_km_per_day, bookingForm.pricing_policy, bookingForm.nightly_rate, bookingForm.cleaning_fee, bookingForm.km_rate, isNoChargeForm, bookingStage],
  );
  const availability = checkBookingAvailability(
    bookingForm.start_date, bookingForm.end_date, bookings, bookingEditId, isDayRental ? bookingForm : null,
  );
  const reservedSlots = isDayRental ? bookings
    .filter((entry) => entry.id !== bookingEditId && entry.start_date === bookingForm.start_date && entry.start_time && entry.status === "booked")
    .map((entry) => `${entry.start_time}–${entry.end_time}`) : [];
  const hasEstimatedKm = validDistance(bookingForm.day_km);
  const diesel = estimateDiesel(bookingForm.day_km, dieselPrice.chf_per_liter);
  const canContinueBooking = bookingTableState.state === "success" && availability.state === "available"
    && (bookingForm.day_km === "" || hasEstimatedKm);
  const calendarCells = useMemo(
    () => buildBookingCalendarCells(visibleBookingMonth, bookings, bookingForm),
    [visibleBookingMonth, bookings, bookingForm],
  );
  const paymentPeople = useMemo(() => [...new Set([...sharedOwnerNames, ...people.filter(Boolean)])], [people]);
  const isEditingBooking = Boolean(bookingEditId);
  const showPaymentPeople = !isNoChargeForm && bookingForm.payment_status !== "unpaid";

  const loadBookings = async () => {
    if (!apiBaseUrl) {
      setBookingTableState({
        state: "error",
        message: "Missing VITE_API_URL configuration. Set it to your API Gateway URL and rebuild.",
      });
      return;
    }

    setBookingTableState({ state: "loading", message: "Loading bookings..." });

    try {
      const query = new URLSearchParams({ visibility: canViewBookingDetails ? "owner" : "availability" });
      const response = await fetch(`${apiBaseUrl}/bookings?${query.toString()}`);
      const payload = await response.json();

      if (!response.ok) {
        setBookingTableState({ state: "error", message: payload.error || "Could not load bookings." });
        return;
      }

      setBookings(Array.isArray(payload.items) ? sortBookingsByDate(payload.items) : []);
      setBookingTableState({ state: "success", message: "" });
    } catch (_error) {
      setBookingTableState({ state: "error", message: "Network error while loading bookings." });
    }
  };

  useEffect(() => {
    loadBookings();
  }, [apiBaseUrl, canViewBookingDetails]);

  useEffect(() => {
    if (!apiBaseUrl) return;
    const controller = new AbortController();
    fetch(`${apiBaseUrl}/bookings/diesel-price`, { signal: controller.signal })
      .then((response) => response.status === 200 ? response.json() : null)
      .then((price) => {
        if (price?.date >= fallbackDieselPrice.date && Number.isFinite(price.chf_per_liter) && price.chf_per_liter > 0) {
          setDieselPrice(price);
        }
      })
      .catch(() => { /* Keep the dated TCS fallback if the lookup fails. */ });
    return () => controller.abort();
  }, [apiBaseUrl]);

  const handleBookingChange = (event) => {
    const { name, type, checked, value } = event.currentTarget;

    if (name === "booking_type") {
      if (value === bookingForm.booking_type) return;
      const nextIsInternal = value === "internal" || value === "block";
      const day = value === "day";
      setBookingStatus({ state: "idle", message: "" });
      setBookingForm((prev) => ({
        ...prev,
        booking_type: value,
        internal_owner: prev.internal_owner || sharedOwnerNames[0],
        status: value === "block" ? "blocked" : "booked",
        guest_name: nextIsInternal ? "" : prev.guest_name,
        day_km: nextIsInternal ? "" : prev.day_km,
        end_date: day ? prev.start_date : prev.booking_type === "day" ? "" : prev.end_date,
        start_time: "",
        end_time: "",
        pricing_policy: day ? dayPricingPolicy : seasonalPricingPolicy,
        nightly_rate: undefined,
        included_km_per_day: day ? 0 : 200,
        cleaning_fee: day ? 0 : 100,
        include_cleaning_fee: !day && !nextIsInternal,
        km_rate: day ? dayKmRate : 0.5,
        payment_status: nextIsInternal ? "unpaid" : prev.payment_status,
        paid_by: nextIsInternal ? "" : prev.paid_by,
        paid_to: nextIsInternal ? "" : prev.paid_to,
      }));
      return;
    }

    setBookingForm((prev) => ({
      ...prev,
      [name]: type === "checkbox" ? checked : value,
      ...(name === "start_date" && isDayRental ? { end_date: value } : {}),
      ...(name === "payment_status" && value === "unpaid" ? { paid_by: "", paid_to: "" } : {}),
    }));
    if (name === "start_date" && value) setBookingMonth(toMonthStart(parseIsoDate(value)));
    if (bookingStage === "booking" && ["start_date", "end_date", "day_km"].includes(name)) setBookingStage("estimate");
  };

  const handleBookingDayClick = (cell) => {
    if (!canViewBookingDetails && !(isDayRental && bookingStage === "estimate")) {
      return;
    }

    setBookingMonth(toMonthStart(cell.date));
    if (bookingStage === "booking") setBookingStage("estimate");
    setBookingStatus({ state: "idle", message: "" });
    setBookingForm((prev) => {
      if (isDayRental) return { ...prev, start_date: cell.iso, end_date: cell.iso };
      if (!prev.start_date || prev.end_date) {
        return { ...prev, start_date: cell.iso, end_date: "" };
      }

      if (cell.iso < prev.start_date) {
        return { ...prev, start_date: cell.iso, end_date: formatDateISO(addDays(parseIsoDate(prev.start_date), 1)) };
      }

      return { ...prev, end_date: formatDateISO(addDays(parseIsoDate(cell.iso), 1)) };
    });
  };

  const handleCancelBookingEdit = () => {
    setBookingEditId("");
    setBookingForm(initialBookingForm);
    setBookingStatus({ state: "idle", message: "" });
    setBookingStage("estimate");
  };

  const startAdminBooking = (type) => {
    setBookingEditId("");
    setBookingForm({ ...initialBookingForm, booking_type: type, status: type === "block" ? "blocked" : "booked", include_cleaning_fee: false });
    setBookingStatus({ state: "idle", message: "" });
    setBookingStage("manage");
  };

  const handleEditBooking = (booking) => {
    setBookingEditId(booking.id);
    setBookingForm(bookingFormFromRecord(booking));
    setBookingMonth(toMonthStart(parseIsoDate(booking.start_date || formatDateISO(new Date()))));
    setBookingStatus({ state: "idle", message: "" });
    setBookingStage("manage");
  };

  const handleDeleteBooking = async (booking) => {
    if (!apiBaseUrl) {
      setBookingStatus({ state: "error", message: "Missing VITE_API_URL configuration. Set it to your API Gateway URL and rebuild." });
      return;
    }
    const label = booking.guest_name || `${formatSwissDate(booking.start_date)} to ${formatSwissDate(booking.end_date)}`;
    if (!window.confirm(dialogText(`Delete booking for ${label}? This cannot be undone.`))) {
      return;
    }
    setBookingStatus({ state: "loading", message: "Deleting booking..." });

    try {
      const response = await fetch(`${apiBaseUrl}/bookings/${encodeURIComponent(booking.id)}`, { method: "DELETE" });
      const payload = await response.json();
      if (!response.ok) {
        setBookingStatus({ state: "error", message: messageFromApiPayload(payload, "Could not delete booking.") });
        return;
      }
      if (bookingEditId === booking.id) {
        setBookingEditId("");
        setBookingForm(initialBookingForm);
        setBookingStage("estimate");
      }
      setBookingStatus({ state: "success", message: "Booking deleted." });
      await loadBookings();
    } catch (_error) {
      setBookingStatus({ state: "error", message: "Network error while deleting booking." });
    }
  };

  const handleBookingSubmit = async (event) => {
    event.preventDefault();
    if (!canContinueBooking || (!isNoChargeForm && !bookingForm.guest_name.trim())) {
      setBookingStatus({ state: "error", message: "Check availability and booking details before saving." });
      return;
    }
    if (bookingStage === "booking" && !bookingForm.insurance_confirmed) {
      setBookingStatus({ state: "error", message: "Please confirm your liability insurance before booking." });
      return;
    }
    setBookingStatus({ state: "loading", message: isEditingBooking ? "Saving booking changes..." : "Saving booking..." });

    try {
      if (!apiBaseUrl) {
        setBookingStatus({
          state: "error",
          message: "Missing VITE_API_URL configuration. Set it to your API Gateway URL and rebuild.",
        });
        return;
      }

      const notes = bookingForm.notes.trim() || undefined;
      const bookingPayload = isNoChargeForm
        ? {
            start_date: bookingForm.start_date,
            end_date: bookingForm.end_date,
            status: isBlockForm ? "blocked" : "booked",
            guest_name: isBlockForm ? undefined : bookingForm.internal_owner,
            day_km: 0,
            included_km_per_day: 0,
            nightly_rate: 0,
            cleaning_fee_included: false,
            cleaning_fee: 0,
            km_rate: 0,
            payment_status: "unpaid",
            notes,
          }
        : {
            start_date: bookingForm.start_date,
            end_date: bookingForm.end_date,
            start_time: isDayRental ? bookingForm.start_time : undefined,
            end_time: isDayRental ? bookingForm.end_time : undefined,
            status: bookingForm.status,
            guest_name: bookingForm.guest_name.trim() || undefined,
            day_km: hasEstimatedKm ? Number(bookingForm.day_km) : undefined,
            included_km_per_day: Number(bookingForm.included_km_per_day),
            pricing_policy: bookingForm.pricing_policy,
            nightly_rate: bookingForm.pricing_policy === "fixed" ? bookingForm.nightly_rate : undefined,
            cleaning_fee_included: bookingForm.include_cleaning_fee,
            cleaning_fee: bookingForm.include_cleaning_fee ? Number(bookingForm.cleaning_fee) : 0,
            km_rate: Number(bookingForm.km_rate),
            payment_status: bookingStage === "booking" ? "unpaid" : bookingForm.payment_status,
            paid_by: showPaymentPeople ? bookingForm.paid_by.trim() || undefined : undefined,
            paid_to: showPaymentPeople ? bookingForm.paid_to.trim() || undefined : undefined,
            notes,
          };

      const response = await fetch(isEditingBooking ? `${apiBaseUrl}/bookings/${encodeURIComponent(bookingEditId)}` : `${apiBaseUrl}/bookings`, {
        method: isEditingBooking ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(bookingPayload),
      });
      const payload = await response.json();

      if (!response.ok) {
        setBookingStatus({
          state: "error",
          message: messageFromApiPayload(payload, `Could not ${isEditingBooking ? "update" : "create"} booking.`),
        });
        return;
      }

      setBookingStatus({
        state: "success",
        message: isNoChargeForm
          ? `Saved ${isBlockForm ? "date block" : "internal booking"} · ${payload.nights ?? bookingPreview.nights} days`
          : <>
              <span>{isDayRental ? "Day rental" : "Van rental"}</span> · {formatSwissDate(payload.start_date)}
              {isDayRental ? ` · ${payload.start_time}–${payload.end_time}` : ` – ${formatSwissDate(payload.end_date)}`}
              {" · "}<RentalAmount total={payload.estimate_total} kmKnown={!payload.km_pending} />
            </>,
      });
      if (canViewBookingDetails) {
        setBookingEditId(payload.id);
        setBookingForm(bookingFormFromRecord(payload));
        setBookingStage("manage");
      } else {
        setConfirmedDayRental(isDayRental);
        setBookingForm(initialBookingForm);
        setBookingStage("confirmed");
      }
      await loadBookings();
    } catch (_error) {
      setBookingStatus({ state: "error", message: "Network error while saving booking." });
    }
  };

  const noticeForDayRental = bookingStage === "confirmed" ? confirmedDayRental : isDayRental;
  const dateFields = <BookingDates form={bookingForm} dayRental={isDayRental} onChange={handleBookingChange} reservedSlots={reservedSlots} />;
  const availabilityState = bookingTableState.state === "success" ? availability.state : bookingTableState.state;
  const availabilityMessages = {
    loading: "Checking availability…",
    error: `Availability unavailable: ${bookingTableState.message}`,
    incomplete: isDayRental ? "Choose a date and both times." : "Choose pick-up and return dates to check availability.",
    invalid: isDayRental ? "Return time must be after pick-up." : "Return must be after pick-up.",
    unavailable: isDayRental ? "This time is already booked or blocked." : "These dates are already booked or blocked. Please choose other dates.",
    available: isDayRental ? "This time slot is available." : "These dates are available.",
  };
  const availabilityNotice = (
    <div className={`booking-availability ${availabilityState}`} role="status">{availabilityMessages[availabilityState]}</div>
  );

  return (
    <div className="panel-grid">
      <section className="card booking-flow">
        <header className={photo ? "booking-header-photo" : undefined}>
          {photo}
          <div>
            <p className="eyebrow">Booking</p>
            <h1>{bookingStage === "estimate" ? "Check dates and price" : bookingStage === "booking" ? "Make your booking" : bookingStage === "confirmed" ? "Your booking is saved" : "Booking details"}</h1>
            {bookingStage === "manage"
              ? <p className="subtitle">Update the booking, payment and final kilometres here.</p>
              : noticeForDayRental
                ? <p className="booking-tank">Diesel is included in the price per kilometre.</p>
                : <p className="booking-tank">You get the van with a full tank. Please fill up with diesel before returning it.</p>}
          </div>
        </header>

        {bookingStage === "confirmed" && <div className="booking-step"><p className="subtitle">Your dates are reserved. The van team handles payment and any changes to your booking.</p><button type="button" className="cancel" onClick={() => { setBookingStage("estimate"); setBookingStatus({ state: "idle", message: "" }); }}>Check another trip</button></div>}
        {bookingStage === "estimate" && (
          <div className="booking-mode" role="group" aria-label="Rental type">
            <button type="button" name="booking_type" value="guest" aria-pressed={!isDayRental} onClick={handleBookingChange}>Overnight</button>
            <button type="button" name="booking_type" value="day" aria-pressed={isDayRental} onClick={handleBookingChange}>Day rental</button>
          </div>
        )}
        {bookingStage === "estimate" && isDayRental && (
          <div className="booking-seasonal-rates">
            <div><span>Day rental</span><strong>CHF {dayBaseCHF} + CHF {dayKmRate.toFixed(2)}/km</strong></div>
          </div>
        )}
        {bookingStage === "estimate" && !isDayRental && (
          <div className="booking-seasonal-rates" aria-label="Nightly rates">
            <div><span>November–March</span><strong>CHF 75 / night</strong></div>
            <div><span>April–October</span><strong>CHF 100 / night</strong></div>
            <p>Each rental day includes 200 km. The return date is not charged.</p>
          </div>
        )}

        {bookingStage === "estimate" && (
          <div className="booking-step">
            <p className="booking-step-label">Step 1 of 2 · Estimate</p>
            {dateFields}
            <label className="field">
              <span>Estimated km (optional)</span>
              <input type="number" name="day_km" value={bookingForm.day_km} onChange={handleBookingChange} min="0" step="1" placeholder="For the whole trip" />
            </label>
            {bookingForm.day_km !== "" && !hasEstimatedKm && <p className="booking-condition" role="alert">Enter whole kilometres, 0 or more.</p>}
            {availabilityNotice}
            {(isDayRental || bookingPreview.nights > 0) && (
              <BookingPrice preview={bookingPreview} dayRental={isDayRental} diesel={diesel} price={dieselPrice} />
            )}
            <div className="form-actions">
              <button type="button" className="submit" disabled={!canContinueBooking} onClick={() => { setBookingStatus({ state: "idle", message: "" }); setBookingStage("booking"); }}>
                Continue to booking
              </button>
            </div>
          </div>
        )}

        {bookingStage === "booking" && (
          <form className="form booking-step" onSubmit={handleBookingSubmit}>
            <p className="booking-step-label">Step 2 of 2 · Booking</p>
            <div className="booking-recap">
              <strong>{isDayRental
                ? `${formatSwissDate(bookingForm.start_date)} · ${bookingForm.start_time}–${bookingForm.end_time}`
                : `${formatSwissDate(bookingForm.start_date)} to ${formatSwissDate(bookingForm.end_date)}`}</strong>
              <span><span>Van rental</span> · <RentalAmount total={bookingPreview.total} kmKnown={hasEstimatedKm} /></span>
              {isDayRental && <small>CHF {dayBaseCHF} + CHF {dayKmRate.toFixed(2)}/km</small>}
              {!isDayRental && <small><span>Diesel at the pump</span> · {hasEstimatedKm ? `≈ CHF ${diesel.toFixed(2)} (${bookingForm.day_km} km)` : "?"}</small>}
            </div>
            <label className="field">
              <span>Guest name</span>
              <input type="text" name="guest_name" value={bookingForm.guest_name} onChange={handleBookingChange} required />
            </label>
            <label className="field">
              <span>Note for this booking (optional)</span>
              <input type="text" name="notes" value={bookingForm.notes} onChange={handleBookingChange} />
            </label>
            <label className="checkbox-row booking-insurance">
              <input type="checkbox" name="insurance_confirmed" checked={bookingForm.insurance_confirmed} onChange={handleBookingChange} required />
              <span>{insuranceConfirmation}</span>
            </label>
            <p className="booking-condition">{canViewBookingDetails ? "You can record payment and final kilometres after saving." : "The van team will arrange payment and record the final kilometres after your trip."}</p>
            <div className="form-actions">
              <button className="submit" type="submit" disabled={bookingStatus.state === "loading" || !canContinueBooking}>
                {bookingStatus.state === "loading" ? "Saving…" : "Confirm booking"}
              </button>
              <button type="button" className="cancel" onClick={() => setBookingStage("estimate")}>Back to estimate</button>
            </div>
          </form>
        )}

        {bookingStage === "manage" && canViewBookingDetails && (
          <form className="form booking-step" onSubmit={handleBookingSubmit}>
            <p className="booking-step-label">{isEditingBooking ? "After booking · Update details" : "Owner entry"}</p>
            <label className="field">
              <span>Entry type</span>
              <select name="booking_type" value={bookingForm.booking_type} onChange={handleBookingChange}>
                <option value="guest">Overnight</option>
                <option value="day">Day rental</option>
                <option value="internal">Internal use</option>
                <option value="block">Block dates</option>
              </select>
            </label>
            {dateFields}
            {availabilityNotice}
            {isInternalForm && (
              <label className="field">
                <span>Mitinhaber</span>
                <select name="internal_owner" value={bookingForm.internal_owner} onChange={handleBookingChange}>
                  {sharedOwnerNames.map((owner) => <option key={owner} value={owner}>{owner}</option>)}
                </select>
              </label>
            )}
            {!isNoChargeForm && (
              <>
                {bookingForm.pricing_policy === "fixed" && (
                  <div className="booking-agreed-rate">
                    <p><span>Agreed nightly rate</span>: CHF {Number(bookingForm.nightly_rate).toFixed(2)}</p>
                    <button type="button" className="table-btn" onClick={() => setBookingForm((current) => ({ ...current, pricing_policy: seasonalPricingPolicy, nightly_rate: undefined }))}>Apply current seasonal rates</button>
                  </div>
                )}
                <label className="field"><span>Guest name</span><input type="text" name="guest_name" value={bookingForm.guest_name} onChange={handleBookingChange} required /></label>
                <label className="field"><span>{isEditingBooking ? "Actual or latest estimated total km" : "Estimated total km"}</span><input type="number" name="day_km" value={bookingForm.day_km} onChange={handleBookingChange} min="0" step="1" placeholder="For the whole trip" /></label>
                {!isDayRental && <label className="checkbox-row"><input type="checkbox" name="include_cleaning_fee" checked={bookingForm.include_cleaning_fee} onChange={handleBookingChange} /><span>Include CHF 100 cleaning fee</span></label>}
                <label className="field">
                  <span>Payment status</span>
                  <select name="payment_status" value={bookingForm.payment_status} onChange={handleBookingChange}>
                    <option value="unpaid">Unpaid</option><option value="partial">Partially paid</option><option value="paid">Paid</option>
                  </select>
                </label>
                {showPaymentPeople && (
                  <>
                    <label className="field"><span>Paid by</span><input list="booking-people" type="text" name="paid_by" value={bookingForm.paid_by} onChange={handleBookingChange} placeholder="Guest or person" /></label>
                    <label className="field"><span>Paid to</span><input list="booking-people" type="text" name="paid_to" value={bookingForm.paid_to} onChange={handleBookingChange} placeholder="Owner/person" /></label>
                    <datalist id="booking-people">{paymentPeople.map((person) => <option key={person} value={person} />)}</datalist>
                  </>
                )}
              </>
            )}
            <label className="field"><span>Notes (optional)</span><input type="text" name="notes" value={bookingForm.notes} onChange={handleBookingChange} /></label>
            <article className="summary-card">
              <p className="summary-label">{isNoChargeForm ? "Days reserved" : "Current total"}</p>
              <p className="summary-value">{isNoChargeForm ? `${bookingPreview.nights} days` : <RentalAmount total={bookingPreview.total} kmKnown={hasEstimatedKm} />}</p>
              {!isNoChargeForm && bookingPreview.nightlyBreakdown.map((item) => <p className="summary-hint" key={item.season}>{`${item.nights} ${item.nights === 1 ? "night" : "nights"} × CHF ${item.rate}`}</p>)}
              {isDayRental && <p className="summary-hint">CHF {dayBaseCHF} + {hasEstimatedKm ? bookingForm.day_km : "?"} km × CHF {dayKmRate.toFixed(2)}</p>}
              {!isNoChargeForm && !isDayRental && <p className="summary-hint"><span>{`${bookingPreview.includedKm} km included`}</span> · <span>{hasEstimatedKm ? `${bookingPreview.extraKm} extra km` : "?"}</span> · <span>{bookingForm.include_cleaning_fee ? `CHF ${bookingPreview.cleaningFee.toFixed(2)} cleaning` : "no cleaning fee"}</span>{Number(bookingForm.included_km_per_day) === 0 && <> · <span>earlier km pricing</span></>}</p>}
            </article>
            <div className="form-actions">
              <button className="submit" type="submit" disabled={bookingStatus.state === "loading" || !canContinueBooking}>{bookingStatus.state === "loading" ? "Saving…" : isEditingBooking ? "Save changes" : "Save entry"}</button>
              <button type="button" className="cancel" onClick={handleCancelBookingEdit}>Back to estimate</button>
            </div>
          </form>
        )}
        {bookingStatus.state !== "idle" && <div className={`status ${bookingStatus.state}`} role="status">{bookingStatus.message}</div>}
        {canViewBookingDetails && bookingStage === "estimate" && (
          <div className="booking-owner-actions">
            <span>Owner tools</span>
            <button type="button" className="table-btn" onClick={() => startAdminBooking("internal")}>Record internal use</button>
            <button type="button" className="table-btn" onClick={() => startAdminBooking("block")}>Block dates</button>
          </div>
        )}
      </section>

      <section className="card table-card">
        <header className="calendar-header">
          <div>
            <p className="eyebrow">Availability</p>
            <h2>{monthLabel(visibleBookingMonth)}</h2>
          </div>
          <div className="calendar-nav">
            <button type="button" className="table-btn" onClick={() => setBookingMonth((prev) => new Date(prev.getFullYear(), prev.getMonth() - 1, 1))}>
              Prev
            </button>
            <button type="button" className="table-btn" onClick={() => setBookingMonth((prev) => new Date(prev.getFullYear(), prev.getMonth() + 1, 1))}>
              Next
            </button>
          </div>
        </header>

        <div className="booking-legend">
          <span className="legend-pill open">Open</span>
          <span className="legend-pill booked">Booked</span>
          <span className="legend-pill blocked">Blocked</span>
          {calendarCells.some((cell) => cell.status === "timed") && <span className="legend-pill timed">Partly booked</span>}
        </div>

        {bookingTableState.state === "error" ? (
          <div className="status error">{bookingTableState.message}</div>
        ) : (
          <div className="calendar-grid" role="grid" aria-label="Booking calendar">
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((weekday) => (
              <div key={weekday} className="weekday-cell">
                {weekday}
              </div>
            ))}
            {calendarCells.map((cell) => {
              const className = `day-cell ${cell.status} ${cell.isCurrentMonth ? "" : "outside"} ${cell.isSelected ? "selected" : ""} ${
                cell.isSelectionStart ? "selection-start" : ""
              } ${cell.isSelectionEnd ? "selection-end" : ""}`.trim();
              const ariaLabel = `${formatSwissDate(cell.iso)}: ${cell.status}${cell.isSelected ? ", selected" : ""}`;

              return canViewBookingDetails || (isDayRental && bookingStage === "estimate") ? (
                <button
                  key={cell.iso}
                  type="button"
                  className={className}
                  role="gridcell"
                  aria-label={ariaLabel}
                  aria-pressed={cell.isSelected}
                  onClick={() => handleBookingDayClick(cell)}
                >
                  <span>{cell.day}</span>
                </button>
              ) : (
                <div key={cell.iso} className={className} role="gridcell" aria-label={ariaLabel}>
                  <span>{cell.day}</span>
                </div>
              );
            })}
          </div>
        )}

        {canViewBookingDetails && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Start</th>
                  <th>End</th>
                  <th>Status</th>
                  <th>Type</th>
                  <th>Owner / Guest</th>
                  <th>Days</th>
                  <th>Estimate CHF</th>
                  <th>Payment</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {bookings.length === 0 ? (
                  <tr>
                    <td colSpan="9" className="empty-cell">
                      {bookingTableState.state === "loading" ? "Loading..." : "No rentals yet."}
                    </td>
                  </tr>
                ) : (
                  bookings.map((booking) => {
                    const bookingIsBlocked = booking.status === "blocked";
                    const bookingIsInternal = !bookingIsBlocked && isInternalBooking(booking);

                    return (
                      <tr key={booking.id}>
                        <td>{formatSwissDate(booking.start_date)} {booking.start_time}</td>
                        <td>{formatSwissDate(booking.end_date)} {booking.end_time}</td>
                        <td>{booking.status}</td>
                        <td>
                          <span className={`booking-type-pill ${bookingIsBlocked ? "blocked" : bookingIsInternal ? "internal" : "guest"}`}>{bookingIsBlocked ? "Blocked" : bookingIsInternal ? "Internal" : booking.start_time ? "Day rental" : "Guest"}</span>
                        </td>
                        <td data-no-translate="">{booking.guest_name || "—"}</td>
                        <td>{booking.start_time ? 1 : booking.nights}</td>
                        <td>{bookingIsBlocked ? "—" : bookingIsInternal ? "Internal" : `${booking.km_pending ? "From " : ""}${Number(booking.estimate_total || 0).toFixed(2)}`}</td>
                        <td>{bookingIsBlocked ? "—" : paymentLabel(booking)}</td>
                        <td>
                          <div className="row-actions">
                            <button type="button" className="table-btn" onClick={() => handleEditBooking(booking)}>
                              Edit
                            </button>
                            <button type="button" className="table-btn danger" onClick={() => handleDeleteBooking(booking)}>
                              Delete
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
  );
}
