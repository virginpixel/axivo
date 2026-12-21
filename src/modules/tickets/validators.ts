import { z } from "zod";
import { uuidSchema, requiredText, optionalText, nullableUuid } from "@/shared/validation/common";
import { TICKET_CHANNELS, TICKET_PRIORITIES } from "@/modules/tickets/labels";

/** What a person fills in to raise a ticket (Doc 26). */
const ticketFields = z
  .object({
    companyId: uuidSchema,
    categoryId: uuidSchema,
    applicationId: nullableUuid(),
    topic: optionalText(120),
    locationId: nullableUuid(),
    assetId: nullableUuid(),
    title: requiredText("Title", 150),
    description: requiredText("Description", 5000),
    requestedForPersonId: nullableUuid(),
    relatedTicketId: nullableUuid(),
    /** Staff ticked "It is for someone else": then they must pick who. */
    forSomeoneElse: z.boolean().optional(),
  })
  .strict();

export const ticketSchema = ticketFields.superRefine((value, context) => {
  if (value.forSomeoneElse && !value.requestedForPersonId) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["requestedForPersonId"], message: "Pick who it is for, or untick the box." });
  }
});

/** IT logging a ticket for someone who phoned, walked in or emailed. */
export const loggedTicketSchema = ticketFields
  .extend({
    requesterPersonId: uuidSchema,
    channel: z.enum(TICKET_CHANNELS),
    priority: z.enum(TICKET_PRIORITIES),
    acknowledge: z.boolean().default(false),
  })
  .strict();

export const noteSchema = (label: string) => requiredText(label, 2000);

export const ticketCategorySchema = z
  .object({
    id: uuidSchema.optional(),
    name: requiredText("Name", 60),
    isActive: z.boolean().default(true),
  })
  .strict();

export const ticketSettingsSchema = z
  .object({
    reopenDays: z.coerce
      .number({ invalid_type_error: "Enter a number of days." })
      .int("Enter whole days.")
      .min(0, "Enter 0 or more days.")
      .max(90, "Enter 90 days or fewer."),
  })
  .strict();

export type TicketInput = z.infer<typeof ticketSchema>;
export type LoggedTicketInput = z.infer<typeof loggedTicketSchema>;
