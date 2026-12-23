import { formatSwissDate } from "../dateFormatting";
import { dayBaseCHF, dayKmRate, litersPer100Km } from "./bookingUtils";

const chf = (value) => value == null ? "?" : `CHF ${value.toFixed(2)}`;

export function RentalAmount({ total, kmKnown }) {
  return kmKnown ? chf(total) : `From ${chf(total)}`;
}

export default function BookingPrice({ preview, dayRental, diesel, price }) {
  const kmKnown = diesel != null;
  const rate = chf(dayRental ? dayKmRate : 0.5);
  return (
    <article className="booking-price" aria-label="Price estimate">
      <h2>Price estimate</h2>
      <dl>
        {dayRental ? (
          <div><dt>Flat fee</dt><dd>{chf(dayBaseCHF)}</dd></div>
        ) : (
          <>
            {preview.nightlyBreakdown.map((item) => (
              <div key={item.season}>
                <dt>{`${item.nights} ${item.nights === 1 ? "night" : "nights"} × CHF ${item.rate}`}
                  <small className="booking-rate-season">{item.season === "winter" ? "November–March" : item.season === "summer" ? "April–October" : "Agreed nightly rate"}</small>
                </dt>
                <dd>{chf(item.cost)}</dd>
              </div>
            ))}
            <div><dt>Standard cleaning fee</dt><dd>{chf(preview.cleaningFee)}</dd></div>
            <div><dt>Included distance</dt><dd>{preview.includedKm} km</dd></div>
          </>
        )}
        <div>
          <dt>
            {dayRental ? "Distance" : "Extra distance"}
            <small className="booking-rate-season">{kmKnown ? `${preview.extraKm} km × ${rate}` : `${rate}/km`}</small>
          </dt>
          <dd>{chf(kmKnown ? preview.extraKmCost : null)}</dd>
        </div>
        <div className="booking-total">
          <dt>Van rental</dt><dd><RentalAmount total={preview.total} kmKnown={kmKnown} /></dd>
        </div>
        {!dayRental && <div>
          <dt>Diesel at the pump
            <small className="booking-rate-season">{litersPer100Km} L/100 km · {chf(price.chf_per_liter)}/L</small>
            <small className="booking-rate-season"><a href="https://www.tcs.ch/de/camping-reisen/reiseinformationen/wissenswertes/fahrkosten-gebuehren/benzinpreise-schweiz.php" target="_blank" rel="noreferrer">TCS · {formatSwissDate(price.date)}</a></small>
          </dt>
          <dd>{chf(diesel)}</dd>
        </div>}
        {!dayRental && kmKnown && <div className="booking-total"><dt>Estimated cost with diesel</dt><dd>{chf(preview.total + diesel)}</dd></div>}
      </dl>
      <p>{kmKnown ? "The final rental price depends on the kilometres driven." : dayRental ? "Enter your estimated km to see the full price." : "Enter your estimated km to include diesel and mileage costs."}</p>
    </article>
  );
}
