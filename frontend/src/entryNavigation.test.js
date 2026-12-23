import { describe, expect, it } from "vitest";
import { entryRouteFromHash, isWorkspaceUnlocked } from "./entryNavigation";

describe("entry routes", () => {
  it("starts on the choice page and keeps standalone entries separate", () => {
    expect(entryRouteFromHash("")).toEqual({ mode: "start" });
    expect(entryRouteFromHash("#start")).toEqual({ mode: "start" });
    expect(entryRouteFromHash("#book")).toEqual({ mode: "booking" });
    expect(entryRouteFromHash("#booking")).toEqual({ mode: "booking" });
    expect(entryRouteFromHash("#log")).toEqual({ mode: "logging" });
  });
  it("routes every full-workspace link through the gated mode, including old links", () => {
    expect(entryRouteFromHash("#finance")).toEqual({ mode: "workspace", view: "finance" });
    expect(entryRouteFromHash("#workspace/accounting")).toEqual({ mode: "workspace", view: "accounting" });
    expect(entryRouteFromHash("#workspace/booking")).toEqual({ mode: "workspace", view: "booking" });
    expect(entryRouteFromHash("#km")).toEqual({ mode: "workspace", view: "km" });
    expect(entryRouteFromHash("#not-a-route")).toEqual({ mode: "workspace", view: "km" });
  });
  it("defaults to locked when browser session storage is unavailable", () => {
    expect(isWorkspaceUnlocked()).toBe(false);
  });
});
