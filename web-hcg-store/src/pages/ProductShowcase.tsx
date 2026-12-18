import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { useAdminMe } from "../admin/useAdminMe";
import { IconArrowRight, IconCheck, IconInfo } from "../components/Icons";
import { ArtPicture, ShowcaseIcon } from "../components/ArtPicture";
import { MediaImage } from "../components/MediaImage";
import { PageMeta } from "../components/PageMeta";
import { ScreenshotGallery } from "../components/ScreenshotGallery";
import type { Catalogue } from "../domain/catalogue";
import type { Product, Showcase } from "../domain/schema";
import { useShowcaseOffers, type ShowcaseOffers } from "../commerce/useShowcaseOffers";
import { CorporateLink } from "../components/commerce/CorporateLink";
import { PurchaseButton, purchaseAction } from "../components/commerce/PurchaseButton";
import { formatAmount, type ShowcaseOffer } from "../domain/showcase-offers";

/**
 * Pre-release product showcase (catalogue `showcase`): the commercial presentation of a product HCG has announced but
 * not released.
 *
 * Copy, artwork and feature status come from the catalogue. Screenshots come only from the product's media (catalogue
 * `media` and the published product page). Prices come only from HCG Store's offer registry: from the server when it
 * serves the public offers view, otherwise from the registry bundled at build time, which is never purchasable.
 *
 * The main button's state is the SERVER's decision (`commerce`). Without it, the page always shows "Pre-order opening
 * soon": it never opens or closes an offer by the visitor's clock, never starts a checkout, and never grants anything.
 * Only "preorder-open" and "available" link to HCG Store's checkout, which re-checks everything.
 */

const STATUS_LABEL = {
  available: "Available",
  "in-qualification": "In the release build",
  "in-development": "In development",
  planned: "Planned",
  "separate-product": "Separate app",
} as const;

/** "HCG LifeOS" → "LifeOS". */
const shortName = (p: Product) => p.name.replace(/^HCG\s+/, "");

export function ProductShowcase({ catalogue, product }: { catalogue: Catalogue; product: Product }) {
  const sc = product.showcase!;
  const offers = useShowcaseOffers(product);
  const screenshots = product.media.filter((m) => m.kind === "screenshot");
  const concepts = product.media.filter((m) => m.kind !== "screenshot");
  const chapter = (id: string) => sc.chapters.find((c) => c.id === id);
  const pip = sc.characters.find((c) => c.id === "basic-pip") ?? null;
  const foundingPip = sc.characters.find((c) => c.id === "founding-pip") ?? null;

  return (
    <div className="lx" data-product={product.id}>
      <PageMeta title={product.seo?.title ?? sc.social.title.replace(/^HCG LifeOS: /, `${product.name}: `)} fullTitle={!!product.seo?.title} description={product.seo?.description ?? sc.social.description} noindex={product.seo?.noindex} />
      <div className="lx__backdrop" aria-hidden="true" />

      {/* ------------------------------------------------------------------ hero */}
      <section className="lx-hero page-width" aria-labelledby="lx-title">
        <nav aria-label="Breadcrumb" className="breadcrumb lx-breadcrumb">
          <ol>
            <li><Link to="/apps">Products</Link></li>
            <li aria-current="page">{product.name}</li>
          </ol>
        </nav>
        <ManageLink productId={product.id} />
        {product.artwork.cover && (
          <figure className="lx-hero__banner">
            <ArtPicture image={product.artwork.cover} sizes="(max-width: 1240px) calc(100vw - 32px), 1200px" eager />
          </figure>
        )}
        <div className="lx-hero__grid">
          <div className="lx-hero__copy">
            <div className="lx-hero__brand">
              <ShowcaseIcon product={product} />
              <div>
                <p className="lx-hero__name">{product.name}</p>
                <p className="lx-hero__stage"><span className="lx-dot" aria-hidden="true" />{sc.stage.label}</p>
              </div>
            </div>
            <h1 id="lx-title" className="lx-hero__headline">
              <span className="visually-hidden">{product.name}: </span>
              {sc.headline}
            </h1>
            <p className="lx-hero__lede">{sc.description}</p>
            <ul className="lx-facts" aria-label="At a glance">
              {sc.platform.items.map((i) => (
                <li key={i.label}><strong>{i.label}</strong> <span>{i.status}</span></li>
              ))}
            </ul>
          </div>
          <OfferPanel catalogue={catalogue} product={product} offers={offers} />
        </div>
        {sc.chapters.length > 0 && (
          <nav className="lx-jump" aria-label="On this page">
            <ul>
              {sc.chapters.map((c) => <li key={c.id}><a href={`#chapter-${c.id}`}>{c.eyebrow}</a></li>)}
              {sc.themes.length > 0 && <li><a href="#worlds">Worlds</a></li>}
              <li><a href="#gallery">Screenshots</a></li>
              {sc.founding && <li><a href="#founding">Founding Edition</a></li>}
              {sc.roadmap && <li><a href="#future">Future</a></li>}
            </ul>
          </nav>
        )}
      </section>

      {/* ------------------------------------------------------- story chapters */}
      {["quests", "environment", "progress"].map((id) => {
        const c = chapter(id);
        if (!c) return null;
        return (
          <Chapter key={id} sc={sc} chapterId={id}>
            {id === "quests" && pip && <Character c={pip} />}
          </Chapter>
        );
      })}

      {/* ------------------------------------------------------------- themes */}
      {sc.themes.length > 0 && (
        <Section id="worlds" eyebrow="Worlds" title="Choose your world." lede="The same quests and progress, presented in the world that motivates you. Switching theme never changes your data.">
          <ul className="lx-worlds">
            {sc.themes.map((t) => {
              const shot = screenshots.find((m) => m.caption.toLowerCase().startsWith(t.name.toLowerCase()));
              return (
                <li key={t.id} className={`lx-world lx-world--${t.id}`}>
                  {shot ? (
                    <figure className="lx-world__shot">
                      <div className="screen-frame"><MediaImage media={shot} sizes="(max-width: 800px) 92vw, 380px" /></div>
                      <span className="art-label">Screenshot</span>
                    </figure>
                  ) : (
                    <div className="lx-world__swatch" aria-hidden="true"><span>{t.name}</span></div>
                  )}
                  <div className="lx-world__body">
                    <h3>{t.name}</h3>
                    <p>{t.text}</p>
                    {!shot && <p className="lx-world__pending">Screenshot of this theme coming soon</p>}
                  </div>
                </li>
              );
            })}
          </ul>
        </Section>
      )}

      {chapter("yours") && <Chapter sc={sc} chapterId="yours" />}

      {/* ------------------------------------------------------------ gallery */}
      <Section
        id="gallery"
        eyebrow="Screenshots"
        title={`Inside ${shortName(product)}.`}
        lede={screenshots.length > 0 ? "Genuine screenshots of the release candidate on macOS, with invented demonstration data. Select one to enlarge it." : undefined}
        className="lx-gallery"
      >
        {screenshots.length > 0 ? (
          <ScreenshotGallery screenshots={screenshots} eagerLead={false} />
        ) : (
          <div className="lx-gallery__pending">
            <p>
              Screenshots of the release build, taken with demonstration data, are being prepared. Until they are ready this page shows no
              pictures of the app, and nothing on it is a mock-up.
            </p>
            {sc.pendingViews.length > 0 && (
              <ul className="lx-chips" aria-label="Views being prepared">
                {sc.pendingViews.map((v) => <li key={v}>{v}</li>)}
              </ul>
            )}
          </div>
        )}
        {concepts.map((m) => (
          <figure key={m.src} className="lx-concept">
            <MediaImage media={m} sizes="(max-width: 1000px) 92vw, 760px" />
            <figcaption><span className="art-label art-label--static">Concept art · not a screenshot</span> {m.caption}</figcaption>
          </figure>
        ))}
      </Section>

      {/* ----------------------------------------------------------- founding */}
      {sc.founding && <FoundingSection product={product} founding={sc.founding} offers={offers} art={foundingPip} />}

      {/* ------------------------------------------------------------- future */}
      {sc.roadmap && (
        <Section id="future" eyebrow="Roadmap" title={sc.roadmap.headline} lede={sc.roadmap.text} className="lx-future">
          <ul className="lx-future__items">
            {sc.roadmap.items.map((r) => (
              <li key={r.id} id={`future-${r.id}`} className="lx-future__item">
                <span className="lx-tag lx-tag--future">{r.label}</span>
                <h3>{r.title}</h3>
                <p>{r.text}</p>
              </li>
            ))}
          </ul>
          {sc.roadmap.notes.length > 0 && <ul className="lx-notes">{sc.roadmap.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
        </Section>
      )}

      {/* ----------------------------------------------------------- platform */}
      <Section id="platform" eyebrow="Availability" title={sc.stage.label} lede={sc.stage.text} className="lx-platform">
        <p className="lx-platform__statement">{sc.platform.statement}</p>
        {sc.licensing.notes.length > 0 && <ul className="lx-notes">{sc.licensing.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
      </Section>

      {/* ---------------------------------------------------------------- faq */}
      {sc.faq.length > 0 && (
        <Section id="faq" eyebrow="Questions" title="Frequently asked questions" className="lx-faq">
          <div className="lx-faq__items">
            {sc.faq.map((q) => (
              <details key={q.id} id={`faq-${q.id}`} className="lx-faq__item">
                <summary><h3>{q.question}</h3></summary>
                <p>{q.answer}</p>
              </details>
            ))}
          </div>
        </Section>
      )}

      {sc.disclaimer && <p className="lx-disclaimer page-width">{sc.disclaimer}</p>}
      <StickyCta product={product} offers={offers} />
    </div>
  );
}

function Section({ id, eyebrow, title, lede, className, children }: { id: string; eyebrow: string; title: string; lede?: string; className?: string; children?: ReactNode }) {
  return (
    <section id={id} className={`lx-section page-width${className ? ` ${className}` : ""}`} aria-labelledby={`${id}-title`}>
      <p className="lx-eyebrow">{eyebrow}</p>
      <h2 id={`${id}-title`}>{title}</h2>
      {lede && <p className="lx-section__lede">{lede}</p>}
      {children}
    </section>
  );
}

function Chapter({ sc, chapterId, children }: { sc: Showcase; chapterId: string; children?: ReactNode }) {
  const c = sc.chapters.find((x) => x.id === chapterId)!;
  const feats = sc.features.filter((f) => f.chapter === c.id);
  return (
    <Section id={`chapter-${c.id}`} eyebrow={c.eyebrow} title={c.title} lede={c.text} className={`lx-chapter lx-chapter--${c.id}`}>
      <div className={children ? "lx-chapter__split" : undefined}>
        {feats.length > 0 && (
          <ul className="lx-features">
            {feats.map((f) => (
              <li key={f.id} id={`feature-${f.id}`} className="lx-feature" data-status={f.status}>
                <h3>{f.title}</h3>
                <p>{f.text}</p>
                {f.status !== "in-qualification" && f.status !== "available" && <span className={`lx-tag lx-tag--${f.status}`}>{STATUS_LABEL[f.status]}</span>}
              </li>
            ))}
          </ul>
        )}
        {children}
      </div>
    </Section>
  );
}

function Character({ c }: { c: Showcase["characters"][number] }) {
  return (
    <figure className="lx-character">
      <ArtPicture image={c.image} sizes="(max-width: 700px) 60vw, 300px" />
      <figcaption>
        <strong>{c.name}</strong> <span>{c.role}</span>
        <p>{c.text}</p>
        {c.note && <p className="lx-character__note">{c.note}</p>}
      </figcaption>
    </figure>
  );
}

/**
 * The hero's commercial panel: the editions with their prices (announced or on offer, from HCG Store) and the main
 * button. Announced prices are labelled as such; only an offer HCG Store says is open is called an offer.
 */
export function OfferPanel({ catalogue, product, offers }: { catalogue: Catalogue; product: Product; offers: ShowcaseOffers }) {
  const sc = product.showcase!;
  if (offers.status === "loading") return <div className="lx-offer lx-offer--loading" role="status">Loading prices from HCG Store…</div>;
  const c = offers.commerce;
  const live = offers.source === "live";
  const named = sc.licensing.offerIds.map((id) => offers.offers.find((o) => o.id === id)).filter((o): o is ShowcaseOffer => !!o);
  const foundingId = sc.founding?.offerId ?? null;
  const action = purchaseAction(product, offers);
  const target = action.offer;
  const selling = action.href !== null && !!target;
  return (
    <section className="lx-offer" aria-labelledby="lx-offer-title" data-commerce-state={c.state} data-source={offers.source}>
      <p className="lx-offer__eyebrow">{selling ? (c.state === "available" ? "Available now" : "Pre-orders open") : "Announced pricing"}</p>
      <h2 id="lx-offer-title" className="lx-offer__title">{selling ? `${shortName(product)} pricing` : `${shortName(product)} launch pricing`}</h2>
      {named.length === 0 ? (
        <p className="lx-offer__none">{c.foundingEnded ? "The Founding Edition offer has ended." : "Prices have not been announced yet."}</p>
      ) : (
        <ul className="lx-editions">
          {named.map((o) => {
            const founding = o.id === foundingId;
            const current = selling && o.id === target!.id;
            const tag = current ? (founding ? "Founding offer · open now" : "On sale") : live && o.window === "open" && o.purchasable ? "Open" : founding ? "Introductory · first 30 days" : "After the Founding campaign";
            return (
              <li key={o.id} className={`lx-edition${founding ? " lx-edition--founding" : ""}${current ? " is-current" : ""}`} data-offer={o.id}>
                <span className="lx-edition__tag">{tag}</span>
                <span className="lx-edition__name">{o.title}</span>
                <span className="lx-edition__price">{formatAmount(o)}</span>
                <span className="lx-edition__kind">{o.kind === "one-time" ? "one-time purchase" : `per ${o.interval}`}</span>
              </li>
            );
          })}
        </ul>
      )}
      {c.foundingEnded && named.length > 0 && <p className="lx-offer__ended">The Founding Edition offer has ended.</p>}
      <PurchaseButton product={product} offers={offers} className="lx-offer__buy" />
      {action.kind === "preorder" && (
        <div className="lx-offer__disclosure" aria-label="Pre-order terms">
          <p><strong>Paid pre-order.</strong> {shortName(product)} is not released yet: you pay now and your licence is delivered when it is.</p>
          <ul>
            {c.preorder?.platforms.map((x) => <li key={x}>{x}</li>)}
            <li>Expected delivery, the long-stop date and your cancellation and refund rights are shown before you pay.</li>
          </ul>
        </div>
      )}
      <CorporateLink catalogue={catalogue} product={product} className="lx-offer__corporate" />
      <p className="lx-offer__terms">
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
    </section>
  );
}

/** Phones: the server-approved main button stays in reach (only when it can really start a checkout). */
function StickyCta({ product, offers }: { product: Product; offers: ShowcaseOffers }) {
  const a = purchaseAction(product, offers);
  if (!a.href || !a.offer) return null;
  return (
    <div className="lx-sticky" aria-hidden="true">
      <Link className="button button--primary" tabIndex={-1} to={a.href}>
        {a.label} · {a.offer.title} · {formatAmount(a.offer)}
      </Link>
    </div>
  );
}

/** The Founding Edition: what is confirmed, what is still to be confirmed (shown as such), and what it is not. */
function FoundingSection({ product, founding, offers, art }: { product: Product; founding: NonNullable<Showcase["founding"]>; offers: ShowcaseOffers; art: Showcase["characters"][number] | null }) {
  const offer = offers.status === "ready" ? offers.offers.find((o) => o.id === founding.offerId) ?? null : null;
  const ended = offers.status === "ready" && !!offers.commerce.foundingEnded;
  return (
    <section id="founding" className="lx-section lx-founding page-width" aria-labelledby="founding-title">
      <div className="lx-founding__card">
        <div className="lx-founding__head">
          <div>
            <p className="lx-eyebrow lx-eyebrow--gold">Founding Edition</p>
            <h2 id="founding-title">{founding.headline}</h2>
            <p className="lx-section__lede">{founding.text}</p>
            {offer && !ended && (
              <p className="lx-founding__price">
                <span>{formatAmount(offer)}</span> one-time · {offer.window === "open" && offer.purchasable ? "Founding offer open now" : "announced price"}
              </p>
            )}
            {ended && <p className="lx-offer__ended" role="status">The Founding Edition offer has ended.</p>}
          </div>
          {art && (
            <figure className="lx-founding__art">
              <ArtPicture image={art.image} sizes="(max-width: 700px) 50vw, 240px" />
              {art.note && <figcaption>{art.note}</figcaption>}
            </figure>
          )}
        </div>
        <div className="lx-founding__cols">
          <div>
            <h3>Included</h3>
            <ul className="lx-list lx-list--check">
              {founding.includes.map((i) => (
                <li key={i.title}><IconCheck /> <span><strong>{i.title}.</strong> {i.text}</span></li>
              ))}
            </ul>
          </div>
          {founding.pending.length > 0 && (
            <div>
              <h3>Confirmed before pre-orders open</h3>
              <ul className="lx-list lx-list--pending">
                {founding.pending.map((i) => (
                  <li key={i.title}><IconInfo /> <span><strong>{i.title}.</strong> {i.text}</span></li>
                ))}
              </ul>
            </div>
          )}
        </div>
        {founding.excludes.length > 0 && (
          <div className="lx-founding__not">
            <h3>Good to know</h3>
            <ul>{founding.excludes.map((x) => <li key={x}>{x}</li>)}</ul>
          </div>
        )}
        <a className="lx-founding__top" href="#lx-offer-title">Back to {shortName(product)} pricing <IconArrowRight /></a>
      </div>
    </section>
  );
}

function ManageLink({ productId }: { productId: string }) {
  const admin = useAdminMe();
  if (admin.status !== "ok" || !admin.me.administrator) return null;
  return (
    <div className="manage-product">
      <Link className="button button--ghost button--small" to={`/control-center/products/${encodeURIComponent(productId)}`} data-testid="manage-product">
        Manage product
      </Link>
    </div>
  );
}

