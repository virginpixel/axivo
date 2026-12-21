import * as React from "react";
import { cn } from "@/shared/utils";

/** Data table primitives per SDS Doc 03 Ch6: sticky headers, responsive overflow. */

/**
 * A table keeps its header and frame when it has no rows: pass `empty` and the
 * message shows inside the frame, under the header.
 */
export function Table({
  className,
  empty,
  ...props
}: React.HTMLAttributes<HTMLTableElement> & { empty?: React.ReactNode }) {
  return (
    <div className="relative w-full overflow-x-auto rounded-2xl border bg-card">
      <table className={cn("w-full caption-bottom text-sm", className)} {...props} />
      {empty ? <p className="px-5 py-8 text-center text-sm text-muted-foreground">{empty}</p> : null}
    </div>
  );
}

export function THead({ className, ...props }: React.HTMLAttributes<HTMLTableSectionElement>) {
  return (
    <thead
      className={cn(
        // A firm rule under the header is what separates the key from the data;
        // the band behind it stays almost invisible.
        "sticky top-0 z-10 bg-muted/70 backdrop-blur [&_tr]:border-b-[1.5px] [&_tr]:border-border",
        className,
      )}
      {...props}
    />
  );
}

export function TBody({ className, ...props }: React.HTMLAttributes<HTMLTableSectionElement>) {
  return <tbody className={cn("[&_tr:last-child]:border-0", className)} {...props} />;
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
        "h-11 whitespace-nowrap px-5 text-left align-middle text-micro font-semibold uppercase tracking-[0.07em] text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

export function TD({ className, ...props }: React.TdHTMLAttributes<HTMLTableCellElement>) {
  return <td className={cn("px-5 py-3.5 align-middle", className)} {...props} />;
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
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
