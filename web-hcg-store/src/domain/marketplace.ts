/**
 * HCG App Marketplace: the upcoming platform for applications from independent developers and software companies.
 * It is announced, not open. HCG Store stays the official destination for HCG software.
 *
 * Everything public about the marketplace is in this file, so the announcement, the /developers page and the tests
 * read one source. Applications cannot be opened from here: there is no form, no submission endpoint and no flag that
 * collects developer information. Opening applications needs new code, approved privacy documentation and founder
 * approval (docs/MARKETPLACE.md).
 */

/** Public name until the trademark review of any other name is complete. */
export const MARKETPLACE_NAME = "HCG App Marketplace";
export const PROGRAMME_NAME = "Collaborative Distribution Programme";

/** The founder-approved announcement, word for word (STORE-SEO-002, Part II §14). */
export const ANNOUNCEMENT = {
  title: "The next generation of software distribution",
  paragraphs: [
    "Hakmi Capital Group is developing a dedicated application marketplace designed to connect independent developers, software companies and customers through a collaborative distribution ecosystem.",
    "While development continues, HCG Store remains the official destination for discovering HCG software, product information, release updates and authorized distribution.",
    "Our upcoming marketplace will expand this vision by welcoming applications from independent developers and software companies interested in collaborative distribution.",
  ],
  status: "Applications coming soon.",
} as const;

/** Where the programme stands. Only "coming-soon" exists: there is nothing else to show yet. */
export const APPLICATIONS_STATUS = "coming-soon" as const;

/** The intended developer workflow (founder addendum). A plan, shown as a plan: none of these steps is open. */
export const PLANNED_WORKFLOW = [
  "Apply for participation.",
  "Complete developer and software qualification.",
  "Submit an application or software update.",
  "Request release through the HCG developer portal.",
  "Receive a release decision from HCG.",
  "HCG manages the agreed distribution and commercial infrastructure.",
  "Receive transparent sales reporting and settlements.",
] as const;

/** Programme principles stated by the founder, phrased as intentions until agreements exist. */
export const PRINCIPLES = [
  {
    title: "Developers create. HCG distributes.",
    text: "Participating developers should not have to build their own payment, licensing, hosting and distribution infrastructure.",
  },
  {
    title: "Your software stays yours",
    text: "Developers keep ownership of their software and intellectual property, and their commercial independence.",
  },
  {
    title: "Non-exclusive by default",
    text: "Distribution agreements are intended to be non-exclusive: developers stay free to distribute their software through other compatible channels.",
  },
  {
    title: "Reviewed before release",
    text: "Every application is subject to eligibility, security review, legal review and commercial approval before HCG distributes it.",
  },
] as const;

/**
 * The proposed commission (founder proposal). Public, because the founder asked the announcement to state that "the
 * proposed distribution commission is 25%, subject to commercial and legal approval". It is always shown with the
 * caveat: the commission base (VAT, processing fees, refunds, currency conversion) is not yet defined
 * (docs/MARKETPLACE.md §4). Hiding it again is this one line. A comparison with any other platform's commission is NOT
 * part of this file: it may only be added after Legal Centre review.
 */
export const SHOW_PROPOSED_COMMISSION = true;
export const PROPOSED_COMMISSION = {
  heading: "Proposed commission",
  text: "HCG proposes a 25% distribution commission, with 75% of the agreed commission base going to the developer, on qualifying sales made through HCG's distribution. It does not apply to a developer's other revenue.",
  caveat: "A proposal, not an offer, and subject to commercial and legal approval. The final terms, including what counts as a commissionable sale, taxes, fees, refunds and currency conversion, will be published before applications open.",
} as const;

/**
 * Where things stand, in short sentences for the announcement. Each one restates the approved text or the founder's
 * direction; none suggests that anything is open or agreed.
 */
export const KEY_FACTS = {
  official: "HCG Store remains the official destination for HCG software.",
  programme: `The ${PROGRAMME_NAME} is coming soon.`,
  applications: "Developer applications are not open yet. Independent developers and software companies will be able to apply when the programme opens.",
  commission: "The proposed distribution commission is 25%, subject to commercial and legal approval.",
} as const;

/** /developers' title and description, shared by the page's own PageMeta and the server-rendered head (SEO). */
export const DEVELOPERS_PAGE = {
  title: `${MARKETPLACE_NAME} for developers`,
  description: `${MARKETPLACE_NAME} is in development. Applications for the ${PROGRAMME_NAME} will open after qualification; HCG Store remains the official destination for HCG software.`,
} as const;

/**
 * Platforms under investigation. Nothing here is a promise of support; iOS and iPadOS are not listed as planned
 * because distribution there needs separate technical qualification and regulatory authorisation.
 */
export const PLATFORMS_UNDER_INVESTIGATION = ["macOS", "Windows", "Linux", "Android", "web applications"] as const;
