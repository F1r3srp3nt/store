/**
 * /legal/:id/:lang/:version?  — one legal document, by exact version (STORE-LEGAL-001, server/src/legal.ts).
 * Texts come from the HCG Store server, which serves drafts only in test mode and only approved texts in live mode.
 * Drafts carry a visible banner and are never indexed.
 */
import { useEffect, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { guestApi } from "../account/guest-api";
import { PageMeta } from "../components/PageMeta";

type LegalDoc = Awaited<ReturnType<typeof guestApi.legalDocument>>;

/** Minimal, safe rendering of the drafts' Markdown: headings, lists, paragraphs, bold. No HTML is interpreted. */
function render(md: string): ReactNode[] {
  const body = md.replace(/\r\n/g, "\n").replace(/^---\n[\s\S]*?\n---\n/, "");
  const out: ReactNode[] = [];
  const inline = (t: string, k: string) => t.split(/(\*\*[^*]+\*\*)/g).map((part, i) => (/^\*\*[^*]+\*\*$/.test(part) ? <strong key={`${k}-${i}`}>{part.slice(2, -2)}</strong> : part));
  body.split(/\n{2,}/).forEach((block, i) => {
    const b = block.trim();
    if (!b) return;
    const h = /^(#{1,4})\s+(.*)$/.exec(b);
    if (h && !b.includes("\n")) {
      const level = Math.min(h[1]!.length + 1, 4);
      const Tag = `h${level}` as "h2" | "h3" | "h4";
      out.push(<Tag key={i}>{inline(h[2]!, `h${i}`)}</Tag>);
      return;
    }
    const lines = b.split("\n");
    if (lines.every((l) => /^\s*(?:[-*]|\d+[.)])\s+/.test(l) || /^\s{2,}\S/.test(l))) {
      out.push(<ul key={i}>{lines.filter((l) => /^\s*(?:[-*]|\d+[.)])\s+/.test(l)).map((l, j) => <li key={j}>{inline(l.replace(/^\s*(?:[-*]|\d+[.)])\s+/, ""), `l${i}-${j}`)}</li>)}</ul>);
      return;
    }
    if (lines.every((l) => l.startsWith("|"))) {
      out.push(<pre key={i} className="legal-doc__table">{b}</pre>);
      return;
    }
    out.push(<p key={i}>{lines.map((l, j) => <span key={j}>{inline(l.replace(/^#{1,4}\s+/, ""), `p${i}-${j}`)}{j < lines.length - 1 ? <br /> : null}</span>)}</p>);
  });
  return out;
}

export function LegalDocumentPage() {
  const { id = "", lang = "en", version } = useParams();
  const [doc, setDoc] = useState<LegalDoc | null>(null);
  const [state, setState] = useState<"loading" | "missing" | "ok">("loading");
  useEffect(() => {
    setState("loading");
    guestApi.legalDocument(id, lang, version).then(
      (d) => { setDoc(d); setState("ok"); },
      () => setState("missing"),
    );
  }, [id, lang, version]);
  const nb = lang === "nb";
  return (
    <>
      <PageMeta title={doc?.title ?? (nb ? "Juridisk dokument" : "Legal document")} noindex />
      <div className="page-width page-pad legal-doc">
        {state === "loading" && <p role="status">{nb ? "Laster …" : "Loading…"}</p>}
        {state === "missing" && (
          <div className="panel" role="status">
            <p>{nb ? "Denne dokumentversjonen er ikke tilgjengelig." : "This document version is not available."}</p>
            <p><Link to="/terms">{nb ? "Vilkår" : "Terms"}</Link></p>
          </div>
        )}
        {state === "ok" && doc && (
          <article>
            {doc.status === "draft" && (
              <p className="legal-doc__draft" role="note">
                {nb ? "UTKAST – gjelder ikke. Vises bare i testmodus, til gjennomgang." : "DRAFT — not in force. Shown in test mode only, for review."}
              </p>
            )}
            <header className="page-head">
              <p className="eyebrow">{nb ? "Versjon" : "Version"} {doc.version} · {doc.status}{doc.effectiveDate ? ` · ${nb ? "gjelder fra" : "effective"} ${doc.effectiveDate}` : ""}</p>
              <h1>{doc.title}</h1>
              <p className="purchase__fine">SHA-256 <code>{doc.sha256}</code></p>
            </header>
            <div className="legal-doc__body">{render(doc.content)}</div>
          </article>
        )}
      </div>
    </>
  );
}
