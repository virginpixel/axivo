"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useConfirm } from "./confirm";

/**
 * Asks before a page with unsaved work is left: through a link on it, or by
 * closing or reloading the tab (there the browser asks, in its own words).
 */
export function useLeaveGuard(changed: () => boolean) {
  const router = useRouter();
  const confirm = useConfirm();

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (changed()) event.preventDefault();
    };
    const onClick = (event: MouseEvent) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element | null)?.closest?.("a[href]");
      if (!(anchor instanceof HTMLAnchorElement) || anchor.target === "_blank" || anchor.hasAttribute("download")) return;
      const url = new URL(anchor.href, location.href);
      if (url.origin !== location.origin || url.pathname === location.pathname || !changed()) return;
      event.preventDefault();
      event.stopPropagation();
      void confirm({
        title: "Leave without saving?",
        message: "What you entered on this page will be lost.",
        confirmLabel: "Leave",
        cancelLabel: "Keep editing",
      }).then((leave) => {
        if (leave) router.push(`${url.pathname}${url.search}${url.hash}`);
      });
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    // Before React and the router see the click.
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [changed, confirm, router]);
}
