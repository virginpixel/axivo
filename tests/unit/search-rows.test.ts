import { describe, it, expect } from "vitest";
import { searchRows } from "@/shared/search-rows";
import { locationChoices } from "@/shared/location-label";

describe("searchRows", () => {
  const rows = [
    { name: "IT", company: "Hard Rock Hotel", code: null },
    { name: "IT", company: "Crossroads", code: "IT-01" },
    { name: "Finance", company: "Hard Rock Hotel", code: null },
  ];
  const find = (q?: string) => searchRows(rows, q, (r) => [r.name, r.company, r.code]).map((r) => `${r.name} ${r.company}`);

  it("keeps every row when nothing is typed", () => {
    expect(find()).toHaveLength(3);
    expect(find("   ")).toHaveLength(3);
  });

  it("finds rows that have every word, in any field, order or case", () => {
    expect(find("hard it")).toEqual(["IT Hard Rock Hotel"]);
    expect(find("it-01")).toEqual(["IT Crossroads"]);
    expect(find("store")).toEqual([]);
  });
});

describe("locationChoices", () => {
  const locations = [
    { id: "1", name: "IT", companyId: "hrh", companyName: "Hard Rock Hotel" },
    { id: "2", name: "IT", companyId: "cxr", companyName: "Crossroads" },
  ];

  it("puts the record's own company first and names the others", () => {
    expect(locationChoices(locations, "cxr")).toEqual([
      { value: "2", label: "IT" },
      { value: "1", label: "IT (Hard Rock Hotel)" },
    ]);
  });

  it("keeps the current location when it is not on offer", () => {
    expect(locationChoices(locations, "cxr", { id: "9", label: "Store (SAii)" }).at(-1)).toEqual({ value: "9", label: "Store (SAii)" });
    expect(locationChoices(locations, "cxr", { id: "1", label: "IT" })).toHaveLength(2);
    expect(locationChoices(locations, "cxr", { id: null, label: null })).toHaveLength(2);
  });
});
