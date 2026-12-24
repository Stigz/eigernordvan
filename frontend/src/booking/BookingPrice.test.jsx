import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import BookingPrice from "./BookingPrice";
import BookingDates from "./BookingDates";
import BookingPanel, { insuranceConfirmation } from "./BookingPanel";
import { calculateBookingPreview, dayPricingPolicy, estimateDiesel } from "./bookingUtils";
import { translateText } from "../siteLanguage";

const date = "2027-04-01";
const price = { date: "2026-12-17", chf_per_liter: 2.12 };
const renderPrice = (km, dayRental) => {
  const preview = calculateBookingPreview(date, dayRental ? date : "2027-04-02", km, true,
    dayRental ? { pricingPolicy: dayPricingPolicy } : {});
  return renderToStaticMarkup(
    <BookingPrice preview={preview} dayRental={dayRental} price={price} diesel={estimateDiesel(km, price.chf_per_liter)} />,
  );
};

describe("guest booking", () => {
  it("shows the fuel policy up front and offers day rental with optional km", () => {
    const html = renderToStaticMarkup(<BookingPanel />);
    expect(html).toContain("full tank");
    expect(html).toContain("fill up with diesel before returning");
    expect(html).toContain("Day rental");
    expect(html).toContain("Estimated km (optional)");
    expect(translateText("Day rental")).toBe("Tagesmiete");
    expect(translateText("From CHF 10.00")).toBe("Ab CHF 10.00");
  });

  it("asks for the liability cover in German", () => {
    expect(translateText(insuranceConfirmation)).toBe("Ich bestätige, dass meine Privathaftpflicht «Lenker fremder Fahrzeuge» abdeckt.");
  });

  it("asks for one date, two times and lists occupied hours", () => {
    const html = renderToStaticMarkup(<BookingDates form={{ start_date: date, start_time: "", end_time: "" }}
      onChange={() => {}} dayRental reservedSlots={["09:00–11:30"]} />);
    expect(html.match(/type="time"/g)).toHaveLength(2);
    expect(html.match(/type="date"/g)).toHaveLength(1);
    expect(html).toContain("09:00–11:30");
    expect(html).not.toContain("end_date");
  });

  it("distinguishes an unknown distance from an explicit zero", () => {
    for (const day of [true, false]) {
      const html = renderPrice("", day);
      expect(html).toContain("<dd>?</dd>");
      expect(html).toContain(day ? "From CHF 10.00" : "From CHF 200.00");
      expect(html).not.toContain("Estimated cost with diesel");
      expect(renderPrice("0", day)).not.toContain("<dd>?</dd>");
    }
  });

  it("includes diesel in the day rate and omits overnight charges", () => {
    const html = renderPrice("100", true);
    for (const value of ["CHF 10.00", "100 km × CHF 0.50", "CHF 50.00", "CHF 60.00"]) {
      expect(html).toContain(value);
    }
    expect(html).not.toMatch(/cleaning|night|Included distance|diesel/i);
    expect(renderPrice("", true)).not.toMatch(/diesel/i);
    expect(translateText("Diesel is included in the price per kilometre.")).toBe("Der Diesel ist im Kilometerpreis inbegriffen.");
  });

  it("also estimates diesel for overnight kilometres within the allowance", () => {
    const html = renderPrice("100", false);
    expect(html).toContain("CHF 200.00");
    expect(html).toContain("CHF 227.56");
    expect(html).toContain("13 L/100 km");
  });
});
