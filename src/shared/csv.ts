/**
 * One cell of a CSV file. A spreadsheet runs a cell that starts with = + - or @
 * as a formula, so text somebody typed on a form could run on the computer of
 * whoever opens the export. A quote in front makes it plain text. Numbers,
 * including negative ones and phone numbers, are left as they are.
 */
export function csvCell(value: string | number | null | undefined): string {
  let text = String(value ?? "");
  if (/^[\s]*[=+\-@]/.test(text) && !/^[+-]?[\d\s().,-]*\d[\d\s().,-]*$/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
