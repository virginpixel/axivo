"use client";

import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { cn } from "@/shared/utils";

/**
 * Going back to a list the way it was left: the same tab, filters and page,
 * scrolled to the same place. A "Back to tickets" link on its own only knows
 * the bare address of the list.
 *
 * Kept in memory for the visit, never in the address or in storage. A list is
 * only remembered while the person is on something opened from it, so coming to
 * a record from elsewhere still leads back to the plain list.
 */

const lists = new Map<string, string>();
const tops = new Map<string, number>();
const listeners = new Set<() => void>();
let current: string | null = null;
/** The page before this one, not counting filters changed on the same page. */
let previousPath: string | null = null;
let restoring = false;

const pathOf = (url: string) => url.split("?")[0]!;

/** Note the page now showing. True when it is a different page, not a filter. */
function arrivedAt(url: string): boolean {
  if (url === current) return false;
  const path = pathOf(url);
  const before = current ? pathOf(current) : null;
  if (before !== path) previousPath = before;
  for (const list of [...lists.keys()]) {
    if (list !== path && list !== before && !path.startsWith(`${list}/`)) lists.delete(list);
  }
  lists.set(path, url);
  current = url;
  for (const listener of listeners) listener();
  return before !== null && before !== path;
}

let frame = 0;

/**
 * Scroll there now, so it never shows in the wrong place, and for a few frames
 * after: the list can take a moment to be tall enough. Returns how to stop.
 */
function scrollTo(scrolls: "window" | "main", top: number): () => void {
  cancelAnimationFrame(frame);
  const area = scrolls === "main" ? document.querySelector("main") : document.scrollingElement;
  let tries = 0;
  const put = () => {
    area?.scrollTo({ top, behavior: "instant" });
    if (area && ++tries < 30 && (tries < 2 || Math.abs(area.scrollTop - top) > 1)) frame = requestAnimationFrame(put);
  };
  put();
  return () => cancelAnimationFrame(frame);
}

/**
 * Put in a layout, naming what scrolls: the window, or the layout's <main>.
 * Covers the browser's own Back button too, which only looks after the window.
 */
export function NavigationMemory({ scrolls }: { scrolls: "window" | "main" }) {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const url = search ? `${pathname}?${search}` : pathname;

  useLayoutEffect(() => {
    const moved = arrivedAt(url);
    // A new page opens at its very top, not with its first line under the bar.
    if (!restoring && !(moved && !location.hash)) return;
    const top = restoring ? (tops.get(url) ?? 0) : 0;
    restoring = false;
    return scrollTo(scrolls, top);
  }, [url, scrolls]);

  useEffect(() => {
    const area = scrolls === "main" ? document.querySelector("main") : null;
    const target: EventTarget = area ?? window;
    const onScroll = () => {
      // While the next page loads, its skeleton stands in for this one.
      if (!current || area?.querySelector("[data-page-skeleton]")) return;
      tops.set(current, area ? area.scrollTop : window.scrollY);
    };
    let stop: (() => void) | undefined;
    const onPopState = () => {
      stop?.();
      const query = new URLSearchParams(location.search).toString();
      const url = query ? `${location.pathname}?${query}` : location.pathname;
      // The router listens too, and often shows the page before this runs.
      if (url === current) stop = scrollTo(scrolls, tops.get(url) ?? 0);
      else restoring = true;
    };
    target.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("popstate", onPopState);
    return () => {
      target.removeEventListener("scroll", onScroll);
      window.removeEventListener("popstate", onPopState);
      stop?.();
    };
  }, [scrolls]);

  return null;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** A link back to a list, as it was left. */
export function BackLink({
  href,
  label,
  prefix = "",
  from = [],
  className,
}: {
  /** Where it leads when the list was not open before. */
  href: string;
  label: string;
  prefix?: string;
  /** Other pages this one is opened from, to go back to instead. */
  from?: { href: string; label: string }[];
  className?: string;
}) {
  const origin = useSyncExternalStore(
    subscribe,
    () => from.find((page) => page.href === previousPath)?.href ?? null,
    () => null,
  );
  const page = from.find((entry) => entry.href === origin) ?? { href, label };
  const target = useSyncExternalStore(
    subscribe,
    () => {
      const list = pathOf(page.href);
      // On the list's own address already, as with one report among reports.
      if (current && pathOf(current) === list) return page.href;
      return lists.get(list) ?? page.href;
    },
    () => page.href,
  );
  return (
    <Link
      href={target}
      scroll={false}
      onClick={(event) => {
        if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) restoring = true;
      }}
      className={cn(
        "inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground",
        className,
      )}
    >
      <ArrowLeft className="h-4 w-4" aria-hidden /> {prefix}
      {page.label}
    </Link>
  );
}
