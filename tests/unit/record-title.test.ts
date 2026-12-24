import { beforeEach, describe, expect, it, vi } from "vitest";

const getCurrentUser = vi.fn();
vi.mock("@/shared/auth/session", () => ({ getCurrentUser: () => getCurrentUser() }));

import { recordTitle } from "@/shared/auth/record-title";

/** A title is sent even when the page is refused, so it must not give a name away. */
describe("record titles", () => {
  const load = vi.fn();
  beforeEach(() => {
    getCurrentUser.mockReset();
    load.mockReset().mockResolvedValue("Payroll contract");
  });

  it("names the record for someone who may open it", async () => {
    getCurrentUser.mockResolvedValue({ permissions: new Set(["contracts.view"]) });
    expect(await recordTitle("contracts.view", "Contract", load)).toEqual({ title: "Payroll contract" });
  });

  it("does not look the record up for anyone else", async () => {
    getCurrentUser.mockResolvedValue({ permissions: new Set(["people.view"]) });
    expect(await recordTitle("contracts.view", "Contract", load)).toEqual({ title: "Contract" });
    getCurrentUser.mockResolvedValue(null);
    expect(await recordTitle("contracts.view", "Contract", load)).toEqual({ title: "Contract" });
    expect(load).not.toHaveBeenCalled();
  });

  it("says only the kind of record for one in another property, or a wrong address", async () => {
    getCurrentUser.mockResolvedValue({ permissions: new Set(["contracts.view"]) });
    load.mockResolvedValue(undefined);
    expect(await recordTitle("contracts.view", "Contract", load)).toEqual({ title: "Contract" });
    load.mockRejectedValue(new Error("invalid id"));
    expect(await recordTitle("contracts.view", "Contract", load)).toEqual({ title: "Contract" });
  });
});
