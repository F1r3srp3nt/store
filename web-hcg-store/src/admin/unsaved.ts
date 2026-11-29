import { useEffect } from "react";

/**
 * Warns before leaving an editor with unsaved changes: closing or reloading the tab (beforeunload), following any
 * link on the page, and switching Control Center tabs (which call confirmLeave()).
 */
let guard: (() => boolean) | null = null;

export function confirmLeave(): boolean {
  return !guard || guard();
}

export function useUnsavedGuard(dirty: boolean, message = "You have unsaved changes to this product page. Leave without saving?") {
  useEffect(() => {
    if (!dirty) return;
    const ask = () => window.confirm(message);
    guard = ask;
    const beforeUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = message; return message; };
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      if (!ask()) { e.preventDefault(); e.stopPropagation(); }
    };
    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      if (guard === ask) guard = null;
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [dirty, message]);
}
