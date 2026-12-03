import { describe, expect, it } from "vitest";
import { toCsv, type CsvValue } from "../../../src/application/common/csv.js";

const cellFor = (value: CsvValue) => toCsv({ Value: () => value }, [0]).slice("Value\r\n".length, -2);

describe("CSV", () => {
  it("has a heading and a line per row", () => {
    const columns = { Code: (row: { code: string }) => row.code, "Length, total": (row: { code: string }) => row.code.length };
    expect(toCsv(columns, [{ code: "A" }, { code: "BC" }])).toBe('Code,"Length, total"\r\nA,1\r\nBC,2\r\n');
    expect(toCsv(columns, [])).toBe('Code,"Length, total"\r\n');
  });

  it.each<[CsvValue, string]>([
    ["plain", "plain"],
    ["a,b", '"a,b"'],
    ['say "no"', '"say ""no"""'],
    ["two\nlines", '"two\nlines"'],
    ["=SUM(A1:A9)", "'=SUM(A1:A9)"],
    ["@user1, now", '"\'@user1, now"'],
    [-5, "-5"],
    [null, ""],
    [new Date("2026-03-16T09:00:00Z"), "2026-03-16T09:00:00.000Z"],
  ])("writes %j as %s", (value, expected) => {
    expect(cellFor(value)).toBe(expected);
  });
});
