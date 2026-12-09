import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, Navigate, NavLink, useLocation, useParams } from "react-router-dom";
import { useAccount } from "../account/account-context";
import { signInUrl } from "../account/api";
import { CatalogueGate } from "../app/catalogue-context";
import { IconExternal, IconShield } from "../components/Icons";
import { PageMeta } from "../components/PageMeta";
import type { Catalogue } from "../domain/catalogue";
import { listedProducts } from "../domain/model";
import type { PrivacyBlock, PrivacyDocument, PrivacyEntry } from "../domain/privacy";
import { DECLARATION_TOPICS, type CatalogueDeclaration, type Topic } from "../domain/privacy-declaration";
import { assetUrl } from "../lib/format";
import { STORAGE_ITEMS } from "../privacy/cookies";
import { approvedDeclarations, declarationsFor, showPreparedDeclarations } from "../privacy/declarations";
import { longDate, TEXT, useLang, withLang, type Lang } from "../privacy/i18n";
import { privacyRegistry, productNotice, productPrivacyPath, STATUS_LABEL, storeNotice } from "../privacy/registry";
import { NotFoundContent } from "./NotFoundPage";

/**
 * The Privacy Centre, public and without sign-in:
 *   /privacy                      overview and HCG Store's own notice
 *   /privacy/products             every product's notice and declaration status
 *   /privacy/products/<slug>      one product: its notice and its privacy declaration
 *   /privacy/cookies              what the Store keeps in the browser
 *   /privacy/rights               privacy rights and (when switched on) requests
 *   /privacy/changelog            published notices and approved declarations
 *   /terms                        status of the terms of use
 * /privacy/<slug> is the stable notice address published by the API (docs/PRIVACY.md); it redirects to
 * /privacy/products/<slug>. A notice that is not published shows only its status, never draft text, and nothing
 * is shown as approved unless a person approved it in HCG Store.
 */
export function PrivacyPage() {
  return <CatalogueGate>{(catalogue) => <StorePrivacy catalogue={catalogue} />}</CatalogueGate>;
}

/** Legacy /privacy/<slug>: keeps the published address working. */
export function LegacyProductPrivacyRedirect() {
  const { slug = "" } = useParams<{ slug: string }>();
  const { search, hash } = useLocation();
  return <Navigate replace to={`${productPrivacyPath(slug)}${search}${hash}`} />;
}

export function ProductPrivacyPage() {
  const { slug = "" } = useParams<{ slug: string }>();
  return <CatalogueGate>{(catalogue) => <ProductPrivacy catalogue={catalogue} slug={slug} />}</CatalogueGate>;
}

export function PrivacyProductsPage() {
  return <CatalogueGate>{(catalogue) => <ProductsList catalogue={catalogue} />}</CatalogueGate>;
}

export function PrivacyChangelogPage() {
  return <CatalogueGate>{(catalogue) => <Changelog catalogue={catalogue} />}</CatalogueGate>;
}

export function PrivacyRightsPage() {
  return <CatalogueGate>{(catalogue) => <Rights catalogue={catalogue} />}</CatalogueGate>;
}

/* ------------------------------------------------------------------ shell */

function Centre({ lang, title, lead, testId, children, crumbs, noindex = false, notice }: { lang: Lang; title: string; lead?: string; testId: string; children: ReactNode; crumbs?: ReactNode; noindex?: boolean; notice?: PrivacyEntry }) {
  const t = TEXT[lang];
  return (
    <>
      <PageMeta title={title} description={lead} noindex={noindex} />
      <div className="page-width page-pad privacy privacy-centre" lang={lang} data-testid={testId} data-lang={lang} data-notice={notice?.id} data-status={notice?.status}>
        <div className="privacy-centre__bar">
          <p className="privacy-centre__brand">
            <img src={assetUrl("brand/hcg-mark-240.webp")} width={240} height={109} alt="Hakmi Capital Group" className="privacy-centre__mark" decoding="async" />
            <span>{t.centre}</span>
          </p>
          <LangSwitch lang={lang} />
        </div>
        <CentreNav lang={lang} />
        {crumbs}
        {children}
      </div>
    </>
  );
}

function LangSwitch({ lang }: { lang: Lang }) {
  const { pathname, hash } = useLocation();
  return (
    <p className="privacy-lang" data-testid="privacy-lang">
      <span className="visually-hidden">{TEXT[lang].languageLabel}: </span>
      <Link to={`${pathname}${hash}`} aria-current={lang === "en" ? "true" : undefined} lang="en" hrefLang="en">English</Link>
      {" · "}
      <Link to={`${pathname}?lang=nb${hash}`} aria-current={lang === "nb" ? "true" : undefined} lang="nb" hrefLang="nb">Norsk</Link>
    </p>
  );
}

function CentreNav({ lang }: { lang: Lang }) {
  const n = TEXT[lang].nav;
  const items: [string, string, boolean][] = [
    ["/privacy", n.overview, true],
    ["/privacy/products", n.products, false],
    ["/privacy/cookies", n.cookies, true],
    ["/privacy/rights", n.rights, true],
    ["/privacy/changelog", n.changelog, true],
    ["/terms", n.terms, true],
  ];
  return (
    <nav className="privacy-centre__nav" aria-label={TEXT[lang].centre} data-testid="privacy-centre-nav">
      <ul>
        {items.map(([to, label, end]) => (
          <li key={to}><NavLink to={withLang(to, lang)} end={end}>{label}</NavLink></li>
        ))}
      </ul>
    </nav>
  );
}

const EnglishOnly = ({ lang }: { lang: Lang }) => (lang === "nb" ? <p className="muted privacy-english-only" data-testid="privacy-english-only">{TEXT.nb.englishOnly}</p> : null);

/* ------------------------------------------------------------------ overview + Store notice */

function StorePrivacy({ catalogue }: { catalogue: Catalogue }) {
  const lang = useLang();
  const t = TEXT[lang];
  const n = storeNotice();
  const products = listedProducts(catalogue);
  const cards: [string, [string, string]][] = [
    ["/privacy/products", t.hubCards.products],
    ["/privacy/cookies", t.hubCards.cookies],
    ["/privacy/rights", t.hubCards.rights],
    ["/privacy/changelog", t.hubCards.changelog],
    ["/terms", t.hubCards.terms],
  ];
  return (
    <Centre lang={lang} title={t.storePolicyTitle} lead={t.centreLead} testId="privacy-page" noindex={n.status !== "published"} notice={n}>
      <div data-testid="privacy-store">
        <header className="page-head">
          <p className="eyebrow eyebrow--accent">{t.centre}</p>
          <h1>{t.storePolicyTitle}</h1>
          <p className="page-head__lead">{n.document ? n.document.summary : t.centreLead}</p>
        </header>
        <ul className="privacy-cards" data-testid="privacy-hub">
          {cards.map(([to, [title, body]]) => (
            <li key={to} className="panel privacy-card">
              <h2><Link className="text-link" to={withLang(to, lang)}>{title}</Link></h2>
              <p>{body}</p>
            </li>
          ))}
        </ul>
        <p className="muted privacy-foundation">{t.foundation}</p>
        <EnglishOnly lang={lang} />
        {n.document ? <NoticeBody doc={n.document} lang={lang} /> : <NotPublished entry={n} lang={lang} />}
      </div>
      <section className="panel privacy-apps" aria-labelledby="privacy-apps-title">
        <h2 id="privacy-apps-title">{t.productsTitle}</h2>
        <p>{t.productsLead}</p>
        <ul className="privacy-apps__list" data-testid="privacy-app-list">
          {products.map((p) => {
            const e = productNotice(p.slug);
            return (
              <li key={p.id}>
                <Link className="text-link" to={withLang(productPrivacyPath(p.slug), lang)}>{p.name}</Link>{" "}
                <span className="muted">· {e ? STATUS_LABEL[e.status] : STATUS_LABEL["in-preparation"]}</span>
              </li>
            );
          })}
        </ul>
      </section>
    </Centre>
  );
}

/* ------------------------------------------------------------------ products */

function declarationLabel(productId: string, lang: Lang): string {
  const t = TEXT[lang];
  const d = declarationsFor(productId);
  if (d.approved.length) return t.declarationStatus.approved;
  if (d.pending.length) return t.declarationStatus[d.pending[0]!.review.status];
  return t.noDeclaration;
}

function ProductsList({ catalogue }: { catalogue: Catalogue }) {
  const lang = useLang();
  const t = TEXT[lang];
  const products = listedProducts(catalogue);
  return (
    <Centre lang={lang} title={t.productsTitle} lead={t.productsLead} testId="privacy-products" noindex>
      <header className="page-head">
        <p className="eyebrow eyebrow--accent">{t.centre}</p>
        <h1>{t.productsTitle}</h1>
        <p className="page-head__lead">{t.productsLead}</p>
      </header>
      <div className="privacy-table-wrap">
        <table className="privacy-table privacy-table--stack" data-testid="privacy-products-table">
          <thead><tr><th scope="col">{t.colProduct}</th><th scope="col">{t.colNotice}</th><th scope="col">{t.colDeclaration}</th></tr></thead>
          <tbody>
            {products.map((p) => {
              const e = productNotice(p.slug);
              return (
                <tr key={p.id} data-product={p.slug}>
                  <td data-label={t.colProduct}><Link className="text-link" to={withLang(productPrivacyPath(p.slug), lang)}>{p.name}</Link></td>
                  <td data-label={t.colNotice}>{e ? STATUS_LABEL[e.status] : STATUS_LABEL["in-preparation"]}</td>
                  <td data-label={t.colDeclaration} data-testid="privacy-declaration-status">{declarationLabel(p.id, lang)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Centre>
  );
}

function ProductPrivacy({ catalogue, slug }: { catalogue: Catalogue; slug: string }) {
  const lang = useLang();
  const t = TEXT[lang];
  const product = listedProducts(catalogue).find((p) => p.slug === slug);
  const n = product ? productNotice(slug) : null;
  if (!product || !n) return <NotFoundContent />;
  const store = storeNotice();
  const title = lang === "nb" ? `Personvern for ${product.name}` : `${product.name} Privacy Policy`;
  const decl = declarationsFor(product.id);
  return (
    <Centre
      lang={lang}
      title={title}
      lead={lang === "nb" ? `Hvordan ${product.name} håndterer personopplysninger.` : `How ${product.name} handles personal data.`}
      testId="privacy-page"
      notice={n}
      noindex={n.status !== "published" && decl.approved.length === 0}
      crumbs={
        <nav aria-label="Breadcrumb" className="breadcrumb">
          <ol>
            <li><Link to={withLang("/privacy", lang)}>{t.centre}</Link></li>
            <li><Link to={withLang("/privacy/products", lang)}>{t.nav.products}</Link></li>
            <li aria-current="page">{product.name}</li>
          </ol>
        </nav>
      }
    >
      <div>
        <header className="page-head">
          <p className="eyebrow eyebrow--accent">{t.centre}</p>
          <h1>{title}</h1>
          {n.document ? <p className="page-head__lead">{n.document.summary}</p> : null}
        </header>
        <EnglishOnly lang={lang} />
        {n.status === "publisher-policy" && n.publisher.kind === "third-party" ? (
          <section className="panel" data-testid="publisher-policy">
            <h2>Published by {n.publisher.name}</h2>
            <p>
              {product.name} is published by {n.publisher.name}, not by Hakmi Capital Group. How {product.name} processes your personal
              data is described in its publisher&apos;s privacy policy:
            </p>
            {n.publisher.policyUrl && (
              <p>
                <a className="text-link" href={n.publisher.policyUrl} rel="noopener noreferrer" data-testid="publisher-policy-link">
                  {n.publisher.name} privacy policy <IconExternal />
                </a>
              </p>
            )}
          </section>
        ) : n.document ? (
          <NoticeBody doc={n.document} lang={lang} />
        ) : (
          <NotPublished entry={n} lang={lang} />
        )}
        <DeclarationSection productName={product.name} decl={decl} lang={lang} />
        <p className="privacy-store-note" data-testid="privacy-store-note">
          <IconShield className="inline-icon" /> {t.storeNote(product.name)}{" "}
          <Link className="text-link" to={withLang("/privacy", lang)}>{t.storeNoteLink}</Link>
          {store.status !== "published" ? t.notPublishedSuffix : ""}.
        </p>
      </div>
    </Centre>
  );
}

function DeclarationSection({ productName, decl, lang }: { productName: string; decl: ReturnType<typeof declarationsFor>; lang: Lang }) {
  const t = TEXT[lang];
  const shown: CatalogueDeclaration[] = decl.approved.length ? decl.approved : showPreparedDeclarations() ? decl.pending.slice(0, 1) : [];
  return (
    <section className="privacy-declarations" aria-labelledby="declaration-title" data-testid="privacy-declaration">
      <h2 id="declaration-title">{t.declarationTitle}</h2>
      {shown.length === 0 ? (
        <p className="panel panel--note" data-testid="privacy-declaration-missing">
          {decl.pending.length ? t.preparedHidden : t.noDeclarationLong}
        </p>
      ) : (
        shown.map((d) => <Declaration key={`${d.content.declarationVersion}`} d={d} productName={productName} lang={lang} />)
      )}
    </section>
  );
}

function Declaration({ d, lang }: { d: CatalogueDeclaration; productName: string; lang: Lang }) {
  const t = TEXT[lang];
  const c = d.content;
  const approved = d.review.status === "approved" && d.review.approval;
  return (
    <article className="privacy-declaration" data-review={d.review.status} data-version={c.declarationVersion}>
      {approved ? (
        <p className="privacy-declaration__status privacy-declaration__status--approved" data-testid="privacy-declaration-approved">
          {t.declarationStatus.approved} · {t.approvedBy(longDate(d.review.approval!.approvedAt, lang), d.review.approval!.reviewerRole)}
        </p>
      ) : (
        <p className="panel panel--note privacy-declaration__status" role="note" data-testid="privacy-declaration-prepared">
          <strong>{t.declarationStatus[d.review.status]}.</strong> {t.preparedBanner}
        </p>
      )}
      <dl className="privacy-meta">
        <div><dt>{t.declaration}</dt><dd>{c.declarationVersion}</dd></div>
        <div>
          <dt>{t.appliesTo}</dt>
          <dd>{c.appliesTo.platforms.map((p) => `${p.platform} ${p.versions.from === p.versions.to ? p.versions.from : `${p.versions.from}–${p.versions.to ?? "…"}`}`).join(", ")}</dd>
        </div>
        <div><dt>{t.channels}</dt><dd>{c.appliesTo.channels.join(", ")}</dd></div>
        <div><dt>{t.verified}</dt><dd>{c.verification.lastVerified ? <time dateTime={c.verification.lastVerified}>{longDate(c.verification.lastVerified, lang)}</time> : t.classification.unverified}</dd></div>
      </dl>
      <p className="muted"><strong>{t.method}:</strong> {c.verification.method}</p>
      {c.verification.origin === "ai-assisted" && <p className="muted" data-testid="privacy-declaration-ai">{t.aiAssisted}</p>}
      <h3>{t.controllerTitle}</h3>
      <p>{c.controller.kind === "hcg" ? t.controller.hcg : c.controller.kind === "third-party" ? t.controller["third-party"](c.controller.name) : c.controller.note}</p>
      <ol className="privacy-topics" data-testid="privacy-topics">
        {DECLARATION_TOPICS.map(([key, en, nb]) => (
          <TopicRow key={key} id={key} question={lang === "nb" ? nb : en} topic={c.topics[key]} lang={lang} />
        ))}
      </ol>
      <h3>{t.inventoryTitle}</h3>
      <p className="muted">{t.inventoryLead}</p>
      <dl className="privacy-inventory">
        <div><dt>{t.permissions}</dt><dd>{c.inventory.permissions.join(", ") || t.none}</dd></div>
        <div><dt>{t.hosts}</dt><dd>{c.inventory.networkHosts.join(", ") || t.none}</dd></div>
        <div><dt>{t.dependencies}</dt><dd>{c.inventory.dependencies.join(", ") || t.none}</dd></div>
      </dl>
    </article>
  );
}

function TopicRow({ id, question, topic, lang }: { id: string; question: string; topic: Topic; lang: Lang }) {
  const t = TEXT[lang];
  return (
    <li className="privacy-topic" data-topic={id} data-classification={topic.classification}>
      <h4>
        {question} <span className={`privacy-answer privacy-answer--${topic.classification}`}>{t.classification[topic.classification]}</span>
      </h4>
      {topic.classification === "unverified" && <p className="privacy-topic__unverified">{t.unverifiedNote}</p>}
      {topic.summary && <p>{topic.summary}</p>}
      {topic.items.length > 0 && (
        <ul className="privacy-items">
          {topic.items.map((i) => (
            <li key={i.label}>
              <strong>{i.label}</strong>
              {i.classification && <> <span className={`privacy-answer privacy-answer--${i.classification}`}>{t.classification[i.classification]}</span></>}
              {" "}{i.detail}
            </li>
          ))}
        </ul>
      )}
      {(topic.evidence.length > 0 || topic.items.some((i) => i.evidence.length > 0)) && (
        <details className="privacy-evidence">
          <summary>{t.evidence}</summary>
          <ul>
            {[...topic.evidence, ...topic.items.flatMap((i) => i.evidence)].map((e, n) => (
              <li key={n}><code>{e.ref}</code>{e.note ? ` (${e.note})` : ""}</li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

/* ------------------------------------------------------------------ cookies */

export function PrivacyCookiesPage() {
  const lang = useLang();
  const t = TEXT[lang];
  return (
    <Centre lang={lang} title={t.cookiesTitle} lead={t.cookiesLead} testId="privacy-cookies">
      <header className="page-head">
        <p className="eyebrow eyebrow--accent">{t.centre}</p>
        <h1>{t.cookiesTitle}</h1>
        <p className="page-head__lead">{t.cookiesLead}</p>
      </header>
      <div className="privacy-table-wrap">
        <table className="privacy-table privacy-table--stack" data-testid="privacy-cookie-table">
          <thead><tr>{t.cookieCols.map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead>
          <tbody>
            {STORAGE_ITEMS.map((i) => (
              <tr key={i.name}>
                <td data-label={t.cookieCols[0]}><code>{i.name}</code></td>
                <td data-label={t.cookieCols[1]}>{i.type === "cookie" ? (lang === "nb" ? "Informasjonskapsel" : "Cookie") : "localStorage"}</td>
                <td data-label={t.cookieCols[2]}>{i.when[lang]}</td>
                <td data-label={t.cookieCols[3]}>{i.purpose[lang]}</td>
                <td data-label={t.cookieCols[4]}>{i.kept[lang]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Centre>
  );
}

/* ------------------------------------------------------------------ rights */

interface RequestsConfig { accepting: boolean }
interface MyRequest { id: string; type: string; status: string; receivedAt: number; dueAt: number; extendedDueAt: number | null }

const apiBase = () => (import.meta.env.BASE_URL ?? "/").replace(/\/$/, "");

async function privacyApi<T>(path: string, init?: RequestInit & { csrf?: string }): Promise<T> {
  const res = await fetch(`${apiBase()}${path}`, {
    credentials: "same-origin",
    ...init,
    headers: { accept: "application/json", ...(init?.body ? { "content-type": "application/json" } : {}), ...(init?.csrf ? { "x-hcg-csrf": init.csrf } : {}) },
  });
  const body = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!res.ok) throw new Error(body.error?.message ?? `HTTP ${res.status}`);
  return body;
}

function Rights({ catalogue }: { catalogue: Catalogue }) {
  const lang = useLang();
  const t = TEXT[lang];
  return (
    <Centre lang={lang} title={t.rightsTitle} lead={t.rightsLead} testId="privacy-rights">
      <header className="page-head">
        <p className="eyebrow eyebrow--accent">{t.centre}</p>
        <h1>{t.rightsTitle}</h1>
        <p className="page-head__lead">{t.rightsLead}</p>
      </header>
      <dl className="privacy-rights" data-testid="privacy-rights-list">
        {t.rights.map(([name, body]) => (
          <div key={name}><dt>{name}</dt><dd>{body}</dd></div>
        ))}
      </dl>
      <p>{t.deadline}</p>
      <p>{t.localData}</p>
      <RequestForm catalogue={catalogue} lang={lang} />
      <p className="muted"><Linked text={t.complaint} /></p>
    </Centre>
  );
}

function RequestForm({ catalogue, lang }: { catalogue: Catalogue; lang: Lang }) {
  const t = TEXT[lang];
  const { state: account } = useAccount();
  const location = useLocation();
  const [config, setConfig] = useState<RequestsConfig | null>(null);
  const [csrf, setCsrf] = useState<string | undefined>();
  const [mine, setMine] = useState<MyRequest[]>([]);
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const signedIn = account.status === "signed-in";

  useEffect(() => {
    if (account.status === "no-server" || account.status === "loading") return;
    let live = true;
    privacyApi<RequestsConfig>("/api/public/v1/privacy/requests/config").then((c) => live && setConfig(c), () => live && setConfig({ accepting: false }));
    return () => { live = false; };
  }, [account.status]);

  useEffect(() => {
    if (!signedIn || !config?.accepting) return;
    let live = true;
    privacyApi<{ csrfToken?: string }>("/api/v1/privacy/me").then((m) => live && setCsrf(m.csrfToken), () => undefined);
    privacyApi<{ requests: MyRequest[] }>("/api/v1/privacy/requests/mine").then((r) => live && setMine(r.requests), () => undefined);
    return () => { live = false; };
  }, [signedIn, config?.accepting, sent]);

  const submit = async (ev: FormEvent<HTMLFormElement>) => {
    ev.preventDefault();
    const form = ev.currentTarget;
    const f = new FormData(form);
    setBusy(true);
    setError(null);
    try {
      const productId = String(f.get("productId") ?? "");
      const r = await privacyApi<MyRequest>("/api/v1/privacy/requests", {
        method: "POST",
        csrf,
        body: JSON.stringify({ type: f.get("type"), details: f.get("details"), ...(productId ? { productId } : {}) }),
      });
      setSent(t.formSent(r.id, longDate(new Date(r.dueAt).toISOString(), lang)));
      form.reset();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel privacy-request" aria-labelledby="privacy-request-title" data-testid="privacy-request">
      <h2 id="privacy-request-title">{t.formTitle}</h2>
      {!config?.accepting ? (
        <p data-testid="privacy-request-closed">{t.formClosed}</p>
      ) : !signedIn ? (
        <p data-testid="privacy-request-sign-in">
          {t.formSignIn} <a className="text-link" href={signInUrl(location.pathname + location.search)}>{t.formSignInLink}</a>
        </p>
      ) : (
        <form onSubmit={submit} className="privacy-request__form" data-testid="privacy-request-form">
          <label>
            {t.formType}
            <select name="type" required defaultValue="access">
              {Object.entries(t.types).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label>
            {t.formProduct}
            <select name="productId" defaultValue="">
              <option value="">{t.formProductAny}</option>
              {listedProducts(catalogue).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label>
            {t.formDetails}
            <textarea name="details" required minLength={10} maxLength={4000} rows={5} />
          </label>
          <button type="submit" className="btn btn--primary" disabled={busy}>{t.formSubmit}</button>
          {sent && <p role="status" data-testid="privacy-request-sent">{sent}</p>}
          {error && <p role="alert">{t.formError} {error}</p>}
        </form>
      )}
      <p className="muted">{t.accountFree}</p>
      {mine.length > 0 && (
        <>
          <h3>{t.myRequests}</h3>
          <ul className="privacy-my-requests" data-testid="privacy-my-requests">
            {mine.map((r) => (
              <li key={r.id}>
                <code>{r.id}</code> · {t.types[r.type] ?? r.type} · {t.reqStatus[r.status] ?? r.status} · {t.due}{" "}
                {longDate(new Date(r.extendedDueAt ?? r.dueAt).toISOString(), lang)}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ changelog + terms */

function Changelog({ catalogue }: { catalogue: Catalogue }) {
  const lang = useLang();
  const t = TEXT[lang];
  const names = new Map(listedProducts(catalogue).map((p) => [p.id, p.name]));
  const entries: { date: string; what: string; version: string; changes: string; to: string }[] = [];
  for (const n of privacyRegistry.notices) {
    if (n.status !== "published" || !n.document) continue;
    const name = n.scope === "store" ? "HCG Store" : (listedProducts(catalogue).find((p) => p.slug === n.id)?.name ?? n.id);
    for (const h of n.document.history) entries.push({ date: h.date, what: `${name}: ${t.notice}`, version: h.version, changes: h.changes, to: n.scope === "store" ? "/privacy" : productPrivacyPath(n.id) });
  }
  for (const d of approvedDeclarations()) {
    const slug = listedProducts(catalogue).find((p) => p.id === d.content.productId)?.slug;
    if (!slug) continue;
    entries.push({ date: d.review.approval!.approvedAt.slice(0, 10), what: `${names.get(d.content.productId)}: ${t.declaration}`, version: d.content.declarationVersion, changes: t.approvedBy(longDate(d.review.approval!.approvedAt, lang), d.review.approval!.reviewerRole), to: productPrivacyPath(slug) });
  }
  entries.sort((a, b) => b.date.localeCompare(a.date));
  return (
    <Centre lang={lang} title={t.changelogTitle} lead={t.changelogLead} testId="privacy-changelog" noindex={entries.length === 0}>
      <header className="page-head">
        <p className="eyebrow eyebrow--accent">{t.centre}</p>
        <h1>{t.changelogTitle}</h1>
        <p className="page-head__lead">{t.changelogLead}</p>
      </header>
      {entries.length === 0 ? (
        <p className="panel panel--note" data-testid="privacy-changelog-empty">{t.changelogEmpty}</p>
      ) : (
        <ol className="privacy-changelog" data-testid="privacy-changelog-list">
          {entries.map((e, i) => (
            <li key={i}>
              <time dateTime={e.date}>{longDate(e.date, lang)}</time> · <Link className="text-link" to={withLang(e.to, lang)}>{e.what}</Link> {e.version}
              <p className="muted">{e.changes}</p>
            </li>
          ))}
        </ol>
      )}
    </Centre>
  );
}

export function TermsPage() {
  const lang = useLang();
  const t = TEXT[lang];
  return (
    <Centre lang={lang} title={t.termsTitle} lead={t.termsBody} testId="terms-page" noindex>
      <header className="page-head">
        <p className="eyebrow eyebrow--accent">{t.centre}</p>
        <h1>{t.termsTitle}</h1>
      </header>
      <p className="panel panel--note" data-testid="terms-not-published">{t.termsBody}</p>
    </Centre>
  );
}

/* ------------------------------------------------------------------ notice rendering */

function NotPublished({ entry, lang }: { entry: PrivacyEntry; lang: Lang }) {
  const contact = privacyRegistry.publicContact;
  const t = TEXT[lang];
  return (
    <section className="panel panel--note privacy-pending" data-testid="privacy-not-published" aria-labelledby={`pending-${entry.id}`}>
      <h2 id={`pending-${entry.id}`}>{t.notPublishedTitle}</h2>
      <p lang="en">{entry.statusNote}</p>
      {contact && (
        <p>
          {t.contactMeanwhile} <a className="text-link" href={`mailto:${contact.email}`}>{contact.email}</a> ({contact.publishedIn}).
        </p>
      )}
    </section>
  );
}

function NoticeBody({ doc, lang }: { doc: PrivacyDocument; lang: Lang }) {
  const date = (iso: string) => longDate(iso, lang);
  return (
    <div className="doc-layout" lang="en">
      <nav className="toc" aria-label="On this page">
        <p className="eyebrow">On this page</p>
        <ol>
          {doc.sections.map((s) => (
            <li key={s.id}><a href={`#${s.id}`}>{s.heading}</a></li>
          ))}
          <li><a href="#version-history">Version history</a></li>
        </ol>
      </nav>
      <div className="doc privacy-body">
        <dl className="privacy-meta" data-testid="privacy-meta">
          <div><dt>Version</dt><dd>{doc.version}</dd></div>
          <div><dt>Effective</dt><dd><time dateTime={doc.effectiveDate}>{date(doc.effectiveDate)}</time></dd></div>
          <div><dt>Last updated</dt><dd><time dateTime={doc.lastUpdated}>{date(doc.lastUpdated)}</time></dd></div>
        </dl>
        {doc.sections.map((s) => (
          <section key={s.id} id={s.id} aria-labelledby={`${s.id}-title`}>
            <h2 id={`${s.id}-title`}>{s.heading}</h2>
            {s.blocks.map((b, i) => <Block key={i} block={b} />)}
          </section>
        ))}
        <section id="version-history" aria-labelledby="version-history-title">
          <h2 id="version-history-title">Version history</h2>
          <div className="privacy-table-wrap">
            <table className="privacy-table" data-testid="privacy-history">
              <thead><tr><th scope="col">Version</th><th scope="col">Date</th><th scope="col">Changes</th></tr></thead>
              <tbody>
                {[...doc.history].reverse().map((h) => (
                  <tr key={h.version}><td data-label="Version">{h.version}</td><td data-label="Date"><time dateTime={h.date}>{date(h.date)}</time></td><td data-label="Changes">{h.changes}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}

/** Plain text with bare https:// URLs made into links (notices are plain text, never HTML). */
function Linked({ text }: { text: string }) {
  const parts = text.split(/(https:\/\/[^\s)]+[^\s).,;])/g);
  return <>{parts.map((p, i) => (p.startsWith("https://") ? <a key={i} className="text-link" href={p} rel="noopener noreferrer">{p}</a> : p))}</>;
}

function Block({ block: b }: { block: PrivacyBlock }) {
  if (b.type === "p") return <p><Linked text={b.text} /></p>;
  if (b.type === "list") return <ul className="feature-list">{b.items.map((t) => <li key={t}><Linked text={t} /></li>)}</ul>;
  return (
    <div className="privacy-table-wrap">
      <table className="privacy-table privacy-table--stack">
        {b.caption && <caption>{b.caption}</caption>}
        <thead><tr>{b.columns.map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead>
        <tbody>
          {b.rows.map((r, i) => (
            <tr key={i}>{r.map((c, j) => <td key={j} data-label={b.columns[j]}><Linked text={c} /></td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
