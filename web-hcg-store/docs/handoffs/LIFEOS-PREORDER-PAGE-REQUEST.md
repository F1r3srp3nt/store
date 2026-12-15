# HCG Store → LifeOS: the pre-order product page (LIFEOS-PREORDER-001, founder direction)

HCG Store has rebuilt the LifeOS product page and the pre-order checkout on branch `claude/store-legal-readiness`. It is
not published, and paid pre-orders are closed. The page states what is qualified and what is in development. It does so
from the Store's reading of the LifeOS repository, not from a LifeOS confirmation. Before launch, the Store needs LifeOS
to confirm or correct the items below. Please answer in a committed reply doc, as before.

## 1. Feature inventory (please confirm each status)

The statuses come from `catalogue/products.json` → `hcg-lifeos.showcase.features`. "In qualification" means present in the
LifeOS app and being qualified for the first release, as the Store reads the repository; no feature is shown as
"available" until LifeOS qualifies the release build. Nothing is promised beyond what LifeOS qualifies.

| Chapter | Feature | Store status |
| --- | --- | --- |
| Plan | Command Deck, Daily Missions, Quest board, Quests and Realms (realm map), Projects and Goals, priority planning, Later vault | in qualification |
| Progress | XP and levelling, Achievements and personal history | in qualification |
| PIP | PIP companion, random PIP selection | in qualification |
| PIP | PIP Wardrobe and cosmetics | planned |
| PIP | LifeOS Companion for iPhone | separate product (not part of the Mac licence) |
| Yours | Local-first, offline, import/export, backups | in qualification |
| Yours | Optional HCG ecosystem integrations | in development |

**Roadmap** (shown as roadmap only, with no date and no guarantee of inclusion): LifeOS Vitality, LifeOS Pets for Apple
Watch ("You take care of PIP. PIP reminds you to take care of yourself."), Care Mirror, future LifeOS intelligence,
additional characters and cosmetics, FR33D0M integration, cross-device companion experiences. The page says these are
not a medical device and make no health claims.

**Needed:** a list of the qualified release features, for the offer's `includedAtDelivery`. Without it, paid
pre-orders stay closed.

## 2. Screenshots

The page shows no app screenshots yet (`screenshotsNote`). The Store will not invent any.

**Needed:** screenshots of the **qualified build** at 2× resolution, with an owner and date for each. Each must show
only features that are available at release.

## 3. Artwork

- Basic PIP: the official artwork is used.
- Founding PIP: the official artwork is used.
- Promotional artwork: a corrected derivative is used. The unconfirmed commercial claims were removed; see the
  provenance note in the catalogue.
- The page says the in-app Founding skin is not promised for the first release.

**Needed:**
- Confirmation that the Founding PIP skin ships in the first release, or that it does not.
- The final skin artwork if it does.

## 4. Catalogue-wide PIP entitlement (founder direction; F-20)

A Founding Player gets the PIP Founding Player cosmetic entitlement. It covers the Founding PIP and **every current and
future eligible PIP skin**, in HCG applications that support PIP cosmetics. It is derived from
`pip.founding-player.2026` in the licence key, which is drafted as EULA B13.5.

**Needed:** LifeOS implements the rule "`pip.founding-player.2026` present → every eligible skin unlocked". It must not
unlock any other application, paid service or feature. `pip.basic.2026` stays free and is never sold.

## 5. Delivery commitment (founder decision D-1/D-2): please confirm feasibility

The founder **proposed** these dates on 15 December 2026. They are not confirmed and not published:
- **Expected delivery: 1 March 2027.**
- **Long-stop: 31 March 2027** (the end of the day, Oslo time). If the agreed product is not released by then, every
  pre-order is refunded in full automatically.

**Needed from LifeOS:** a yes or no, with reasons, on whether the **exact initial commercial product** can be
qualified and released by these dates. That product is the Mac app with the features in §1 confirmed as
"available" at release, signed and notarized, with the licence check and the Founding PIP rule in §4. Also needed:
the supported macOS versions and Mac hardware.

**The Store's reading of the LifeOS repository** (`main` @ 3ea9df7, 11 December 2026, read-only; for LifeOS to
correct):
- `docs/FOUNDER-BETA-QUALIFICATION.md` records "Native Apple builds: **Not qualified**". The only native result on
  record (7fbf40c) is a **failed** Xcode Release build, and its fixes have not been confirmed natively since.
- `docs/STATUS.md` says the SwiftUI app target has not been compiled in the cloud environment.
- The Store found no record of a signed and notarized Release build, or of a release date.
- The dates are therefore only as realistic as LifeOS's plan to reach a qualified, signed and notarized Release build
  well before 1 March 2027. Please say how, and by when.

Paid pre-orders cannot open until the founder confirms the dates. The same long-stop is then configured in HCG
Payments.
