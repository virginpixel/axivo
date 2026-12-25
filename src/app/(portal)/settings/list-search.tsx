import { LiveSearch } from "@/shared/ui/live-search";
import { ROWS_PER_PAGE } from "@/shared/ui/page-size";

/** The search box of a settings list. It shows once the list runs past one page. */
export function ListSearch({
  total,
  query,
  placeholder,
  paramName = "q",
  pageParam = "page",
}: {
  /** Rows before the search. */
  total: number;
  query: string | undefined;
  placeholder: string;
  paramName?: string;
  pageParam?: string;
}) {
  if (total <= ROWS_PER_PAGE && !query?.trim()) return null;
  return <LiveSearch paramName={paramName} pageParam={pageParam} placeholder={placeholder} className="w-full sm:w-64" />;
}

/** What a list says instead of rows when it has none. */
export function noRows(rows: unknown[], query: string | undefined, noun: string): string | null {
  if (rows.length > 0) return null;
  return query?.trim() ? `No ${noun} match "${query.trim()}".` : "Nothing added yet.";
}
