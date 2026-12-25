type Text = string | null | undefined;

export function searchWords(query: string | undefined): string[] {
  return (query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
}

/** Rows where every word typed appears in one of the row's texts, in any order. */
export function searchRows<T>(rows: T[], query: string | undefined, texts: (row: T) => Text[]): T[] {
  const words = searchWords(query);
  if (words.length === 0) return rows;
  return rows.filter((row) => {
    const text = texts(row).filter(Boolean).join("\n").toLowerCase();
    return words.every((word) => text.includes(word));
  });
}
