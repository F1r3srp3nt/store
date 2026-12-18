import { Link } from "react-router-dom";
import { ANNOUNCEMENT, KEY_FACTS, MARKETPLACE_NAME, PROGRAMME_NAME, PROPOSED_COMMISSION, SHOW_PROPOSED_COMMISSION } from "../../domain/marketplace";
import { IconArrowRight, IconCheck } from "../Icons";

/**
 * Homepage announcement of HCG App Marketplace (founder-approved text, src/domain/marketplace.ts), compact since
 * STORE-UX-003: the first approved paragraph and the short statements of where things stand, with the full text on
 * /developers. It informs only: no form, no sign-up, nothing collected. Placed by catalogue/storefront.json like every
 * other homepage section, so removing "marketplace" there hides it.
 */
export function MarketplaceAnnouncement() {
  // The compact version leaves out the approved paragraph that says HCG Store remains the official destination, so it
  // says so here.
  const facts = [KEY_FACTS.official, KEY_FACTS.programme, KEY_FACTS.applications, ...(SHOW_PROPOSED_COMMISSION ? [KEY_FACTS.commission] : [])];
  return (
    <section className="section page-width mkt-announce mkt-announce--compact" aria-labelledby="mkt-title" data-reveal>
      <div className="mkt-announce__panel">
        <div className="mkt-announce__circuit" aria-hidden="true" />
        <header className="mkt-announce__head">
          <p className="eyebrow eyebrow--accent">{MARKETPLACE_NAME} · In development</p>
          <h2 id="mkt-title" className="mkt-announce__title">
            {ANNOUNCEMENT.title}
          </h2>
          <p className="mkt-announce__lede">{ANNOUNCEMENT.paragraphs[0]}</p>
        </header>
        <div className="mkt-announce__body">
          <ul className="mkt-announce__facts" aria-label="Where the marketplace stands">
            {facts.map((f) => (
              <li key={f}>
                <IconCheck /> <span>{f}</span>
              </li>
            ))}
          </ul>
          {SHOW_PROPOSED_COMMISSION && <p className="mkt-announce__caveat">{PROPOSED_COMMISSION.caveat}</p>}
          <div className="mkt-announce__foot">
            <p className="mkt-announce__status">
              <span className="mkt-announce__dot" aria-hidden="true" />
              {/* The approved sentence without its full stop: it is a status label here. */}
              {ANNOUNCEMENT.status.replace(/\.$/, "")}
            </p>
            <Link to="/developers" className="text-link">
              About the {PROGRAMME_NAME} <IconArrowRight />
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
