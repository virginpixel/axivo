import * as React from "react";
import { Table, THead, TBody, TR, TH } from "./table";

/** A history table on a detail page: a few rows at a time, so it stays short. */
export function PaginatedTable({
  headers,
  rows,
  emptyMessage,
  pageSize = 5,
}: {
  headers: React.ReactNode;
  rows: { key: string; node: React.ReactNode }[];
  emptyMessage: string;
  pageSize?: number;
}) {
  return (
    <Table pageSize={pageSize} empty={rows.length === 0 ? emptyMessage : null}>
      <THead>
        <TR>{headers}</TR>
      </THead>
      <TBody>
        {rows.map((row) => (
          <React.Fragment key={row.key}>{row.node}</React.Fragment>
        ))}
      </TBody>
    </Table>
  );
}

/** Header cell re-export so callers do not need a second import. */
export { TH as PaginatedTH };
