import { db } from "@/shared/db";
import { recordAudit, diffRecords, type AuditContext } from "@/shared/audit/audit";
import { BusinessRuleError, NotFoundError, ValidationError } from "@/shared/errors";
import { isUsableAt } from "@/shared/auth/sharing";
import { fullName } from "@/shared/utils";
import type { SharedAccountInput } from "./validators";

/**
 * Shared accounts (SDS Doc 10 Ch4): a mailbox or sign-in several people use,
 * such as a reservations inbox. It holds license seats of its own and always
 * has one person responsible for it. When that person leaves, somebody else
 * takes it over and the account keeps its licenses.
 */

const MODULE = "licenses";
const HELD = { deletedAt: null, status: { in: ["PENDING", "ACTIVE", "SUSPENDED"] } } satisfies import("@prisma/client").Prisma.LicenseAssignmentWhereInput;

/** Who a seat belongs to: a person, or a shared account. */
export type SeatHolder = {
  person?: { firstName: string; lastName: string } | null;
  sharedAccount?: { name: string } | null;
};

export function holderName(seat: SeatHolder): string {
  return seat.person ? fullName(seat.person) : (seat.sharedAccount?.name ?? "Unknown");
}

async function check(input: SharedAccountInput, existing?: { id: string; responsibleId: string; departmentId: string | null }) {
  const [company, department, responsible, duplicate] = await Promise.all([
    db.company.findFirst({ where: { id: input.companyId, deletedAt: null } }),
    input.departmentId
      ? db.department.findFirst({ where: { id: input.departmentId, companyId: input.companyId, deletedAt: null } })
      : null,
    db.person.findFirst({ where: { id: input.responsibleId, deletedAt: null } }),
    db.sharedAccount.findFirst({
      where: {
        companyId: input.companyId,
        email: { equals: input.email, mode: "insensitive" },
        deletedAt: null,
        ...(existing ? { id: { not: existing.id } } : {}),
      },
    }),
  ]);
  const errors: Record<string, string> = {};
  if (!company) errors.companyId = "Pick a company from the list.";
  if (input.departmentId && !department) errors.departmentId = "Pick a department of this company.";
  // Somebody who has already left can stay until a new person is chosen, so
  // that the rest of the account can still be corrected.
  if (!responsible || (!responsible.isActive && input.responsibleId !== existing?.responsibleId)) {
    errors.responsibleId = "Pick someone who still works here.";
  }
  if (duplicate) errors.email = "A shared account with this email already exists in this company.";
  if (Object.keys(errors).length > 0) throw new ValidationError(undefined, errors);
}

export async function createSharedAccount(context: AuditContext, input: SharedAccountInput) {
  await check(input);
  return db.$transaction(async (tx) => {
    const account = await tx.sharedAccount.create({
      data: { ...input, departmentId: input.departmentId ?? null, createdById: context.actorUserId ?? null },
    });
    await recordAudit(
      { ...context, companyId: account.companyId },
      {
        module: MODULE,
        eventType: "shared_account.created",
        action: `Created shared account "${account.name}" (${account.email})`,
        targetType: "shared_account",
        targetId: account.id,
        targetLabel: account.name,
      },
      tx,
    );
    return account;
  });
}

export async function updateSharedAccount(context: AuditContext, id: string, input: SharedAccountInput) {
  const existing = await db.sharedAccount.findFirst({ where: { id, deletedAt: null } });
  if (!existing) throw new NotFoundError("Shared account not found.");
  await check(input, existing);
  if (input.companyId !== existing.companyId) {
    // Its seats have to be ones the new company may use.
    const seats = await db.licenseAssignment.findMany({
      where: { ...HELD, sharedAccountId: id },
      include: { license: { include: { usedAt: { select: { companyId: true } } } } },
    });
    const blocked = seats.filter((seat) => !isUsableAt(seat.license, input.companyId));
    if (blocked.length > 0) {
      throw new ValidationError(undefined, {
        companyId: `It holds licenses this company cannot use: ${blocked.map((seat) => seat.license.name).join(", ")}. Remove them first.`,
      });
    }
  }
  return db.$transaction(async (tx) => {
    const account = await tx.sharedAccount.update({
      where: { id },
      data: { ...input, departmentId: input.departmentId ?? null, updatedById: context.actorUserId ?? null },
    });
    await recordAudit(
      { ...context, companyId: account.companyId },
      {
        module: MODULE,
        eventType: "shared_account.updated",
        action: `Updated shared account "${account.name}"`,
        targetType: "shared_account",
        targetId: id,
        targetLabel: account.name,
        fieldChanges: diffRecords(
          existing as unknown as Record<string, unknown>,
          account as unknown as Record<string, unknown>,
          ["name", "email", "companyId", "departmentId", "responsibleId", "isActive"],
        ),
      },
      tx,
    );
    return account;
  });
}

/** Refused while it holds a license, the same as deleting a person. */
export async function deleteSharedAccount(context: AuditContext, id: string) {
  const account = await db.sharedAccount.findFirst({ where: { id, deletedAt: null } });
  if (!account) throw new NotFoundError("Shared account not found.");
  const seats = await db.licenseAssignment.count({ where: { ...HELD, sharedAccountId: id } });
  if (seats > 0) {
    throw new BusinessRuleError(`"${account.name}" still holds ${seats} license(s). Remove them before deleting it.`);
  }
  await db.$transaction(async (tx) => {
    await tx.sharedAccount.update({
      where: { id },
      data: {
        isActive: false,
        deletedAt: new Date(),
        deletedById: context.actorUserId ?? null,
        // Frees the address, so the account can be added again.
        email: `${account.email} (deleted ${id.slice(0, 8)})`,
      },
    });
    await recordAudit(
      { ...context, companyId: account.companyId },
      {
        module: MODULE,
        eventType: "shared_account.deleted",
        action: `Deleted shared account "${account.name}"`,
        targetType: "shared_account",
        targetId: id,
        targetLabel: account.name,
      },
      tx,
    );
  });
}

/**
 * Give a leaver's shared account to somebody else from inside their clearance
 * (Doc 11 Ch7). The account keeps its licenses, and the clearance records who
 * took it over.
 */
export async function handOverSharedAccount(
  context: AuditContext,
  input: { clearanceId: string; sharedAccountId: string; responsibleId: string },
) {
  const [clearance, account, next] = await Promise.all([
    db.clearance.findUnique({ where: { id: input.clearanceId }, include: { person: true } }),
    db.sharedAccount.findFirst({ where: { id: input.sharedAccountId, deletedAt: null } }),
    db.person.findFirst({ where: { id: input.responsibleId, deletedAt: null } }),
  ]);
  if (!clearance) throw new NotFoundError("Clearance not found.");
  if (clearance.status !== "IN_PROGRESS") throw new BusinessRuleError("This clearance is no longer in progress.");
  if (!account || account.responsibleId !== clearance.personId) {
    throw new NotFoundError("This shared account no longer belongs to the person leaving.");
  }
  if (!next || !next.isActive || next.id === clearance.personId) {
    throw new ValidationError(undefined, { responsibleId: "Pick someone who still works here." });
  }
  await db.$transaction(async (tx) => {
    await tx.sharedAccount.update({
      where: { id: account.id },
      data: { responsibleId: next.id, updatedById: context.actorUserId ?? null },
    });
    await tx.clearanceItem.create({
      data: {
        clearanceId: clearance.id,
        kind: "SHARED_ACCOUNT",
        sharedAccountId: account.id,
        status: "RECEIVED",
        comments: `Now looked after by ${fullName(next)}`,
        verifiedAt: new Date(),
        verifiedById: context.actorUserId ?? null,
      },
    });
    await recordAudit(
      { ...context, companyId: account.companyId },
      {
        module: MODULE,
        eventType: "shared_account.handed_over",
        action: `Handed shared account "${account.name}" from ${fullName(clearance.person)} to ${fullName(next)}`,
        targetType: "shared_account",
        targetId: account.id,
        targetLabel: account.name,
        fieldChanges: [{ field: "responsibleId", previousValue: account.responsibleId, newValue: next.id }],
      },
      tx,
    );
  });
}
