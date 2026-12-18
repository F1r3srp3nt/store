/**
 * HCG App Marketplace announcement and /developers: the approved text word for word, accurate "coming soon" status,
 * nothing collected, no commercial terms or comparisons published before approval, no unsupported platform claims.
 * The public name is checked positively (MARKETPLACE_NAME) rather than by listing names that must not appear.
 */
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import storefrontDoc from "../../catalogue/storefront.json";
import { AccountProvider } from "../account/account-context";
import { AppRoutes } from "../App";
import { CatalogueStateProvider } from "../app/catalogue-context";
import { ANNOUNCEMENT, KEY_FACTS, MARKETPLACE_NAME, PROPOSED_COMMISSION, SHOW_PROPOSED_COMMISSION } from "../domain/marketplace";
import { realCatalogue, staticProvider } from "../test/fixtures";

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ error: { code: "not_found", message: "Not found." } }), { status: 404, headers: { "content-type": "application/json" } })),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderAt(path: string) {
  return render(
    <CatalogueStateProvider provider={staticProvider(realCatalogue())}>
      <AccountProvider accountService="same-origin-server">
        <MemoryRouter initialEntries={[path]}>
          <AppRoutes />
        </MemoryRouter>
      </AccountProvider>
    </CatalogueStateProvider>,
  );
}

/** Words HCG must not publish here yet: any commission comparison with another platform. */
const NOT_YET = [/\bApple\b/i, /30\s?%/, /percentage points/i, /cheaper/i];

function expectNothingUnapproved(text: string) {
  for (const re of NOT_YET) expect(text, String(re)).not.toMatch(re);
  if (!SHOW_PROPOSED_COMMISSION) {
    expect(text).not.toMatch(/25\s?%/);
    expect(text).not.toMatch(/75\s?%/);
  }
}

describe("homepage announcement (compact since STORE-UX-003)", () => {
  it("follows the flagship and released software, and comes before what is coming (storefront.json)", () => {
    const sections = storefrontDoc.sections as string[];
    expect(sections.indexOf("marketplace")).toBeGreaterThan(sections.indexOf("flagship"));
    expect(sections.indexOf("marketplace")).toBeGreaterThan(sections.indexOf("available"));
    expect(sections.indexOf("marketplace")).toBeLessThan(sections.indexOf("upcoming"));
  });

  it("shows the first approved paragraph and the short facts, and links to /developers for the full text", async () => {
    renderAt("/");
    const section = (await screen.findByRole("heading", { level: 2, name: ANNOUNCEMENT.title })).closest("section")!;
    const s = within(section);
    expect(s.getByText(`${MARKETPLACE_NAME} · In development`)).toBeTruthy();
    expect(s.getByText(ANNOUNCEMENT.paragraphs[0])).toBeTruthy();
    expect(s.getByText(KEY_FACTS.official)).toBeTruthy();
    expect(s.getByText("Applications coming soon")).toBeTruthy();
    expect(s.getByRole("link", { name: /Collaborative Distribution Programme/ }).getAttribute("href")).toBe("/developers");
    expect(section.querySelectorAll("form, input, textarea, select, button").length).toBe(0);
    expectNothingUnapproved(section.textContent ?? "");
  });

  it("says where things stand: in development, HCG Store official, programme coming soon, 25% subject to approval, applications not open", async () => {
    renderAt("/");
    const section = (await screen.findByRole("heading", { level: 2, name: ANNOUNCEMENT.title })).closest("section")!;
    const s = within(section);
    const text = section.textContent ?? "";
    expect(text).toMatch(/In development/);
    expect(text).toMatch(/HCG Store remains the official destination/);
    expect(s.getByText(KEY_FACTS.programme)).toBeTruthy();
    expect(s.getByText(KEY_FACTS.applications)).toBeTruthy();
    expect(SHOW_PROPOSED_COMMISSION).toBe(true);
    expect(s.getByText(KEY_FACTS.commission)).toBeTruthy();
    expect(KEY_FACTS.commission).toMatch(/25%, subject to commercial and legal approval/);
    expect(s.getByText(PROPOSED_COMMISSION.caveat)).toBeTruthy();
    // Nothing implies the marketplace is open or that terms are agreed.
    expect(text).not.toMatch(/apply now|sign up|open for applications|guaranteed|agreement signed/i);
  });
});

describe("/developers", () => {
  it("states accurately that applications are not open, and collects nothing", async () => {
    renderAt("/developers");
    expect(await screen.findByRole("heading", { level: 1, name: "Collaborative Distribution Programme" })).toBeTruthy();
    const main = document.querySelector("main") ?? document.body;
    expect(screen.getByRole("heading", { level: 2, name: ANNOUNCEMENT.status })).toBeTruthy();
    expect(main.textContent).toMatch(/Applications are not open yet, and this page collects no information/);
    expect(main.querySelectorAll("form, input, textarea, select, [type=submit]").length).toBe(0);
    // No mailto, no external sign-up, no account requirement: links stay inside HCG Store.
    for (const a of main.querySelectorAll("a")) expect(a.getAttribute("href") ?? "", a.textContent ?? "").toMatch(/^\/(?!\/)/);
    expect(document.title).toBe(`${MARKETPLACE_NAME} for developers · HCG Store`);
  });

  it("states the proposed commission only with its caveat, publishes no comparison, and makes no unsupported platform claim", async () => {
    renderAt("/developers");
    await screen.findByRole("heading", { level: 1 });
    const text = (document.querySelector("main") ?? document.body).textContent ?? "";
    expectNothingUnapproved(text);
    if (SHOW_PROPOSED_COMMISSION) {
      expect(text).toContain(PROPOSED_COMMISSION.text);
      expect(text).toContain(PROPOSED_COMMISSION.caveat);
    } else {
      expect(text).toMatch(/terms are being prepared and will be published, after legal and commercial review, before applications open/);
      expect(text).not.toContain(PROPOSED_COMMISSION.text);
    }
    // iOS is named only to say it is not supported and not an authorised alternative marketplace.
    expect(text).toMatch(/iOS and iPadOS distribution needs separate technical qualification and regulatory authorisation/);
    expect(text).toMatch(/is not an\s+authorised alternative iOS marketplace/);
    expect(text).toMatch(/No platform is promised before it has been qualified/);
    // Plans read as plans.
    expect(text).toMatch(/None of these steps is open yet/);
  });

  it("is reachable from the footer", async () => {
    renderAt("/");
    const footer = await screen.findByRole("contentinfo");
    expect(within(footer).getByRole("link", { name: "For developers" }).getAttribute("href")).toBe("/developers");
  });
});
