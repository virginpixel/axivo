import { z } from "zod";
import { uuidSchema, requiredText, optionalText, nullableUuid } from "@/shared/validation/common";

/** Applications module validation (SDS Doc 08 Ch10). */

export const applicationSchema = z
  .object({
    companyId: uuidSchema,
    name: requiredText("Application name"),
    description: optionalText(),
    allowMultipleAssignments: z.boolean().default(false),
    requiresLicense: z.boolean().default(false),
    isShared: z.boolean().default(false),
    /** Offered in request forms; off keeps it in the register only. */
    requestable: z.boolean().default(true),
    /** Approval chain for items requesting this app; falls back to the form's. */
    workflowId: nullableUuid(),
  })
  .strict();

// ---------------------------------------------------------------------------
// The register side: where an application runs, who supports it, what it costs
// ---------------------------------------------------------------------------

export const HOSTING_TYPES = ["CLOUD", "VENDOR_HOSTED", "ON_PREMISES", "HYBRID"] as const;
export type HostingType = (typeof HOSTING_TYPES)[number];
export const HOSTING_LABELS: Record<HostingType, string> = {
  CLOUD: "Cloud / SaaS",
  VENDOR_HOSTED: "Hosted by the vendor",
  ON_PREMISES: "On our servers",
  HYBRID: "Hybrid",
};
/** Hosting types that run on servers of ours, so the server list applies. */
export const ON_OUR_SERVERS: readonly HostingType[] = ["ON_PREMISES", "HYBRID"];

export const COST_PERIODS = ["MONTHLY", "YEARLY", "ONE_OFF"] as const;
export type CostPeriod = (typeof COST_PERIODS)[number];
export const COST_PERIOD_LABELS: Record<CostPeriod, string> = {
  MONTHLY: "per month",
  YEARLY: "per year",
  ONE_OFF: "one-off",
};

const optionalChoice = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .union([z.enum(values), z.literal(""), z.null()])
    .optional()
    .transform((value) => (value ? value : null));

export const applicationDetailsSchema = z
  .object({
    /** Shared applications only: the properties it is used at. None means all. */
    usedAtCompanyIds: z.array(uuidSchema).max(100).default([]),
    hostingType: optionalChoice(HOSTING_TYPES),
    /** Servers it runs on; kept only when it is hosted on our servers. */
    serverIds: z.array(uuidSchema).max(200).default([]),
    loginUrl: optionalText(500),
    vendorId: nullableUuid(),
    contactName: optionalText(150),
    contactEmail: optionalText(254),
    contactPhone: optionalText(50),
    /** Typed in, it takes the place of the linked contracts' cost. */
    costAmount: z
      .union([z.number(), z.string()])
      .nullish()
      .transform((value, ctx) => {
        if (value === null || value === undefined || String(value).trim() === "") return null;
        const amount = Number(value);
        if (!Number.isFinite(amount) || amount < 0) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Enter an amount of 0 or more." });
          return z.NEVER;
        }
        return Math.round(amount * 100) / 100;
      }),
    costCurrency: optionalText(10),
    costPeriod: optionalChoice(COST_PERIODS),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.loginUrl && !/^https?:\/\/\S+$/i.test(value.loginUrl)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["loginUrl"], message: "Start the link with http:// or https://." });
    }
    if (value.contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.contactEmail)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["contactEmail"], message: "Enter a valid email address." });
    }
    if (value.costAmount !== null) {
      if (!value.costCurrency) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["costCurrency"], message: "Pick the currency." });
      if (!value.costPeriod) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["costPeriod"], message: "Say how often it is paid." });
    }
  });

export const applicationContractSchema = z
  .object({ applicationId: uuidSchema, contractId: uuidSchema })
  .strict();

export const applicationBudgetLineSchema = z
  .object({ applicationId: uuidSchema, budgetLineId: uuidSchema })
  .strict();

export type ApplicationDetailsInput = z.infer<typeof applicationDetailsSchema>;

export const applicationRoleSchema = z
  .object({
    applicationId: uuidSchema,
    name: requiredText("Role name", 100),
    description: optionalText(),
  })
  .strict();

export const credentialFieldTypeSchema = z.enum([
  "TEXT",
  "URL",
  "NUMBER",
  "EMAIL",
  "COMPANY_CODE",
  "TENANT_ID",
  "API_ENDPOINT",
  "NOTES",
]);

export const credentialFieldSchema = z
  .object({
    applicationId: uuidSchema,
    fieldName: requiredText("Field name", 100),
    fieldType: credentialFieldTypeSchema,
    isRequired: z.boolean().default(false),
    displayOrder: z.coerce.number().int().min(0).default(0),
    helpText: optionalText(500),
  })
  .strict();

export const assignmentSchema = z
  .object({
    personId: uuidSchema,
    applicationId: uuidSchema,
    applicationRoleId: uuidSchema.optional().or(z.literal("").transform(() => undefined)),
    username: optionalText(200),
    notes: optionalText(),
  })
  .strict();

export const assignmentStatusSchema = z.enum(["PENDING", "ACTIVE", "SUSPENDED", "REMOVED"]);

export const updateAssignmentSchema = z
  .object({
    username: optionalText(200),
    applicationRoleId: uuidSchema.optional().or(z.literal("").transform(() => undefined)),
    notes: optionalText(),
  })
  .strict();

export const removeAssignmentSchema = z
  .object({
    assignmentId: uuidSchema,
    reason: requiredText("Removal reason", 500),
  })
  .strict();

export type ApplicationInput = z.infer<typeof applicationSchema>;
export type ApplicationRoleInput = z.infer<typeof applicationRoleSchema>;
export type CredentialFieldInput = z.infer<typeof credentialFieldSchema>;
export type AssignmentInput = z.infer<typeof assignmentSchema>;
export type UpdateAssignmentInput = z.infer<typeof updateAssignmentSchema>;
