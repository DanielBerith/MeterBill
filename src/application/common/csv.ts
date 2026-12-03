export type CsvValue = string | number | Date | null;

/** Columns by their heading, with the value for a row. */
export type CsvColumns<T> = Record<string, (row: T) => CsvValue>;

/** Writes rows as CSV. Text that a spreadsheet would run as a formula starts with a quote. */
export function toCsv<T>(columns: CsvColumns<T>, rows: readonly T[]): string {
  const values = Object.values(columns);
  const lines = rows.map((row) => values.map((value) => cell(value(row))));
  return [Object.keys(columns).map(cell), ...lines].map((line) => `${line.join(",")}\r\n`).join("");
}

function cell(value: CsvValue): string {
  if (value === null) {
    return "";
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === "number") {
    return String(value);
  }
  const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
