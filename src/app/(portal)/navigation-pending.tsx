"use client";

import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";

/**
 * A skeleton while the console moves to another page from the sidebar.
 *
 * Not a route loading.tsx on purpose: with one in place, every same-page
 * change of the search string (a filter, a sort, a page number) stalled until
 * the next click in this Next.js version. Here each sidebar link reports, via
 * useLinkStatus, that its navigation is under way, and the content area shows
 * the shape of a page until it lands. Links inside pages (a table row, a
 * record's name) are caught by one click listener instead, so no page has to
 * wire its own. Filters and sorting are untouched.
 */

type Report = (id: string, pending: boolean) => void;

const ReportContext = createContext<Report>(() => {});
const PendingContext = createContext(false);

export function NavigationPendingProvider({ children }: { children: React.ReactNode }) {
  const [pendingIds, setPendingIds] = useState<string[]>([]);
  const report = useCallback<Report>((id, pending) => {
    setPendingIds((ids) => (pending ? (ids.includes(id) ? ids : [...ids, id]) : ids.filter((x) => x !== id)));
  }, []);
  const linkPending = useInPageLinkPending();
  return (
    <ReportContext.Provider value={report}>
      <PendingContext.Provider value={pendingIds.length > 0 || linkPending}>{children}</PendingContext.Provider>
    </ReportContext.Provider>
  );
}

/**
 * True from a click on an in-app link to another page until that page is
 * showing. Only clicks Next.js took over count (it cancels the browser's own
 * navigation), so downloads, new tabs and plain anchors are left alone. A
 * move that never lands gives up after 15 seconds rather than hiding the page.
 */
function useInPageLinkPending(): boolean {
  const pathname = usePathname();
  const [target, setTarget] = useState<string | null>(null);

  useEffect(() => {
    setTarget(null);
  }, [pathname]);

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (!event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element | null)?.closest?.("a[href]");
      if (!(anchor instanceof HTMLAnchorElement) || anchor.target === "_blank" || anchor.hasAttribute("download")) return;
      // The sidebar's links report through useLinkStatus already.
      if (anchor.closest("nav[aria-label=Primary]")) return;
      const url = new URL(anchor.href, location.href);
      if (url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
      // Same page with another query is a filter or a sort: no skeleton.
      if (url.pathname === location.pathname) return;
      setTarget(url.pathname);
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  useEffect(() => {
    if (!target) return;
    const timer = setTimeout(() => setTarget(null), 15_000);
    return () => clearTimeout(timer);
  }, [target]);

  return target !== null;
}

/** Put inside a <Link>: tells the content area that this link's page is loading. */
export function LinkPendingReporter() {
  const { pending } = useLinkStatus();
  const report = useContext(ReportContext);
  const id = useId();
  useEffect(() => {
    report(id, pending);
    return () => report(id, false);
  }, [id, pending, report]);
  return null;
}

/** The content area: the page, or its skeleton while the next one loads. */
export function PendingArea({ children }: { children: React.ReactNode }) {
  const pending = useContext(PendingContext);
  // A quick move goes straight to the next page; the skeleton only comes in
  // once loading has taken long enough to notice, so it never flickers.
  const [show, setShow] = useState(false);
  // The content area is what scrolls, not the window, so a new page would
  // otherwise open as far down as the last one was. Filters keep their place.
  const pathname = usePathname();
  const area = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!location.hash) area.current?.closest("main")?.scrollTo(0, 0);
  }, [pathname]);
  useEffect(() => {
    if (!pending) {
      setShow(false);
      return;
    }
    const timer = setTimeout(() => setShow(true), 150);
    return () => clearTimeout(timer);
  }, [pending]);
  return (
    <>
      {show ? <PageSkeleton /> : null}
      {/* Kept mounted, so nothing typed on the page is lost if the move is cancelled. */}
      <div ref={area} className="w-full" hidden={show}>
        {children}
      </div>
    </>
  );
}

/** The shape of a console page: a header, the filters and a list. */
function PageSkeleton() {
  return (
    <div data-page-skeleton role="status" aria-live="polite" aria-label="Loading" className="animate-pulse">
      <span className="sr-only">Loading…</span>
      <div className="h-9 w-56 rounded-lg bg-muted" />
      <div className="mt-3 h-4 w-96 max-w-full rounded bg-muted" />
      <div className="mt-8 flex gap-2">
        <div className="h-9 w-64 rounded-full bg-muted" />
        <div className="h-9 w-44 rounded-full bg-muted" />
      </div>
      <div className="mt-5 overflow-hidden rounded-2xl border bg-card">
        <div className="h-11 border-b bg-muted/70" />
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="flex items-center gap-6 border-b border-border/70 px-5 py-4 last:border-0">
            <div className="h-4 w-32 rounded bg-muted" />
            <div className="h-4 w-48 rounded bg-muted" />
            <div className="h-4 w-24 rounded bg-muted" />
            <div className="ml-auto h-5 w-20 rounded-full bg-muted" />
          </div>
        ))}
      </div>
    </div>
  );
}
