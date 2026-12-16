// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { applyCampaign, campaignWindow, osloIso } from "../src/founding-campaign";
import { ROOT } from "./harness";

describe("Founding Player campaign: 30 calendar days from the authorised opening (Oslo)", () => {
  it("opening day is day 1; the campaign ends at 24:00 Oslo on day 30, across DST", () => {
    expect(campaignWindow(Date.parse("2027-02-01T11:00:00Z"))).toMatchObject({ opensAt: "2027-02-01T12:00:00+01:00", firstDay: "2027-02-01", lastDay: "2027-03-02", endsAt: "2027-03-03T00:00:00+01:00" });
    // Opening 10 March: DST begins 28 March, so the end is in summer time.
    expect(campaignWindow(Date.parse("2027-03-10T09:00:00Z"))).toMatchObject({ lastDay: "2027-04-08", endsAt: "2027-04-09T00:00:00+02:00" });
    // 23:30 UTC is already the next day in Oslo.
    expect(campaignWindow(Date.parse("2027-01-31T23:30:00Z")).firstDay).toBe("2027-02-01");
    expect(osloIso(Date.parse("2027-07-01T10:00:00Z"))).toBe("2027-07-01T12:00:00+02:00");
  });

  it("sets only the two LifeOS windows in the shipped offers, keeps 699/999 NOK and their status, and refuses another price", () => {
    const doc = JSON.parse(readFileSync(join(ROOT, "server/data/offers.json"), "utf8")) as { offers: Parameters<typeof applyCampaign>[0] };
    const { offers } = applyCampaign(doc.offers, Date.parse("2027-02-01T11:00:00Z"));
    const f = offers.find((o) => o.id === "lifeos-founding-player")!;
    const s = offers.find((o) => o.id === "lifeos-standalone")!;
    expect(f).toMatchObject({ unitAmount: 69900, currency: "NOK", availableFrom: "2027-02-01T12:00:00+01:00", availableUntil: "2027-03-03T00:00:00+01:00", status: "announced" });
    expect(s).toMatchObject({ unitAmount: 99900, availableFrom: "2027-03-03T00:00:00+01:00", availableUntil: null, status: "announced" });
    expect(offers.filter((o) => !o.id.startsWith("lifeos-"))).toEqual(doc.offers.filter((o) => !o.id.startsWith("lifeos-")));
    const wrong = doc.offers.map((o) => (o.id === "lifeos-standalone" ? { ...o, unitAmount: 89900 } : o));
    expect(() => applyCampaign(wrong, Date.now())).toThrow(/approved 999 NOK/);
  });
});
