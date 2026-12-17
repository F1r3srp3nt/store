import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { STORAGE_KEYS } from "../theme/theme";
import { BROWSER_STORAGE_KEYS, SESSION_COOKIE, STORAGE_ITEMS } from "./cookies";
import { declarationsFor } from "./declarations";
import { TEXT, withLang } from "./i18n";

const root = resolve(import.meta.dirname, "../..");

describe("Privacy Centre data", () => {
  it("the cookie and storage list matches the code that sets each item", () => {
    expect(readFileSync(resolve(root, "server/src/sessions.ts"), "utf8")).toContain(`"${SESSION_COOKIE}"`);
    for (const k of Object.values(STORAGE_KEYS)) expect(BROWSER_STORAGE_KEYS).toContain(k);
    expect(readFileSync(resolve(root, "src/admin/uploader.ts"), "utf8")).toContain('const JOURNAL = "hcg-store.uploads"');
    expect(STORAGE_ITEMS.map((i) => i.name)).toEqual([SESSION_COOKIE, ...BROWSER_STORAGE_KEYS]);
    // No other cookie is set by this build's server.
    const server = ["app.ts", "sessions.ts"].map((f) => readFileSync(resolve(root, "server/src", f), "utf8")).join("\n");
    expect(server.match(/"__Host-[a-z_]+"/g)?.filter((c, i, a) => a.indexOf(c) === i)).toEqual([`"${SESSION_COOKIE}"`]);
  });

  it("English and Norwegian have the same keys", () => {
    const keys = (o: object): string[] => Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" && !Array.isArray(v) ? keys(v).map((x) => `${k}.${x}`) : [k])).sort();
    expect(keys(TEXT.nb)).toEqual(keys(TEXT.en));
    expect(TEXT.nb.rights).toHaveLength(TEXT.en.rights.length);
  });

  it("language links keep their language", () => {
    expect(withLang("/privacy", "en")).toBe("/privacy");
    expect(withLang("/privacy", "nb")).toBe("/privacy?lang=nb");
    expect(withLang("/apps?x=1", "nb")).toBe("/apps?x=1&lang=nb");
  });

  it("ships no prepared or unreviewed declaration (only approved ones are ever added)", () => {
    for (const id of ["hcg-mail", "hcg-lifeos", "hcg-executable-maker"]) expect(declarationsFor(id)).toEqual({ approved: [], pending: [] });
  });
});

describe("production builds", () => {
  it("show approved declarations only", async () => {
    const { vi } = await import("vitest");
    vi.resetModules();
    vi.doMock("../config/runtime", () => ({ runtimeConfig: { deployment: { deployEnv: "production" } } }));
    const m = await import("./declarations");
    expect(m.showPreparedDeclarations()).toBe(false);
    vi.doUnmock("../config/runtime");
    vi.resetModules();
  });
});
