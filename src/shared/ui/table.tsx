import * as React from "react";
import { cn } from "@/shared/utils";
import { buttonVariants } from "./button";
import { TableFrame } from "./table-frame";
import { ROWS_PER_PAGE } from "./page-size";
import { PagedRows, TablePager } from "./table-pager";

/** Data table primitives per SDS Doc 03 Ch6: sticky headers, responsive overflow. */

/**
 * A table keeps its header and frame when it has no rows: pass `empty` and the
 * message shows inside the frame, under the header. `pinLast` keeps the last
 * column (the actions) in view when the others have to scroll sideways.
 *
 * Past 25 rows a table splits into pages by itself. `pageParam` keeps the page
 * in the address, for the main list of a page, so Back returns to it. Lists
 * paged by the server hold one page of rows already. `pageSize={false}` shows
 * every row: for forms and matrices, and where the server's pages are longer.
 */
export function Table({
  className,
  empty,
  pinLast,
  pageSize = ROWS_PER_PAGE,
  pageParam,
  ...props
}: React.HTMLAttributes<HTMLTableElement> & {
  empty?: React.ReactNode;
  pinLast?: boolean;
  pageSize?: number | false;
  pageParam?: string;
}) {
  const frame = (
    <TableFrame pinLast={pinLast}>
      <table className={cn("w-full caption-bottom text-sm", className)} {...props} />
      {empty ? <p className="px-5 py-8 text-center text-sm text-muted-foreground">{empty}</p> : null}
    </TableFrame>
  );
  return pageSize ? <TablePager pageSize={pageSize} param={pageParam}>{frame}</TablePager> : frame;
}

export function THead({ className, ...props }: React.HTMLAttributes<HTMLTableSectionElement>) {
  return (
    <thead
      className={cn(
        // A firm rule under the header is what separates the key from the data;
        // the band behind it stays almost invisible. It is opaque, because rows
        // pass under it while it stays in view.
        "table-head sticky top-[var(--page-pad-top,0px)] z-10 [&_tr]:border-b-[1.5px] [&_tr]:border-border",
        className,
      )}
      {...props}
    />
  );
}

export function TBody({ className, children, ...props }: React.HTMLAttributes<HTMLTableSectionElement>) {
  return (
    <tbody className={cn("[&_tr:last-child]:border-0", className)} {...props}>
      <PagedRows>{children}</PagedRows>
    </tbody>
  );
}

/** Totals: under the rows of every page, not only the last. */
export function TFoot({ className, ...props }: React.HTMLAttributes<HTMLTableSectionElement>) {
  return <tfoot className={cn("border-t-[1.5px] border-border", className)} {...props} />;
}

export function TR({ className, ...props }: React.HTMLAttributes<HTMLTableRowElement>) {
  return (
    <tr
      className={cn(
        "border-b border-border/70 transition-colors last:border-0 hover:bg-accent/50",
        className,
      )}
      {...props}
    />
  );
}

export function TH({ className, ...props }: React.ThHTMLAttributes<HTMLTableCellElement>) {
  return (
    <th
      className={cn(
        "h-11 whitespace-nowrap px-5 text-left max-2xl:px-3.5 max-2xl:first:pl-5 align-middle text-micro font-semibold uppercase tracking-[0.07em] text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

/** A date, or a date and time, may go onto two lines but never breaks inside. */
const DATE = /^(\d{4}-\d{2}-\d{2})(?: (\d{2}:\d{2}.*))?$/;

export function TD({ className, children, ...props }: React.TdHTMLAttributes<HTMLTableCellElement>) {
  const date = typeof children === "string" ? DATE.exec(children) : null;
  return (
    <td className={cn("px-5 py-3.5 align-middle max-2xl:px-3.5 max-2xl:first:pl-5", className)} {...props}>
      {date ? (
        <>
          <span className="one-line whitespace-nowrap">{date[1]}</span>
          {date[2] ? <> <span className="one-line whitespace-nowrap">{date[2]}</span></> : null}
        </>
      ) : children}
    </td>
  );
}

/**
 * Stands in for a list with nothing in it. An empty list and a search that
 * found nothing are different things: pass `noMatch` when the reader has
 * narrowed the list, and it says so and offers the way back.
 */
export function EmptyState({
  noMatch,
  ...own
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
  noMatch?: { what: string; clearHref: string } | null;
}) {
  const { title, description, action } = noMatch
    ? {
        title: `No ${noMatch.what} match`,
        description: "Nothing fits the search and filters in use.",
        // A plain link on purpose: loading the page afresh also empties the
        // search box and puts every filter back to its first choice.
        action: (
          <a href={noMatch.clearHref} className={buttonVariants({ variant: "outline" })}>
            Clear filters
          </a>
        ),
      }
    : own;
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-3xl border border-dashed border-input bg-card px-6 py-16 text-center">
      <div className="rounded-full bg-muted p-3 text-muted-foreground">
        <svg
          className="h-6 w-6 text-muted-foreground"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={1.5}
          aria-hidden
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M20 13V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7m16 0v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-5m16 0h-2.586a1 1 0 0 0-.707.293l-2.414 2.414a1 1 0 0 1-.707.293h-3.172a1 1 0 0 1-.707-.293l-2.414-2.414A1 1 0 0 0 6.586 13H4"
          />
        </svg>
      </div>
      <h3 className="text-base font-semibold">{title}</h3>
      {description ? (
        <p className="max-w-sm text-balance text-sm text-muted-foreground">{description}</p>
      ) : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}
