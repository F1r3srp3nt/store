/**
 * Desktop apps that publish to HCG Store through the shared publishing contract (/api/v1/publishing). Each signs in
 * with its own HCG Connect client; the Store maps the client ID to one of these names only to show where an upload
 * came from. Naming an app here grants nothing: HCG's central permissions decide every request.
 */
export const PUBLISHING_APPS = {
  "hcg-executable-maker": { name: "HCG Executable Maker", role: "Builds, packages and signs applications locally, then ships them to HCG Store." },
  "hcg-store-manager": { name: "HCG Store Manager", role: "Manages products, releases and their lifecycle from a Mac." },
  "hcg-signing-studio": { name: "HCG Signing Studio", role: "Signs and notarizes applications with Executable Maker's local signing engine, then uploads them to HCG Store." },
} as const;
export type PublishingApp = keyof typeof PUBLISHING_APPS;
export const PUBLISHING_APP_IDS = Object.keys(PUBLISHING_APPS) as [PublishingApp, ...PublishingApp[]];
