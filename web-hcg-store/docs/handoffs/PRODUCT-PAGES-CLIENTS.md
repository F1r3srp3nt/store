# Handoff prompts: product pages in HCG Executable Maker and HCG Store Manager

Two separate prompts, one per client repository. Both use the backend contract in
[../PRODUCT-PAGES.md](../PRODUCT-PAGES.md) (§6 API, §7 client work). Neither client keeps its own product registry,
and neither re-implements publishing: HCG Store's server decides and records everything.

---

## 1. HCG Executable Maker: attach icons and screenshots through Ship to Store

> **Goal.** Let Ship to Store optionally send an app icon and screenshots with a release, so the HCG Store curators can
> use them on the product page. The images must never replace curated product-page media automatically.
>
> **Contract.** HCG Store's product page API, documented in the Store repository at
> `web-hcg-store/docs/PRODUCT-PAGES.md` (§6 API, §7 client work). Use the existing HCG Connect sign-in and bearer
> token, and the existing Ship to Store flow (publishing contract 2: `ship-plan`, `releases`, `artifacts`). Add
> nothing to Maker's own product data: product IDs come from `GET /api/v1/publishing/products`.
>
> **Implement.**
> 1. **Ship to Store UI:** an optional "Store images" step.
>    - Icon: one image. Screenshots: several, each with a platform (`macos`, `windows`, `ios`, `ipados`, `linux`,
>      `android` or `shared`), an optional caption and required alt text.
>    - Show the limits before upload: PNG, JPEG or WebP; icon ≥ 256 × 256, recommended 1024 × 1024, ≤ 2 MB;
>      screenshots ≥ 320 × 320, ≤ 10 MB, original aspect ratio.
>    - Default the platform to the platform being shipped.
> 2. **Upload each image** with `POST /api/v1/publishing/products/<productId>/media?role=icon|screenshot`:
>    - the raw file is the body;
>    - headers: `content-type` (the real type), `x-hcg-file-name` (URL-encoded) and `x-hcg-sha256` (lowercase hex of
>      the bytes);
>    - the response is `{ asset: { id, src, width, height, … }, reused }`, with 201 for a new image and 200 if the same
>      bytes already exist.
> 3. **Attach each image to the release** after `releases.create` (or the release ship-plan returned) with
>    `POST /api/v1/publishing/releases/<releaseId>/media` and
>    `{ assetId, role, platform, caption, alt }`. The response is 201 for a new attachment, or 200 with
>    `reused: true` if it was already attached.
> 4. **Retries:** on a timeout or app restart, repeat the same calls with the same bytes. The Store deduplicates
>    (same bytes = same image; same image + role + release = one attachment). Never generate new bytes for a retry.
> 5. **Errors:** show the server's message for 413 `too_large`, 415 `unsupported_image`/`type_mismatch`,
>    422 `too_small`/`sha256_mismatch`, 403 `not_publisher`/`another_publisher`, 404 `unknown_product`. A failed image
>    must not fail the binary upload or the release: report it, and let the user retry or skip.
> 6. **Copy:** after shipping, tell the user that the images were attached to the release for review and that a Store
>    curator (an HCG Store administrator) adds them to the product page in the Control Center. Link to
>    `<store origin>/control-center/products/<productId>/page`.
>
> **Do not:** edit or publish product pages (`…/page/draft`, `…/page/publish`; publishing is browser-only and would
> be refused), keep a local product registry, or resize, re-encode or crop images: send the originals.
>
> **Acceptance:**
> - a release shipped with an icon and two screenshots shows them under *Images submitted with releases* in the
>   Store's product page editor;
> - the public page is unchanged;
> - shipping again (or retrying mid-way) creates no duplicates;
> - an invalid image is reported without failing the release.
>
> **Test** against a TEST HCG Store (`npm run server:e2e` in the Store repository's `web-hcg-store/`, or
> `server/test/admin-e2e-server.ts`).

---

## 2. HCG Store Manager: product page drafts and revision history

> **Goal.** Let Store Manager (macOS) show and edit a product page's draft and show its revision history, using the
> same backend as the Store website's Control Center. Publication and restore stay in the browser.
>
> **Contract.** HCG Store's product page API, documented in the Store repository at
> `web-hcg-store/docs/PRODUCT-PAGES.md` (§6 API; the document format `hcg.store.product-page/1` is the zod schema in
> `web-hcg-store/src/domain/product-page.ts`). Use Store Manager's existing HCG Connect sign-in and bearer token, and
> its existing products list (`GET /api/v1/publishing/products?scope=review`). Do not add a product registry.
>
> **Implement.**
> 1. **Product page view:** `GET /api/v1/publishing/products/<id>/page` returns `permissions`, `catalogue` (default
>    images and text), `published` (revision, time, document), `draft` (revision, time, document), `changes`,
>    `assets`, `submissions`, `history` and `limits`. Show:
>    - status: published revision N, draft saved at time T, or no draft;
>    - the current icon, cover, hero and gallery. Image URLs are `<origin>/<asset.src>`; draft-only images need the
>      bearer token;
>    - the *What publication changes* list (`changes`);
>    - the history list (revision, time, by, restored-from).
> 2. **Editing the draft** (only when `permissions.edit`):
>    - Upload images with `POST …/products/<id>/media?role=…` (raw body; see the limits).
>    - Change the document and save it with `PUT …/products/<id>/page/draft`, body `{ document }` and header
>      `If-Match: "<draft.revision or 0>"`.
>    - On `409 revision_conflict`, reload and show both versions. Never overwrite silently.
>    - Support reordering screenshots, platform, caption, alt text, remove/restore default, and the 1:1 / 3:1 crop
>      rectangles (`crop: {x, y, w, h}` in the image's 0–1 coordinates; the server refuses other aspect ratios).
>    - Discard with `DELETE …/page/draft` and the same `If-Match`.
> 3. **Preview and publish:** open `<origin>/control-center/products/<id>/page` in the browser (HCG Store
>    administrators only: the browser Control Center needs HCG's `store.admin` grant; the app's bearer API does not).
>    Preview, publish and restore happen there; `…/page/publish` and `…/page/restore` refuse app tokens.
> 4. **Sync:** follow `GET /api/v1/publishing/changes?since=<seq>` and refresh a product's page state on
>    `product-page.media-uploaded`, `product-page.draft-saved`, `product-page.draft-discarded`,
>    `product-page.published`, `product-page.restored` and `release.media-submitted` (match on `productId`).
> 5. **Submissions:** list `submissions` (images apps sent with releases) and offer "Add to draft". This is a
>    draft-document change only: the Store never applies them automatically.
>
> **Do not:** publish or restore from the app, cache images under the old URLs (published URLs are immutable and
> versioned, so a new image always has a new URL), keep a local product registry, or re-implement validation beyond
> showing the server's limits and messages.
>
> **Acceptance:**
> - a draft edited in Store Manager shows up in the website's editor with the same changes, and the reverse;
> - a conflict is reported, not overwritten;
> - history matches the website;
> - the public page changes only after publication in the browser.
>
> **Test** against a TEST HCG Store (`npm run server:e2e` in the Store repository's `web-hcg-store/`).
