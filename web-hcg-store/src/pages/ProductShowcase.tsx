import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useAccount } from "../account/account-context";
import { storeApi, StoreServerUnavailable, type ShowcaseOffer } from "../account/api";
import { guestApi } from "../account/guest-api";
import { useAdminMe } from "../admin/useAdminMe";
import { IconArrowRight, IconCheck, IconInfo, IconLock, IconShield } from "../components/Icons";
import { PageMeta } from "../components/PageMeta";
import { PrivacyPolicyLink } from "../components/PrivacyPolicyLink";
import { ProductMark } from "../components/ProductArt";
import type { Catalogue } from "../domain/catalogue";
import type { Product, Showcase } from "../domain/schema";
import { arrangeOffers, formatAmount, osloDate, snapshotCommerce, snapshotOffers, type CommerceState } from "../domain/showcase-offers";
import { assetUrl } from "../lib/format";
import { useMotionAllowed } from "../theme/ThemeContext";

/**
 * Pre-release product showcase (catalogue `showcase`), for a product HCG has announced but not released.
 *
 * Marketing copy, artwork and feature status come from the catalogue. Prices come only from HCG Store's offer
 * registry: live from the server, or (on a static host) from the registry bundled at build time. The main button's
 * state (coming soon, pre-orders open, temporarily unavailable, founding offer expired, available) is the SERVER's
 * decision (`commerce`, LIFEOS-PREORDER-001); on a static host it is never purchasable. The button only links to
 * HCG Store's checkout, which re-checks everything; nothing here grants a licence or a download.
 */

type Offers =
  | { status: "loading" }
  | { status: "ready"; offers: ShowcaseOffer[]; source: "live" | "registry"; checkoutAvailable: boolean; commerce: CommerceState };

function useShowcaseOffers(product: Product): Offers {
  const { state: account } = useAccount();
  const [offers, setOffers] = useState<Offers>({ status: "loading" });
  const foundingId = product.showcase?.founding?.offerId ?? null;
  useEffect(() => {
    const fallback = () =>
      setOffers({ status: "ready", offers: snapshotOffers(product.id, Date.now(), foundingId), source: "registry", checkoutAvailable: false, commerce: snapshotCommerce(product.id, Date.now(), foundingId) });
    if (account.status === "loading") return;
    if (account.status === "no-server") return fallback();
    let on = true;
    storeApi
      .publicOffers(product.slug)
      .then(
        (d) =>
          on &&
          setOffers({
            status: "ready", offers: d.offers, source: "live", checkoutAvailable: d.checkoutAvailable,
            commerce: d.commerce ?? snapshotCommerce(product.id, Date.parse(d.serverTime), foundingId),
          }),
      )
      .catch(() => on && fallback());
    return () => {
      on = false;
    };
  }, [account.status, product.id, product.slug, foundingId]);
  return offers;
}

const STATUS_LABEL = {
  available: "Available",
  "in-qualification": "Initial release · in qualification",
  "in-development": "In development",
  planned: "Planned",
  "separate-product": "Separate app",
} as const;
const MODE_LABEL = { included: "Included", optional: "Optional", future: "Future, separate licence" } as const;

/** "HCG LifeOS" → "LifeOS" for the button label. */
const shortName = (p: Product) => p.name.replace(/^HCG\s+/, "");

export function ProductShowcase({ product }: { catalogue: Catalogue; product: Product }) {
  const sc = product.showcase!;
  const offers = useShowcaseOffers(product);
  const motion = useMotionAllowed();
  const { primary, others, upcoming } = offers.status === "ready" ? arrangeOffers(offers.offers, sc.licensing.offerIds) : { primary: null, others: [], upcoming: [] };
  const chaptered = new Set(sc.chapters.map((c) => c.id));
  const loose = sc.features.filter((f) => !f.chapter || !chaptered.has(f.chapter));
  const hasShots = sc.features.some((f) => f.media);

  return (
    <div className={`showcase${motion ? " showcase--motion" : ""}`} data-product={product.id}>
      <PageMeta title={sc.social.title.replace(/^HCG LifeOS: /, `${product.name}: `)} description={sc.social.description} />
      <div className="showcase__glow" aria-hidden="true" />
      <div className="showcase__grid-lines" aria-hidden="true" />

      {/* ------------------------------------------------------------------ hero */}
      <section className="showcase-hero page-width" aria-labelledby="showcase-title">
        <nav aria-label="Breadcrumb" className="breadcrumb showcase-breadcrumb">
          <ol>
            <li><Link to="/apps">Products</Link></li>
            <li aria-current="page">{product.name}</li>
          </ol>
        </nav>
        <ManageLink productId={product.id} />
        <div className="showcase-hero__grid">
          <div className="showcase-hero__copy">
            <div className="showcase-hero__brand">
              <ShowcaseIcon product={product} />
              <p className="showcase-hero__byline">A Hakmi Capital Group application</p>
            </div>
            <h1 id="showcase-title" className="showcase-hero__title">
              <span className="showcase-hero__name">{product.name}</span>{" "}
              <span className="showcase-hero__headline">{sc.headline}</span>
            </h1>
            <p className="showcase-hero__lede">{sc.description}</p>
            <p className="showcase-stage">
              <span className="showcase-stage__dot" aria-hidden="true" />
              {sc.stage.label}
            </p>
            <PreorderPanel product={product} offers={offers} primary={primary} upcoming={upcoming} />
          </div>
          <figure className="showcase-hero__art">
            <ArtPicture image={sc.hero} sizes="(max-width: 900px) calc(100vw - 32px), 760px" eager />
            {sc.heroNote && <figcaption className="showcase-hero__note">{sc.heroNote}</figcaption>}
          </figure>
        </div>
        {sc.chapters.length > 0 && (
          <nav className="showcase-jump" aria-label="On this page">
            <ul>
              {sc.chapters.map((c) => <li key={c.id}><a href={`#chapter-${c.id}`}>{c.eyebrow}</a></li>)}
              {sc.founding && <li><a href="#founding">Founding Player</a></li>}
              {sc.roadmap && <li><a href="#roadmap">Roadmap</a></li>}
              <li><a href="#licensing">Licences</a></li>
            </ul>
          </nav>
        )}
      </section>

      {/* ------------------------------------------------------------- positioning */}
      {sc.pillars.length > 0 && (
        <Section id="why" eyebrow={`Why ${shortName(product)}`} title="More than a checklist, calendar or task manager.">
          <ul className="showcase-pillars">
            {sc.pillars.map((p, i) => (
              <li key={p.title} className="showcase-pillar">
                <span className="showcase-pillar__index" aria-hidden="true">{String(i + 1).padStart(2, "0")}</span>
                <h3>{p.title}</h3>
                <p>{p.text}</p>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {/* ---------------------------------------------------------------- chapters */}
      {sc.chapters.map((c) => {
        const feats = sc.features.filter((f) => f.chapter === c.id);
        const characters = c.id === "pip" ? sc.characters : [];
        return (
          <Section key={c.id} id={`chapter-${c.id}`} eyebrow={c.eyebrow} title={c.title} lede={c.text} className={`showcase-chapter showcase-chapter--${c.id}`}>
            {characters.length > 0 && <Characters characters={characters} />}
            <FeatureList features={feats} mascot={sc.mascot} />
          </Section>
        );
      })}

      {/* ----------------------------------------------- features outside chapters */}
      {loose.length > 0 && (
        <Section id="features" eyebrow="Features" title="Everything in one progression system." lede="Features are labelled with their status: the release build is in final qualification, so nothing here is described as released.">
          <FeatureList features={loose} mascot={sc.mascot} />
        </Section>
      )}

      {sc.features.length > 0 && (
        <div className="page-width showcase-legend">
          <p className="showcase-footnote">
            <IconInfo />
            <span>
              <strong>Initial release · in qualification</strong>: intended for the first commercial release and in the macOS release candidate being qualified. <strong>In development</strong> and <strong>Planned</strong>: not part of the initial-release commitment. <strong>Roadmap</strong>: future capabilities, not included in the pre-order. Only the features listed under &ldquo;Included at delivery&rdquo; at checkout are part of the pre-order commitment. Nothing on this page is described as released.
            </span>
          </p>
          {!hasShots && <p className="showcase-footnote"><IconInfo /> {sc.screenshotsNote ?? "Screenshots of the public release build will be added once it is qualified. Nothing on this page is a mock-up of the app."}</p>}
        </div>
      )}

      {/* -------------------------------------------------------------------- demo */}
      {sc.demo && (
        <Section id="demo" eyebrow="Illustration" title={sc.demo.title} lede={sc.demo.note}>
          <QuestDemo />
        </Section>
      )}

      {/* ---------------------------------------------------------------- founding */}
      {sc.founding && <FoundingSection product={product} founding={sc.founding} offers={offers} />}

      {/* ----------------------------------------------------------------- roadmap */}
      {sc.roadmap && (
        <Section id="roadmap" eyebrow="Roadmap · not included" title={sc.roadmap.headline} lede={sc.roadmap.text} className="showcase-roadmap">
          <ol className="showcase-roadmap__items">
            {sc.roadmap.items.map((r) => (
              <li key={r.id} id={`roadmap-${r.id}`} className="showcase-roadmap__item">
                <span className="showcase-tag showcase-tag--roadmap">Roadmap · not available</span>
                <h3>{r.title}</h3>
                <p>{r.text}</p>
                {r.quote && <blockquote className="showcase-roadmap__quote"><p>“{r.quote}”</p></blockquote>}
              </li>
            ))}
          </ol>
          {sc.roadmap.notes.length > 0 && (
            <ul className="showcase-notes">
              {sc.roadmap.notes.map((n) => <li key={n}><IconInfo /> {n}</li>)}
            </ul>
          )}
        </Section>
      )}

      {/* ------------------------------------------------------------------- modes */}
      {sc.modes.length > 0 && (
        <Section id="standalone" eyebrow="Standalone first" title="Runs on its own. Connects if you want it to.">
          <ul className="showcase-modes">
            {sc.modes.map((m) => (
              <li key={m.title} className={`showcase-mode showcase-mode--${m.status}`}>
                <span className={`showcase-tag showcase-tag--${m.status}`}>{MODE_LABEL[m.status]}</span>
                <h3>{m.title}</h3>
                <p>{m.text}</p>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {/* --------------------------------------------------------------- licensing */}
      <Section id="licensing" eyebrow="Licensing" title="Own it outright.">
        <div className="showcase-licences">
          {offers.status === "loading" && <p className="showcase-muted" role="status">Loading prices from HCG Store…</p>}
          {offers.status === "ready" && !primary && !upcoming.length && <p className="showcase-muted">Prices have not been announced yet.</p>}
          {[...(primary ? [primary] : []), ...others, ...upcoming].map((o) => (
            <LicenceCard key={o.id} offer={o} featured={o === primary} founding={o.id === sc.founding?.offerId} />
          ))}
          {sc.licensing.pending.map((p) => (
            <article key={p.title} className="showcase-licence showcase-licence--pending">
              <span className="showcase-tag showcase-tag--planned">Price pending approval</span>
              <h3>{p.title}</h3>
              <p>{p.text}</p>
            </article>
          ))}
        </div>
        {sc.licensing.notes.length > 0 && (
          <ul className="showcase-notes">
            {sc.licensing.notes.map((n) => (
              <li key={n}><IconInfo /> {n}</li>
            ))}
          </ul>
        )}
        {offers.status === "ready" && (
          <p className="showcase-footnote">
            {offers.source === "live" ? "Prices and dates are served by HCG Store, which enforces them at checkout." : "Prices and dates are from HCG Store's offer registry; HCG Store enforces them at checkout."}
          </p>
        )}
      </Section>

      {/* ----------------------------------------------------------- organizations */}
      {sc.organizations && (
        <Section id="organizations" eyebrow="Organizations" title={sc.organizations.headline} lede={sc.organizations.text}>
          <ul className="showcase-pillars showcase-pillars--org">
            {sc.organizations.points.map((p) => (
              <li key={p.title} className="showcase-pillar">
                <h3>{p.title}</h3>
                <p>{p.text}</p>
              </li>
            ))}
          </ul>
          <div className="showcase-cta-row">
            {sc.organizations.inquiry ? (
              <a className="button button--primary" href={sc.organizations.inquiry.url} rel="noopener">
                {sc.organizations.inquiry.label} <IconArrowRight />
              </a>
            ) : (
              <>
                <button type="button" className="button" disabled aria-describedby="org-inquiry-note">
                  Partnership inquiry
                </button>
                <span id="org-inquiry-note" className="showcase-muted">The inquiry channel opens once HCG has approved it.</span>
              </>
            )}
          </div>
        </Section>
      )}

      {/* --------------------------------------------------------------- platform */}
      <Section id="platform" eyebrow="Platform and development" title={sc.stage.label} lede={sc.stage.text}>
        <ul className="showcase-modes">
          {sc.platform.items.map((i) => (
            <li key={i.label} className="showcase-mode">
              <span className="showcase-tag showcase-tag--in-qualification">{i.status}</span>
              <h3>{i.label}</h3>
              <p>{i.text}</p>
            </li>
          ))}
        </ul>
        <p className="showcase-footnote">{sc.platform.statement}</p>
        <p className="showcase-footnote">
          <IconShield /> How LifeOS handles your data: <PrivacyPolicyLink slug={product.slug} />
        </p>
      </Section>

      {sc.disclaimer && <p className="showcase-disclaimer page-width">{sc.disclaimer}</p>}
      <StickyCta product={product} offers={offers} />
    </div>
  );
}

/** Phones: the server-approved main button stays in reach while scrolling (only when it can really start a checkout). */
function StickyCta({ product, offers }: { product: Product; offers: Offers }) {
  if (offers.status !== "ready") return null;
  const c = offers.commerce;
  const target = c.offerId ? offers.offers.find((o) => o.id === c.offerId) : null;
  if (!target || !c.offerId || (c.state !== "preorder-open" && c.state !== "available")) return null;
  const verb = c.state === "preorder-open" ? "Pre-order" : "Buy";
  return (
    <div className="showcase-sticky" aria-hidden="true">
      <Link className="button button--primary" tabIndex={-1} to={`/buy/${encodeURIComponent(product.id)}?offer=${encodeURIComponent(c.offerId)}`}>
        {verb} {shortName(product)} · {formatAmount(target)}
      </Link>
    </div>
  );
}

function Section({ id, eyebrow, title, lede, className, children }: { id: string; eyebrow: string; title: string; lede?: string; className?: string; children: ReactNode }) {
  return (
    <section id={id} className={`showcase-section page-width${className ? ` ${className}` : ""}`} aria-labelledby={`${id}-title`}>
      <p className="showcase-eyebrow">{eyebrow}</p>
      <h2 id={`${id}-title`}>{title}</h2>
      {lede && <p className="showcase-section__lede">{lede}</p>}
      {children}
    </section>
  );
}

function FeatureList({ features, mascot }: { features: Showcase["features"]; mascot: Showcase["mascot"] }) {
  if (!features.length) return null;
  return (
    <ul className="showcase-features">
      {features.map((f) => {
        const art = mascot?.featureId === f.id ? mascot.image : null;
        return (
          <li key={f.id} id={`feature-${f.id}`} className={`showcase-feature${art ? " showcase-feature--mascot" : ""}`} data-status={f.status}>
            <div className="showcase-feature__body">
              <span className={`showcase-tag showcase-tag--${f.status}`}>{STATUS_LABEL[f.status]}</span>
              <h3>{f.title}</h3>
              <p>{f.text}</p>
            </div>
            {art && <ArtPicture image={art} sizes="(max-width: 600px) 160px, 200px" className="showcase-feature__mascot" />}
            {f.media && (
              <figure className="showcase-feature__shot">
                <img src={assetUrl(f.media.src)} width={f.media.width} height={f.media.height} alt={f.media.alt} loading="lazy" decoding="async" />
                <figcaption>Screenshot{f.media.appVersion ? ` · ${f.media.appVersion}` : ""} · {f.media.caption}</figcaption>
              </figure>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Official character artwork (Basic and Founding PIP), each with what it is and is not. */
function Characters({ characters }: { characters: Showcase["characters"] }) {
  return (
    <ul className="showcase-characters">
      {characters.map((c) => (
        <li key={c.id} className={`showcase-character showcase-character--${c.id}`}>
          <ArtPicture image={c.image} sizes="(max-width: 600px) 70vw, 320px" className="showcase-character__art" />
          <div className="showcase-character__body">
            <p className="showcase-character__role">{c.role}</p>
            <h3>{c.name}</h3>
            <p>{c.text}</p>
            {c.note && <p className="showcase-character__note"><IconInfo /> {c.note}</p>}
          </div>
        </li>
      ))}
    </ul>
  );
}

const REASON_TEXT: Record<string, string> = {
  payments_unavailable: "The payment service is not responding right now. No order is created and nothing is charged. Try again in a few minutes.",
  checkout_not_available: "Pre-orders are paused while checkout is being prepared. Nothing can be charged.",
  preorders_not_supported_by_payments: "Pre-orders are paused while the payment service is being prepared for them. Nothing can be charged.",
  delivery_commitment_not_approved: "Pre-orders open once the delivery date and launch terms are confirmed. Nothing can be bought yet.",
  commercial_activation_pending: "Pre-orders open after HCG approves commercial activation. Nothing can be bought yet.",
  no_server: "Pre-orders open after HCG approves commercial activation. Nothing can be bought yet.",
};

/**
 * The hero's offer and main button. Price and dates come from the offer; the button's state comes from the server's
 * `commerce` decision. Only "preorder-open" and "available" link to checkout, and checkout re-checks everything.
 */
function PreorderPanel({ product, offers, primary, upcoming }: { product: Product; offers: Offers; primary: ShowcaseOffer | null; upcoming: ShowcaseOffer[] }) {
  if (offers.status === "loading") return <div className="showcase-offer showcase-offer--loading" role="status">Loading prices from HCG Store…</div>;
  const c = offers.commerce;
  const target = (c.offerId && offers.offers.find((o) => o.id === c.offerId)) || primary;
  const founding = product.showcase?.founding?.offerId === target?.id;
  const until = target?.availableUntil ? Date.parse(target.availableUntil) : null;
  const next = upcoming.find((o) => o.id !== target?.id);
  return (
    <div className={`showcase-offer${founding ? " showcase-offer--founding" : ""}`} aria-labelledby="offer-title" data-commerce-state={c.state}>
      <p className="showcase-offer__eyebrow">{founding ? "Founding Player · introductory offer" : until ? "Introductory offer" : "Perpetual licence"}</p>
      {target ? (
        <>
          <h2 id="offer-title" className="showcase-offer__title">{target.title}</h2>
          <p className="showcase-offer__price">
            <span className="showcase-offer__amount">{formatAmount(target)}</span>
            <span className="showcase-offer__kind">{target.kind === "one-time" ? "one-time licence" : `per ${target.interval}`}</span>
          </p>
          {until && <p className="showcase-offer__until">Introductory price through {osloDate(until - 1)} (ends 00:00 Oslo time).</p>}
          {founding && !until && <p className="showcase-offer__until">Limited-time introductory price. Its end date appears here once HCG confirms it.</p>}
          {next && (
            <p className="showcase-offer__next">
              {next.availableFrom ? <>Planned regular price from {osloDate(Date.parse(next.availableFrom))}: </> : <>Planned regular price after the introductory offer: </>}
              <strong>{formatAmount(next)}</strong>
            </p>
          )}
        </>
      ) : (
        <h2 id="offer-title" className="showcase-offer__title">{c.state === "founding-expired" ? "The Founding Player offer has ended" : "Prices not announced yet"}</h2>
      )}
      {c.foundingEnded && c.state !== "founding-expired" && <p className="showcase-offer__ended">The Founding Player offer has ended.</p>}
      <MainButton product={product} c={c} target={target ?? null} />
      {(c.state === "coming-soon" || c.state === "preorder-unavailable" || c.state === "founding-expired") && c.interestRegistration && c.interestConsent && (
        <InterestForm productId={product.id} consent={c.interestConsent} />
      )}
      <a className="showcase-offer__compare" href="#licensing">Compare licences <IconArrowRight /></a>
    </div>
  );
}

function MainButton({ product, c, target }: { product: Product; c: CommerceState; target: ShowcaseOffer | null }) {
  const name = shortName(product);
  const price = target ? ` — ${formatAmount(target)}` : "";
  const href = c.offerId ? `/buy/${encodeURIComponent(product.id)}?offer=${encodeURIComponent(c.offerId)}` : null;
  if (c.state === "preorder-open" && href) {
    const p = c.preorder;
    return (
      <>
        <Link className="button button--primary showcase-offer__buy" to={href} data-testid="preorder-button">
          Pre-order {name}{price}
        </Link>
        <div className="showcase-offer__disclosure" aria-label="Pre-order terms">
          <p><strong>Paid pre-order.</strong> {name} is not available yet: you pay now and your licence is delivered when the release is available.</p>
          <ul>
            {p?.expectedDelivery && <li>Expected delivery: <strong>{osloDate(Date.parse(p.expectedDelivery))}</strong></li>}
            {p?.longStop && <li>Not released by <strong>{osloDate(Date.parse(p.longStop) - 1)}</strong>? Automatic full refund.</li>}
            <li>Cancel for a full refund at any time before delivery.</li>
            {p?.platforms.map((x) => <li key={x}>{x}</li>)}
          </ul>
        </div>
      </>
    );
  }
  if (c.state === "available" && href) {
    return (
      <Link className="button button--primary showcase-offer__buy" to={href} data-testid="preorder-button">
        Buy {name}{price}
      </Link>
    );
  }
  const label = c.state === "preorder-unavailable" ? "Pre-orders temporarily unavailable" : c.state === "founding-expired" ? "Founding Player offer expired" : `Pre-order ${name}${price} · coming soon`;
  return (
    <>
      <button type="button" className="button button--primary showcase-offer__buy" disabled aria-describedby="offer-gate" data-testid="preorder-button">
        <IconLock /> {label}
      </button>
      <p id="offer-gate" className="showcase-offer__gate" role={c.state === "preorder-unavailable" ? "status" : undefined}>
        {REASON_TEXT[c.reason ?? ""] ?? "Nothing can be bought or downloaded yet."}
      </p>
    </>
  );
}

/** Free interest registration (double opt-in): one email when pre-orders open. No account, no payment. */
function InterestForm({ productId, consent }: { productId: string; consent: { version: string; text: string } }) {
  const uid = useId();
  const [email, setEmail] = useState("");
  const [ok, setOk] = useState(false);
  const [state, setState] = useState<"idle" | "busy" | "sent" | "error">("idle");
  const [msg, setMsg] = useState<string | null>(null);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setState("busy");
    setMsg(null);
    try {
      await guestApi.registerInterest({ productId, email, consent: true, consentVersion: consent.version, language: "en" });
      setState("sent");
    } catch (err) {
      setState("error");
      setMsg(err instanceof StoreServerUnavailable ? "Registration is not available on this site." : err instanceof Error ? err.message : "Something went wrong.");
    }
  }
  if (state === "sent")
    return <p className="showcase-interest showcase-interest--sent" role="status"><IconCheck /> Check your inbox: confirm your address with the link we sent. Nothing is registered until you do.</p>;
  return (
    <form className="showcase-interest" onSubmit={submit} aria-labelledby={`${uid}-t`}>
      <p id={`${uid}-t`} className="showcase-interest__title">Get one email when pre-orders open</p>
      <div className="showcase-interest__row">
        <label htmlFor={`${uid}-e`} className="visually-hidden">Email address</label>
        <input id={`${uid}-e`} type="email" required autoComplete="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
        <button type="submit" className="button" disabled={state === "busy" || !ok || !email}>Notify me</button>
      </div>
      <label className="showcase-interest__consent">
        <input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} /> {consent.text}
      </label>
      <p className="showcase-interest__fine">Free. No account and no payment. Not used for anything else.</p>
      {msg && <p role="alert" className="showcase-interest__error">{msg}</p>}
    </form>
  );
}

/** The Founding Player offer: price and dates from the offer, scope from the catalogue (approved licensing terms). */
function FoundingSection({ product, founding, offers }: { product: Product; founding: NonNullable<Showcase["founding"]>; offers: Offers }) {
  const offer = offers.status === "ready" ? offers.offers.find((o) => o.id === founding.offerId) ?? null : null;
  const c = offers.status === "ready" ? offers.commerce : null;
  const ended = !!c?.foundingEnded || c?.state === "founding-expired";
  const until = offer?.availableUntil ? Date.parse(offer.availableUntil) : null;
  return (
    <section id="founding" className="showcase-section showcase-founding page-width" aria-labelledby="founding-title">
      <div className="showcase-founding__card">
        <div className="showcase-founding__head">
          <p className="showcase-eyebrow showcase-eyebrow--gold">Founding Player</p>
          <h2 id="founding-title">{founding.headline}</h2>
          <p className="showcase-section__lede">{founding.text}</p>
          {offer && (
            <p className="showcase-founding__price">
              <span>{formatAmount(offer)}</span> one-time{until ? <> · until {osloDate(until - 1)}, 23:59 Oslo time</> : null}
            </p>
          )}
          {ended && <p className="showcase-offer__ended" role="status">The Founding Player offer has ended.</p>}
          {c && offer && !ended && <MainButton product={product} c={c.offerId === offer.id || c.offerId === null ? c : { ...c, state: "coming-soon" }} target={offer} />}
        </div>
        <div className="showcase-founding__cols">
          <div>
            <h3>Included</h3>
            <ul className="showcase-founding__includes">
              {founding.includes.map((i) => (
                <li key={i.title}><IconCheck /> <span><strong>{i.title}</strong> {i.text}</span></li>
              ))}
            </ul>
          </div>
          {founding.excludes.length > 0 && (
            <div>
              <h3>Not included</h3>
              <ul className="showcase-founding__excludes">
                {founding.excludes.map((x) => <li key={x}>{x}</li>)}
              </ul>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function LicenceCard({ offer, featured, founding }: { offer: ShowcaseOffer; featured: boolean; founding: boolean }) {
  const until = offer.availableUntil ? Date.parse(offer.availableUntil) : null;
  const from = offer.availableFrom ? Date.parse(offer.availableFrom) : null;
  return (
    <article className={`showcase-licence${featured ? " showcase-licence--featured" : ""}${founding ? " showcase-licence--founding" : ""}`} data-offer={offer.id}>
      <span className={`showcase-tag ${offer.window === "upcoming" ? "showcase-tag--planned" : "showcase-tag--gold"}`}>
        {offer.window === "upcoming"
          ? (from ? `Planned from ${osloDate(from)}` : founding ? "Announced" : "After the Founding campaign")
          : founding ? (until ? `Founding offer through ${osloDate(until - 1)}` : "Founding offer · limited time") : until ? `Through ${osloDate(until - 1)}` : "Announced"}
      </span>
      <h3>{offer.title}</h3>
      <p className="showcase-licence__price">
        {formatAmount(offer)} <span>{offer.kind === "one-time" ? "one-time" : `per ${offer.interval}`}</span>
      </p>
      <p>{offer.window === "upcoming" ? "Planned regular price for a perpetual standalone licence." : founding ? "Perpetual standalone licence with Founding Player status and the Founding PIP cosmetic entitlement." : "Perpetual standalone licence."}</p>
      {founding && offer.window === "open" && <p className="showcase-licence__note">The Founding price is a limited-time offer. The Founding Player status and the Founding PIP cosmetic it includes are permanent.</p>}
      <p className="showcase-licence__state">
        {offer.purchasable ? <><IconCheck /> Available from HCG Store</> : <><IconLock /> Not yet for sale</>}
      </p>
    </article>
  );
}

function ArtPicture({ image, sizes, eager, className }: { image: NonNullable<Showcase["hero"]>; sizes: string; eager?: boolean; className?: string }) {
  const srcs = [...image.variants, { src: image.src, width: image.width }].sort((a, b) => a.width - b.width);
  const set = (avif: boolean) => srcs.map((v) => `${assetUrl(avif ? v.src.replace(/\.webp$/, ".avif") : v.src)} ${v.width}w`).join(", ");
  return (
    <picture className={className}>
      {image.avif && <source type="image/avif" srcSet={set(true)} sizes={sizes} />}
      <img
        src={assetUrl(image.src)}
        srcSet={set(false)}
        sizes={sizes}
        width={image.width}
        height={image.height}
        alt={image.alt}
        decoding="async"
        loading={eager ? "eager" : "lazy"}
        {...(eager ? { fetchPriority: "high" as const } : {})}
      />
    </picture>
  );
}

function ShowcaseIcon({ product }: { product: Product }) {
  const icon = product.artwork.icon;
  if (!icon || icon.crop) return <ProductMark product={product} size="sm" />;
  const srcs = [...icon.variants, { src: icon.src, width: icon.width }].sort((a, b) => a.width - b.width);
  return (
    <img className="showcase-hero__icon" src={assetUrl(icon.src)} srcSet={srcs.map((v) => `${assetUrl(v.src)} ${v.width}w`).join(", ")} sizes="56px" width={56} height={56} alt="" decoding="async" />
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

// ---------------------------------------------------------------- illustrative demo

const REALMS = ["Home", "Health", "Work", "Learning"] as const;
const PRIORITY = { low: { label: "Low", xp: 10 }, normal: { label: "Normal", xp: 20 }, high: { label: "High", xp: 35 } } as const;
type Priority = keyof typeof PRIORITY;
const LEVEL_XP = 100;
const STEPS = ["Enter a responsibility", "It becomes a quest", "Organise it", "Complete it", "Earn XP", "Level up"];

/**
 * A self-contained illustration of the LifeOS loop. It is not the app and stores nothing: the realms, XP values and
 * level threshold are illustrative, and the page says so.
 */
export function QuestDemo() {
  const uid = useId();
  const [text, setText] = useState("Book the dentist appointment");
  const [quest, setQuest] = useState<string | null>(null);
  const [realm, setRealm] = useState<(typeof REALMS)[number]>("Health");
  const [priority, setPriority] = useState<Priority>("normal");
  const [organised, setOrganised] = useState(false);
  const [done, setDone] = useState(false);
  const [xp, setXp] = useState(85);
  const [level, setLevel] = useState(3);
  const [announce, setAnnounce] = useState("");

  const step = !quest ? 0 : !organised ? 2 : !done ? 3 : level > 3 ? 5 : 4;
  const reward = PRIORITY[priority].xp;

  const reset = () => {
    setQuest(null);
    setOrganised(false);
    setDone(false);
    setXp(85);
    setLevel(3);
    setAnnounce("Illustration reset.");
  };
  const complete = () => {
    const total = xp + reward;
    setDone(true);
    if (total >= LEVEL_XP) {
      setLevel(4);
      setXp(total - LEVEL_XP);
      setAnnounce(`Quest complete. Plus ${reward} XP. Level up: level 4.`);
    } else {
      setXp(total);
      setAnnounce(`Quest complete. Plus ${reward} XP.`);
    }
  };

  return (
    <div className="quest-demo" role="group" aria-labelledby={`${uid}-label`}>
      <p id={`${uid}-label`} className="quest-demo__label">
        <span className="showcase-tag showcase-tag--illustration">Illustration</span> Not a screenshot. Values are examples.
      </p>
      <ol className="quest-demo__steps" aria-label="Steps">
        {STEPS.map((s, i) => (
          <li key={s} className={i < step ? "is-done" : i === step ? "is-current" : ""} aria-current={i === step ? "step" : undefined}>
            <span aria-hidden="true">{i + 1}</span> {s}
          </li>
        ))}
      </ol>

      <div className="quest-demo__stage">
        {!quest ? (
          <form
            className="quest-demo__form"
            onSubmit={(e) => {
              e.preventDefault();
              const t = text.trim();
              if (!t) return;
              setQuest(t.slice(0, 80));
              setAnnounce(`“${t.slice(0, 80)}” is now a quest.`);
            }}
          >
            <label htmlFor={`${uid}-text`}>A responsibility</label>
            <div className="quest-demo__row">
              <input id={`${uid}-text`} value={text} maxLength={80} onChange={(e) => setText(e.target.value)} autoComplete="off" />
              <button type="submit" className="button button--primary" disabled={!text.trim()}>
                Make it a quest
              </button>
            </div>
          </form>
        ) : (
          <div className={`quest-card${done ? " is-done" : ""}`}>
            <div className="quest-card__head">
              <span className="quest-card__realm">{realm}</span>
              <span className="quest-card__xp">+{reward} XP</span>
            </div>
            <p className="quest-card__title">{quest}</p>
            {!organised ? (
              <div className="quest-demo__organise">
                <label>
                  Realm
                  <select value={realm} onChange={(e) => setRealm(e.target.value as (typeof REALMS)[number])}>
                    {REALMS.map((r) => <option key={r}>{r}</option>)}
                  </select>
                </label>
                <label>
                  Priority
                  <select value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
                    {Object.entries(PRIORITY).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                  </select>
                </label>
                <button type="button" className="button button--primary" onClick={() => { setOrganised(true); setAnnounce(`Quest placed in ${realm}, ${PRIORITY[priority].label.toLowerCase()} priority.`); }}>
                  Add to the board
                </button>
              </div>
            ) : !done ? (
              <button type="button" className="button button--primary quest-card__complete" onClick={complete}>
                <IconCheck /> Complete quest
              </button>
            ) : (
              <p className="quest-card__done"><IconCheck /> Completed</p>
            )}
          </div>
        )}

        <div className="quest-demo__progress" aria-hidden={!quest ? true : undefined}>
          <div className="quest-demo__level">
            <span>Level</span>
            <strong className={level > 3 ? "is-up" : ""}>{level}</strong>
          </div>
          <div className="quest-demo__bar">
            <div className="quest-demo__track" role="progressbar" aria-label="Experience towards the next level" aria-valuemin={0} aria-valuemax={LEVEL_XP} aria-valuenow={xp}>
              <span style={{ width: `${Math.min(100, (xp / LEVEL_XP) * 100)}%` }} />
            </div>
            <span className="quest-demo__xp">{xp} / {LEVEL_XP} XP</span>
          </div>
          {level > 3 && <p className="quest-demo__levelup">Level up! On to the next quest.</p>}
        </div>
      </div>

      <div className="quest-demo__foot">
        <p className="visually-hidden" aria-live="polite">{announce}</p>
        {quest && (
          <button type="button" className="button button--small" onClick={reset}>
            Start again
          </button>
        )}
      </div>
    </div>
  );
}
