export default function BookingDates({ form, dayRental, onChange, reservedSlots }) {
  return (
    <>
      <div className={dayRental ? "booking-day-inputs" : "booking-input-grid"}>
        <label className="field">
          <span>{dayRental ? "Date" : "Pick-up date"}</span>
          <input type="date" name="start_date" value={form.start_date} onChange={onChange} required />
        </label>
        {dayRental ? (
          <>
            <label className="field">
              <span>Pick-up time</span>
              <input type="time" name="start_time" value={form.start_time} onChange={onChange} required />
            </label>
            <label className="field">
              <span>Return time</span>
              <input type="time" name="end_time" value={form.end_time} onChange={onChange} required />
            </label>
          </>
        ) : (
          <label className="field">
            <span>Return date</span>
            <input type="date" name="end_date" value={form.end_date} onChange={onChange} required />
          </label>
        )}
      </div>
      {dayRental && reservedSlots.length > 0 && (
        <p className="booking-condition"><strong>Already booked</strong> · {reservedSlots.join(", ")}</p>
      )}
    </>
  );
}
