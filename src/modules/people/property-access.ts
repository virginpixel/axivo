import { db } from "@/shared/db";
import { recordAudit, type AuditContext } from "@/shared/audit/audit";
import { NotFoundError, ValidationError } from "@/shared/errors";

/**
 * Property access (SDS Doc 00 §7): the properties an account covers besides
 * its own company, or every property. It decides which records, budgets and
 * tickets the account sees and changes; the role decides what it can do.
 */
export async function setPropertyAccess(
  context: AuditContext,
  systemUserId: string,
  input: { all: boolean; companyIds: string[] },
) {
  const account = await db.systemUser.findFirst({
    where: { id: systemUserId, deletedAt: null },
    include: { person: { include: { company: { select: { name: true } } } }, systemRole: { select: { key: true } } },
  });
  if (!account) throw new NotFoundError("Account not found.");
  if (account.systemRole.key === "SYSTEM_ADMINISTRATOR") {
    throw new ValidationError("A System Administrator always covers every property.");
  }
  // The own company is always covered, so it is not stored.
  const extra = input.all ? [] : Array.from(new Set(input.companyIds)).filter((id) => id !== account.person.companyId);
  const companies = await db.company.findMany({ where: { id: { in: extra }, deletedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true } });
  if (companies.length !== extra.length) throw new ValidationError("One of those properties no longer exists.");

  const summary = input.all
    ? "All properties"
    : [account.person.company.name, ...companies.map((company) => company.name)].join(", ");
  await db.$transaction(async (tx) => {
    await tx.systemUserCompany.deleteMany({ where: { systemUserId } });
    if (extra.length > 0) await tx.systemUserCompany.createMany({ data: extra.map((companyId) => ({ systemUserId, companyId })) });
    await tx.systemUser.update({ where: { id: systemUserId }, data: { allCompanies: input.all, updatedById: context.actorUserId ?? null } });
    await recordAudit(
      { ...context, companyId: account.person.companyId },
      {
        module: "people",
        eventType: "account.property_access_changed",
        action: `Set property access for "${account.username}": ${summary}`,
        targetType: "system_user",
        targetId: account.id,
        targetLabel: account.username,
      },
      tx,
    );
  });
}
