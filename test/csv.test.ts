import { describe, expect, it } from "vitest";
import { parseCsv } from "../src/csv.js";

describe("parseCsv", () => {
  it("reads plain rows keyed by header", () => {
    expect(parseCsv("a,b\n1,2\n3,4\n")).toEqual([
      { a: "1", b: "2" },
      { a: "3", b: "4" },
    ]);
  });

  it("handles quoted commas, doubled quotes and embedded newlines", () => {
    const rows = parseCsv('name,note\n"Trillium Solutions, Inc.","said ""hello""\nthen left"\n');
    expect(rows).toEqual([{ name: "Trillium Solutions, Inc.", note: 'said "hello"\nthen left' }]);
  });

  it("strips a byte order mark and tolerates CRLF", () => {
    expect(parseCsv("\ufeffa,b\r\n1,2\r\n")).toEqual([{ a: "1", b: "2" }]);
  });

  it("reads missing trailing fields as empty and ignores blank lines", () => {
    expect(parseCsv("a,b,c\n1\n\n2,3,4")).toEqual([
      { a: "1", b: "", c: "" },
      { a: "2", b: "3", c: "4" },
    ]);
  });

  it("returns nothing for an empty file or a header with no rows", () => {
    expect(parseCsv("")).toEqual([]);
    expect(parseCsv("a,b\n")).toEqual([]);
  });
});
