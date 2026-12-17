import { useCallback, useEffect, useRef } from "react";
import type { Media } from "../domain/schema";
import { assetUrl } from "../lib/format";
import { IconClose } from "./Icons";

/** Full-size screenshot viewer: the image at its own aspect ratio, arrow keys and buttons to move, Escape to close. */
export function Lightbox({ items, index, onIndex, onClose }: { items: Media[]; index: number; onIndex: (i: number) => void; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const m = items[index]!;
  // Keyboard users return to the thumbnail they opened the viewer from (the dialog is unmounted, not just closed).
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => opener?.focus?.({ preventScroll: true });
  }, []);
  const go = useCallback((d: number) => onIndex((index + d + items.length) % items.length), [index, items.length, onIndex]);
  useEffect(() => {
    const dlg = ref.current;
    if (dlg && !dlg.open) dlg.showModal?.();
    const key = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") go(1);
      if (e.key === "ArrowLeft") go(-1);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [go]);
  return (
    <dialog ref={ref} className="launch-lightbox" aria-label="Screenshot viewer" onClose={onClose} onCancel={onClose} onClick={(e) => e.target === ref.current && onClose()}>
      <figure>
        <img src={assetUrl(m.src)} width={m.width} height={m.height} alt={m.alt} />
        <figcaption>
          <span>{index + 1} / {items.length}</span> {m.caption}
        </figcaption>
      </figure>
      <div className="launch-lightbox__controls">
        <button type="button" className="button button--ghost" onClick={() => go(-1)} aria-label="Previous screenshot">←</button>
        <button type="button" className="button button--ghost" onClick={() => go(1)} aria-label="Next screenshot">→</button>
        <button type="button" className="button button--ghost" onClick={onClose} aria-label="Close viewer"><IconClose /></button>
      </div>
    </dialog>
  );
}

