import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { runtimeConfig } from "../config/runtime";
import { DEFAULT_DESCRIPTION, isPrivatePath, SITE_NAME } from "../domain/seo";

interface Props {
  title: string;
  description?: string;
  /** Force noindex (e.g. not-found pages) even in an indexable production build. */
  noindex?: boolean;
  /** The title is complete (a catalogue SEO title): no " · HCG Store" suffix. */
  fullTitle?: boolean;
  /** Canonical path when it is not the current path (e.g. a category page, "/apps?category=productivity"). */
  canonicalPath?: string;
}

/**
 * Sets the document title, description, robots and canonical tags. A canonical URL is emitted
 * ONLY for an explicit production build that allows indexing and has a configured public origin.
 */
export function PageMeta({ title, description, noindex: noindexProp, fullTitle, canonicalPath }: Props) {
  const { pathname } = useLocation();
  // Accounts, purchases and administration are never search results, whatever the page says.
  const noindex = noindexProp || isPrivatePath(pathname);
  useEffect(() => {
    document.title = fullTitle || title === SITE_NAME ? title : `${title} · ${SITE_NAME}`;
    setMeta("description", description ?? DEFAULT_DESCRIPTION);

    const { indexingAllowed, publicOrigin } = runtimeConfig.deployment;
    if (!indexingAllowed || noindex) setMeta("robots", "noindex, nofollow");
    else removeMeta("robots");

    let link = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (indexingAllowed && publicOrigin && !noindex) {
      if (!link) {
        link = document.createElement("link");
        link.rel = "canonical";
        document.head.appendChild(link);
      }
      link.href = `${publicOrigin}${import.meta.env.BASE_URL.replace(/\/$/, "")}${canonicalPath ?? pathname}`;
    } else {
      link?.remove();
    }
  }, [title, description, noindex, fullTitle, pathname, canonicalPath]);
  return null;
}

function setMeta(name: string, content: string) {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
  if (!el) {
    el = document.createElement("meta");
    el.name = name;
    document.head.appendChild(el);
  }
  el.content = content;
}

function removeMeta(name: string) {
  document.head.querySelector(`meta[name="${name}"]`)?.remove();
}
