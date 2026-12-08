"use client";

import * as React from "react";
import { useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ChevronDown, ChevronUp, ChevronsUpDown } from "lucide-react";
import { cn } from "@/shared/utils";
import { Table, THead, TBody, TR, TH, TD } from "./table";
import { Button } from "./button";

/**
 * Client-side sortable data table (SDS Doc 03 Ch6). Server components pass
 * pre-rendered cell nodes plus a primitive `sortValue`; clicking a header
 * toggles ascending/descending sort without a round-trip. With `pageSize`
 * the sorted rows are paged locally, so sorting always covers every row,
 * not only the page on screen. With `syncUrl` the sort and the page live in
 * the address, so Back, a refresh and a shared link keep them.
 */

export interface SortableColumn {
  key: string;
  label: React.ReactNode;
  /** Set false for columns like "Actions" that should not be sortable. */
  sortable?: boolean;
  align?: "left" | "right";
  className?: string;
}

export type SortValue = string | number | null | undefined;

export interface SortableRow {
  key: string;
  className?: string;
  cells: Record<string, { sortValue?: SortValue; node: React.ReactNode; className?: string }>;
}

type Sort = { key: string; dir: "asc" | "desc" };

const empty = (value: SortValue) => value === null || value === undefined || value === "";

/** Empty values always sink to the bottom, whichever way the column is sorted. */
export function compareSortValues(a: SortValue, b: SortValue, dir: "asc" | "desc"): number {
  if (empty(a) || empty(b)) return empty(a) && empty(b) ? 0 : empty(a) ? 1 : -1;
  const cmp =
    typeof a === "number" && typeof b === "number"
      ? a - b
      : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
  return dir === "asc" ? cmp : -cmp;
}

export function SortableTable({
  columns,
  rows,
  initialSort,
  className,
  pageSize,
  resetKey,
  emptyMessage,
  noun = "record",
  syncUrl,
}: {
  columns: SortableColumn[];
  rows: SortableRow[];
  initialSort?: Sort;
  className?: string;
  /** Rows per page; leave out to show every row. */
  pageSize?: number;
  /** Back to page 1 when this changes (a new search, say). */
  resetKey?: string;
  /** Shown inside the table when there are no rows. */
  emptyMessage?: string;
  /** What the count under the table calls a row. */
  noun?: string;
  /**
   * Keep the sort and page in the URL: `true` uses ?sort=&dir=&page=, a string
   * prefixes them (?subnets-sort=) for a second list on the same page. The
   * page's own filters then reset the page by dropping the parameter.
   */
  syncUrl?: boolean | string;
}) {
  const state = useTableState(syncUrl, initialSort ?? null, columns);
  const { sort, page } = state;

  // A list kept in component state goes back to page 1 when its filters change.
  useEffect(() => {
    if (!syncUrl) state.setPage(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

  const sorted = useMemo(() => {
    if (!sort) return rows;
    return [...rows].sort((a, b) => compareSortValues(a.cells[sort.key]?.sortValue, b.cells[sort.key]?.sortValue, sort.dir));
  }, [rows, sort]);

  const pageCount = pageSize ? Math.max(1, Math.ceil(sorted.length / pageSize)) : 1;
  // A refresh can shrink the list under the reader: stay on the last real page.
  const current = Math.min(page, pageCount);
  const visible = pageSize ? sorted.slice((current - 1) * pageSize, current * pageSize) : sorted;

  function toggle(key: string) {
    const next: Sort | null = sort?.key !== key ? { key, dir: "asc" } : sort.dir === "asc" ? { key, dir: "desc" } : null;
    state.setSortAndPage(next, 1);
  }
  const setPage = (next: number) => state.setPage(next);

  return (
    <div>
      <Table className={className}>
        <THead>
          <TR>
            {columns.map((column) => {
              const sortable = column.sortable !== false;
              const active = sort?.key === column.key;
              return (
                <TH
                  key={column.key}
                  className={cn(column.align === "right" && "text-right", column.className)}
                  aria-sort={active ? (sort!.dir === "asc" ? "ascending" : "descending") : undefined}
                >
                  {sortable ? (
                    <button
                      type="button"
                      onClick={() => toggle(column.key)}
                      className={cn(
                        "inline-flex items-center gap-1 rounded font-semibold uppercase tracking-[0.07em] hover:text-foreground",
                        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                        column.align === "right" && "flex-row-reverse",
                        active ? "text-foreground" : "text-muted-foreground",
                      )}
                    >
                      {column.label}
                      {active ? (
                        sort!.dir === "asc" ? (
                          <ChevronUp className="h-3.5 w-3.5" aria-hidden />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" aria-hidden />
                        )
                      ) : (
                        <ChevronsUpDown className="h-3.5 w-3.5 opacity-50" aria-hidden />
                      )}
                    </button>
                  ) : (
                    column.label
                  )}
                </TH>
              );
            })}
          </TR>
        </THead>
        <TBody>
          {visible.length === 0 && emptyMessage ? (
            <TR>
              <TD colSpan={columns.length} className="py-8 text-center text-muted-foreground">{emptyMessage}</TD>
            </TR>
          ) : (
            visible.map((row) => (
              <TR key={row.key} className={row.className}>
                {columns.map((column) => {
                  const cell = row.cells[column.key];
                  return (
                    <TD key={column.key} className={cn(column.align === "right" && "text-right", cell?.className)}>
                      {cell?.node ?? null}
                    </TD>
                  );
                })}
              </TR>
            ))
          )}
        </TBody>
      </Table>
      {pageSize && sorted.length > 0 ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
          <p className="text-xs tabular-nums text-muted-foreground">
            {pageCount > 1
              ? `${(current - 1) * pageSize + 1} to ${Math.min(current * pageSize, sorted.length)} of ${sorted.length}`
              : `${sorted.length} ${sorted.length === 1 ? noun : noun.endsWith("s") ? `${noun}es` : `${noun}s`}`}
          </p>
          {pageCount > 1 ? (
            <div className="flex items-center gap-2">
              <span className="text-xs tabular-nums text-muted-foreground">Page {current} of {pageCount}</span>
              <Button variant="outline" size="sm" disabled={current === 1} onClick={() => setPage(current - 1)}>
                Previous
              </Button>
              <Button variant="outline" size="sm" disabled={current === pageCount} onClick={() => setPage(current + 1)}>
                Next
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Sort and page, held in component state or in the URL. */
function useTableState(syncUrl: boolean | string | undefined, initialSort: Sort | null, columns: SortableColumn[]) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [localSort, setLocalSort] = useState<Sort | null>(initialSort);
  const [localPage, setLocalPage] = useState(1);

  if (!syncUrl) {
    return {
      sort: localSort,
      page: localPage,
      setPage: setLocalPage,
      setSortAndPage: (sort: Sort | null, page: number) => {
        setLocalSort(sort);
        setLocalPage(page);
      },
    };
  }

  const prefix = typeof syncUrl === "string" ? `${syncUrl}-` : "";
  const names = { sort: `${prefix}sort`, dir: `${prefix}dir`, page: `${prefix}page` };
  const key = params.get(names.sort);
  const known = (k: string) => columns.some((c) => c.key === k && c.sortable !== false);
  // "none" records that the reader switched sorting off, so the default does not come back.
  const sort: Sort | null =
    key === "none" ? null : key && known(key) ? { key, dir: params.get(names.dir) === "desc" ? "desc" : "asc" } : initialSort;
  const page = Math.max(1, Number(params.get(names.page)) || 1);

  const write = (sortValue: Sort | null | undefined, pageValue: number) => {
    const next = new URLSearchParams(Array.from(params.entries()));
    if (sortValue !== undefined) {
      const isDefault =
        (sortValue === null && initialSort === null) ||
        (sortValue !== null && initialSort !== null && sortValue.key === initialSort.key && sortValue.dir === initialSort.dir);
      if (isDefault) {
        next.delete(names.sort);
        next.delete(names.dir);
      } else if (sortValue === null) {
        next.set(names.sort, "none");
        next.delete(names.dir);
      } else {
        next.set(names.sort, sortValue.key);
        next.set(names.dir, sortValue.dir);
      }
    }
    if (pageValue > 1) next.set(names.page, String(pageValue));
    else next.delete(names.page);
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };

  return {
    sort,
    page,
    setPage: (next: number) => write(undefined, next),
    setSortAndPage: (sortValue: Sort | null, pageValue: number) => write(sortValue, pageValue),
  };
}
