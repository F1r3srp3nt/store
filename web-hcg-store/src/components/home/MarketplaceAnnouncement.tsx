import { Link } from "react-router-dom";
import { ANNOUNCEMENT, MARKETPLACE_NAME, PROGRAMME_NAME } from "../../domain/marketplace";
import { IconArrowRight } from "../Icons";

/**
 * Homepage announcement of HCG App Marketplace (founder-approved text, src/domain/marketplace.ts). It informs only:
 * no form, no sign-up, nothing collected. Placed by catalogue/storefront.json like every other homepage section, so
 * removing "marketplace" there hides it.
 */
export function MarketplaceAnnouncement() {
  return (
    <section className="section page-width mkt-announce" aria-labelledby="mkt-title" data-reveal>
      <div className="mkt-announce__panel">
        <div className="mkt-announce__circuit" aria-hidden="true" />
        <header className="mkt-announce__head">
          <p className="eyebrow eyebrow--accent">{MARKETPLACE_NAME} · In development</p>
          <h2 id="mkt-title" className="mkt-announce__title">
            {ANNOUNCEMENT.title}
          </h2>
          <p className="mkt-announce__status">
            <span className="mkt-announce__dot" aria-hidden="true" />
            {/* The approved sentence without its full stop: it is a status label here. */}
            {ANNOUNCEMENT.status.replace(/\.$/, "")}
          </p>
        </header>
        <div className="mkt-announce__body">
          {ANNOUNCEMENT.paragraphs.map((p) => (
            <p key={p}>{p}</p>
          ))}
          <Link to="/developers" className="text-link">
            About the {PROGRAMME_NAME} <IconArrowRight />
          </Link>
        </div>
      </div>
    </section>
  );
}
