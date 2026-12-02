import { Link, useParams } from "react-router-dom";
import { CatalogueGate } from "../app/catalogue-context";
import { IconExternal, IconShield } from "../components/Icons";
import { PageMeta } from "../components/PageMeta";
import type { Catalogue } from "../domain/catalogue";
import { listedProducts } from "../domain/model";
import type { PrivacyBlock, PrivacyDocument, PrivacyEntry } from "../domain/privacy";
import { privacyRegistry, productNotice, STATUS_LABEL, storeNotice } from "../privacy/registry";
import { NotFoundContent } from "./NotFoundPage";

/**
 * Privacy notices, public and without sign-in: /privacy (HCG Store's own) and /privacy/<product slug> (each app's).
 * A published notice is shown in full. A notice that is not published shows only its factual status, never draft
 * text. A third-party product links to its publisher's own policy.
 */
export function PrivacyPage() {
  const { slug } = useParams<{ slug?: string }>();
  return <CatalogueGate>{(catalogue) => (slug ? <ProductPrivacy catalogue={catalogue} slug={slug} /> : <StorePrivacy catalogue={catalogue} />)}</CatalogueGate>;
}

const longDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

function StorePrivacy({ catalogue }: { catalogue: Catalogue }) {
  const n = storeNotice();
  const products = listedProducts(catalogue);
  return (
    <>
      <PageMeta
        title="Privacy Policy"
        description="How HCG Store handles personal data, and where to find each app's own privacy notice."
        noindex={n.status !== "published"}
      />
      <div className="page-width page-pad privacy" data-testid="privacy-page" data-notice="store" data-status={n.status}>
        <header className="page-head">
          <p className="eyebrow eyebrow--accent">Privacy</p>
          <h1>HCG Store Privacy Policy</h1>
          {n.document ? <p className="page-head__lead">{n.document.summary}</p> : null}
        </header>
        {n.document ? <NoticeBody doc={n.document} /> : <NotPublished entry={n} />}
        <section className="panel privacy-apps" aria-labelledby="privacy-apps-title">
          <h2 id="privacy-apps-title">Privacy notices for apps</h2>
          <p>
            This notice covers HCG Store itself. What an app does with your data once you use it is described in that app&apos;s
            own notice.
          </p>
          <ul className="privacy-apps__list" data-testid="privacy-app-list">
            {products.map((p) => {
              const e = productNotice(p.slug);
              return (
                <li key={p.id}>
                  <Link className="text-link" to={`/privacy/${p.slug}`}>{p.name}</Link>{" "}
                  <span className="muted">· {e ? STATUS_LABEL[e.status] : STATUS_LABEL["in-preparation"]}</span>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </>
  );
}

function ProductPrivacy({ catalogue, slug }: { catalogue: Catalogue; slug: string }) {
  const product = listedProducts(catalogue).find((p) => p.slug === slug);
  const n = product ? productNotice(slug) : null;
  if (!product || !n) return <NotFoundContent />;
  const store = storeNotice();
  const title = `${product.name} Privacy Policy`;
  return (
    <>
      <PageMeta
        title={title}
        description={`How ${product.name} handles personal data.`}
        noindex={n.status !== "published"}
      />
      <div className="page-width page-pad privacy" data-testid="privacy-page" data-notice={n.id} data-status={n.status}>
        <nav aria-label="Breadcrumb" className="breadcrumb">
          <ol>
            <li><Link to="/privacy">Privacy</Link></li>
            <li aria-current="page">{product.name}</li>
          </ol>
        </nav>
        <header className="page-head">
          <p className="eyebrow eyebrow--accent">Privacy</p>
          <h1>{title}</h1>
          {n.document ? <p className="page-head__lead">{n.document.summary}</p> : null}
        </header>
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
          <NoticeBody doc={n.document} />
        ) : (
          <NotPublished entry={n} />
        )}
        <p className="privacy-store-note" data-testid="privacy-store-note">
          <IconShield className="inline-icon" /> Browsing HCG Store, signing in and downloading {product.name} through the Store are covered by{" "}
          <Link className="text-link" to="/privacy">HCG Store&apos;s Privacy Policy</Link>
          {store.status !== "published" ? " (not published yet)" : ""}.
        </p>
      </div>
    </>
  );
}

function NotPublished({ entry }: { entry: PrivacyEntry }) {
  const contact = privacyRegistry.publicContact;
  return (
    <section className="panel panel--note privacy-pending" data-testid="privacy-not-published" aria-labelledby={`pending-${entry.id}`}>
      <h2 id={`pending-${entry.id}`}>Not published yet</h2>
      <p>{entry.statusNote}</p>
      {contact && (
        <p>
          Questions about personal data meanwhile: <a className="text-link" href={`mailto:${contact.email}`}>{contact.email}</a> (the contact
          published in {contact.publishedIn}).
        </p>
      )}
    </section>
  );
}

function NoticeBody({ doc }: { doc: PrivacyDocument }) {
  return (
    <div className="doc-layout">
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
          <div><dt>Effective</dt><dd><time dateTime={doc.effectiveDate}>{longDate(doc.effectiveDate)}</time></dd></div>
          <div><dt>Last updated</dt><dd><time dateTime={doc.lastUpdated}>{longDate(doc.lastUpdated)}</time></dd></div>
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
                  <tr key={h.version}><td data-label="Version">{h.version}</td><td data-label="Date"><time dateTime={h.date}>{longDate(h.date)}</time></td><td data-label="Changes">{h.changes}</td></tr>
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
