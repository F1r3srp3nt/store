import { describe, expect, it } from "vitest";
import { norwegianHolidays, osloDate, osloMidnight, withdrawalPeriod } from "../src/withdrawal-period";

describe("withdrawal period on the Oslo calendar (angrerettloven § 21, A1)", () => {
  it("counts 14 days from the Oslo contract date and ends at 24:00 Oslo on the last day", () => {
    const p = withdrawalPeriod(Date.parse("2026-12-16T10:00:00Z")); // Wednesday
    expect(p).toEqual({ contractDate: "2026-12-16", lastDay: "2026-12-30", extendedFrom: null, endsAt: Date.parse("2026-12-30T23:00:00Z") });
  });

  it("uses the Oslo date, not the UTC date", () => {
    expect(withdrawalPeriod(Date.parse("2026-12-16T23:30:00Z")).contractDate).toBe("2026-12-17");
    expect(osloDate(Date.parse("2027-06-30T22:30:00Z"))).toEqual({ y: 2027, m: 7, d: 1 });
  });

  it("is DST-safe and extends a Sunday last day to Monday (October 2027 change)", () => {
    // Contract 00:30 CEST on Sunday 17 October; nominal last day Sunday 31 October; clocks go back that night.
    const p = withdrawalPeriod(Date.parse("2027-10-16T22:30:00Z"));
    expect(p).toMatchObject({ contractDate: "2027-10-17", lastDay: "2027-11-01", extendedFrom: "2027-10-31" });
    expect(p.endsAt).toBe(Date.parse("2027-11-01T23:00:00Z")); // 24:00 CET on 1 November
    // The former 15 × 24 h hold would have ended before the period did.
    expect(Date.parse("2027-10-16T22:30:00Z") + 15 * 86_400_000).toBeLessThan(p.endsAt);
  });

  it("skips Easter (Maundy Thursday … Easter Monday) and weekends", () => {
    const p = withdrawalPeriod(Date.parse("2027-03-11T11:00:00Z"));
    expect(p).toMatchObject({ contractDate: "2027-03-11", lastDay: "2027-03-30", extendedFrom: "2027-03-25" });
    expect(p.endsAt).toBe(Date.parse("2027-03-30T22:00:00Z")); // 24:00 CEST (DST began 28 March)
  });

  it("skips Christmas", () => {
    expect(withdrawalPeriod(Date.parse("2026-12-11T09:00:00Z"))).toMatchObject({ lastDay: "2026-12-28", extendedFrom: "2026-12-25" });
  });

  it("knows the Norwegian public holidays", () => {
    const h = norwegianHolidays(2026); // Easter Sunday 5 April 2026
    for (const d of ["2026-01-01", "2026-04-02", "2026-04-03", "2026-04-05", "2026-04-06", "2026-05-01", "2026-05-14", "2026-05-17", "2026-05-24", "2026-05-25", "2026-12-25", "2026-12-26"]) expect(h.has(d), d).toBe(true);
    expect(h.size).toBe(12);
    expect(norwegianHolidays(2025).has("2025-04-21")).toBe(true); // Easter Monday 2025
  });

  it("finds Oslo midnight in both offsets", () => {
    expect(osloMidnight({ y: 2027, m: 1, d: 15 })).toBe(Date.parse("2027-01-14T23:00:00Z"));
    expect(osloMidnight({ y: 2027, m: 7, d: 15 })).toBe(Date.parse("2027-07-14T22:00:00Z"));
  });
});
