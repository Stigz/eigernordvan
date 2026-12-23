import { describe, expect, it } from "vitest";
import { getSavedLanguage, translateText } from "./siteLanguage";

describe("site language", () => {
  it("defaults to German when no preference is available", () => {
    expect(getSavedLanguage()).toBe("de");
  });

  it("translates core navigation and calculated booking copy", () => {
    expect(translateText("Booking")).toBe("Buchung");
    expect(translateText("2 rental days × CHF 100")).toBe("2 Miettage × CHF 100");
    expect(translateText("October 2026")).toBe("Oktober 2026");
    expect(translateText("10.10.2026: booked, selected")).toBe("10.10.2026: gebucht, ausgewählt");
    expect(translateText("Regeln speichern", "en")).toBe("Save rules");
    expect(translateText("Nächte/Arbeit", "en")).toBe("Nights/work");
  });
});
