"use client";

import { Children, createContext, useContext, useLayoutEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { countOf } from "@/shared/utils";
import { Button } from "./button";

/** Rows on a page before a table is split up. The same everywhere. */
export const ROWS_PER_PAGE = 25;

const PagerContext = createContext<{ page: number; pageSize: number; setCount: (count: number) => void } | null>(null);

/** Count, page number, Previous and Next under a table. */
export function PagerFooter({
  page,
  pageSize,
  count,
  noun = "record",
  onPage,
}: {
  page: number;
  pageSize: number;
  count: number;
  noun?: string;
  onPage: (page: number) => void;
}) {
  const pageCount = Math.max(1, Math.ceil(count / pageSize));
  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
      <p className="text-xs tabular-nums text-muted-foreground">
        {pageCount > 1
          ? `${(page - 1) * pageSize + 1} to ${Math.min(page * pageSize, count)} of ${count}`
          : countOf(count, noun, noun.endsWith("s") ? `${noun}es` : undefined)}
      </p>
      {pageCount > 1 ? (
        <div className="flex items-center gap-2">
          <span className="text-xs tabular-nums text-muted-foreground">Page {page} of {pageCount}</span>
          <Button variant="outline" size="sm" disabled={page === 1} onClick={() => onPage(page - 1)}>
            Previous
          </Button>
          <Button variant="outline" size="sm" disabled={page === pageCount} onClick={() => onPage(page + 1)}>
            Next
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function Pages({
  page,
  setPage,
  pageSize,
  always,
  children,
}: {
  page: number;
  setPage: (page: number) => void;
  pageSize: number;
  /** Show the count even when everything fits on one page. */
  always?: boolean;
  children: React.ReactNode;
}) {
  const [count, setCount] = useState(0);
  // A refresh can shrink the list under the reader: stay on the last real page.
  const current = count > 0 ? Math.min(page, Math.ceil(count / pageSize)) : page;
  return (
    <PagerContext.Provider value={{ page: current, pageSize, setCount }}>
      {children}
      {count > pageSize || (always && count > 0) ? (
        <PagerFooter page={current} pageSize={pageSize} count={count} onPage={setPage} />
      ) : null}
    </PagerContext.Provider>
  );
}

function LocalPages(props: { pageSize: number; children: React.ReactNode }) {
  const [page, setPage] = useState(1);
  return <Pages {...props} page={page} setPage={setPage} />;
}

function UrlPages({ param, ...props }: { param: string; pageSize: number; children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const setPage = (page: number) => {
    const next = new URLSearchParams(Array.from(params.entries()));
    if (page > 1) next.set(param, String(page));
    else next.delete(param);
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };
  return <Pages {...props} always page={Math.max(1, Math.floor(Number(params.get(param))) || 1)} setPage={setPage} />;
}

/** Splits the rows of the table inside it into pages. */
export function TablePager({ pageSize, param, children }: { pageSize: number; param?: string; children: React.ReactNode }) {
  return param ? <UrlPages pageSize={pageSize} param={param}>{children}</UrlPages> : <LocalPages pageSize={pageSize}>{children}</LocalPages>;
}

/** The rows of the page being read; all of them where nothing pages the table. */
export function PagedRows({ children }: { children: React.ReactNode }) {
  const pager = useContext(PagerContext);
  const rows = Children.toArray(children);
  const count = rows.length;
  const setCount = pager?.setCount;
  useLayoutEffect(() => setCount?.(count), [setCount, count]);
  if (!pager) return children;
  const page = Math.min(pager.page, Math.max(1, Math.ceil(count / pager.pageSize)));
  return rows.slice((page - 1) * pager.pageSize, page * pager.pageSize);
}
