import { describe, expect, it } from "vitest";
import { pickVendor } from "@/shared/vendor-contact";

const vendors = [
  { id: "a", contactName: "Ali", contactEmail: "ali@a.test", contactPhone: "111" },
  { id: "b", contactName: "Bea", contactEmail: null, contactPhone: "222" },
];
const empty = { vendorId: "", contactName: "", contactEmail: "", contactPhone: "", notes: "keep" };

describe("picking a vendor", () => {
  it("fills the contact, and follows a change of vendor", () => {
    const first = pickVendor(empty, vendors, "a");
    expect(first).toEqual({ vendorId: "a", contactName: "Ali", contactEmail: "ali@a.test", contactPhone: "111", notes: "keep" });
    expect(pickVendor(first, vendors, "b")).toMatchObject({ contactName: "Bea", contactEmail: "", contactPhone: "222" });
    expect(pickVendor(first, vendors, "new")).toMatchObject({ vendorId: "new", contactName: "", contactPhone: "" });
  });

  it("keeps a contact typed by hand", () => {
    const typed = { ...empty, vendorId: "a", contactName: "Someone else" };
    expect(pickVendor(typed, vendors, "b")).toEqual({ ...typed, vendorId: "b" });
  });
});
