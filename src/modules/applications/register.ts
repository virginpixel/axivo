import { db } from "@/shared/db";
import { recordAudit, type AuditContext } from "@/shared/audit/audit";
import { AuthorizationError, BusinessRuleError, NotFoundError, ValidationError } from "@/shared/errors";
import type { FieldChange } from "@/shared/audit/audit";
import { ON_OUR_SERVERS, type ApplicationDetailsInput } from "./validators";

/**
 * The application register (SDS Doc 08): the side of an application that is
 * about the system itself rather than who may use it. Where it is used and
 * hosted, the servers it runs on, the vendor's contact, the contracts behind
 * it and what it costs, and the OPEX budget lines that pay for it.
 */

const MODULE = "applications";

export interface RegisterScope {
  audit: AuditContext;
  companyId: string;
  isGlobalAdmin: boolean;
}

async function loadApplication(scope: RegisterScope, id: string) {
  const application = await db.application.findFirst({ where: { id, deletedAt: null } });
  if (!application) throw new NotFoundError("Application not found.");
  // Only the owning company (or a System Administrator) changes its register details.
  if (!scope.isGlobalAdmin && application.companyId !== scope.companyId) {
    throw new AuthorizationError("You do not have permission to change another company's application.");
  }
  return application;
}

function audit(scope: RegisterScope, application: { id: string; name: string; companyId: string }, entry: {
  eventType: string;
  action: string;
  fieldChanges?: FieldChange[];
  details?: Record<string, string>;
}) {
  return {
    context: { ...scope.audit, companyId: application.companyId },
    event: {
      module: MODULE,
      eventType: entry.eventType,
      action: entry.action,
      targetType: "application",
      targetId: application.id,
      targetLabel: application.name,
      fieldChanges: entry.fieldChanges,
      details: entry.details,
    },
  };
}

const names = (rows: { name: string }[]) => rows.map((r) => r.name).sort().join(", ") || null;
const text = (value: unknown) => (value === null || value === undefined || value === "" ? null : String(value));

export async function updateApplicationDetails(scope: RegisterScope, id: string, input: ApplicationDetailsInput) {
  const application = await loadApplication(scope, id);

  const usedAtIds = application.isShared ? [...new Set(input.usedAtCompanyIds)] : [];
  const serverIds = input.hostingType && ON_OUR_SERVERS.includes(input.hostingType) ? [...new Set(input.serverIds)] : [];
  const [usedAt, servers, vendor] = await Promise.all([
    db.company.findMany({ where: { id: { in: usedAtIds }, deletedAt: null }, select: { id: true, name: true } }),
    db.infraDevice.findMany({
      where: {
        id: { in: serverIds },
        deletedAt: null,
        kind: "SERVER",
        // The same rule as a server's own form: its company's applications, or shared ones.
        ...(application.isShared ? {} : { companyId: application.companyId }),
      },
      select: { id: true, name: true },
    }),
    input.vendorId ? db.vendor.findFirst({ where: { id: input.vendorId, deletedAt: null }, select: { id: true, name: true } }) : null,
  ]);
  if (usedAt.length !== usedAtIds.length) throw new ValidationError(undefined, { usedAtCompanyIds: "Pick properties from the list." });
  if (servers.length !== serverIds.length) {
    throw new ValidationError(undefined, { serverIds: "Pick servers of this application's company." });
  }
  if (input.vendorId && !vendor) throw new ValidationError(undefined, { vendorId: "Pick a vendor from the list." });

  const before = await db.application.findUniqueOrThrow({
    where: { id },
    include: {
      vendor: { select: { name: true } },
      usedAt: { include: { company: { select: { name: true } } } },
      infraDevices: { where: { device: { deletedAt: null } }, include: { device: { select: { id: true, name: true } } } },
    },
  });

  return db.$transaction(async (tx) => {
    const updated = await tx.application.update({
      where: { id },
      data: {
        hostingType: input.hostingType,
        loginUrl: input.loginUrl,
        vendorId: vendor?.id ?? null,
        contactName: input.contactName,
        contactEmail: input.contactEmail,
        contactPhone: input.contactPhone,
        costAmount: input.costAmount,
        costCurrency: input.costAmount === null ? null : input.costCurrency,
        costPeriod: input.costAmount === null ? null : input.costPeriod,
        updatedById: scope.audit.actorUserId ?? null,
      },
    });

    await tx.applicationProperty.deleteMany({ where: { applicationId: id, companyId: { notIn: usedAtIds } } });
    const hadUsedAt = new Set(before.usedAt.map((u) => u.companyId));
    const newUsedAt = usedAtIds.filter((companyId) => !hadUsedAt.has(companyId));
    if (newUsedAt.length > 0) {
      await tx.applicationProperty.createMany({ data: newUsedAt.map((companyId) => ({ applicationId: id, companyId })) });
    }

    // The server side keeps the same links ("Applications on this server").
    await tx.infraDeviceApplication.deleteMany({ where: { applicationId: id, deviceId: { notIn: serverIds } } });
    const hadServers = new Set(before.infraDevices.map((link) => link.deviceId));
    const newServers = serverIds.filter((deviceId) => !hadServers.has(deviceId));
    if (newServers.length > 0) {
      await tx.infraDeviceApplication.createMany({
        data: newServers.map((deviceId) => ({ deviceId, applicationId: id, createdById: scope.audit.actorUserId ?? null })),
      });
    }

    const changes: FieldChange[] = [];
    const compare = (field: string, previous: unknown, next: unknown) => {
      if (text(previous) !== text(next)) changes.push({ field, previousValue: text(previous), newValue: text(next) });
    };
    compare("usedAt", names(before.usedAt.map((u) => u.company)), names(usedAt));
    compare("hostingType", before.hostingType, updated.hostingType);
    compare("servers", names(before.infraDevices.map((link) => link.device)), names(servers));
    compare("loginUrl", before.loginUrl, updated.loginUrl);
    compare("vendor", before.vendor?.name, vendor?.name);
    compare("contactName", before.contactName, updated.contactName);
    compare("contactEmail", before.contactEmail, updated.contactEmail);
    compare("contactPhone", before.contactPhone, updated.contactPhone);
    compare("cost", before.costAmount?.toString(), updated.costAmount?.toString());
    compare("costCurrency", before.costCurrency, updated.costCurrency);
    compare("costPeriod", before.costPeriod, updated.costPeriod);

    const { context, event } = audit(scope, application, {
      eventType: "application.details_updated",
      action: `Updated the register details of "${application.name}"`,
      fieldChanges: changes,
    });
    await recordAudit(context, event, tx);
    return updated;
  });
}

// ---------------------------------------------------------------------------
// Contracts
// ---------------------------------------------------------------------------

export async function linkContract(scope: RegisterScope, applicationId: string, contractId: string) {
  const application = await loadApplication(scope, applicationId);
  const contract = await db.contract.findFirst({ where: { id: contractId, deletedAt: null } });
  if (!contract) throw new NotFoundError("Contract not found.");
  // A shared application may sit under any property's contract.
  if (!application.isShared && contract.companyId !== application.companyId) {
    throw new BusinessRuleError("Link a contract of the same company as the application.");
  }
  const existing = await db.contractLink.findFirst({ where: { contractId, entityType: "application", entityId: applicationId } });
  if (existing) return existing;
  return db.$transaction(async (tx) => {
    const link = await tx.contractLink.create({
      data: { contractId, entityType: "application", entityId: applicationId, createdById: scope.audit.actorUserId ?? null },
    });
    const { context, event } = audit(scope, application, {
      eventType: "application.contract_linked",
      action: `Linked contract "${contract.name}" to "${application.name}"`,
      details: { contractId },
    });
    await recordAudit(context, event, tx);
    return link;
  });
}

export async function unlinkContract(scope: RegisterScope, applicationId: string, contractId: string) {
  const application = await loadApplication(scope, applicationId);
  const link = await db.contractLink.findFirst({
    where: { contractId, entityType: "application", entityId: applicationId },
    include: { contract: { select: { name: true } } },
  });
  if (!link) throw new NotFoundError("That contract is not linked.");
  await db.$transaction(async (tx) => {
    await tx.contractLink.delete({ where: { id: link.id } });
    const { context, event } = audit(scope, application, {
      eventType: "application.contract_unlinked",
      action: `Unlinked contract "${link.contract.name}" from "${application.name}"`,
      details: { contractId },
    });
    await recordAudit(context, event, tx);
  });
}

// ---------------------------------------------------------------------------
// OPEX budget lines
// ---------------------------------------------------------------------------

export async function linkBudgetLine(scope: RegisterScope, applicationId: string, budgetLineId: string) {
  const application = await loadApplication(scope, applicationId);
  const line = await db.budgetLine.findFirst({
    where: { id: budgetLineId },
    include: { budget: { select: { kind: true, year: true } }, application: { select: { name: true } } },
  });
  if (!line) throw new NotFoundError("Budget line not found.");
  if (line.budget.kind !== "OPEX") throw new BusinessRuleError("Only OPEX lines pay for an application.");
  if (line.applicationId && line.applicationId !== applicationId) {
    throw new BusinessRuleError(`That line already pays for "${line.application?.name}".`);
  }
  if (line.applicationId === applicationId) return line;
  return db.$transaction(async (tx) => {
    const updated = await tx.budgetLine.update({ where: { id: line.id }, data: { applicationId } });
    const label = `${line.budget.year} OPEX ${line.reference ? `${line.reference} ` : ""}${line.description}`;
    const { context, event } = audit(scope, application, {
      eventType: "application.budget_linked",
      action: `Linked budget line "${label}" to "${application.name}"`,
      details: { budgetLineId: line.id },
    });
    await recordAudit(context, event, tx);
    return updated;
  });
}

export async function unlinkBudgetLine(scope: RegisterScope, applicationId: string, budgetLineId: string) {
  const application = await loadApplication(scope, applicationId);
  const line = await db.budgetLine.findFirst({
    where: { id: budgetLineId, applicationId },
    include: { budget: { select: { year: true } } },
  });
  if (!line) throw new NotFoundError("That budget line is not linked.");
  await db.$transaction(async (tx) => {
    await tx.budgetLine.update({ where: { id: line.id }, data: { applicationId: null } });
    const label = `${line.budget.year} OPEX ${line.reference ? `${line.reference} ` : ""}${line.description}`;
    const { context, event } = audit(scope, application, {
      eventType: "application.budget_unlinked",
      action: `Unlinked budget line "${label}" from "${application.name}"`,
      details: { budgetLineId: line.id },
    });
    await recordAudit(context, event, tx);
  });
}
