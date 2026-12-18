import { Link } from "react-router-dom";
import { useShowcaseOffers, type ShowcaseOffers } from "../../commerce/useShowcaseOffers";
import type { Catalogue } from "../../domain/catalogue";
import type { Product } from "../../domain/schema";
import { formatAmount, type ShowcaseOffer } from "../../domain/showcase-offers";
import type { Flagship as FlagshipConfig } from "../../storefront/config";
import { ArtPicture, ShowcaseIcon } from "../ArtPicture";
import { CorporateLink } from "../commerce/CorporateLink";
import { PurchaseButton, purchaseAction } from "../commerce/PurchaseButton";
import { IconArrowRight, IconCheck } from "../Icons";
import { MediaImage } from "../MediaImage";

/** "HCG LifeOS" → "LifeOS". */
const shortName = (p: Product) => p.name.replace(/^HCG\s+/, "");

const FEATURE_STATUS = {
  available: "Available",
  "in-qualification": "In the release build",
  "in-development": "In development",
  planned: "Planned",
  "separate-product": "Separate app",
} as const;

/**
 * The homepage flagship (STORE-UX-003): the product catalogue/storefront.json names, with its approved artwork, a
 * genuine screenshot, its companion character and the Founding Edition, and the same state-driven purchase button as
 * its product page. Copy comes from storefront.json; feature status, artwork and screenshots from the catalogue; prices
 * from HCG Store's offer registry; the button's state only from HCG Store's server.
 */
export function Flagship({ catalogue, flagship }: { catalogue: Catalogue; flagship: FlagshipConfig }) {
  const p = flagship.product;
  const sc = p.showcase!;
  const offers = useShowcaseOffers(p);
  const screenshots = p.media.filter((m) => m.kind === "screenshot");
  // The progression view shows XP, levels and PIP together; any genuine screenshot otherwise.
  const shot = screenshots.find((m) => /progress/i.test(m.src)) ?? screenshots[0] ?? null;
  const companion = sc.characters[0] ?? null;
  const experimental = (sc.roadmap?.items ?? []).filter((r) => /founders beta/i.test(r.label));
  const statuses = [...new Set(flagship.highlights.map((f) => f.status))];

  return (
    <section className="flagship" aria-labelledby="flagship-title" data-product={p.id}>
      <div className="flagship__backdrop" aria-hidden="true" />
      <div className="page-width">
        <div className="flagship__card">
          <div className="flagship__copy">
            <div className="flagship__brand">
              <ShowcaseIcon product={p} />
              <div>
                <p className="flagship__eyebrow">{flagship.eyebrow}</p>
                <p className="flagship__stage">
                  <span className="lx-dot" aria-hidden="true" />
                  {sc.stage.label}
                </p>
              </div>
            </div>
            <h2 id="flagship-title" className="flagship__title">
              <span className="visually-hidden">{p.name}: </span>
              {flagship.headline}
            </h2>
            <p className="flagship__lede">{flagship.lede}</p>
            {flagship.supporting && <p className="flagship__support">{flagship.supporting}</p>}
            <div className="flagship__actions">
              <PurchaseButton product={p} offers={offers} className="flagship__buy" />
              <Link to={`/apps/${p.slug}`} className="button button--ghost flagship__explore">
                Explore {shortName(p)} <IconArrowRight />
              </Link>
            </div>
            <CorporateLink catalogue={catalogue} product={p} className="flagship__corporate" />
          </div>

          <div className="flagship__visual">
            {p.artwork.cover && (
              <figure className="flagship__banner">
                <ArtPicture image={p.artwork.cover} sizes="(max-width: 900px) calc(100vw - 32px), 560px" />
              </figure>
            )}
            <div className="flagship__stage-art">
              {shot && (
                <figure className="flagship__shot">
                  <div className="screen-frame">
                    <MediaImage media={shot} sizes="(max-width: 900px) calc(100vw - 48px), 520px" />
                  </div>
                  <span className="art-label">Screenshot</span>
                </figure>
              )}
              {companion && (
                <figure className="flagship__companion">
                  <ArtPicture image={companion.image} sizes="(max-width: 900px) 120px, 170px" />
                  <figcaption className="visually-hidden">
                    {companion.name}: {companion.role}
                  </figcaption>
                </figure>
              )}
            </div>
          </div>

          {flagship.highlights.length > 0 && (
            <div className="flagship__features">
              <h3 className="flagship__features-title">
                {statuses.length === 1 ? FEATURE_STATUS[statuses[0]!] : "Features"}
                {statuses.length === 1 && statuses[0] === "in-qualification" && <span> · qualified for the first release</span>}
              </h3>
              <ul className="flagship__highlights">
                {flagship.highlights.map((f) => (
                  <li key={f.id} data-status={f.status}>
                    <IconCheck />
                    <span>
                      <strong>{f.title}</strong>
                      {statuses.length > 1 && <span className="flagship__feature-status"> · {FEATURE_STATUS[f.status]}</span>}
                    </span>
                  </li>
                ))}
              </ul>
              {experimental.length > 0 && (
                <p className="flagship__beta">
                  <span className="flagship__beta-tag">Founders Beta</span> Experimental and not for sale:{" "}
                  {experimental.map((r) => r.title).join(", ")}.
                </p>
              )}
            </div>
          )}
        </div>

        {sc.founding && <FoundingOffer product={p} offers={offers} />}
      </div>
    </section>
  );
}

/**
 * The Founding Edition beside the regular price, from HCG Store's offers. Announced prices are labelled as announced;
 * nothing here has a date, a countdown or a quantity: the campaign's window belongs to HCG Payments.
 */
function FoundingOffer({ product, offers }: { product: Product; offers: ShowcaseOffers }) {
  const sc = product.showcase!;
  const founding = sc.founding!;
  const action = purchaseAction(product, offers);
  const ready = offers.status === "ready" ? offers : null;
  const named = ready ? sc.licensing.offerIds.map((id) => ready.offers.find((o) => o.id === id)).filter((o): o is ShowcaseOffer => !!o) : [];
  const ended = !!ready?.commerce.foundingEnded;
  const selling = action.href !== null;
  return (
    <div className="flagship-founding" data-commerce-state={ready?.commerce.state ?? "loading"} data-source={ready?.source ?? "loading"}>
      <div className="flagship-founding__intro">
        <p className="lx-eyebrow lx-eyebrow--gold">Introductory campaign</p>
        <h3 className="flagship-founding__title">{founding.headline}</h3>
        <p className="flagship-founding__text">{founding.text}</p>
      </div>
      <div className="flagship-founding__prices">
        {!ready ? (
          <p className="flagship-founding__loading" role="status">
            Loading prices from HCG Store…
          </p>
        ) : named.length === 0 ? (
          <p className="flagship-founding__none">{ended ? "The Founding Edition offer has ended." : "Prices have not been announced yet."}</p>
        ) : (
          <ul className="lx-editions flagship-founding__editions" aria-label={`${shortName(product)} pricing`}>
            {named.map((o) => {
              const isFounding = o.id === founding.offerId;
              const current = selling && o.id === action.offer?.id;
              const tag = current ? "Open now" : isFounding ? "Introductory · first 30 days" : "After the Founding campaign";
              return (
                <li key={o.id} className={`lx-edition${isFounding ? " lx-edition--founding" : ""}${current ? " is-current" : ""}`} data-offer={o.id}>
                  <span className="lx-edition__tag">{tag}</span>
                  <span className="lx-edition__name">{o.title}</span>
                  <span className="lx-edition__price">{formatAmount(o)}</span>
                  <span className="lx-edition__kind">{o.kind === "one-time" ? "one-time purchase" : `per ${o.interval}`}</span>
                </li>
              );
            })}
          </ul>
        )}
        {ended && named.length > 0 && <p className="lx-offer__ended">The Founding Edition offer has ended.</p>}
        <p className="flagship-founding__terms">
          {selling
            ? "One-time purchase, no subscription. The licence terms, delivery and refund rights are shown before you pay."
            : "Announced prices in Norwegian kroner. One-time purchase, no subscription, subject to the terms HCG approves before sale."}
        </p>
        {sc.licensing.campaign && (
          <details className="lx-offer__campaign">
            <summary>How the Founding campaign works</summary>
            <p>{sc.licensing.campaign}</p>
          </details>
        )}
        <Link to={`/apps/${product.slug}#founding`} className="text-link flagship-founding__more">
          What the Founding Edition includes <IconArrowRight />
        </Link>
      </div>
    </div>
  );
}
