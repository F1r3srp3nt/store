import { useEffect, useId, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useAccount } from "../account/account-context";
import { storeApi, type ShowcaseOffer } from "../account/api";
import { useAdminMe } from "../admin/useAdminMe";
import { IconArrowRight, IconCheck, IconInfo, IconLock, IconShield } from "../components/Icons";
import { PageMeta } from "../components/PageMeta";
import { PrivacyPolicyLink } from "../components/PrivacyPolicyLink";
import { ArtFrame, ProductMark } from "../components/ProductArt";
import type { Catalogue } from "../domain/catalogue";
import type { Product, Showcase } from "../domain/schema";
import { arrangeOffers, formatAmount, osloDate, snapshotOffers } from "../domain/showcase-offers";
import { assetUrl } from "../lib/format";
import { useMotionAllowed } from "../theme/ThemeContext";

/**
 * Pre-release product showcase (catalogue `showcase`), for a product HCG has announced but not released.
 *
 * Marketing copy, artwork and feature status come from the catalogue. Prices come only from HCG Store's offer
 * registry: live from the server, or (on a static host) from the registry bundled at build time. Nothing here can
 * start a purchase or a download: the purchase button stays disabled unless the server reports an offer as
 * purchasable, which it never does for an announced offer or before the founder approves commercial activation.
 */

type Offers = { status: "loading" } | { status: "ready"; offers: ShowcaseOffer[]; source: "live" | "registry"; checkoutAvailable: boolean };

function useShowcaseOffers(product: Product): Offers {
  const { state: account } = useAccount();
  const [offers, setOffers] = useState<Offers>({ status: "loading" });
  useEffect(() => {
    const fallback = () => setOffers({ status: "ready", offers: snapshotOffers(product.id, Date.now()), source: "registry", checkoutAvailable: false });
    if (account.status === "loading") return;
    if (account.status === "no-server") return fallback();
    let on = true;
    storeApi
      .publicOffers(product.slug)
      .then((d) => on && setOffers({ status: "ready", offers: d.offers, source: "live", checkoutAvailable: d.checkoutAvailable }))
      .catch(() => on && fallback());
    return () => {
      on = false;
    };
  }, [account.status, product.id, product.slug]);
  return offers;
}

const STATUS_LABEL = { available: "Available", "in-qualification": "In final qualification", planned: "Planned" } as const;
const MODE_LABEL = { included: "Included", optional: "Optional", future: "Future, separate licence" } as const;

export function ProductShowcase({ product }: { catalogue: Catalogue; product: Product }) {
  const sc = product.showcase!;
  const offers = useShowcaseOffers(product);
  const motion = useMotionAllowed();
  const { primary, others, upcoming } = offers.status === "ready" ? arrangeOffers(offers.offers, sc.licensing.offerIds) : { primary: null, others: [], upcoming: [] };

  return (
    <div className={`showcase${motion ? " showcase--motion" : ""}`} data-product={product.id}>
      <PageMeta title={sc.social.title.replace(/^HCG LifeOS: /, `${product.name}: `)} description={sc.social.description} />
      <div className="showcase__glow" aria-hidden="true" />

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
            <OfferCard offers={offers} primary={primary} upcoming={upcoming} />
          </div>
          <figure className="showcase-hero__art">
            {product.artwork.heroMode === "custom" && product.artwork.hero ? (
              // A hero image published from the Control Center replaces the catalogue's showcase art, in its own frame.
              <ArtFrame art={product.artwork.hero} surface="banner" sizes="(max-width: 900px) calc(100vw - 32px), 760px" priority className="showcase-hero__frame" />
            ) : (
              <ArtPicture image={sc.hero} sizes="(max-width: 900px) calc(100vw - 32px), 760px" eager />
            )}
            {sc.heroNote && <figcaption className="showcase-hero__note">{sc.heroNote}</figcaption>}
          </figure>
        </div>
      </section>

      {/* ------------------------------------------------------------- positioning */}
      {sc.pillars.length > 0 && (
        <Section id="why" eyebrow="Why LifeOS" title="More than a checklist, calendar or task manager.">
          <ul className="showcase-pillars">
            {sc.pillars.map((p) => (
              <li key={p.title} className="showcase-pillar">
                <h3>{p.title}</h3>
                <p>{p.text}</p>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {/* ---------------------------------------------------------------- features */}
      {sc.features.length > 0 && (
        <Section id="features" eyebrow="Features" title="Everything in one progression system." lede="Features are labelled with their status: the release build is in final qualification, so nothing here is described as released.">
          <ul className="showcase-features">
            {sc.features.map((f) => {
              const mascot = sc.mascot?.featureId === f.id ? sc.mascot.image : null;
              return (
                <li key={f.id} id={`feature-${f.id}`} className={`showcase-feature${mascot ? " showcase-feature--mascot" : ""}`} data-status={f.status}>
                  <div className="showcase-feature__body">
                    <span className={`showcase-tag showcase-tag--${f.status}`}>{STATUS_LABEL[f.status]}</span>
                    <h3>{f.title}</h3>
                    <p>{f.text}</p>
                  </div>
                  {mascot && <ArtPicture image={mascot} sizes="(max-width: 600px) 160px, 200px" className="showcase-feature__mascot" />}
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
          {!sc.features.some((f) => f.media) && (
            <p className="showcase-footnote">
              <IconInfo /> Screenshots of the public release build will be added once it is qualified. Nothing on this page is a mock-up of the app.
            </p>
          )}
        </Section>
      )}

      {/* -------------------------------------------------------------------- demo */}
      {sc.demo && (
        <Section id="demo" eyebrow="Illustration" title={sc.demo.title} lede={sc.demo.note}>
          <QuestDemo />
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
            <LicenceCard key={o.id} offer={o} featured={o === primary} />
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
    </div>
  );
}

function Section({ id, eyebrow, title, lede, children }: { id: string; eyebrow: string; title: string; lede?: string; children: ReactNode }) {
  return (
    <section id={id} className="showcase-section page-width" aria-labelledby={`${id}-title`}>
      <p className="showcase-eyebrow">{eyebrow}</p>
      <h2 id={`${id}-title`}>{title}</h2>
      {lede && <p className="showcase-section__lede">{lede}</p>}
      {children}
    </section>
  );
}

/** The hero's offer: a price, what it is, until when (Oslo time) and what follows. The button is disabled unless HCG Store says the offer can be bought. */
function OfferCard({ offers, primary, upcoming }: { offers: Offers; primary: ShowcaseOffer | null; upcoming: ShowcaseOffer[] }) {
  if (offers.status === "loading") return <div className="showcase-offer showcase-offer--loading" role="status">Loading prices from HCG Store…</div>;
  if (!primary) return null;
  const until = primary.availableUntil ? Date.parse(primary.availableUntil) : null;
  const next = upcoming[0];
  return (
    <div className="showcase-offer" aria-labelledby="offer-title">
      <p className="showcase-offer__eyebrow">{until ? "Introductory offer" : "Perpetual licence"}</p>
      <h2 id="offer-title" className="showcase-offer__title">{primary.title}</h2>
      <p className="showcase-offer__price">
        <span className="showcase-offer__amount">{formatAmount(primary)}</span>
        <span className="showcase-offer__kind">{primary.kind === "one-time" ? "one-time licence" : `per ${primary.interval}`}</span>
      </p>
      {until && <p className="showcase-offer__until">Introductory price through {osloDate(until - 1)}.</p>}
      {next && next.availableFrom && (
        <p className="showcase-offer__next">
          Planned regular price from {osloDate(Date.parse(next.availableFrom))}: <strong>{formatAmount(next)}</strong>
        </p>
      )}
      {primary.purchasable ? (
        <span className="showcase-muted">Buying is available on the licence below.</span>
      ) : (
        <>
          <button type="button" className="button button--primary showcase-offer__buy" disabled aria-describedby="offer-gate">
            <IconLock /> Purchasing opens after approval
          </button>
          <p id="offer-gate" className="showcase-offer__gate">
            Nothing can be bought or downloaded yet. Purchasing opens once HCG approves commercial activation and checkout qualification is complete.
          </p>
        </>
      )}
      <a className="showcase-offer__compare" href="#licensing">Compare licences <IconArrowRight /></a>
    </div>
  );
}

function LicenceCard({ offer, featured }: { offer: ShowcaseOffer; featured: boolean }) {
  const until = offer.availableUntil ? Date.parse(offer.availableUntil) : null;
  const from = offer.availableFrom ? Date.parse(offer.availableFrom) : null;
  return (
    <article className={`showcase-licence${featured ? " showcase-licence--featured" : ""}`} data-offer={offer.id}>
      <span className={`showcase-tag ${offer.window === "upcoming" ? "showcase-tag--planned" : "showcase-tag--gold"}`}>
        {offer.window === "upcoming" && from ? `Planned from ${osloDate(from)}` : until ? `Through ${osloDate(until - 1)}` : "Announced"}
      </span>
      <h3>{offer.title}</h3>
      <p className="showcase-licence__price">
        {formatAmount(offer)} <span>{offer.kind === "one-time" ? "one-time" : `per ${offer.interval}`}</span>
      </p>
      <p>{offer.window === "upcoming" ? "Planned regular price for a perpetual standalone licence." : "Perpetual standalone licence."}</p>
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
