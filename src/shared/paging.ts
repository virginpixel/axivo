/** Rows on a page of the staff lists. */
export const STAFF_PAGE_SIZE = 10;

/** Which rows a page shows. A page past the end gives the last one. */
export function pageOf(total: number, asked: number, size: number) {
  const pageCount = Math.max(1, Math.ceil(total / size));
  const page = Math.min(Math.max(1, Math.floor(asked) || 1), pageCount);
  return { page, pageCount, total, skip: (page - 1) * size };
}
