"use server";

import { assertInCompany, requireAllInScope, requireInScope } from "@/shared/auth/scope";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission, requireUser } from "@/shared/auth/guard";
import { ok, toActionError, type ActionResult } from "@/shared/errors";
import { parseInput as parse, uuidSchema } from "@/shared/validation/common";
import { setSetting, SETTING_KEYS } from "@/shared/settings/settings";
import * as service from "@/modules/tickets/service";
import {
  loggedTicketSchema,
  noteSchema,
  ticketCategorySchema,
  ticketSchema,
  ticketSettingsSchema,
} from "@/modules/tickets/validators";
import { TICKET_PRIORITIES } from "@/modules/tickets/labels";

/** Ticketing actions (Doc 26). Pictures arrive as FormData next to a JSON payload. */

function payloadFrom(formData: FormData): unknown {
  const raw = formData.get("payload");
  if (typeof raw !== "string") return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function photosFrom(formData: FormData): File[] {
  return formData.getAll("photos").filter((value): value is File => value instanceof File);
}

function refresh(ticketId?: string) {
  revalidatePath("/tickets");
  revalidatePath("/me", "layout");
  if (ticketId) revalidatePath(`/tickets/${ticketId}`);
}

export async function raiseTicketAction(formData: FormData): Promise<ActionResult<{ id: string; number: string }>> {
  try {
    const { user, audit } = await requirePermission("tickets.submit");
    const input = parse(ticketSchema, payloadFrom(formData));
    const photos = await service.savePhotos(photosFrom(formData));
    const ticket = await service.createTicket(user, audit, input, { photos });
    refresh();
    return ok({ id: ticket.id, number: ticket.number });
  } catch (error) {
    return toActionError(error);
  }
}

export async function logTicketAction(formData: FormData): Promise<ActionResult<{ id: string; number: string }>> {
  try {
    const { user, audit } = await requirePermission("tickets.work");
    const input = parse(loggedTicketSchema, payloadFrom(formData));
    const photos = await service.savePhotos(photosFrom(formData));
    const { requesterPersonId, channel, priority, acknowledge, ...ticket } = input;
    const created = await service.createTicket(user, audit, ticket, {
      photos,
      logged: { requesterPersonId, channel, priority, acknowledge },
    });
    refresh();
    return ok({ id: created.id, number: created.number });
  } catch (error) {
    return toActionError(error);
  }
}

const statusSchema = z
  .object({
    ticketId: uuidSchema,
    action: z.enum(["acknowledge", "start", "hold", "resume", "complete", "cancel", "release"]),
    note: z.string().max(2000).nullish(),
  })
  .strict();

export async function changeTicketStatusAction(raw: unknown): Promise<ActionResult<undefined>> {
  try {
    const { user, audit } = await requirePermission("tickets.work");
    const input = parse(statusSchema, raw);
    await service.changeStatus(user, audit, input.ticketId, input.action, input.note ?? null);
    refresh(input.ticketId);
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function assignTicketAction(raw: unknown): Promise<ActionResult<undefined>> {
  try {
    const { user, audit } = await requirePermission("tickets.work");
    const input = parse(z.object({ ticketId: uuidSchema, assigneeUserId: uuidSchema }).strict(), raw);
    await service.assignTicket(user, audit, input.ticketId, input.assigneeUserId);
    refresh(input.ticketId);
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function setTicketPriorityAction(raw: unknown): Promise<ActionResult<undefined>> {
  try {
    const { user, audit } = await requirePermission("tickets.work");
    const input = parse(z.object({ ticketId: uuidSchema, priority: z.enum(TICKET_PRIORITIES) }).strict(), raw);
    await service.setPriority(user, audit, input.ticketId, input.priority);
    refresh(input.ticketId);
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function reopenTicketAction(raw: unknown): Promise<ActionResult<undefined>> {
  try {
    const { user, audit } = await requireUser();
    const input = parse(z.object({ ticketId: uuidSchema, note: noteSchema("Reason") }).strict(), raw);
    await service.reopenTicket(user, audit, input.ticketId, input.note);
    refresh(input.ticketId);
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function cancelOwnTicketAction(raw: unknown): Promise<ActionResult<undefined>> {
  try {
    const { user, audit } = await requireUser();
    const input = parse(z.object({ ticketId: uuidSchema, note: z.string().max(2000).nullish() }).strict(), raw);
    await service.cancelOwnTicket(user, audit, input.ticketId, input.note ?? null);
    refresh(input.ticketId);
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function addTicketCommentAction(formData: FormData): Promise<ActionResult<undefined>> {
  try {
    const { user, audit } = await requireUser();
    const input = parse(
      z.object({ ticketId: uuidSchema, note: z.string().max(4000).default(""), internal: z.boolean().default(false) }).strict(),
      payloadFrom(formData),
    );
    const photos = await service.savePhotos(photosFrom(formData));
    await service.addComment(user, audit, input.ticketId, { note: input.note, internal: input.internal, photos });
    refresh(input.ticketId);
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

// Settings ------------------------------------------------------------------

export async function saveTicketCategoryAction(raw: unknown): Promise<ActionResult<undefined>> {
  try {
    const { audit } = await requirePermission("tickets.manage");
    await service.saveCategory(audit, parse(ticketCategorySchema, raw));
    revalidatePath("/settings");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function moveTicketCategoryAction(raw: unknown): Promise<ActionResult<undefined>> {
  try {
    const { audit } = await requirePermission("tickets.manage");
    const input = parse(z.object({ id: uuidSchema, direction: z.enum(["up", "down"]) }).strict(), raw);
    await service.moveCategory(audit, input.id, input.direction);
    revalidatePath("/settings");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function deleteTicketCategoryAction(id: string): Promise<ActionResult<undefined>> {
  try {
    const { audit } = await requirePermission("tickets.manage");
    await service.deleteCategory(audit, parse(uuidSchema, id));
    revalidatePath("/settings");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function saveTicketSettingsAction(raw: unknown): Promise<ActionResult<undefined>> {
  try {
    const { audit } = await requirePermission("tickets.manage");
    const input = parse(ticketSettingsSchema, raw);
    await setSetting(audit, { key: SETTING_KEYS.TICKET_SETTINGS, value: input, category: "tickets" });
    revalidatePath("/settings");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function setTicketCompaniesAction(raw: unknown): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("tickets.manage");
    const input = parse(z.object({ systemUserId: uuidSchema, companyIds: z.array(uuidSchema).max(100) }).strict(), raw);
    // Covering other properties widens what someone sees, so only within yours
    // unless you are a System Administrator.
    await requireInScope(user, "systemUser", input.systemUserId);
    for (const companyId of input.companyIds) assertInCompany(user, companyId, "Company");
    await service.setTicketCompanies(audit, input.systemUserId, input.companyIds);
    revalidatePath("/people", "layout");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function turnOnStaffAccessAction(raw: unknown): Promise<ActionResult<{ turnedOn: number; skipped: string[] }>> {
  try {
    const { audit, user } = await requirePermission("people.accounts.manage");
    const input = parse(z.object({ personIds: z.array(uuidSchema).min(1, "Pick at least one person.").max(500) }).strict(), raw);
    await requireAllInScope(user, "person", input.personIds);
    const result = await service.turnOnStaffAccess(audit, input.personIds);
    revalidatePath("/people", "layout");
    return ok(result);
  } catch (error) {
    return toActionError(error);
  }
}
