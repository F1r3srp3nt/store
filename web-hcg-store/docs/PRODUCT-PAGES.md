# Product pages: images and presentation in the Control Center

**Control Center → Products → Edit product page** manages a product's page:
- the icon;
- the card cover;
- the hero banner;
- the screenshot gallery;
- the summary and description text.

Pages are managed independently of app binaries and releases: replacing a screenshot or a banner never needs a new
release, and publishing a release never changes the page.

The same backend contract serves:
- the website;
- HCG Executable Maker (Ship to Store);
- HCG Store Manager.

![Product page editor](screenshots/control-center/26-product-page-editor.webp)

## 1. What a page can and cannot change

| Changes | Never changes (HCG ERP and the catalogue decide) |
| --- | --- |
| App icon, cover/card image, hero/banner image (each: upload, replace, crop/reposition, remove, restore default, alt text) | Product ID, name, central product ID |
| Screenshot gallery: order, platform, caption, alt text, uploads | Editions, platforms, prices, entitlements |
| Summary and description text (back to the catalogue text with one button) | Releases, downloads, permissions |

- A page never creates a product. A product the catalogue does not list is never shown from a page, so a Store draft
  product's page can be prepared but appears only once HCG lists the product.
- Product IDs are the stable catalogue IDs.

## 2. Lifecycle

**Draft.**
- There is one persistent draft per product.
- Saving needs `store.publish` and the edit rule in §5.
- Saves are revisioned: `If-Match: "<draft revision>"`. A stale editor gets `409 revision_conflict`, and its edits stay on
  screen.

**Preview.**
- The Control Center frames the real storefront page with `?pagePreview=<product>`, on desktop (1280 px, scaled) or
  mobile (390 px), and can open it in a new tab.
- The framed page fetches the draft with the viewer's own session; visitors never get it.
- Only these preview responses may be framed, and only by HCG Store itself (`frame-ancestors 'self'`). Every other page
  refuses framing.

**Changes.**
- Before publication, the editor lists what publication would change: images replaced, re-cropped, removed or restored;
  screenshots added, removed, edited or reordered; text changed.
- Unsaved edits are listed too, marked "unsaved".

**Publish.**
- Needs `store.release.publish` and must be done in the browser.
- The publisher confirms the exact draft revision they reviewed; a newer save returns `409 draft_changed`.
- Publication writes one immutable revision in one transaction, so the whole page switches at once: every image, the
  gallery and its order. Visitors never see half an update.

**History.**
- Every revision is kept: a database trigger refuses updates and deletes.
- **Restore** republishes an earlier revision as a new one (`restoredFrom`).

**Unsaved changes.**
- Leaving the editor asks first: closing or reloading the tab, any link, or a Control Center tab.

The public listing stays exactly as it is until a publication. The storefront reads only the current published revision.

## 3. Images

| Image | Aspect | Min size | Recommended | Max |
| --- | --- | --- | --- | --- |
| App icon | 1:1 | 256 × 256 | 1024 × 1024 | 2 MB |
| Cover / card image | 3:1 | 1200 × 400 | 2400 × 800 | 8 MB |
| Hero / banner (falls back to the cover) | 3:1 | 1500 × 500 | 3000 × 1000 | 8 MB |
| Screenshot | original, never cropped | 320 × 320 | full-resolution captures | 10 MB |

- **Formats.** PNG, JPEG and WebP, read from the file's own bytes (`server/src/image-probe.ts`). SVG, GIF and HEIC are
  refused, and so is a declared type that differs from the real one.
- **Before uploading.** The editor shows the limits, then shows progress per file.
- **Errors.** Errors name the file and the fix. A failed upload changes nothing: the draft only gains an image after a
  successful upload.
- **Crop and reposition.** A crop rectangle in the image's own coordinates, with zoom, drag and move buttons. Its pixel
  aspect ratio is the slot's, and the server refuses any other. The storefront shows the image through the crop
  (`CroppedImg`), never stretched.
- **Screenshots.**
  - Several files can be uploaded at once, with drag-and-drop.
  - Reorder by dragging, or with the **Move up/Move down** buttons.
  - Each has a platform: macOS, Windows, iOS, iPadOS, Linux, Android or shared.
  - Product pages show each platform's screenshots plus the shared ones, with a full-size viewer. `?platform=<id>`
    opens a platform's view.
- **Versioned URLs.** Images are served at `/media/v1/<asset>/<sha256 prefix>.<ext>`. Published images get
  `Cache-Control: public, max-age=31536000, immutable`. A replaced image has a new path, so nothing stays stuck in a
  browser or CDN cache.
- **Drafts are private.** An image only in a draft is served privately, never cached, and only to people who may review
  pages.
- **Migration keeps everything.**
  - A page starts from the catalogue's images. The gallery can reuse catalogue screenshots as they are (`source.kind =
    "catalogue"`), and nothing is copied or dropped.
  - "Restore default" and "Restore the catalogue gallery" go back to them.
- **Cleanup.**
  - `POST /api/v1/publishing/media/gc` (staff) removes uploads that no draft, no retained revision and no release
    submission refers to, after a 24-hour grace period. It also runs after each publication.
  - All published revisions are retained, so their images are kept.

## 4. Storefront

`GET /api/public/v1/product-pages` returns `hcg.store.product-pages/1`: the current published revision of every listed
product, with resolved image paths and sizes. The website layers it over the catalogue (`applyProductPages`,
`src/domain/product-page.ts`), exactly like the live-publications layer.

So these all use the published media:
- the product page (banner, icon, gallery);
- store cards, home placements and the ecosystem map;
- search and category listings.

Product identity stays the catalogue's. Static hosting (GitHub Pages) has no server, so it shows the catalogue as before.

## 5. Permissions (server-enforced on every request)

| Action | Needs |
| --- | --- |
| Open the editor, preview | any HCG Store permission (`store.publish`, `store.release.approve`, `store.release.publish`) |
| Upload, save or discard the draft | `store.publish`, and for a product that is someone else's: its creator (Store draft product) or HCG Store staff (`store.release.approve`/`store.release.publish`); a catalogue product owned by a third-party developer: staff only |
| Publish, restore | `store.release.publish`, in the browser |
| Clean up unused media | `store.release.approve` or `store.release.publish` |

Other rules:
- An image belongs to one product and can never be used on another product's page.
- Every action is written to the publishing audit chain: `product-page.media-uploaded`, `draft-saved`,
  `draft-discarded`, `published`, `restored`, `media-collected`, and `release.media-submitted`. The change feed
  (`/api/v1/publishing/changes`) carries them, so Store Manager can follow them.

## 6. API (one contract for the website, Executable Maker and Store Manager)

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/v1/publishing/products/:id/page` | Editor state: draft, published revision, changes, assets, catalogue defaults, app submissions, history, limits |
| PUT | `/api/v1/publishing/products/:id/page/draft` | `{ document }` with `If-Match: "<draft revision>"` |
| DELETE | `/api/v1/publishing/products/:id/page/draft` | Discard the draft |
| POST | `/api/v1/publishing/products/:id/media?role=icon\|cover\|hero\|screenshot` | Raw image body; headers `content-type`, `x-hcg-file-name`, optional `x-hcg-sha256`. The same bytes again return the same image (`reused: true`) |
| GET | `/api/v1/publishing/products/:id/page/preview` | The draft, resolved like the public feed |
| POST | `/api/v1/publishing/products/:id/page/publish` | `{ draftRevision }`, browser only |
| POST | `/api/v1/publishing/products/:id/page/restore` | `{ revision }`, browser only |
| POST | `/api/v1/publishing/releases/:id/media` | `{ assetId, role, platform?, caption?, alt? }`: an app attaches an uploaded image to a release |
| POST | `/api/v1/publishing/media/gc` | Remove unused uploads (staff) |
| GET | `/api/public/v1/product-pages` | Public feed |
| GET | `/media/v1/:asset/:hash.:ext` | An image |

The document format is `hcg.store.product-page/1`, a zod schema in `src/domain/product-page.ts` shared by the server
and the website:
- **details:** `{ summary, description }`;
- **icon, cover, hero:** each `{ mode: "default" | "none" | "custom", image: { assetId, alt, crop } }`;
- **screenshots:** `null` (the catalogue gallery), or a list of `{ id, source, alt, caption, platform, kind }`.

### Images sent with a release (Ship to Store)

When Maker ships a release with optional icons or screenshots:
1. it uploads each image with `POST …/products/:id/media`;
2. it attaches each one with `POST …/releases/:id/media`.

What the Store does with them:
- They are **offered** to the page editor under *Releases and downloads → Images submitted with releases*, with **Add to
  gallery** or **Use as …** buttons.
- They are **never applied automatically**: curated page media is never overwritten.
- Retries create no duplicates: the same bytes are one image, and the same image and role on one release is one attachment.

## 7. Client work still needed (separate repositories)

The Store side is complete and tested. These clients need their own changes:

- **HCG Executable Maker (Ship to Store):**
  - optionally upload icons and screenshots with `POST /api/v1/publishing/products/:id/media`;
  - attach them with `POST /api/v1/publishing/releases/:id/media`, including the platform and caption;
  - on retry, send the same bytes again: the response says `reused`;
  - do not try to publish pages: that is browser-only.
- **HCG Store Manager:**
  - show page state (`GET …/page`) and history;
  - upload images and edit and save drafts with `If-Match`;
  - show the change summary;
  - follow `product-page.*` actions in the change feed.

  Publishing and restoring stay in the browser, so Store Manager should link to
  `/control-center?tab=products&product=<id>&view=page`.

## 8. Tests

- **`server/test/product-pages.test.ts`:**
  - refusal for no session and for a buyer;
  - checking the image's real bytes, size and type, plus deduplication;
  - the full draft → preview → publish → edit → publish → restore cycle, with the public feed unchanged until publication;
  - immutable revisions;
  - the audit and change feed;
  - catalogue images kept during migration, and a failed upload not touching the draft;
  - one publisher refused on another's product and media;
  - app attachments never applied and never duplicated;
  - cleanup after the grace period.
- **`src/domain/product-page.test.ts`:** the storefront overlay (identity untouched), the change summary, and validation.
- **`e2e/product-pages.spec.ts`:** a real browser against the TEST Store, on the isolated fixture product "Fixture Orbit
  Notes":
  - search and open the editor;
  - upload icon, cover (cropped to 3:1), banner and four platform screenshots, plus a rejected non-image;
  - caption, reorder (buttons and drag-and-drop) and remove;
  - the full-size viewer and the unsaved-changes warning;
  - save, reload and confirm persistence;
  - desktop and mobile preview, with the draft icon really loading;
  - the public page unchanged before publication, including for a visitor using `?pagePreview`;
  - publication, then the product page, platform tabs, search card and `?platform=` deep link;
  - a second publication and a restore;
  - a customer and another publisher refused;
  - the phone layout with no sideways scrolling.

  Screenshots are in `docs/screenshots/control-center/26–31`.
