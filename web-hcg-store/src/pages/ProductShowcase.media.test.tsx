/**
 * The LifeOS screenshots (LIFEOS-MEDIA-001): genuine release-candidate captures with invented demonstration data,
 * cropped only (scripts/lifeos-screenshots.py). Kept apart from ProductShowcase.test.tsx because the images are
 * published separately, after founder approval.
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { AccountProvider } from "../account/account-context";
import { AppRoutes } from "../App";
import { CatalogueStateProvider } from "../app/catalogue-context";
import { realCatalogue, staticProvider } from "../test/fixtures";

beforeEach(() => {
  // A static host: no HCG Store server.
  vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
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
const panel = async () => screen.findByRole("region", { name: /pricing/i });

describe("LifeOS screenshots", () => {
  it("are genuine, labelled release-candidate captures whose files exist", () => {
    const lifeos = realCatalogue().products.find((p) => p.id === "hcg-lifeos")!;
    const shots = lifeos.media.filter((m) => m.kind === "screenshot");
    expect(shots.length).toBeGreaterThanOrEqual(7);
    for (const s of shots) {
      expect(s.provenance).toMatch(/release candidate .*invented demonstration dataset .*SHA-256 [0-9a-f]{64}/);
      expect(s.provenance).toMatch(/nothing retouched/);
      expect(s.platform).toBe("macos");
      const files = [s.src, ...(s.variants ?? []).map((v) => v.src)];
      for (const f of files) expect(existsSync(join(process.cwd(), "public", f.replace(/^\//, "")))).toBe(true);
    }
    for (const view of ["Command Deck", "Daily Missions", "Quest Board", "Realm Map", "Progression", "Priority Planning", "Projects and Goals"])
      expect(shots.some((s) => s.caption.includes(view))).toBe(true);
  });

  it("shows each world with a genuine screenshot of that theme", async () => {
    renderAt("/apps/hcg-lifeos");
    await panel();
    const worlds = screen.getByRole("region", { name: /^Choose your world/ });
    for (const name of ["Cyber Empire", "Executive Mode", "Fantasy Kingdom"]) expect(within(worlds).getByText(name)).toBeInTheDocument();
    const imgs = [...worlds.querySelectorAll("img")];
    expect(imgs).toHaveLength(3);
    imgs.forEach((img) => expect(img.getAttribute("src")).toMatch(/^\/media\/products\/hcg-lifeos\/screens\//));
    expect(within(worlds).queryByText(/coming soon/i)).toBeNull();
  });

  it("the gallery shows the genuine screenshots and enlarges one on request", async () => {
    renderAt("/apps/hcg-lifeos");
    await panel();
    const gallery = screen.getByRole("region", { name: /^Inside LifeOS/ });
    expect(within(gallery).getByText(/Genuine screenshots of the release candidate/)).toBeInTheDocument();
    const thumbs = within(gallery).getAllByRole("button", { name: /enlarge|open|view/i });
    expect(thumbs.length).toBeGreaterThanOrEqual(7);
    fireEvent.click(thumbs[0]!);
    // jsdom has no modal <dialog>, so the viewer is found by its label rather than as an open dialog.
    const dialog = await vi.waitFor(() => {
      const d = document.querySelector<HTMLDialogElement>("dialog.launch-lightbox");
      if (!d) throw new Error("viewer not open");
      return d;
    });
    expect(dialog).toHaveAttribute("aria-label", "Screenshot viewer");
    expect(dialog.querySelector("img")?.getAttribute("src")).toMatch(/\/screens\//);
  });

});
