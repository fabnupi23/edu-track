/**
 * CSV writer for spreadsheet consumers. Every field is quoted, and text that a spreadsheet
 * would evaluate as a formula (leading =, +, -, @, tab or carriage return) is prefixed with an
 * apostrophe: a student named "=HYPERLINK(...)" must not become a live formula in Excel.
 * Numbers are written as numbers.
 */
const FORMULA_START = /^[=+\-@\t\r]/;

export function csvField(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return String(value);
  const safe = FORMULA_START.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function toCsv(rows: (string | number | null | undefined)[][]): string {
  // CRLF line endings (RFC 4180) and a BOM so Excel detects UTF-8 (accents in names).
  return `\uFEFF${rows.map((row) => row.map(csvField).join(",")).join("\r\n")}\r\n`;
}
