import type { Prisma } from "@prisma/client";
import { db, type DbClient } from "@/shared/db";
import { recordAudit, diffRecords, type AuditContext } from "@/shared/audit/audit";
import { BusinessRuleError, ConflictError, NotFoundError, ValidationError } from "@/shared/errors";
import { isUsableAt } from "@/shared/auth/sharing";
import { countOf, formatDate, fullName } from "@/shared/utils";
import { removeLicenseAssignment } from "./service";
import { warnIfAccountIsPrimary, warnIfPrimaryIsShared } from "./shared-email";
import type { AccountChecks, LeaveSharedAccountInput, SharedAccountInput } from "./validators";

/**
 * Shared accounts (SDS Doc 10 Ch4): a mailbox or sign-in several people use,
 * such as a reservations inbox. It holds license seats of its own and lists
 * everyone who uses it, all of them equal.
 *
 * One nobody uses can be on hold: its sign-in is blocked and it keeps its
 * licenses until a replacement gets it. A leaver's own mailbox becomes one of
 * these when their clearance keeps its license.
 */

const MODULE = "licenses";
const HELD = { deletedAt: null, status: { in: ["PENDING", "ACTIVE", "SUSPENDED"] } } satisfies Prisma.LicenseAssignmentWhereInput;

/** Days on hold before the list calls an account out: it costs a license every month. */
export const HOLD_REVIEW_DAYS = 60;
const DAY = 86_400_000;

export function daysOnHold(heldSince: Date, now: Date = new Date()): number {
  return Math.max(0, Math.floor((now.getTime() - heldSince.getTime()) / DAY));
}

/** Accounts on hold for longer than {@link HOLD_REVIEW_DAYS}. */
export function overdueHoldWhere(now: Date = new Date()): Prisma.SharedAccountWhereInput {
  return { deletedAt: null, isActive: true, heldSince: { lte: new Date(now.getTime() - HOLD_REVIEW_DAYS * DAY) } };
}

/** Accounts on hold that somebody in this position, and department, could take over. */
export function heldForPosition(person: { companyId: string; departmentId: string | null; positionId: string | null }) {
  if (!person.positionId) return Promise.resolve([]);
  return db.sharedAccount.findMany({
    where: {
      deletedAt: null,
      isActive: true,
      heldSince: { not: null },
      companyId: person.companyId,
      heldPositionId: person.positionId,
      // The same position can exist in two departments.
      OR: [{ departmentId: null }, ...(person.departmentId ? [{ departmentId: person.departmentId }] : [])],
    },
    orderBy: { heldSince: "asc" },
    include: {
      licenseAssignments: {
        where: HELD,
        include: { license: { select: { name: true, companyId: true, isShared: true, usedAt: { select: { companyId: true } } } } },
      },
    },
  });
}

/** Who a seat belongs to: a person, or a shared account. */
export type SeatHolder = {
  person?: { firstName: string; lastName: string } | null;
  sharedAccount?: { name: string } | null;
};

export function holderName(seat: SeatHolder): string {
  return seat.person ? fullName(seat.person) : (seat.sharedAccount?.name ?? "Unknown");
}

const names = (people: { firstName: string; lastName: string }[]) => {
  const list = people.map((person) => fullName(person));
  return list.length < 2 ? (list[0] ?? "nobody") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;
};

type Account = { id: string; name: string; companyId: string };

function audit(
  context: AuditContext,
  tx: DbClient,
  account: Account,
  eventType: string,
  action: string,
  fieldChanges?: ReturnType<typeof diffRecords>,
) {
  return recordAudit(
    { ...context, companyId: account.companyId },
    { module: MODULE, eventType: `shared_account.${eventType}`, action, targetType: "shared_account", targetId: account.id, targetLabel: account.name, fieldChanges },
    tx,
  );
}

/**
 * Somebody coming off an account still knows its password, so IT confirms the
 * resets first. Returns the confirmation as a sentence for the records.
 */
function confirmReset(checks: AccountChecks | undefined, remaining: { firstName: string; lastName: string }[]): string {
  if (checks?.neverHadAccess) return "Listed by mistake; they never had the sign-in details.";
  if (!checks?.passwordReset || !checks.mfaReset || (remaining.length > 0 && !checks.detailsGiven)) {
    throw new ValidationError("Confirm each step first.", { checks: "Tick each step once it is done." });
  }
  return remaining.length > 0
    ? `Password and MFA reset. New details given to ${names(remaining)}.`
    : "Password and MFA reset.";
}

function confirmBlocked(checks: AccountChecks | undefined): void {
  if (!checks?.signInBlocked) {
    throw new ValidationError("Confirm each step first.", { checks: "Tick this once sign-in is blocked." });
  }
}

/** Free every seat the account holds; the names of the licenses, for the records. */
async function freeSeats(context: AuditContext, tx: DbClient, sharedAccountId: string): Promise<string> {
  const seats = await tx.licenseAssignment.findMany({
    where: { ...HELD, sharedAccountId },
    include: { license: { select: { name: true } } },
  });
  for (const seat of seats) await removeLicenseAssignment(context, seat.id, undefined, tx);
  return seats.length > 0 ? `Licenses freed: ${seats.map((seat) => seat.license.name).join(", ")}.` : "It held no license.";
}

/** Move seats to a new holder. Nothing is freed in between, so no free seat is needed. */
async function moveSeats(
  context: AuditContext,
  tx: DbClient,
  seatIds: string[],
  to: { personId: string } | { sharedAccountId: string },
  toName: string,
) {
  const now = new Date();
  for (const id of seatIds) {
    const seat = await tx.licenseAssignment.findUniqueOrThrow({
      where: { id },
      include: { license: { select: { name: true, companyId: true } }, person: true, sharedAccount: true },
    });
    // Somebody may have removed it since the page was opened.
    const ended = await tx.licenseAssignment.updateMany({
      where: { id, ...HELD },
      data: { status: "REMOVED", removedAt: now, removedById: context.actorUserId ?? null },
    });
    if (ended.count !== 1) throw new ConflictError();
    const next = await tx.licenseAssignment.create({
      data: {
        licenseId: seat.licenseId,
        ...to,
        status: seat.status,
        assignedAt: now,
        assignedById: context.actorUserId ?? null,
        assignedByLabel: context.actorName ?? context.actorLabel,
      },
    });
    await recordAudit(
      { ...context, companyId: seat.license.companyId },
      {
        module: MODULE,
        eventType: "license_assignment.moved",
        action: `Moved "${seat.license.name}" from ${holderName(seat)} to ${toName}`,
        targetType: "license_assignment",
        targetId: next.id,
        targetLabel: seat.license.name,
      },
      tx,
    );
  }
}

async function addUsers(context: AuditContext, tx: DbClient, sharedAccountId: string, personIds: string[]) {
  if (personIds.length === 0) return;
  await tx.sharedAccountUser.createMany({
    data: personIds.map((personId) => ({ sharedAccountId, personId, startedById: context.actorUserId ?? null })),
  });
}

/** Somebody else may have taken them off in the meantime. */
async function endUsers(context: AuditContext, tx: DbClient, sharedAccountId: string, personIds: string[]) {
  const ended = await tx.sharedAccountUser.updateMany({
    where: { sharedAccountId, personId: { in: personIds }, endedAt: null },
    data: { endedAt: new Date(), endedById: context.actorUserId ?? null },
  });
  if (ended.count !== personIds.length) throw new ConflictError();
}

/** The account with everyone on it now. */
async function findAccount(id: string, client: DbClient = db) {
  const account = await client.sharedAccount.findFirst({
    where: { id, deletedAt: null },
    include: {
      users: { where: { endedAt: null }, orderBy: { startedAt: "asc" }, include: { person: true } },
      licenseAssignments: {
        where: HELD,
        include: { license: { include: { usedAt: { select: { companyId: true } } } } },
      },
    },
  });
  if (!account) throw new NotFoundError("Shared account not found.");
  return account;
}

/** People who may be put on an account: those who still work here. */
async function findNewUsers(ids: string[]) {
  const people = await db.person.findMany({ where: { id: { in: ids }, deletedAt: null, isActive: true } });
  if (people.length !== ids.length) {
    throw new ValidationError(undefined, { userIds: "Pick people who still work here." });
  }
  return people;
}

async function check(input: SharedAccountInput, id?: string) {
  const [company, department, position, duplicate] = await Promise.all([
    db.company.findFirst({ where: { id: input.companyId, deletedAt: null } }),
    input.departmentId
      ? db.department.findFirst({ where: { id: input.departmentId, companyId: input.companyId, deletedAt: null } })
      : null,
    input.heldPositionId
      ? db.position.findFirst({ where: { id: input.heldPositionId, companyId: input.companyId, deletedAt: null } })
      : null,
    db.sharedAccount.findFirst({
      where: {
        companyId: input.companyId,
        email: { equals: input.email, mode: "insensitive" },
        deletedAt: null,
        ...(id ? { id: { not: id } } : {}),
      },
    }),
  ]);
  const errors: Record<string, string> = {};
  if (!company) errors.companyId = "Pick a company from the list.";
  if (input.departmentId && !department) errors.departmentId = "Pick a department of this company.";
  if (input.onHold && input.heldPositionId && !position) errors.heldPositionId = "Pick a position of this company.";
  if (duplicate) {
    errors.email = duplicate.isActive
      ? "A shared account with this email already exists in this company."
      : "A closed shared account has this email. Reopen that one instead.";
  }
  if (Object.keys(errors).length > 0) throw new ValidationError(undefined, errors);
}

const accountFields = (input: SharedAccountInput) => ({
  companyId: input.companyId,
  departmentId: input.departmentId,
  name: input.name,
  email: input.email,
});

export async function createSharedAccount(context: AuditContext, input: SharedAccountInput) {
  await check(input);
  const users = await findNewUsers(input.userIds);
  await warnIfAccountIsPrimary(input, null, input.sharedEmailOk);
  return db.$transaction(async (tx) => {
    const account = await tx.sharedAccount.create({
      data: {
        ...accountFields(input),
        ...(input.onHold ? { heldSince: input.heldSince ?? new Date(), heldPositionId: input.heldPositionId } : {}),
        createdById: context.actorUserId ?? null,
      },
    });
    await addUsers(context, tx, account.id, input.userIds);
    await audit(
      context, tx, account, "created",
      `Created shared account "${account.name}" (${account.email}), ` +
        (input.onHold ? "on hold for a replacement" : users.length > 0 ? `used by ${names(users)}` : "with nobody listed yet"),
    );
    return account;
  });
}

export async function updateSharedAccount(context: AuditContext, id: string, input: SharedAccountInput) {
  const existing = await findAccount(id);
  if (!existing.isActive) throw new BusinessRuleError(`"${existing.name}" is closed. Reopen it before changing it.`);
  await check(input, id);
  // Its seats have to be ones the new company may use.
  const blocked = existing.licenseAssignments.filter((seat) => !isUsableAt(seat.license, input.companyId));
  if (input.companyId !== existing.companyId && blocked.length > 0) {
    throw new ValidationError(undefined, {
      companyId: `It holds licenses this company cannot use: ${blocked.map((seat) => seat.license.name).join(", ")}. Remove them first.`,
    });
  }

  // Somebody already on it can stay after leaving, until their clearance or IT
  // takes them off, so that the rest can still be corrected.
  const current = existing.users.map((user) => user.person);
  const removed = current.filter((person) => !input.userIds.includes(person.id));
  const stayed = current.filter((person) => input.userIds.includes(person.id));
  const added = await findNewUsers(input.userIds.filter((userId) => !current.some((person) => person.id === userId)));
  const remaining = [...stayed, ...added];

  let confirmation = "";
  if (removed.length > 0) {
    if (input.onHold) confirmBlocked(input.checks);
    else confirmation = confirmReset(input.checks, remaining);
  }
  await warnIfAccountIsPrimary(
    input,
    { email: existing.email, onHold: !!existing.heldSince, userIds: current.map((person) => person.id) },
    input.sharedEmailOk,
  );
  const startsHold = input.onHold && !existing.heldSince;
  // The form only knows the day, so the same day is no change.
  const day = (date: Date | null) => date?.toISOString().slice(0, 10);
  const heldSince = !input.heldSince || day(input.heldSince) === day(existing.heldSince)
    ? (existing.heldSince ?? new Date())
    : input.heldSince;
  const lastUser = startsHold && removed.length === 1 ? removed[0]! : null;

  return db.$transaction(async (tx) => {
    const account = await tx.sharedAccount.update({
      where: { id },
      data: {
        ...accountFields(input),
        heldSince: input.onHold ? heldSince : null,
        heldFromId: input.onHold ? (startsHold ? (lastUser?.id ?? null) : existing.heldFromId) : null,
        heldPositionId: input.onHold
          ? (input.heldPositionId ?? (lastUser?.companyId === input.companyId ? lastUser.positionId : null))
          : null,
        updatedById: context.actorUserId ?? null,
      },
    });
    if (removed.length > 0) await endUsers(context, tx, id, removed.map((person) => person.id));
    await addUsers(context, tx, id, added.map((person) => person.id));

    if (removed.length > 0 && !input.onHold) {
      await audit(context, tx, account, "users_changed", `Took ${names(removed)} off shared account "${account.name}". ${confirmation}`);
    }
    const offHold = !input.onHold && !!existing.heldSince;
    if (added.length > 0 && !offHold) {
      await audit(context, tx, account, "users_changed", `Added ${names(added)} to shared account "${account.name}"`);
    }
    if (startsHold) {
      await audit(
        context, tx, account, "held",
        `Put shared account "${account.name}" on hold for a replacement` +
          (removed.length > 0 ? `. ${names(removed)} no longer use${removed.length === 1 ? "s" : ""} it and sign-in is blocked.` : ""),
      );
    } else if (offHold) {
      await audit(
        context, tx, account, "hold_ended",
        `Took shared account "${account.name}" off hold` + (added.length > 0 ? `, now used by ${names(added)}` : ""),
      );
    }
    const changes = diffRecords(
      existing as unknown as Record<string, unknown>,
      account as unknown as Record<string, unknown>,
      ["name", "email", "companyId", "departmentId", ...(startsHold || !input.onHold ? [] : ["heldSince", "heldPositionId"])],
    );
    if (changes.length > 0)
      await audit(
        context, tx, account, "updated",
        `Updated shared account "${account.name}"` + (existing.email === account.email ? "" : `. Email changed from ${existing.email} to ${account.email}.`),
        changes,
      );
    return account;
  });
}

/** Nobody needs it any more: everyone comes off it and its licenses are free again. */
export async function closeSharedAccount(context: AuditContext, id: string, checks: AccountChecks) {
  const account = await findAccount(id);
  if (!account.isActive) throw new BusinessRuleError(`"${account.name}" is already closed.`);
  confirmBlocked(checks);
  await db.$transaction((tx) => close(context, tx, account));
}

async function close(context: AuditContext, tx: DbClient, account: Awaited<ReturnType<typeof findAccount>>) {
  if (account.users.length > 0) await endUsers(context, tx, account.id, account.users.map((user) => user.personId));
  const freed = await freeSeats(context, tx, account.id);
  await tx.sharedAccount.update({
    where: { id: account.id },
    data: { isActive: false, heldSince: null, heldFromId: null, heldPositionId: null, updatedById: context.actorUserId ?? null },
  });
  await audit(context, tx, account, "closed", `Closed shared account "${account.name}". Sign-in is blocked. ${freed}`);
  return freed;
}

/** Back into use with nobody on it and no licenses, for one closed or given away too soon. */
export async function reopenSharedAccount(context: AuditContext, id: string) {
  const account = await findAccount(id);
  if (account.isActive) throw new BusinessRuleError(`"${account.name}" is already open.`);
  await db.$transaction(async (tx) => {
    await tx.sharedAccount.update({
      where: { id },
      data: { isActive: true, givenToId: null, givenAt: null, updatedById: context.actorUserId ?? null },
    });
    await audit(context, tx, account, "reopened", `Reopened shared account "${account.name}"`);
  });
}

/**
 * Give an account on hold to one person as their own: they get its
 * licenses, and its new address becomes their primary email. The account is
 * then finished here, with a record of who has it now. A mailbox several
 * people will read is taken off hold with {@link updateSharedAccount} instead.
 */
export async function giveSharedAccount(context: AuditContext, id: string, input: { personId: string; email: string; sharedEmailOk?: boolean }) {
  const [account, person] = await Promise.all([
    findAccount(id),
    db.person.findFirst({ where: { id: input.personId, deletedAt: null } }),
  ]);
  if (!account.isActive || !account.heldSince) throw new BusinessRuleError(`"${account.name}" is not on hold.`);
  if (!person?.isActive) throw new ValidationError(undefined, { personId: "Pick someone who still works here." });

  const company = await db.company.findUniqueOrThrow({ where: { id: person.companyId }, select: { name: true } });
  const blocked = account.licenseAssignments.filter((seat) => !isUsableAt(seat.license, person.companyId));
  if (blocked.length > 0) {
    throw new ValidationError(undefined, {
      personId: `${company.name} cannot use ${blocked.map((seat) => seat.license.name).join(", ")}. Share the license with it first.`,
    });
  }
  const already = await db.licenseAssignment.findMany({
    where: { ...HELD, personId: person.id, licenseId: { in: account.licenseAssignments.map((seat) => seat.licenseId) } },
    include: { license: { select: { name: true } } },
  });
  if (already.length > 0) {
    throw new ValidationError(undefined, {
      personId: `${fullName(person)} already has ${already.map((seat) => seat.license.name).join(", ")}. Remove that first, or give it as a shared mailbox instead.`,
    });
  }
  const emailChanged = person.email.toLowerCase() !== input.email.toLowerCase();
  if (emailChanged) {
    const taken = await db.person.findFirst({
      where: { companyId: person.companyId, email: { equals: input.email, mode: "insensitive" }, deletedAt: null, id: { not: person.id } },
    });
    if (taken) {
      throw new ValidationError(undefined, { email: `This is still the primary email of ${fullName(taken)}. Change it on their profile first.` });
    }
    await warnIfPrimaryIsShared(input.email, person.id, input.sharedEmailOk);
  }

  await db.$transaction(async (tx) => {
    // Two people giving it away at once must not both succeed.
    const claimed = await tx.sharedAccount.updateMany({
      where: { id, isActive: true, heldSince: { not: null } },
      data: {
        isActive: false, heldSince: null, heldPositionId: null,
        givenToId: person.id, givenAt: new Date(), updatedById: context.actorUserId ?? null,
      },
    });
    if (claimed.count !== 1) throw new ConflictError();
    await moveSeats(context, tx, account.licenseAssignments.map((seat) => seat.id), { personId: person.id }, fullName(person));
    if (emailChanged) {
      await tx.person.update({ where: { id: person.id }, data: { email: input.email, updatedById: context.actorUserId ?? null } });
      await recordAudit(
        { ...context, companyId: person.companyId },
        {
          module: "people",
          eventType: "person.updated",
          action: `Changed the primary email of ${fullName(person)}: they took over "${account.name}"`,
          targetType: "person",
          targetId: person.id,
          targetLabel: fullName(person),
          fieldChanges: [{ field: "email", previousValue: person.email, newValue: input.email }],
        },
        tx,
      );
    }
    const licenses = account.licenseAssignments.map((seat) => seat.license.name).join(", ");
    await audit(
      context, tx, account, "given",
      `Gave "${account.name}" (${account.email}) to ${fullName(person)}, now ${input.email}` + (licenses ? `, with ${licenses}` : ""),
    );
  });
}

/** Refused while it holds a license, the same as deleting a person. */
export async function deleteSharedAccount(context: AuditContext, id: string) {
  const account = await findAccount(id);
  const seats = account.licenseAssignments.length;
  if (seats > 0) {
    throw new BusinessRuleError(`"${account.name}" still holds ${countOf(seats, "license")}. Close it or remove the licenses before deleting it.`);
  }
  await db.$transaction(async (tx) => {
    await tx.sharedAccountUser.updateMany({
      where: { sharedAccountId: id, endedAt: null },
      data: { endedAt: new Date(), endedById: context.actorUserId ?? null },
    });
    await tx.sharedAccount.update({
      where: { id },
      data: {
        isActive: false,
        heldSince: null,
        deletedAt: new Date(),
        deletedById: context.actorUserId ?? null,
        // Frees the address, so the account can be added again.
        email: `${account.email} (deleted ${id.slice(0, 8)})`,
      },
    });
    await audit(context, tx, account, "deleted", `Deleted shared account "${account.name}"`);
  });
}

// ---------------------------------------------------------------------------
// Clearance (Doc 11 Ch7)
// ---------------------------------------------------------------------------

/**
 * Take a leaver off one of their shared accounts from inside their clearance.
 * It happens at once, not when the clearance completes: the password has
 * already been reset by then. The clearance records what was done.
 */
export async function leaveSharedAccount(context: AuditContext, input: LeaveSharedAccountInput) {
  const [clearance, account] = await Promise.all([
    db.clearance.findUnique({ where: { id: input.clearanceId }, include: { person: true } }),
    findAccount(input.sharedAccountId),
  ]);
  if (!clearance) throw new NotFoundError("Clearance not found.");
  if (clearance.status !== "IN_PROGRESS") throw new BusinessRuleError("This clearance is no longer in progress.");
  const leaver = clearance.person;
  if (!account.users.some((user) => user.personId === leaver.id)) {
    throw new NotFoundError("The person leaving is no longer on this shared account.");
  }
  const others = account.users.map((user) => user.person).filter((person) => person.id !== leaver.id);
  if (input.outcome !== "IN_USE" && others.length > 0) {
    throw new BusinessRuleError(`"${account.name}" is still used by ${names(others)}.`);
  }
  if (input.newUserIds.includes(leaver.id)) {
    throw new ValidationError(undefined, { userIds: "Pick people who still work here." });
  }
  const added = input.outcome === "IN_USE"
    ? await findNewUsers(input.newUserIds.filter((id) => !others.some((person) => person.id === id)))
    : [];
  if (input.outcome === "IN_USE" && others.length + added.length === 0) {
    throw new ValidationError(undefined, { userIds: "Pick who uses it now." });
  }
  let confirmation = "";
  if (input.outcome === "IN_USE") confirmation = confirmReset(input.checks, [...others, ...added]);
  else confirmBlocked(input.checks);

  await db.$transaction(async (tx) => {
    let comments: string;
    if (input.outcome === "CLOSED") {
      comments = `Sign-in blocked. Account closed. ${await close(context, tx, account)}`;
    } else {
      await endUsers(context, tx, account.id, [leaver.id]);
      await addUsers(context, tx, account.id, added.map((person) => person.id));
      if (input.outcome === "ON_HOLD") {
        await tx.sharedAccount.update({
          where: { id: account.id },
          data: {
            heldSince: new Date(),
            heldFromId: leaver.id,
            heldPositionId: leaver.companyId === account.companyId ? leaver.positionId : null,
            updatedById: context.actorUserId ?? null,
          },
        });
        comments = "Sign-in blocked. On hold with its licenses for a replacement.";
        await audit(context, tx, account, "held", `Put shared account "${account.name}" on hold when ${fullName(leaver)} left. Sign-in is blocked.`);
      } else {
        comments = confirmation;
        await audit(
          context, tx, account, "users_changed",
          `Took ${fullName(leaver)} off shared account "${account.name}" in their clearance. ${confirmation}`,
        );
        if (added.length > 0) {
          await audit(context, tx, account, "users_changed", `Added ${names(added)} to shared account "${account.name}"`);
        }
      }
    }
    await tx.clearanceItem.create({
      data: {
        clearanceId: clearance.id,
        kind: "SHARED_ACCOUNT",
        sharedAccountId: account.id,
        status: input.outcome === "ON_HOLD" ? "KEPT" : "RECEIVED",
        comments: `${comments} Done by ${context.actorName ?? context.actorLabel} on ${formatDate(new Date())}.`,
        verifiedAt: new Date(),
        verifiedById: context.actorUserId ?? null,
      },
    });
  });
}

/** Whether a leaver's license can be kept under this address. A closed account with it is used again. */
export async function assertCanHold(companyId: string, email: string, client: DbClient = db) {
  const existing = await client.sharedAccount.findFirst({
    where: { companyId, email: { equals: email, mode: "insensitive" }, deletedAt: null },
  });
  if (existing?.isActive) {
    throw new ValidationError(undefined, {
      keptEmail: `"${existing.name}" in Shared accounts already has this email. Use the leaver's own address, or mark the license as disabled.`,
    });
  }
  return existing;
}

/**
 * Keep a leaver's own mailbox, with its licenses, for whoever replaces them:
 * an account on hold under their name takes over the seats.
 */
export async function holdForReplacement(
  context: AuditContext,
  tx: DbClient,
  leaver: { id: string; firstName: string; lastName: string; companyId: string; departmentId: string | null; positionId: string | null },
  email: string,
  seatIds: string[],
) {
  const closed = await assertCanHold(leaver.companyId, email, tx);
  const data = {
    companyId: leaver.companyId,
    departmentId: leaver.departmentId,
    name: fullName(leaver),
    email,
    isActive: true,
    heldSince: new Date(),
    heldFromId: leaver.id,
    heldPositionId: leaver.positionId,
    givenToId: null,
    givenAt: null,
  };
  const account = closed
    ? await tx.sharedAccount.update({ where: { id: closed.id }, data: { ...data, updatedById: context.actorUserId ?? null } })
    : await tx.sharedAccount.create({ data: { ...data, createdById: context.actorUserId ?? null } });
  await audit(context, tx, account, "held", `Kept the mailbox ${email} of ${fullName(leaver)} on hold for a replacement. Sign-in is blocked.`);
  await moveSeats(context, tx, seatIds, { sharedAccountId: account.id }, `${account.name} (on hold)`);
}
