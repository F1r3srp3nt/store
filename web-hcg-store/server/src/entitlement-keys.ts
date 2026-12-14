/**
 * The catalogue of entitlement keys a licence may carry (claim `ent`, docs/contracts/hcg-license-v1.md). HCG Store is
 * the only issuer: an offer may list only keys defined here, and no app mints its own.
 *
 * Two kinds of key:
 * - product keys, `<product>.<name>…`, meaningful to one product (e.g. `lifeos.founding-player`);
 * - ecosystem keys, in an ecosystem namespace (`pip.*`), recognised by every HCG app that supports them. Their format is
 *   `<character>.<cosmetic>.<generation>`: three lower-case ASCII segments, naming no app or renderer.
 *
 * A key, once defined, is never removed, reused for another meaning, or renamed: licences already issued carry it for
 * life. Add new keys; mark a key `retired: true` to stop selling it (licences that carry it keep it).
 */
export interface EntitlementKeyDefinition {
  key: string;
  scope: "product" | "ecosystem";
  /** Product keys: the central product id whose offers may carry the key. */
  centralProductId?: string;
  meaning: string;
  definedAt: string;
  retired?: boolean;
  /** false: a reserved id that is never sold and never appears in a licence (e.g. a default every player has). */
  issuable?: false;
}

export const ECOSYSTEM_NAMESPACES = ["pip"] as const;

const SEGMENT = "[a-z0-9]+(?:-[a-z0-9]+)*";
export const ECOSYSTEM_KEY = new RegExp(`^(?:${ECOSYSTEM_NAMESPACES.join("|")})\\.${SEGMENT}\\.${SEGMENT}$`);

export const ENTITLEMENT_KEYS: readonly EntitlementKeyDefinition[] = [
  { key: "lifeos.founding-player", scope: "product", centralProductId: "hcg.lifeos", meaning: "The FOUNDING PLAYER designation in HCG LifeOS.", definedAt: "2026-12-13" },
  { key: "lifeos.founding-generation.2026", scope: "product", centralProductId: "hcg.lifeos", meaning: "Founding generation 2026 of HCG LifeOS.", definedAt: "2026-12-13" },
  { key: "pip.founding-player.2026", scope: "ecosystem", meaning: "PIP's Founding Player cosmetic, generation 2026. A permanent HCG ecosystem entitlement for qualifying Founding Players; never sold on its own.", definedAt: "2026-12-13" },
  { key: "pip.basic.2026", scope: "ecosystem", meaning: "PIP's Basic (default) cosmetic, 2026: included for every player. Reserved id: never sold and never in a licence (LifeOS LIFEOS-PIP-002).", definedAt: "2026-12-14", issuable: false },
];

export const namespaceOf = (key: string) => key.split(".")[0]!;
export const isEcosystemKey = (key: string) => (ECOSYSTEM_NAMESPACES as readonly string[]).includes(namespaceOf(key));

/** Why an offer may not carry `key`, or null. Test-only offers may carry product keys on fixture products. */
export function entitlementKeyProblem(key: string, offer: { centralProductId: string; testOnly: boolean }): string | null {
  const def = ENTITLEMENT_KEYS.find((d) => d.key === key);
  if (!def) return `"${key}" is not a defined entitlement key (server/src/entitlement-keys.ts)`;
  if (def.retired) return `"${key}" is retired and is no longer issued`;
  if (def.issuable === false) return `"${key}" is a reserved id that never appears in a licence`;
  if (def.scope === "ecosystem" && !ECOSYSTEM_KEY.test(key)) return `"${key}" is not <character>.<cosmetic>.<generation>`;
  if (def.scope === "product" && def.centralProductId !== offer.centralProductId && !offer.testOnly) return `"${key}" belongs to ${def.centralProductId}`;
  return null;
}
