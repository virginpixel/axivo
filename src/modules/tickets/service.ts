import type { Prisma, TicketEventType, TicketStatus } from "@prisma/client";
import { db, type DbClient } from "@/shared/db";
import { nextCounterValue } from "@/shared/counters";
import { recordAudit, type AuditContext } from "@/shared/audit/audit";
import { getSetting, SETTING_KEYS } from "@/shared/settings/settings";
import { publicBaseUrl } from "@/shared/settings/runtime";
import { emailButton, escapeHtmlText } from "@/shared/email/template";
import { storage } from "@/shared/storage/storage";
import { queueNotification, createInAppNotification } from "@/modules/notifications/service";
import type { AuthenticatedUser } from "@/shared/auth/session";
import { AuthorizationError, BusinessRuleError, NotFoundError, ValidationError } from "@/shared/errors";
import { fullName } from "@/shared/utils";
import {
  OPEN_STATUSES,
  PRIORITY_LABELS,
  TICKET_PHOTO_LIMIT,
  TICKET_PHOTO_MAX_MB,
  TICKET_PHOTOS_TOTAL_MB,
  type TicketPriorityValue,
} from "@/modules/tickets/labels";
import type { LoggedTicketInput, TicketInput } from "@/modules/tickets/validators";
import { telegramTicketEvent, type TicketTelegramEvent } from "@/modules/telegram/notify";

/**
 * Ticketing (SDS Doc 26). Tickets have no approvals: a person raises one, IT
 * for that property picks it up, and every step is timed and recorded.
 */

const MODULE = "tickets";

type TicketUser = Pick<AuthenticatedUser, "userId" | "personId" | "displayName" | "companyId" | "systemRoleKey" | "permissions">;

export function isSystemAdmin(user: Pick<AuthenticatedUser, "systemRoleKey">): boolean {
  return user.systemRoleKey === "SYSTEM_ADMINISTRATOR";
}

// ---------------------------------------------------------------------------
// Property access
// ---------------------------------------------------------------------------

/**
 * The properties whose tickets this account can see. System Administrators see
 * every property. Anyone else sees their ticket properties, or their own
 * company when none are set. A scope on data, not a permission (Doc 00 §7).
 */
export async function ticketCompanyIds(user: Pick<TicketUser, "userId" | "companyId" | "systemRoleKey">): Promise<string[]> {
  if (isSystemAdmin(user)) {
    const companies = await db.company.findMany({ where: { deletedAt: null }, select: { id: true } });
    return companies.map((company) => company.id);
  }
  const rows = await db.systemUserTicketCompany.findMany({
    where: { systemUserId: user.userId },
    select: { companyId: true },
  });
  return rows.length > 0 ? rows.map((row) => row.companyId) : [user.companyId];
}

async function canSee(user: TicketUser, companyId: string): Promise<boolean> {
  if (!user.permissions.has("tickets.view")) return false;
  return (await ticketCompanyIds(user)).includes(companyId);
}

async function canWork(user: TicketUser, companyId: string): Promise<boolean> {
  if (!user.permissions.has("tickets.work")) return false;
  return (await ticketCompanyIds(user)).includes(companyId);
}

/** IT accounts that can work tickets for this property. */
export async function eligibleWorkers(companyId: string, client: DbClient = db) {
  const users = await client.systemUser.findMany({
    where: {
      isEnabled: true,
      deletedAt: null,
      person: { isActive: true, deletedAt: null },
      systemRole: { isActive: true, permissions: { some: { permission: "tickets.work" } } },
    },
    include: { person: true, systemRole: true, ticketCompanies: { select: { companyId: true } } },
  });
  return users.filter((user) => {
    if (user.systemRole.key === "SYSTEM_ADMINISTRATOR") return true;
    const scope = user.ticketCompanies.length > 0 ? user.ticketCompanies.map((row) => row.companyId) : [user.person.companyId];
    return scope.includes(companyId);
  });
}

export async function setTicketCompanies(context: AuditContext, systemUserId: string, companyIds: string[]) {
  const user = await db.systemUser.findFirst({ where: { id: systemUserId, deletedAt: null }, include: { person: true } });
  if (!user) throw new NotFoundError("Account not found.");
  const unique = Array.from(new Set(companyIds));
  if (unique.length === 0) throw new ValidationError("Pick at least one property.");
  const companies = await db.company.findMany({ where: { id: { in: unique }, deletedAt: null }, select: { id: true, name: true } });
  if (companies.length !== unique.length) throw new ValidationError("One of those properties no longer exists.");

  await db.$transaction(async (tx) => {
    await tx.systemUserTicketCompany.deleteMany({ where: { systemUserId } });
    await tx.systemUserTicketCompany.createMany({ data: unique.map((companyId) => ({ systemUserId, companyId })) });
    await recordAudit(
      { ...context, companyId: user.person.companyId },
      {
        module: MODULE,
        eventType: "ticket_properties.changed",
        action: `Set ticket properties for "${user.username}": ${companies.map((company) => company.name).join(", ")}`,
        targetType: "system_user",
        targetId: user.id,
        targetLabel: user.username,
      },
      tx,
    );
  });
}

// ---------------------------------------------------------------------------
// Form data
// ---------------------------------------------------------------------------

/** Applications used at a property: its own, plus shared ones used there. */
export async function applicationsForCompany(companyId: string) {
  return db.application.findMany({
    where: {
      deletedAt: null,
      isActive: true,
      OR: [
        { companyId, isShared: false },
        { isShared: true, usedAt: { none: {} } },
        { isShared: true, usedAt: { some: { companyId } } },
      ],
    },
    orderBy: { name: "asc" },
    select: { id: true, name: true, companyId: true },
  });
}

/** Everything the New ticket form needs, for every property at once. */
export async function ticketFormData(personId: string | null) {
  const [companies, categories, locations, assignments] = await Promise.all([
    db.company.findMany({ where: { isActive: true, deletedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    db.ticketCategory.findMany({ where: { isActive: true }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] }),
    db.location.findMany({
      where: { isActive: true, deletedAt: null },
      orderBy: { name: "asc" },
      select: { id: true, name: true, companyId: true },
    }),
    personId
      ? db.assetAssignment.findMany({
          where: { personId, returnedAt: null, deletedAt: null, asset: { deletedAt: null } },
          include: { asset: { select: { id: true, name: true, assetTag: true } } },
          orderBy: { assignedAt: "desc" },
        })
      : Promise.resolve([]),
  ]);
  const applications = await db.application.findMany({
    where: { deletedAt: null, isActive: true },
    orderBy: { name: "asc" },
    select: { id: true, name: true, companyId: true, isShared: true, usedAt: { select: { companyId: true } } },
  });
  return {
    companies,
    categories: categories.map((category) => ({ id: category.id, name: category.name, kind: category.kind })),
    locations,
    applications: applications.map((application) => ({
      id: application.id,
      name: application.name,
      // The properties this application can be picked for.
      companyIds: application.isShared
        ? application.usedAt.length > 0
          ? application.usedAt.map((property) => property.companyId)
          : null
        : [application.companyId],
    })),
    assets: assignments.map((assignment) => ({
      id: assignment.asset.id,
      label: assignment.asset.assetTag ? `${assignment.asset.assetTag} · ${assignment.asset.name}` : assignment.asset.name,
    })),
  };
}

// ---------------------------------------------------------------------------
// Pictures
// ---------------------------------------------------------------------------

export interface SavedPhoto {
  storageKey: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
}

const MIME_BY_EXTENSION: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
};

/** Check the file really is a picture, by its first bytes, not its name. */
export function sniffImage(bytes: Buffer): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (bytes.length >= 6 && (bytes.subarray(0, 6).toString("ascii") === "GIF87a" || bytes.subarray(0, 6).toString("ascii") === "GIF89a")) return "image/gif";
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  return null;
}

export async function savePhotos(files: File[]): Promise<SavedPhoto[]> {
  const real = files.filter((file) => file.size > 0);
  if (real.length === 0) return [];
  if (real.length > TICKET_PHOTO_LIMIT) throw new ValidationError(`Add up to ${TICKET_PHOTO_LIMIT} pictures.`);
  const total = real.reduce((sum, file) => sum + file.size, 0);
  if (total > TICKET_PHOTOS_TOTAL_MB * 1024 * 1024) {
    throw new ValidationError(`The pictures add up to more than ${TICKET_PHOTOS_TOTAL_MB} MB. Add fewer or smaller ones.`);
  }
  const checked: { file: File; bytes: Buffer; extension: string; mimeType: string }[] = [];
  for (const file of real) {
    if (file.size > TICKET_PHOTO_MAX_MB * 1024 * 1024) {
      throw new ValidationError(`${file.name} is bigger than ${TICKET_PHOTO_MAX_MB} MB.`);
    }
    const bytes = Buffer.from(await file.arrayBuffer());
    const mimeType = sniffImage(bytes);
    if (!mimeType) throw new ValidationError(`${file.name} is not a JPG, PNG, WEBP or GIF picture.`);
    const extension = Object.entries(MIME_BY_EXTENSION).find(([, mime]) => mime === mimeType)?.[0] ?? "jpg";
    checked.push({ file, bytes, extension, mimeType });
  }
  const saved: SavedPhoto[] = [];
  for (const item of checked) {
    const stored = await storage.save(item.bytes, item.extension, "tickets");
    saved.push({
      storageKey: stored.storageKey,
      fileName: item.file.name.slice(0, 200) || `picture.${item.extension}`,
      mimeType: item.mimeType,
      fileSize: stored.fileSize,
    });
  }
  return saved;
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

type TicketForNotice = Prisma.TicketGetPayload<{
  include: { requester: true; requestedFor: true; company: true; assignee: { include: { person: true } } };
}>;

const NOTICE_INCLUDE = {
  requester: true,
  requestedFor: true,
  company: true,
  assignee: { include: { person: true } },
} as const;

async function ticketLink(ticketId: string, forIt: boolean): Promise<string> {
  return `${await publicBaseUrl()}${forIt ? "/tickets" : "/me/tickets"}/${ticketId}`;
}

/**
 * Email the requester and the person it is for. The person who made the
 * change is skipped: they can see it already.
 */
async function emailRequester(
  ticket: TicketForNotice,
  templateKey: string,
  variables: Record<string, string>,
  skipPersonId: string | null,
  client: DbClient = db,
) {
  const people = [ticket.requester, ticket.requestedFor].filter(
    (person, index, list): person is NonNullable<typeof person> =>
      !!person && person.isActive && !!person.email && list.findIndex((other) => other?.id === person.id) === index,
  );
  const button = emailButton(await ticketLink(ticket.id, false), "Open ticket");
  for (const person of people) {
    if (person.id === skipPersonId) continue;
    await queueNotification(
      {
        companyId: ticket.companyId,
        eventType: `ticket.${templateKey.replace(/^ticket_/, "")}`,
        templateKey,
        variables: {
          recipientName: escapeHtmlText(person.firstName),
          ticketNumber: ticket.number,
          ticketTitle: escapeHtmlText(ticket.title),
          propertyName: escapeHtmlText(ticket.company.name),
          assigneeName: ticket.assignee ? escapeHtmlText(fullName(ticket.assignee.person)) : "IT",
          ticketButton: button,
          ...variables,
        },
        recipients: [{ email: person.email, name: fullName(person), personId: person.id }],
        entityType: "ticket",
        entityId: ticket.id,
      },
      client,
    );
  }
}

async function alertUser(systemUserId: string | null | undefined, skipUserId: string | null, title: string, body: string, ticketId: string) {
  if (!systemUserId || systemUserId === skipUserId) return;
  await createInAppNotification(systemUserId, title, body, `/tickets/${ticketId}`);
}

function noteHtml(note: string): string {
  return escapeHtmlText(note).replace(/\r?\n/g, "<br/>");
}

// ---------------------------------------------------------------------------
// Raising a ticket
// ---------------------------------------------------------------------------

export async function nextTicketNumber(client: DbClient = db): Promise<string> {
  const year = new Date().getUTCFullYear();
  const value = await nextCounterValue(`ticket:${year}`, client);
  return `TKT-${year}-${String(value).padStart(6, "0")}`;
}

async function checkTicketInput(input: TicketInput, requesterPersonId: string) {
  const company = await db.company.findFirst({ where: { id: input.companyId, isActive: true, deletedAt: null } });
  if (!company) throw new ValidationError(undefined, { companyId: "Pick a property." });

  const category = await db.ticketCategory.findFirst({ where: { id: input.categoryId, isActive: true } });
  if (!category) throw new ValidationError(undefined, { categoryId: "Pick a category." });

  let applicationId: string | null = null;
  let topic: string | null = input.topic ?? null;
  if (category.kind === "APPLICATIONS") {
    if (input.applicationId) {
      const allowed = await applicationsForCompany(company.id);
      if (!allowed.some((application) => application.id === input.applicationId)) {
        throw new ValidationError(undefined, { applicationId: "That application is not used at this property." });
      }
      applicationId = input.applicationId;
      topic = null;
    } else if (!topic) {
      throw new ValidationError(undefined, { applicationId: "Pick the application, or type its name." });
    }
  } else if (category.kind === "OTHER") {
    if (!topic) throw new ValidationError(undefined, { topic: "Type what it is about." });
  } else {
    topic = null;
  }

  if (input.locationId) {
    const location = await db.location.findFirst({ where: { id: input.locationId, companyId: company.id, deletedAt: null } });
    if (!location) throw new ValidationError(undefined, { locationId: "That location is not at this property." });
  }

  if (input.assetId) {
    const asset = await db.asset.findFirst({ where: { id: input.assetId, deletedAt: null } });
    if (!asset) throw new ValidationError(undefined, { assetId: "That device was not found." });
  }

  let requestedForPersonId: string | null = null;
  if (input.requestedForPersonId && input.requestedForPersonId !== requesterPersonId) {
    const person = await db.person.findFirst({ where: { id: input.requestedForPersonId, deletedAt: null, isActive: true } });
    if (!person) throw new ValidationError(undefined, { requestedForPersonId: "That person was not found." });
    requestedForPersonId = person.id;
  }

  let relatedTicketId: string | null = null;
  if (input.relatedTicketId) {
    const related = await db.ticket.findUnique({ where: { id: input.relatedTicketId } });
    if (related) relatedTicketId = related.id;
  }

  return { company, category, applicationId, topic, requestedForPersonId, relatedTicketId };
}

interface CreateOptions {
  /** Set when IT logs the ticket for someone. */
  logged?: Pick<LoggedTicketInput, "requesterPersonId" | "channel" | "priority" | "acknowledge">;
  photos?: SavedPhoto[];
}

export async function createTicket(user: TicketUser, context: AuditContext, input: TicketInput, options: CreateOptions = {}) {
  const logged = options.logged;
  if (logged) {
    if (!(await canWork(user, input.companyId))) {
      throw new AuthorizationError("You can only log tickets for your ticket properties.");
    }
  } else if (!user.permissions.has("tickets.submit")) {
    throw new AuthorizationError();
  }

  let requesterPersonId = user.personId;
  if (logged) {
    const requester = await db.person.findFirst({ where: { id: logged.requesterPersonId, deletedAt: null, isActive: true } });
    if (!requester) throw new ValidationError(undefined, { requesterPersonId: "Pick who the ticket is from." });
    requesterPersonId = requester.id;
  }

  const checked = await checkTicketInput(input, requesterPersonId);
  const now = new Date();
  const acknowledge = !!logged?.acknowledge;

  const ticket = await db.$transaction(async (tx) => {
    const number = await nextTicketNumber(tx);
    const created = await tx.ticket.create({
      data: {
        number,
        companyId: checked.company.id,
        categoryId: checked.category.id,
        applicationId: checked.applicationId,
        topic: checked.topic,
        locationId: input.locationId,
        assetId: input.assetId,
        title: input.title,
        description: input.description,
        priority: logged?.priority ?? "NORMAL",
        channel: logged?.channel ?? "PORTAL",
        requesterPersonId,
        requestedForPersonId: checked.requestedForPersonId,
        loggedByUserId: logged ? user.userId : null,
        relatedTicketId: checked.relatedTicketId,
        status: acknowledge ? "ACKNOWLEDGED" : "NEW",
        assigneeUserId: acknowledge ? user.userId : null,
        acknowledgedAt: acknowledge ? now : null,
      },
    });
    const event = await tx.ticketEvent.create({
      data: {
        ticketId: created.id,
        type: "CREATED",
        toStatus: "NEW",
        actorUserId: user.userId,
        actorPersonId: user.personId,
        actorName: user.displayName,
        data: logged ? { loggedFor: requesterPersonId, channel: logged.channel } : undefined,
      },
    });
    if (options.photos?.length) {
      await tx.ticketAttachment.createMany({
        data: options.photos.map((photo) => ({ ...photo, ticketId: created.id, eventId: event.id })),
      });
    }
    if (acknowledge) {
      await tx.ticketEvent.create({
        data: {
          ticketId: created.id,
          type: "ACKNOWLEDGED",
          fromStatus: "NEW",
          toStatus: "ACKNOWLEDGED",
          actorUserId: user.userId,
          actorPersonId: user.personId,
          actorName: user.displayName,
        },
      });
    }
    await recordAudit(
      { ...context, companyId: created.companyId },
      {
        module: MODULE,
        eventType: "ticket.created",
        action: logged ? `Logged ticket ${number} for someone (${logged.channel})` : `Raised ticket ${number}`,
        targetType: "ticket",
        targetId: created.id,
        targetLabel: number,
      },
      tx,
    );
    return created;
  });

  const full = await db.ticket.findUniqueOrThrow({ where: { id: ticket.id }, include: NOTICE_INCLUDE });
  await emailRequester(full, "ticket_created", {}, null);
  if (acknowledge) await emailRequester(full, "ticket_acknowledged", {}, null);

  if (!acknowledge) {
    const workers = await eligibleWorkers(full.companyId);
    for (const worker of workers) {
      await alertUser(worker.id, user.userId, `New ticket ${full.number}`, `${full.company.name}: ${full.title}`, full.id);
    }
  }
  await telegramTicketEvent({ ticketId: ticket.id, event: "created", actorUserId: user.userId });
  return ticket;
}

// ---------------------------------------------------------------------------
// Status changes
// ---------------------------------------------------------------------------

export type ItAction = "acknowledge" | "start" | "hold" | "resume" | "complete" | "cancel" | "release";

const ACTION_RULES: Record<ItAction, { from: TicketStatus[]; to: TicketStatus; event: TicketEventType; assigneeOnly: boolean; needsNote: boolean }> = {
  acknowledge: { from: ["NEW"], to: "ACKNOWLEDGED", event: "ACKNOWLEDGED", assigneeOnly: false, needsNote: false },
  start: { from: ["ACKNOWLEDGED"], to: "IN_PROGRESS", event: "STARTED", assigneeOnly: true, needsNote: false },
  hold: { from: ["ACKNOWLEDGED", "IN_PROGRESS"], to: "ON_HOLD", event: "ON_HOLD", assigneeOnly: true, needsNote: true },
  resume: { from: ["ON_HOLD"], to: "IN_PROGRESS", event: "RESUMED", assigneeOnly: true, needsNote: false },
  // The completion note is optional; a hold needs its reason (decided 2026-12-21).
  complete: { from: ["ACKNOWLEDGED", "IN_PROGRESS", "ON_HOLD"], to: "COMPLETED", event: "COMPLETED", assigneeOnly: true, needsNote: false },
  cancel: { from: ["NEW", "ACKNOWLEDGED", "IN_PROGRESS", "ON_HOLD"], to: "CANCELLED", event: "CANCELLED", assigneeOnly: false, needsNote: true },
  release: { from: ["ACKNOWLEDGED", "IN_PROGRESS", "ON_HOLD"], to: "NEW", event: "RELEASED", assigneeOnly: false, needsNote: false },
};

/** Seconds spent on hold so far, if the ticket is leaving On hold now. */
function heldSeconds(ticket: { status: TicketStatus; holdStartedAt: Date | null }, now: Date): number {
  if (ticket.status !== "ON_HOLD" || !ticket.holdStartedAt) return 0;
  return Math.max(0, Math.round((now.getTime() - ticket.holdStartedAt.getTime()) / 1000));
}

const TELEGRAM_EVENT: Record<ItAction, TicketTelegramEvent> = {
  acknowledge: "acknowledged",
  start: "started",
  hold: "held",
  resume: "resumed",
  complete: "completed",
  cancel: "cancelled",
  release: "released",
};

export interface ChangeSource {
  source?: "WEB" | "TELEGRAM" | "EMAIL";
}

export async function changeStatus(
  user: TicketUser,
  context: AuditContext,
  ticketId: string,
  action: ItAction,
  note: string | null,
  options: ChangeSource = {},
) {
  const rule = ACTION_RULES[action];
  const ticket = await db.ticket.findUnique({ where: { id: ticketId } });
  if (!ticket) throw new NotFoundError("Ticket not found.");
  if (!(await canWork(user, ticket.companyId))) throw new AuthorizationError("This ticket is not in your ticket properties.");
  if (!rule.from.includes(ticket.status)) {
    throw new BusinessRuleError(
      ticket.status === "NEW" || action !== "acknowledge"
        ? "This ticket has moved on since you opened it. Refresh to see where it is now."
        : "Someone else acknowledged this ticket first.",
    );
  }
  if (rule.assigneeOnly && ticket.assigneeUserId !== user.userId) {
    throw new BusinessRuleError("Only the person this ticket is assigned to can do that. Assign it to yourself first.");
  }
  const trimmed = note?.trim() || null;
  if (rule.needsNote && !trimmed) {
    throw new ValidationError(undefined, { note: "Give a reason." });
  }

  const now = new Date();
  const data: Prisma.TicketUncheckedUpdateInput = { status: rule.to };
  const held = heldSeconds(ticket, now);
  if (held > 0) {
    data.holdSeconds = ticket.holdSeconds + held;
    data.holdStartedAt = null;
  }
  if (action === "acknowledge") {
    data.assigneeUserId = user.userId;
    data.acknowledgedAt = ticket.acknowledgedAt ?? now;
  }
  if (action === "hold") data.holdStartedAt = now;
  if (action === "complete") {
    data.completedAt = now;
    data.firstCompletedAt = ticket.firstCompletedAt ?? now;
  }
  if (action === "cancel") data.cancelledAt = now;
  if (action === "release") data.assigneeUserId = null;

  await db.$transaction(async (tx) => {
    // Guard against two people changing it at once.
    const updated = await tx.ticket.updateMany({ where: { id: ticket.id, status: ticket.status }, data: data as Prisma.TicketUncheckedUpdateManyInput });
    if (updated.count !== 1) {
      throw new BusinessRuleError(
        action === "acknowledge" ? "Someone else acknowledged this ticket first." : "This ticket has moved on since you opened it. Refresh to see where it is now.",
      );
    }
    await tx.ticketEvent.create({
      data: {
        ticketId: ticket.id,
        type: rule.event,
        source: options.source ?? "WEB",
        fromStatus: ticket.status,
        toStatus: rule.to,
        note: trimmed,
        actorUserId: user.userId,
        actorPersonId: user.personId,
        actorName: user.displayName,
      },
    });
    await recordAudit(
      { ...context, companyId: ticket.companyId },
      {
        module: MODULE,
        eventType: `ticket.${action}`,
        action: `${rule.event.toLowerCase().replace(/_/g, " ")} ${ticket.number}`.replace(/^./, (c) => c.toUpperCase()),
        targetType: "ticket",
        targetId: ticket.id,
        targetLabel: ticket.number,
      },
      tx,
    );
  });

  const full = await db.ticket.findUniqueOrThrow({ where: { id: ticket.id }, include: NOTICE_INCLUDE });
  const settings = await getSetting<{ reopenDays: number }>(SETTING_KEYS.TICKET_SETTINGS);
  if (action === "acknowledge") await emailRequester(full, "ticket_acknowledged", {}, null);
  if (action === "hold") await emailRequester(full, "ticket_on_hold", { note: noteHtml(trimmed!) }, null);
  if (action === "complete") {
    await emailRequester(full, "ticket_completed", { note: trimmed ? `<br/>${noteHtml(trimmed)}` : "", reopenDays: String(settings.reopenDays) }, null);
  }
  if (action === "cancel") {
    await emailRequester(full, "ticket_cancelled", { note: noteHtml(trimmed!) }, null);
    await alertUser(ticket.assigneeUserId, user.userId, `Ticket ${ticket.number} was cancelled`, trimmed!, ticket.id);
  }
  await telegramTicketEvent({
    ticketId: ticket.id,
    event: TELEGRAM_EVENT[action],
    actorUserId: user.userId,
    previousAssigneeUserId: ticket.assigneeUserId,
  });
  return full;
}

export async function assignTicket(user: TicketUser, context: AuditContext, ticketId: string, toUserId: string, options: ChangeSource = {}) {
  const ticket = await db.ticket.findUnique({ where: { id: ticketId } });
  if (!ticket) throw new NotFoundError("Ticket not found.");
  if (!(await canWork(user, ticket.companyId))) throw new AuthorizationError("This ticket is not in your ticket properties.");
  if (!OPEN_STATUSES.includes(ticket.status)) throw new BusinessRuleError("Only open tickets can be assigned.");
  if (ticket.assigneeUserId === toUserId) return ticket;
  const workers = await eligibleWorkers(ticket.companyId);
  const target = workers.find((worker) => worker.id === toUserId);
  if (!target) throw new ValidationError(undefined, { assigneeUserId: "That person cannot work tickets for this property." });

  const now = new Date();
  const wasNew = ticket.status === "NEW";
  await db.$transaction(async (tx) => {
    const updated = await tx.ticket.updateMany({
      where: { id: ticket.id, status: ticket.status, assigneeUserId: ticket.assigneeUserId },
      data: {
        assigneeUserId: target.id,
        status: wasNew ? "ACKNOWLEDGED" : ticket.status,
        acknowledgedAt: ticket.acknowledgedAt ?? now,
      },
    });
    if (updated.count !== 1) throw new BusinessRuleError("This ticket has moved on since you opened it. Refresh to see where it is now.");
    await tx.ticketEvent.create({
      data: {
        ticketId: ticket.id,
        type: "ASSIGNED",
        source: options.source ?? "WEB",
        fromStatus: ticket.status,
        toStatus: wasNew ? "ACKNOWLEDGED" : ticket.status,
        actorUserId: user.userId,
        actorPersonId: user.personId,
        actorName: user.displayName,
        data: { toUserId: target.id, toName: fullName(target.person) },
      },
    });
    await recordAudit(
      { ...context, companyId: ticket.companyId },
      {
        module: MODULE,
        eventType: "ticket.assigned",
        action: `Assigned ${ticket.number} to ${fullName(target.person)}`,
        targetType: "ticket",
        targetId: ticket.id,
        targetLabel: ticket.number,
      },
      tx,
    );
  });

  const full = await db.ticket.findUniqueOrThrow({ where: { id: ticket.id }, include: NOTICE_INCLUDE });
  await emailRequester(full, wasNew ? "ticket_acknowledged" : "ticket_reassigned", {}, null);
  await alertUser(target.id, user.userId, `Ticket ${full.number} is assigned to you`, full.title, full.id);
  await telegramTicketEvent({ ticketId: ticket.id, event: "assigned", actorUserId: user.userId, previousAssigneeUserId: ticket.assigneeUserId });
  return full;
}

export async function setPriority(user: TicketUser, context: AuditContext, ticketId: string, priority: TicketPriorityValue) {
  const ticket = await db.ticket.findUnique({ where: { id: ticketId } });
  if (!ticket) throw new NotFoundError("Ticket not found.");
  if (!(await canWork(user, ticket.companyId))) throw new AuthorizationError("This ticket is not in your ticket properties.");
  if (ticket.priority === priority) return;
  await db.$transaction(async (tx) => {
    await tx.ticket.update({ where: { id: ticket.id }, data: { priority } });
    await tx.ticketEvent.create({
      data: {
        ticketId: ticket.id,
        type: "PRIORITY_CHANGED",
        actorUserId: user.userId,
        actorPersonId: user.personId,
        actorName: user.displayName,
        data: { from: ticket.priority, to: priority },
        note: `${PRIORITY_LABELS[ticket.priority]} to ${PRIORITY_LABELS[priority]}`,
      },
    });
    await recordAudit(
      { ...context, companyId: ticket.companyId },
      {
        module: MODULE,
        eventType: "ticket.priority_changed",
        action: `Changed priority of ${ticket.number} from ${PRIORITY_LABELS[ticket.priority]} to ${PRIORITY_LABELS[priority]}`,
        targetType: "ticket",
        targetId: ticket.id,
        targetLabel: ticket.number,
        fieldChanges: [{ field: "priority", previousValue: ticket.priority, newValue: priority }],
      },
      tx,
    );
  });
  await telegramTicketEvent({ ticketId: ticket.id, event: "priority", actorUserId: user.userId });
}

// ---------------------------------------------------------------------------
// Requester actions, and actions both sides share
// ---------------------------------------------------------------------------

function isRequesterSide(ticket: { requesterPersonId: string; requestedForPersonId: string | null }, personId: string): boolean {
  return ticket.requesterPersonId === personId || ticket.requestedForPersonId === personId;
}

/** Can this completed ticket still be reopened? */
export function withinReopenWindow(completedAt: Date | null, reopenDays: number, now = new Date()): boolean {
  if (!completedAt) return false;
  return now.getTime() - completedAt.getTime() <= reopenDays * 24 * 3600 * 1000;
}

export async function reopenTicket(user: TicketUser, context: AuditContext, ticketId: string, note: string, options: ChangeSource = {}) {
  const ticket = await db.ticket.findUnique({ where: { id: ticketId } });
  if (!ticket) throw new NotFoundError("Ticket not found.");
  const asRequester = isRequesterSide(ticket, user.personId);
  if (!asRequester && !(await canWork(user, ticket.companyId))) throw new AuthorizationError();
  if (ticket.status !== "COMPLETED") throw new BusinessRuleError("Only completed tickets can be reopened.");
  const { reopenDays } = await getSetting<{ reopenDays: number }>(SETTING_KEYS.TICKET_SETTINGS);
  if (!withinReopenWindow(ticket.completedAt, reopenDays)) {
    throw new BusinessRuleError(`This ticket was completed more than ${reopenDays} days ago. Raise a new ticket from it instead.`);
  }
  const trimmed = note.trim();
  if (!trimmed) throw new ValidationError(undefined, { note: "Say why it needs another look." });

  // Back to the same IT person, if they can still work this property.
  const workers = await eligibleWorkers(ticket.companyId);
  const keepAssignee = !!ticket.assigneeUserId && workers.some((worker) => worker.id === ticket.assigneeUserId);
  const toStatus: TicketStatus = keepAssignee ? "ACKNOWLEDGED" : "NEW";

  await db.$transaction(async (tx) => {
    const updated = await tx.ticket.updateMany({
      where: { id: ticket.id, status: "COMPLETED" },
      data: {
        status: toStatus,
        assigneeUserId: keepAssignee ? ticket.assigneeUserId : null,
        completedAt: null,
        reopenCount: { increment: 1 },
      },
    });
    if (updated.count !== 1) throw new BusinessRuleError("This ticket has moved on since you opened it. Refresh to see where it is now.");
    await tx.ticketEvent.create({
      data: {
        ticketId: ticket.id,
        type: "REOPENED",
        source: options.source ?? "WEB",
        fromStatus: "COMPLETED",
        toStatus,
        note: trimmed,
        actorUserId: user.userId,
        actorPersonId: user.personId,
        actorName: user.displayName,
      },
    });
    await recordAudit(
      { ...context, companyId: ticket.companyId },
      {
        module: MODULE,
        eventType: "ticket.reopened",
        action: `Reopened ${ticket.number}`,
        targetType: "ticket",
        targetId: ticket.id,
        targetLabel: ticket.number,
      },
      tx,
    );
  });

  const full = await db.ticket.findUniqueOrThrow({ where: { id: ticket.id }, include: NOTICE_INCLUDE });
  await emailRequester(full, "ticket_reopened", { note: noteHtml(trimmed) }, user.personId);
  if (keepAssignee) {
    await alertUser(ticket.assigneeUserId, user.userId, `Ticket ${ticket.number} was reopened`, trimmed, ticket.id);
  } else {
    for (const worker of workers) {
      await alertUser(worker.id, user.userId, `Ticket ${ticket.number} was reopened`, `${full.company.name}: ${full.title}`, ticket.id);
    }
  }
  await telegramTicketEvent({ ticketId: ticket.id, event: "reopened", actorUserId: user.userId, previousAssigneeUserId: ticket.assigneeUserId });
  return full;
}

/** The requester cancelling their own open ticket. IT uses changeStatus. */
export async function cancelOwnTicket(user: TicketUser, context: AuditContext, ticketId: string, note: string | null) {
  const ticket = await db.ticket.findUnique({ where: { id: ticketId } });
  if (!ticket || !isRequesterSide(ticket, user.personId)) throw new NotFoundError("Ticket not found.");
  if (!OPEN_STATUSES.includes(ticket.status)) throw new BusinessRuleError("This ticket is already closed.");
  const now = new Date();
  const trimmed = note?.trim() || null;
  await db.$transaction(async (tx) => {
    const updated = await tx.ticket.updateMany({
      where: { id: ticket.id, status: ticket.status },
      data: {
        status: "CANCELLED",
        cancelledAt: now,
        holdSeconds: ticket.holdSeconds + heldSeconds(ticket, now),
        holdStartedAt: null,
      },
    });
    if (updated.count !== 1) throw new BusinessRuleError("This ticket has moved on since you opened it. Refresh to see where it is now.");
    await tx.ticketEvent.create({
      data: {
        ticketId: ticket.id,
        type: "CANCELLED",
        fromStatus: ticket.status,
        toStatus: "CANCELLED",
        note: trimmed,
        actorUserId: user.userId,
        actorPersonId: user.personId,
        actorName: user.displayName,
      },
    });
    await recordAudit(
      { ...context, companyId: ticket.companyId },
      {
        module: MODULE,
        eventType: "ticket.cancelled",
        action: `Cancelled own ticket ${ticket.number}`,
        targetType: "ticket",
        targetId: ticket.id,
        targetLabel: ticket.number,
      },
      tx,
    );
  });
  const full = await db.ticket.findUniqueOrThrow({ where: { id: ticket.id }, include: NOTICE_INCLUDE });
  await emailRequester(full, "ticket_cancelled", { note: trimmed ? noteHtml(trimmed) : "Cancelled by the requester." }, user.personId);
  await alertUser(ticket.assigneeUserId, user.userId, `Ticket ${ticket.number} was cancelled`, trimmed ?? full.title, ticket.id);
  await telegramTicketEvent({ ticketId: ticket.id, event: "cancelled", actorUserId: user.userId, previousAssigneeUserId: ticket.assigneeUserId });
}

export async function addComment(
  user: TicketUser,
  context: AuditContext,
  ticketId: string,
  input: { note: string; internal: boolean; photos?: SavedPhoto[] },
  options: ChangeSource = {},
) {
  const ticket = await db.ticket.findUnique({ where: { id: ticketId } });
  if (!ticket) throw new NotFoundError("Ticket not found.");
  const asIt = await canWork(user, ticket.companyId);
  const asRequester = isRequesterSide(ticket, user.personId);
  if (!asIt && !asRequester) throw new NotFoundError("Ticket not found.");
  if (input.internal && !asIt) throw new AuthorizationError("Only IT can add internal notes.");

  if (ticket.status === "CANCELLED") throw new BusinessRuleError("This ticket is cancelled.");
  // Completed means closed: reopen it to talk about it again. IT can still
  // add internal notes (decided 2026-12-21).
  if (ticket.status === "COMPLETED" && !(input.internal && asIt)) {
    throw new BusinessRuleError("This ticket is completed. Reopen it to add a comment.");
  }
  if (ticket.status === "COMPLETED") {
    const { reopenDays } = await getSetting<{ reopenDays: number }>(SETTING_KEYS.TICKET_SETTINGS);
    if (!withinReopenWindow(ticket.completedAt, reopenDays)) {
      throw new BusinessRuleError(`This ticket was completed more than ${reopenDays} days ago. Raise a new ticket from it instead.`);
    }
  }
  const note = input.note.trim();
  if (!note && !input.photos?.length) throw new ValidationError(undefined, { note: "Write a comment." });

  // Someone who is both IT and the requester writes as the requester unless
  // the note is internal: the requester side is the more visible one.
  const internal = input.internal && asIt;
  const eventId = await db.$transaction(async (tx) => {
    const event = await tx.ticketEvent.create({
      data: {
        ticketId: ticket.id,
        type: internal ? "INTERNAL_NOTE" : "COMMENT",
        source: options.source ?? "WEB",
        note: note || null,
        internal,
        actorUserId: user.userId,
        actorPersonId: user.personId,
        actorName: user.displayName,
      },
    });
    if (input.photos?.length) {
      await tx.ticketAttachment.createMany({
        data: input.photos.map((photo) => ({ ...photo, ticketId: ticket.id, eventId: event.id, internal })),
      });
    }
    await tx.ticket.update({ where: { id: ticket.id }, data: { updatedAt: new Date() } });
    await recordAudit(
      { ...context, companyId: ticket.companyId },
      {
        module: MODULE,
        eventType: internal ? "ticket.internal_note" : "ticket.comment",
        action: `${internal ? "Added an internal note to" : "Commented on"} ${ticket.number}`,
        targetType: "ticket",
        targetId: ticket.id,
        targetLabel: ticket.number,
      },
      tx,
    );
    return event.id;
  });

  if (internal) return;
  const full = await db.ticket.findUniqueOrThrow({ where: { id: ticket.id }, include: NOTICE_INCLUDE });
  if (asRequester) {
    await alertUser(ticket.assigneeUserId, user.userId, `New comment on ${ticket.number}`, note || "Added pictures.", ticket.id);
    await telegramTicketEvent({ ticketId: ticket.id, event: "requester_comment", actorUserId: user.userId, commentEventId: eventId });
  } else {
    await emailRequester(
      full,
      "ticket_comment",
      { actorName: escapeHtmlText(user.displayName), note: note ? noteHtml(note) : "Added pictures." },
      user.personId,
    );
  }
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export const TICKET_DETAIL_INCLUDE = {
  company: { select: { id: true, name: true } },
  category: true,
  application: { select: { id: true, name: true } },
  location: { select: { id: true, name: true } },
  asset: { select: { id: true, name: true, assetTag: true } },
  requester: { include: { department: { select: { name: true } } } },
  requestedFor: { include: { department: { select: { name: true } } } },
  loggedBy: { include: { person: true } },
  assignee: { include: { person: true } },
  relatedTicket: { select: { id: true, number: true, title: true } },
  followUps: { select: { id: true, number: true, title: true, status: true } },
  events: { orderBy: { createdAt: "asc" }, include: { attachments: true } },
  attachments: { orderBy: { createdAt: "asc" } },
} as const satisfies Prisma.TicketInclude;

export type TicketDetail = Prisma.TicketGetPayload<{ include: typeof TICKET_DETAIL_INCLUDE }>;

/** IT view: everything, including internal notes. */
export async function getTicketForIt(user: TicketUser, ticketId: string): Promise<TicketDetail | null> {
  const ticket = await db.ticket.findUnique({ where: { id: ticketId }, include: TICKET_DETAIL_INCLUDE });
  if (!ticket || !(await canSee(user, ticket.companyId))) return null;
  return ticket;
}

/** Requester view: their own ticket, with internal notes taken out. */
export async function getTicketForRequester(personId: string, ticketId: string): Promise<TicketDetail | null> {
  const ticket = await db.ticket.findUnique({ where: { id: ticketId }, include: TICKET_DETAIL_INCLUDE });
  if (!ticket || !isRequesterSide(ticket, personId)) return null;
  return {
    ...ticket,
    events: ticket.events
      .filter((event) => !event.internal)
      .map((event) => ({ ...event, attachments: event.attachments.filter((attachment) => !attachment.internal) })),
    attachments: ticket.attachments.filter((attachment) => !attachment.internal),
  };
}

export async function listMyTickets(personId: string, closed: boolean) {
  return db.ticket.findMany({
    where: {
      OR: [{ requesterPersonId: personId }, { requestedForPersonId: personId }],
      status: closed ? { in: ["COMPLETED", "CANCELLED"] } : { in: OPEN_STATUSES },
    },
    orderBy: { updatedAt: "desc" },
    take: closed ? 50 : 100,
    include: {
      company: { select: { name: true } },
      category: { select: { name: true } },
      assignee: { include: { person: true } },
    },
  });
}

export type QueueView = "open" | "new" | "mine" | "hold" | "completed" | "cancelled" | "all";

export interface QueueFilter {
  view: QueueView;
  companyId?: string;
  q?: string;
  page: number;
  pageSize: number;
}

export async function listQueue(user: TicketUser, filter: QueueFilter) {
  const scope = await ticketCompanyIds(user);
  const companyIds = filter.companyId && scope.includes(filter.companyId) ? [filter.companyId] : scope;
  const where: Prisma.TicketWhereInput = { companyId: { in: companyIds } };
  switch (filter.view) {
    case "open":
      where.status = { in: OPEN_STATUSES };
      break;
    case "new":
      where.status = "NEW";
      break;
    case "mine":
      where.status = { in: OPEN_STATUSES };
      where.assigneeUserId = user.userId;
      break;
    case "hold":
      where.status = "ON_HOLD";
      break;
    case "completed":
      where.status = "COMPLETED";
      break;
    case "cancelled":
      where.status = "CANCELLED";
      break;
  }
  const q = filter.q?.trim();
  if (q) {
    where.OR = [
      { number: { contains: q, mode: "insensitive" } },
      { title: { contains: q, mode: "insensitive" } },
      { topic: { contains: q, mode: "insensitive" } },
      { requester: { firstName: { contains: q, mode: "insensitive" } } },
      { requester: { lastName: { contains: q, mode: "insensitive" } } },
      { requestedFor: { firstName: { contains: q, mode: "insensitive" } } },
      { requestedFor: { lastName: { contains: q, mode: "insensitive" } } },
      { application: { name: { contains: q, mode: "insensitive" } } },
    ];
  }
  const [rows, total, counts] = await Promise.all([
    db.ticket.findMany({
      where,
      // Open queues: oldest first, so nothing waits forever. Closed: newest first.
      orderBy: ["completed", "cancelled", "all"].includes(filter.view) ? { updatedAt: "desc" } : { createdAt: "asc" },
      skip: (filter.page - 1) * filter.pageSize,
      take: filter.pageSize,
      include: {
        company: { select: { name: true } },
        category: { select: { name: true } },
        application: { select: { name: true } },
        requester: true,
        requestedFor: true,
        assignee: { include: { person: true } },
      },
    }),
    db.ticket.count({ where }),
    db.ticket.groupBy({
      by: ["status"],
      where: { companyId: { in: companyIds }, status: { in: OPEN_STATUSES } },
      _count: true,
    }),
  ]);
  const mine = await db.ticket.count({
    where: { companyId: { in: companyIds }, status: { in: OPEN_STATUSES }, assigneeUserId: user.userId },
  });
  const countOf = (status: TicketStatus) => counts.find((row) => row.status === status)?._count ?? 0;
  return {
    rows,
    total,
    counts: {
      open: OPEN_STATUSES.reduce((sum, status) => sum + countOf(status), 0),
      new: countOf("NEW"),
      hold: countOf("ON_HOLD"),
      mine,
    },
  };
}

// ---------------------------------------------------------------------------
// Settings: categories
// ---------------------------------------------------------------------------

export async function saveCategory(context: AuditContext, input: { id?: string; name: string; isActive: boolean }) {
  const clash = await db.ticketCategory.findFirst({
    where: { name: { equals: input.name, mode: "insensitive" }, ...(input.id ? { id: { not: input.id } } : {}) },
  });
  if (clash) throw new ValidationError(undefined, { name: "There is already a category with this name." });
  if (input.id) {
    const existing = await db.ticketCategory.findUnique({ where: { id: input.id } });
    if (!existing) throw new NotFoundError("Category not found.");
    const updated = await db.ticketCategory.update({ where: { id: input.id }, data: { name: input.name, isActive: input.isActive } });
    await recordAudit(context, {
      module: MODULE,
      eventType: "ticket_category.updated",
      action: `Updated ticket category "${updated.name}"`,
      targetType: "ticket_category",
      targetId: updated.id,
      targetLabel: updated.name,
      fieldChanges: [
        ...(existing.name !== updated.name ? [{ field: "name", previousValue: existing.name, newValue: updated.name }] : []),
        ...(existing.isActive !== updated.isActive ? [{ field: "isActive", previousValue: String(existing.isActive), newValue: String(updated.isActive) }] : []),
      ],
    });
    return updated;
  }
  const last = await db.ticketCategory.aggregate({ _max: { sortOrder: true } });
  const created = await db.ticketCategory.create({
    data: { name: input.name, isActive: input.isActive, sortOrder: (last._max.sortOrder ?? 0) + 1 },
  });
  await recordAudit(context, {
    module: MODULE,
    eventType: "ticket_category.created",
    action: `Added ticket category "${created.name}"`,
    targetType: "ticket_category",
    targetId: created.id,
    targetLabel: created.name,
  });
  return created;
}

export async function moveCategory(context: AuditContext, id: string, direction: "up" | "down") {
  const categories = await db.ticketCategory.findMany({ orderBy: [{ sortOrder: "asc" }, { name: "asc" }] });
  const index = categories.findIndex((category) => category.id === id);
  if (index === -1) throw new NotFoundError("Category not found.");
  const swapWith = direction === "up" ? index - 1 : index + 1;
  if (swapWith < 0 || swapWith >= categories.length) return;
  const reordered = [...categories];
  [reordered[index], reordered[swapWith]] = [reordered[swapWith]!, reordered[index]!];
  await db.$transaction(
    reordered.map((category, order) => db.ticketCategory.update({ where: { id: category.id }, data: { sortOrder: order } })),
  );
  await recordAudit(context, {
    module: MODULE,
    eventType: "ticket_category.reordered",
    action: `Moved ticket category "${categories[index]!.name}" ${direction}`,
    targetType: "ticket_category",
    targetId: id,
    targetLabel: categories[index]!.name,
  });
}

/** Delete a category nobody has used yet; a used one can only be turned off. */
export async function deleteCategory(context: AuditContext, id: string) {
  const category = await db.ticketCategory.findUnique({ where: { id }, include: { _count: { select: { tickets: true } } } });
  if (!category) throw new NotFoundError("Category not found.");
  if (category._count.tickets > 0) throw new BusinessRuleError("Tickets use this category, so it can only be turned off.");
  await db.ticketCategory.delete({ where: { id } });
  await recordAudit(context, {
    module: MODULE,
    eventType: "ticket_category.deleted",
    action: `Deleted ticket category "${category.name}"`,
    targetType: "ticket_category",
    targetId: id,
    targetLabel: category.name,
  });
}

// ---------------------------------------------------------------------------
// Staff access
// ---------------------------------------------------------------------------

/** Usernames for Staff accounts: the email, made unique if needed. */
async function staffUsername(email: string, personId: string, client: DbClient): Promise<string> {
  const base = email.trim().toLowerCase();
  const taken = await client.systemUser.findFirst({ where: { username: { equals: base, mode: "insensitive" } } });
  return taken ? `${base}.${personId.slice(0, 8)}` : base;
}

/**
 * Turn ticket access on for people: a Staff account with no password, who
 * signs in with an email code. People who already have an account are
 * skipped; an existing disabled Staff account is turned back on.
 */
export async function turnOnStaffAccess(context: AuditContext, personIds: string[]) {
  const role = await db.systemRole.findFirst({ where: { key: "STAFF", isActive: true } });
  if (!role) throw new BusinessRuleError("The Staff role is missing. Run the upgrade again.");
  const people = await db.person.findMany({
    where: { id: { in: Array.from(new Set(personIds)) }, deletedAt: null },
    include: { systemUser: { include: { systemRole: true } } },
  });
  const result = { turnedOn: 0, skipped: [] as string[] };
  for (const person of people) {
    const name = fullName(person);
    if (!person.isActive) {
      result.skipped.push(`${name} (inactive)`);
      continue;
    }
    if (!person.email) {
      result.skipped.push(`${name} (no email)`);
      continue;
    }
    if (person.systemUser) {
      if (person.systemUser.systemRole.key === "STAFF" && (!person.systemUser.isEnabled || person.systemUser.deletedAt)) {
        await db.systemUser.update({ where: { id: person.systemUser.id }, data: { isEnabled: true, deletedAt: null } });
        await recordAudit(
          { ...context, companyId: person.companyId },
          {
            module: MODULE,
            eventType: "staff_access.enabled",
            action: `Turned ticket access back on for ${name}`,
            targetType: "system_user",
            targetId: person.systemUser.id,
            targetLabel: person.systemUser.username,
          },
        );
        result.turnedOn += 1;
      } else {
        result.skipped.push(`${name} (already has an account)`);
      }
      continue;
    }
    await db.$transaction(async (tx) => {
      const username = await staffUsername(person.email, person.id, tx);
      const user = await tx.systemUser.create({
        data: {
          personId: person.id,
          username,
          systemRoleId: role.id,
          passwordHash: null,
          createdById: context.actorUserId ?? null,
        },
      });
      await recordAudit(
        { ...context, companyId: person.companyId },
        {
          module: MODULE,
          eventType: "staff_access.created",
          action: `Turned ticket access on for ${name}`,
          targetType: "system_user",
          targetId: user.id,
          targetLabel: username,
        },
        tx,
      );
    });
    result.turnedOn += 1;
  }
  return result;
}

/** Attachment for download, if this user may see it. */
export async function getAttachmentForUser(user: TicketUser, attachmentId: string) {
  const attachment = await db.ticketAttachment.findUnique({ where: { id: attachmentId }, include: { ticket: true } });
  if (!attachment) return null;
  if (await canSee(user, attachment.ticket.companyId)) return attachment;
  if (!attachment.internal && isRequesterSide(attachment.ticket, user.personId)) return attachment;
  return null;
}
