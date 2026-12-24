import { z } from "zod";
import { uuidSchema, requiredText, optionalText, dateSchema, nullableDate, positiveInt, nonNegativeDecimal, nullableUuid, emailListSchema, emailSchema } from "@/shared/validation/common";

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
    /** Who hears about this license expiring; empty falls back to Settings. */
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

/** What IT confirms it did in the account's own system; Axivo only records it. */
export const accountChecksSchema = z
  .object({
    passwordReset: z.boolean().default(false),
    mfaReset: z.boolean().default(false),
    /** The people who stay on it have the new sign-in details. */
    detailsGiven: z.boolean().default(false),
    signInBlocked: z.boolean().default(false),
    /** Listed by mistake, so there was nothing to reset. */
    neverHadAccess: z.boolean().default(false),
  })
  .strict();

const userIdsSchema = z.array(uuidSchema).max(200).transform((ids) => [...new Set(ids)]);

export const sharedAccountSchema = z
  .object({
    companyId: uuidSchema,
    departmentId: nullableUuid(),
    name: requiredText("Name"),
    email: emailSchema,
    /** On hold: nobody uses it, and it waits with its licenses for a replacement. */
    onHold: z.boolean().default(false),
    /** Everyone who uses it. */
    userIds: userIdsSchema.default([]),
    heldSince: nullableDate(),
    heldPositionId: nullableUuid(),
    checks: accountChecksSchema.optional(),
    /** Saved after the warning that this is somebody's primary email. */
    sharedEmailOk: z.boolean().optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (!value.onHold) return;
    if (value.userIds.length > 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["userIds"], message: "Nobody uses an account that is on hold." });
    }
    // A day ahead at most: the browser's today can be the server's tomorrow.
    if (value.heldSince && value.heldSince.getTime() > Date.now() + 86_400_000) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["heldSince"], message: "Pick today or an earlier date." });
    }
  });

/** Close an account for good, which frees its licenses. */
export const closeSharedAccountSchema = z.object({ checks: accountChecksSchema }).strict();

/** Give an account on hold to one person as their own; to share it instead, it is updated with its users. */
export const giveSharedAccountSchema = z
  .object({ personId: z.guid("Pick who gets it."), email: emailSchema, sharedEmailOk: z.boolean().optional() })
  .strict();

/** What happens to a leaver's shared account in their clearance (Doc 11 Ch7). */
export const leaveSharedAccountSchema = z
  .object({
    clearanceId: uuidSchema,
    sharedAccountId: uuidSchema,
    outcome: z.enum(["IN_USE", "ON_HOLD", "CLOSED"]),
    /** People added as the leaver comes off. */
    newUserIds: userIdsSchema.default([]),
    checks: accountChecksSchema,
  })
  .strict();

export type LicenseInput = z.infer<typeof licenseSchema>;
export type LicensePurchaseInput = z.infer<typeof licensePurchaseSchema>;
export type SharedAccountInput = z.infer<typeof sharedAccountSchema>;
export type AccountChecks = z.infer<typeof accountChecksSchema>;
export type LeaveSharedAccountInput = z.infer<typeof leaveSharedAccountSchema>;
export type LicenseAssignmentInput = z.infer<typeof licenseAssignmentSchema>;
