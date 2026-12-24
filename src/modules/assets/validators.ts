import { z } from "zod";
import { uuidSchema, requiredText, optionalText, emailSchema, dateSchema, nonNegativeDecimal, nullableUuid, nullableDate, nullableDecimal } from "@/shared/validation/common";

/** Assets module validation (SDS Doc 11 Ch11). */

export const assetCategorySchema = z
  .object({
    name: requiredText("Category name"),
    description: optionalText(),
    requireHandoverAcceptance: z.boolean().default(false),
    requireClearanceRecovery: z.boolean().default(true),
    /**
     * Approval chain for items requesting this category; falls back to the
     * form's when null. Resolves to null rather than undefined so choosing
     * "use the form's chain" actually clears a previously set override —
     * Prisma reads undefined as "leave unchanged".
     */
    workflowId: z
      .union([uuidSchema, z.literal("")])
      .nullish()
      .transform((value) => value || null),
  })
  .strict();

export const assetSchema = z
  .object({
    companyId: uuidSchema,
    categoryId: uuidSchema,
    name: requiredText("Asset name", 200),
    assetTag: optionalText(100),
    serialNumber: optionalText(200),
    manufacturer: optionalText(200),
    model: optionalText(200),
    locationId: nullableUuid(),
    vendorId: nullableUuid(),
    purchaseDate: nullableDate(),
    purchasePrice: nullableDecimal("Purchase price"),
    currency: optionalText(10),
    warrantyExpiry: nullableDate(),
    /** Custom field values keyed by CustomField id (from the model's fieldset). */
    customFields: z.record(z.string(), z.string()).optional(),
    /** Shared equipment may be held by several employees at the same time. */
    isShared: z.boolean().default(false),
    notes: optionalText(),
  })
  .strict();

export const assetStatusSchema = z.enum([
  "AVAILABLE",
  "ASSIGNED",
  "IN_USE",
  "UNDER_REPAIR",
  "OUT_OF_ORDER",
  "RESERVED",
  "DISCARDED",
]);

export const assetAssignmentSchema = z
  .object({
    assetId: uuidSchema,
    personId: uuidSchema.optional(),
    departmentId: uuidSchema.optional(),
    notes: optionalText(),
  })
  .strict()
  .superRefine((value, ctx) => {
    // An assignment has exactly one holder: an employee or a department.
    if (!value.personId === !value.departmentId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["personId"],
        message: "Choose either an employee or a department to hold this asset.",
      });
    }
  });

/** Why an assignment is being undone; kept with the audit entry. */
export const assignmentCancelSchema = z
  .object({
    assignmentId: uuidSchema,
    reason: requiredText("Reason", 500),
  })
  .strict();

export const maintenanceSchema = z
  .object({
    assetId: uuidSchema,
    maintenanceType: requiredText("Maintenance type", 100),
    description: requiredText("Description", 2000),
    serviceProvider: optionalText(200),
    startDate: dateSchema,
    completionDate: dateSchema.optional(),
    cost: nonNegativeDecimal("Cost").optional(),
    currency: optionalText(10),
    notes: optionalText(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.completionDate && value.completionDate < value.startDate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["completionDate"],
        message: "Completion date cannot be before the start date.",
      });
    }
  });

/** One approved discard form can cover a whole batch, hence a list of assets. */
export const disposalSchema = z
  .object({
    assetIds: z.array(uuidSchema).min(1, "Select at least one asset to discard."),
    disposalDate: dateSchema,
    method: requiredText("Disposal method", 200),
    reason: requiredText("Disposal reason", 2000),
    disposalValue: nonNegativeDecimal("Disposal value").optional(),
    currency: optionalText(10),
    documentId: uuidSchema,
    notes: optionalText(),
  })
  .strict();

/** Transfers move any combination of company, location and holder at once. */
export const assetTransferSchema = z
  .object({
    assetId: uuidSchema,
    companyId: uuidSchema.optional(),
    locationId: uuidSchema.optional(),
    personId: uuidSchema.optional(),
    returnCurrentAssignment: z.boolean().default(false),
    notes: optionalText(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (!value.companyId && !value.locationId && !value.personId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["companyId"],
        message: "Choose a destination company, location or employee.",
      });
    }
  });

/** KEPT is for a license that stays with the mailbox until a replacement gets it. */
export const clearanceItemStatusSchema = z.enum(["RECEIVED", "MISSING", "DAMAGED", "KEPT"]);

export const clearanceVerifySchema = z
  .object({
    clearanceItemId: uuidSchema,
    status: clearanceItemStatusSchema,
    comments: optionalText(1000),
    /** KEPT only: the address the license stays with, and that its sign-in is blocked. */
    keptEmail: emailSchema.optional(),
    signInBlocked: z.boolean().optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    // Missing or damaged assets require comments (Doc 11 Ch7).
    if ((value.status === "MISSING" || value.status === "DAMAGED") && !value.comments) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["comments"],
        message: "Comments are required when an asset is missing or damaged.",
      });
    }
    if (value.status === "KEPT") {
      if (!value.keptEmail) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["keptEmail"], message: "Enter the email the license stays with." });
      }
      if (!value.signInBlocked) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["signInBlocked"], message: "Tick this once sign-in is blocked." });
      }
    }
  });

/** Who takes over each thing a leaver approved; null when nobody has been chosen yet. */
export const clearanceCompleteSchema = z
  .object({
    clearanceId: uuidSchema,
    finalStatus: z.enum(["RESIGNED", "TERMINATED"]),
    replacements: z
      .array(z.object({ dutyId: uuidSchema, personId: uuidSchema.nullable() }).strict())
      .max(200)
      .default([]),
  })
  .strict();

export type AssetCategoryInput = z.infer<typeof assetCategorySchema>;
export type AssetInput = z.infer<typeof assetSchema>;
export type AssetAssignmentInput = z.infer<typeof assetAssignmentSchema>;
export type AssignmentCancelInput = z.infer<typeof assignmentCancelSchema>;
export type MaintenanceInput = z.infer<typeof maintenanceSchema>;
export type DisposalInput = z.infer<typeof disposalSchema>;
export type AssetTransferInput = z.infer<typeof assetTransferSchema>;
export type ClearanceCompleteInput = z.infer<typeof clearanceCompleteSchema>;
export type ClearanceVerifyInput = z.infer<typeof clearanceVerifySchema>;
