export interface VendorContact {
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
}

const FIELDS = ["contactName", "contactEmail", "contactPhone"] as const;

/**
 * A form after picking a vendor, with that vendor's contact filled in. A
 * contact typed by hand stays: only an empty one, or the last vendor's, is
 * replaced.
 */
export function pickVendor<
  F extends { vendorId: string; contactName: string; contactEmail: string; contactPhone: string },
>(form: F, vendors: (Partial<VendorContact> & { id: string })[], vendorId: string): F {
  const contactOf = (id: string) => {
    const vendor = vendors.find((entry) => entry.id === id);
    return {
      contactName: vendor?.contactName ?? "",
      contactEmail: vendor?.contactEmail ?? "",
      contactPhone: vendor?.contactPhone ?? "",
    };
  };
  const last = contactOf(form.vendorId);
  const typed = FIELDS.some((key) => form[key].trim() !== "" && form[key] !== last[key]);
  return { ...form, vendorId, ...(typed ? {} : contactOf(vendorId)) };
}
