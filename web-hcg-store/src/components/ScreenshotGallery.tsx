import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { Media } from "../domain/schema";
import { PLATFORMS } from "../domain/taxonomy";
import { Lightbox } from "./Lightbox";
import { MediaImage } from "./MediaImage";

/**
 * Genuine screenshots, grouped by the platform each capture ran on. With captures from more than one platform the
 * visitor picks one (or the page is opened at `?platform=<id>`); screenshots not tied to a platform (shared, or a
 * headless render) appear in every platform's view. Each image keeps its own aspect ratio and opens full size.
 * Illustrations are never mixed in here (the product page labels them separately).
 */
export function ScreenshotGallery({ screenshots, eagerLead }: { screenshots: Media[]; eagerLead: boolean }) {
  const [params] = useSearchParams();
  const platforms: string[] = [...new Set<string>(screenshots.flatMap((m) => (m.platform ? [m.platform] : [])))];
  const requested = params.get("platform");
  const [selected, setSelected] = useState<string | null>(requested && platforms.includes(requested) ? requested : null);
  const [viewer, setViewer] = useState<number | null>(null);
  if (screenshots.length === 0) return null;
  const active = selected && platforms.includes(selected) ? selected : platforms[0] ?? null;
  // A platform's view: its own screenshots and the shared ones, in the gallery's order.
  const shown = active ? screenshots.filter((m) => !m.platform || m.platform === active) : screenshots;
  const label = (g: string) => PLATFORMS[g as keyof typeof PLATFORMS]?.label ?? g;
  const [lead, ...rest] = shown;
  return (
    <>
      {platforms.length > 1 && (
        <div className="gallery-platforms" role="group" aria-label="Screenshots by platform">
          {platforms.map((g) => (
            <button key={g} type="button" className="gallery-platforms__button" aria-pressed={g === active} onClick={() => setSelected(g)}>
              {label(g)} <span className="gallery-platforms__count">{screenshots.filter((m) => !m.platform || m.platform === g).length}</span>
            </button>
          ))}
        </div>
      )}
      {lead && (
        <figure className="gallery-lead" key={lead.src}>
          <button type="button" className="gallery-open" onClick={() => setViewer(0)} aria-label={`View full size: ${lead.alt}`}>
            <div className="product-cover product-cover--shot">
              <div className="screen-frame">
                <MediaImage media={lead} sizes="(max-width: 1000px) 92vw, 760px" eager={eagerLead} />
              </div>
              <span className="art-label">Screenshot</span>
            </div>
          </button>
          <figcaption>
            {lead.caption}
            <ShotFacts media={lead} />
          </figcaption>
        </figure>
      )}
      {rest.length > 0 && (
        <ul className="gallery-strip">
          {rest.map((m, i) => (
            <li key={m.src}>
              <figure className="gallery-strip__item">
                <button type="button" className="gallery-open" onClick={() => setViewer(i + 1)} aria-label={`View full size: ${m.alt}`}>
                  <div className="screen-frame">
                    <MediaImage media={m} sizes="(max-width: 700px) 92vw, 360px" />
                  </div>
                </button>
                <figcaption>
                  {m.caption}
                  <ShotFacts media={m} />
                </figcaption>
              </figure>
            </li>
          ))}
        </ul>
      )}
      {viewer !== null && <Lightbox items={shown} index={viewer} onIndex={setViewer} onClose={() => setViewer(null)} />}
    </>
  );
}

function ShotFacts({ media }: { media: Media }) {
  if (!media.platform && !media.appVersion) return null;
  return (
    <span className="shot-facts">
      {media.platform ? PLATFORMS[media.platform].label : null}
      {media.platform && media.appVersion ? " · " : null}
      {media.appVersion ? `version ${media.appVersion}` : null}
    </span>
  );
}
