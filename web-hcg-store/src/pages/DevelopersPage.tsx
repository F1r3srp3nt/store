import { Link } from "react-router-dom";
import { PageMeta } from "../components/PageMeta";
import {
  ANNOUNCEMENT,
  MARKETPLACE_NAME,
  PLANNED_WORKFLOW,
  PLATFORMS_UNDER_INVESTIGATION,
  PRINCIPLES,
  PROGRAMME_NAME,
  PROPOSED_COMMISSION,
  SHOW_PROPOSED_COMMISSION,
} from "../domain/marketplace";

/**
 * /developers: the future home of HCG App Marketplace's developer programme. Today it states accurately that
 * applications are not open. It has no form, no input, no sign-in requirement and collects nothing.
 */
export function DevelopersPage() {
  return (
    <>
      <PageMeta
        title={`${MARKETPLACE_NAME} for developers`}
        description={`${MARKETPLACE_NAME} is in development. Applications for the ${PROGRAMME_NAME} will open after qualification; HCG Store remains the official destination for HCG software.`}
      />
      <div className="page-width page-pad developers">
        <header className="page-head">
          <p className="eyebrow eyebrow--accent">{MARKETPLACE_NAME} · For developers</p>
          <h1>{PROGRAMME_NAME}</h1>
          <p className="page-head__lead">
            {MARKETPLACE_NAME} is in development. Applications for its {PROGRAMME_NAME} will open after qualification. Until then, HCG Store remains the
            official destination for HCG software.
          </p>
        </header>

        <section className="panel panel--note developers__status" aria-labelledby="dev-status">
          <h2 id="dev-status">{ANNOUNCEMENT.status}</h2>
          <p>
            Applications are not open yet, and this page collects no information: there is nothing to sign up for. When applications open, this page
            will say so and explain first how HCG handles applicants&rsquo; information.
          </p>
        </section>

        <div className="developers__grid">
          <section aria-labelledby="dev-about">
            <h2 id="dev-about">The idea</h2>
            {ANNOUNCEMENT.paragraphs.map((p) => (
              <p key={p}>{p}</p>
            ))}
            <dl className="developers__compare">
              <div>
                <dt>HCG Store</dt>
                <dd>The official destination for HCG software today: product information, release updates and authorized distribution.</dd>
              </div>
              <div>
                <dt>{MARKETPLACE_NAME}</dt>
                <dd>The upcoming platform for applications from independent developers and software companies. Not open yet.</dd>
              </div>
            </dl>
          </section>

          <section aria-labelledby="dev-process">
            <h2 id="dev-process">How it is intended to work</h2>
            <p className="muted">The planned process. None of these steps is open yet.</p>
            <ol className="steps">
              {PLANNED_WORKFLOW.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          </section>
        </div>

        <section className="section developers__principles" aria-labelledby="dev-principles">
          <h2 id="dev-principles">Principles</h2>
          <ul className="developers__cards">
            {PRINCIPLES.map((p) => (
              <li key={p.title} className="panel">
                <h3>{p.title}</h3>
                <p>{p.text}</p>
              </li>
            ))}
          </ul>
        </section>

        <div className="developers__grid">
          <section aria-labelledby="dev-platforms">
            <h2 id="dev-platforms">Platforms</h2>
            <p>
              The marketplace is intended to distribute software on compatible platforms where that is legally permitted. HCG is investigating:{" "}
              {PLATFORMS_UNDER_INVESTIGATION.join(", ")}. No platform is promised before it has been qualified.
            </p>
            <p>
              iOS and iPadOS distribution needs separate technical qualification and regulatory authorisation. {MARKETPLACE_NAME} is not an
              authorised alternative iOS marketplace.
            </p>
          </section>

          <section aria-labelledby="dev-terms">
            <h2 id="dev-terms">Commercial terms</h2>
            {SHOW_PROPOSED_COMMISSION ? (
              <>
                <h3>{PROPOSED_COMMISSION.heading}</h3>
                <p>{PROPOSED_COMMISSION.text}</p>
                <p className="muted">{PROPOSED_COMMISSION.caveat}</p>
              </>
            ) : (
              <p>The programme&rsquo;s terms are being prepared and will be published, after legal and commercial review, before applications open.</p>
            )}
          </section>
        </div>

        <p className="developers__back">
          <Link to="/apps" className="text-link">
            Browse HCG software in HCG Store
          </Link>
        </p>
      </div>
    </>
  );
}
