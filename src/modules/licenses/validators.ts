import { z } from "zod";
import { uuidSchema, requiredText, optionalText, dateSchema, positiveInt, nonNegativeDecimal, nullableUuid, emailListSchema, emailSchema } from "@/shared/validation/common";

/** Licenses module validation (SDS Doc 10 Ch10). */

export const licenseSchema = z
  .object({
    companyId: uuidSchema,
    /// Optional: standalone licenses (Adobe, VPN, ...) need no application.
    applicationId: nullableUuid(),
    name: requiredText("License name"),
    licenseType: z.enum(["SUBSCRIPTION", "PERPETUAL"]),
    /** Shared: seats can go to people of other companies too. */
    isShared: z.boolean().default(false),
    /** The other companies a shared license is for; null means every company. */
    usedAtCompanyIds: z.array(uuidSchema).max(200).nullish(),
    licenseKey: optionalText(500),
    contractId: nullableUuid(),
    /** Who hears about this licence expiring; empty falls back to Settings. */
    alertEmails: emailListSchema(),
    notes: optionalText(),
  })
  .strict()
  .superRefine((value, ctx) => {
    // An empty list must never be read as "every company".
    if (value.isShared && value.usedAtCompanyIds && !value.usedAtCompanyIds.some((id) => id !== value.companyId)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["usedAtCompanyIds"], message: "Pick at least one other company." });
    }
  });

export const licensePurchaseSchema = z
  .object({
    licenseId: uuidSchema,
    purchaseType: z.enum(["NEW_PURCHASE", "RENEWAL", "ADDITIONAL_SEATS"]),
    quantity: positiveInt("Quantity"),
    purchaseDate: dateSchema,
    startDate: dateSchema.optional(),
    expiryDate: dateSchema.optional(),
    price: nonNegativeDecimal("Price").optional(),
    currency: optionalText(10),
    vendorId: nullableUuid(),
    purchaseReference: optionalText(100),
    notes: optionalText(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.startDate && value.expiryDate && value.expiryDate <= value.startDate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["expiryDate"],
        message: "Expiry date must be after the start date.",
      });
    }
  });

export const licenseAssignmentSchema = z
  .object({
    licenseId: uuidSchema,
    /** Who holds the seat: a person or a shared account, exactly one of them. */
    personId: uuidSchema.optional(),
    sharedAccountId: uuidSchema.optional(),
    notes: optionalText(),
  })
  .strict()
  .refine((value) => !!value.personId !== !!value.sharedAccountId, {
    path: ["personId"],
    error: "Pick a person or a shared account.",
  });

export const sharedAccountSchema = z
  .object({
    companyId: uuidSchema,
    departmentId: nullableUuid(),
    responsibleId: z.guid("Pick the person responsible for it."),
    name: requiredText("Name"),
    email: emailSchema,
    isActive: z.boolean().default(true),
  })
  .strict();

export type LicenseInput = z.infer<typeof licenseSchema>;
export type LicensePurchaseInput = z.infer<typeof licensePurchaseSchema>;
export type SharedAccountInput = z.infer<typeof sharedAccountSchema>;
export type LicenseAssignmentInput = z.infer<typeof licenseAssignmentSchema>;
