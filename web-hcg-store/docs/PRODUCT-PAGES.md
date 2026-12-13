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
| Cover / card image | any (3:1 frame by default; see *Adaptive media*) | longest side 1200, shortest 400 | 2400 × 800 (3:1), 1920 × 1080 (16:9), or the artwork's original | 8 MB |
| Hero / banner (falls back to the cover) | any (3:1 frame by default) | longest side 1500, shortest 500 | 3000 × 1000 (3:1), 2560 × 1440 (16:9), or the original | 8 MB |
| Screenshot | original, never cropped | 320 × 320 | full-resolution captures | 10 MB |

- **Formats.** PNG, JPEG and WebP, read from the file's own bytes (`server/src/image-probe.ts`). SVG, GIF and HEIC are
  refused, and so is a declared type that differs from the real one.
- **Before uploading.** The editor shows the limits, then shows progress per file.
- **Errors.** Errors name the file and the fix. A failed upload changes nothing: the draft only gains an image after a
  successful upload.
- **Crop and reposition.** A crop rectangle in the image's own coordinates, with zoom, drag and move buttons. Its pixel
  aspect ratio is the frame's (the icon's 1:1, or the cover's or hero's chosen frame), and the server refuses any other.
  The storefront shows the image through the crop, never stretched.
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

### Adaptive media (STORE-MEDIA-002): frame ratio and display mode for the cover and hero

Each cover and hero image has an optional **presentation** (`src/domain/media-presentation.ts`, shared by the server,
the editor and the storefront):

- **Frame aspect ratio:** original, 3:1, 16:9, 4:3, 1:1, 4:5, 9:16, or a custom `{ w, h }` between 9:16 and 4:1.
- **Display mode:**
  - **Adaptive:** the image's own shape (the ratio is always "original"), fitted to each layout's limits. Never cropped.
  - **Contain:** the whole image inside the chosen frame, with neutral space around it if the shapes differ. Never cropped.
  - **Cover:** fills the chosen frame through the manager's crop (zoom, position, reset as before). Only Cover crops; the
    server refuses a crop with Contain or Adaptive, and a Cover crop that is not the frame's shape.
- **Default (no presentation, `null`):** the 3:1 frame with its crop, exactly as before. Existing documents, revisions
  and clients that do not send the field keep this.
- **Never stretched or distorted:** the content box always has the content's own shape.
- **Layout limits never crop more.** A store card takes frames from 4:5 to 3:1; the page banner from 4:3 to 3:1 on
  desktop and from 4:5 to 3:1 on phones (`SURFACES`). A frame outside a surface's limits is clamped, and the content is
  shown whole inside it with space around it.
- **Switching needs no new upload.** The original stays as uploaded; changing the mode or ratio only changes the
  document. Switching back to the same Cover frame in one editing session restores its crop.
- **New uploads.** An image of the slot's 3:1 shape keeps the default. Any other shape starts as Adaptive (shown whole),
  with a note. A replacement keeps the current display choice (Cover gets a fresh centred crop of its frame).
- **Card grids.** Cards in a row share the row's tallest art area (a two-row CSS subgrid), so their text stays aligned;
  a shorter cover is centred on the card's dark panel. Rows of 3:1 covers look as before. On phones, cover art sizes its
  own panel (3:1 covers no longer sit in empty bands of the 2:1 panel used for screenshots and marks).
- **Product pages.** The banner uses the hero's (or the cover's) presentation. A product with a showcase page (LifeOS)
  shows a published custom hero in its own frame in place of the catalogue showcase art.
- **Previews.** The editor shows each image in the storefront's own frames as a desktop and a phone lay them out (store
  card; page banner). The publication preview (desktop and mobile) can show the product page, the store home or the
  all-products grid with the saved draft applied.

### Responsive sizes

- HCG Store's server decodes no images (it reads only their headers), so responsive sizes are made **in the editor's
  browser from the original file** (640, 1280, 1920 and 2560 px wide, only those clearly smaller than the original;
  halving steps with high-quality smoothing; WebP at quality 0.9), and uploaded with
  `POST …/media?role=variant&parent=<original asset>`.
- The server checks each size: same product; the original is a cover or hero image (not a size itself); narrower than the
  original and at least 320 px; the original's exact proportions (±1 px); a smaller file than the original; at most four;
  one per width. A retry of the same bytes is the same size.
- Sizes are stored as images of their own with role `variant:<original>` (no schema change). They can never be chosen in
  a document, are private exactly while their original is, become public with it, and are removed with it.
- The original is never changed and is always the largest size served. Existing images get sizes with **Create
  responsive sizes**. Canvas output is sRGB: an original in a wide-gamut colour profile may look slightly less saturated
  in its smaller sizes (the original is unaffected).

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
| POST | `/api/v1/publishing/products/:id/media?role=variant&parent=<asset>` | A responsive size of a cover or hero image (checked against the original; see *Responsive sizes*) |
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
- **icon, cover, hero:** each `{ mode: "default" | "none" | "custom", image: { assetId, alt, crop, presentation } }`;
  `presentation` is `null` (default 3:1 frame) or `{ ratio, fit }` for the cover and hero, and always `null` for the
  icon. The feed adds `presentation` and `variants` (`[{ src, width }]`, smallest first) to each resolved image;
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
  `/control-center/products/<id>/page`.

## 8. Tests

- **STORE-MEDIA-002:** `server/test/adaptive-media.test.ts` (shapes and sizes accepted, each display mode validated,
  switching a published 3:1 crop to the original ratio and restoring it, responsive-size checks, draft privacy,
  publication and cleanup); `src/domain/media-presentation.test.ts` (frames, limits, never distorted, documents and
  diffs); `src/components/art-frame.test.tsx` (rendering, srcset, legacy crop, forced previews);
  `e2e/adaptive-media.spec.ts` (the real LifeOS Founding Player artwork, 1672 × 941, in a real browser: every mode and
  ratio, previews, draft isolation, publication, aligned cards and the whole artwork at 1360, 1024 and 390 px, a WebP
  size loaded on cards, a 3:1 cover elsewhere unchanged).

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
