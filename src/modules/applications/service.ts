import { countOf } from "@/shared/utils";
import { db, type DbClient } from "@/shared/db";
import { recordAudit, diffRecords, type AuditContext } from "@/shared/audit/audit";
import { BusinessRuleError, NotFoundError, ValidationError } from "@/shared/errors";
import { isUsableAt } from "@/shared/auth/sharing";
import type {
  ApplicationInput,
  ApplicationRoleInput,
  CredentialFieldInput,
  AssignmentInput,
  UpdateAssignmentInput,
} from "./validators";

/**
 * Applications module business logic (SDS Doc 08).
 * Application catalogue, role templates, custom credential fields and
 * assignment lifecycle. Passwords are never stored here - credential delivery
 * handles temporary secrets separately.
 */

const MODULE = "applications";

/** A shared application's properties; an application of one company keeps none. */
async function usedAtCompanies(input: ApplicationInput) {
  const ids = input.isShared ? [...new Set(input.usedAtCompanyIds)] : [];
  const companies = await db.company.findMany({ where: { id: { in: ids }, deletedAt: null }, select: { id: true, name: true } });
  if (companies.length !== ids.length) throw new ValidationError(undefined, { usedAtCompanyIds: "Pick properties from the list." });
  return companies;
}

const companyNames = (rows: { name: string }[]) => rows.map((r) => r.name).sort().join(", ") || null;

export async function createApplication(context: AuditContext, input: ApplicationInput) {
  const company = await db.company.findFirst({
    where: { id: input.companyId, deletedAt: null, isActive: true },
  });
  if (!company) throw new BusinessRuleError("Company not found or disabled.");
  const duplicate = await db.application.findFirst({
    where: {
      companyId: input.companyId,
      name: { equals: input.name, mode: "insensitive" },
      deletedAt: null,
    },
  });
  if (duplicate) {
    throw new ValidationError(undefined, {
      name: "An application with this name already exists in this company.",
    });
  }
  const usedAt = await usedAtCompanies(input);
  const { usedAtCompanyIds: _usedAt, ...fields } = input;
  return db.$transaction(async (tx) => {
    // Free the [companyId, name] slot from any soft-deleted application so the
    // name can be re-created (covers rows deleted before name-freeing existed).
    const archived = await tx.application.findFirst({
      where: { companyId: input.companyId, name: { equals: input.name, mode: "insensitive" }, deletedAt: { not: null } },
    });
    if (archived) {
      await tx.application.update({
        where: { id: archived.id },
        data: { name: `${archived.name} (deleted ${archived.id.slice(0, 8)})` },
      });
    }
    const application = await tx.application.create({
      data: { ...fields, workflowId: input.workflowId ?? null, createdById: context.actorUserId ?? null },
    });
    if (usedAt.length > 0) {
      await tx.applicationProperty.createMany({ data: usedAt.map((c) => ({ applicationId: application.id, companyId: c.id })) });
    }
    await recordAudit(
      { ...context, companyId: input.companyId },
      {
        module: MODULE,
        eventType: "application.created",
        action: `Created application "${application.name}"`,
        targetType: "application",
        targetId: application.id,
        targetLabel: application.name,
      },
      tx,
    );
    return application;
  });
}

export async function updateApplication(context: AuditContext, id: string, input: ApplicationInput) {
  const existing = await db.application.findFirst({ where: { id, deletedAt: null } });
  if (!existing) throw new NotFoundError("Application not found.");
  if (existing.companyId !== input.companyId) {
    throw new BusinessRuleError("Applications cannot be moved between companies.");
  }
  const duplicate = await db.application.findFirst({
    where: {
      companyId: input.companyId,
      name: { equals: input.name, mode: "insensitive" },
      deletedAt: null,
      id: { not: id },
    },
  });
  if (duplicate) {
    throw new ValidationError(undefined, {
      name: "An application with this name already exists in this company.",
    });
  }
  const usedAt = await usedAtCompanies(input);
  const before = await db.applicationProperty.findMany({ where: { applicationId: id }, include: { company: { select: { name: true } } } });
  const { usedAtCompanyIds: _usedAt, ...fields } = input;
  return db.$transaction(async (tx) => {
    const application = await tx.application.update({
      where: { id },
      data: { ...fields, updatedById: context.actorUserId ?? null },
    });
    const keep = usedAt.map((c) => c.id);
    await tx.applicationProperty.deleteMany({ where: { applicationId: id, companyId: { notIn: keep } } });
    const had = new Set(before.map((p) => p.companyId));
    const added = keep.filter((companyId) => !had.has(companyId));
    if (added.length > 0) await tx.applicationProperty.createMany({ data: added.map((companyId) => ({ applicationId: id, companyId })) });
    const usedAtChange =
      companyNames(before.map((p) => p.company)) !== companyNames(usedAt)
        ? [{ field: "usedAt", previousValue: companyNames(before.map((p) => p.company)), newValue: companyNames(usedAt) }]
        : [];
    await recordAudit(
      { ...context, companyId: input.companyId },
      {
        module: MODULE,
        eventType: "application.updated",
        action: `Updated application "${application.name}"`,
        targetType: "application",
        targetId: id,
        targetLabel: application.name,
        fieldChanges: [
          ...diffRecords(
            existing as unknown as Record<string, unknown>,
            application as unknown as Record<string, unknown>,
            ["name", "description", "allowMultipleAssignments", "requiresLicense", "isShared", "requestable"],
          ),
          ...usedAtChange,
        ],
      },
      tx,
    );
    return application;
  });
}

export async function setApplicationActive(context: AuditContext, id: string, isActive: boolean) {
  const existing = await db.application.findFirst({ where: { id, deletedAt: null } });
  if (!existing) throw new NotFoundError("Application not found.");
  return db.$transaction(async (tx) => {
    const application = await tx.application.update({ where: { id }, data: { isActive } });
    await recordAudit(
      { ...context, companyId: application.companyId },
      {
        module: MODULE,
        eventType: isActive ? "application.enabled" : "application.disabled",
        action: `${isActive ? "Enabled" : "Disabled"} application "${application.name}"`,
        targetType: "application",
        targetId: id,
        targetLabel: application.name,
      },
      tx,
    );
    return application;
  });
}

// ---------------------------------------------------------------------------
// Application roles (Doc 08 Ch3)
// ---------------------------------------------------------------------------

export async function createApplicationRole(context: AuditContext, input: ApplicationRoleInput) {
  const application = await db.application.findFirst({
    where: { id: input.applicationId, deletedAt: null },
  });
  if (!application) throw new NotFoundError("Application not found.");
  const duplicate = await db.applicationRole.findFirst({
    where: {
      applicationId: input.applicationId,
      name: { equals: input.name, mode: "insensitive" },
      deletedAt: null,
    },
  });
  if (duplicate) {
    throw new ValidationError(undefined, {
      name: "A role with this name already exists for this application.",
    });
  }
  return db.$transaction(async (tx) => {
    // Free the [applicationId, name] slot from any soft-deleted role so the name
    // can be re-created (covers rows deleted before name-freeing existed).
    const archived = await tx.applicationRole.findFirst({
      where: { applicationId: input.applicationId, name: { equals: input.name, mode: "insensitive" }, deletedAt: { not: null } },
    });
    if (archived) {
      await tx.applicationRole.update({
        where: { id: archived.id },
        data: { name: `${archived.name} (deleted ${archived.id.slice(0, 8)})` },
      });
    }
    const role = await tx.applicationRole.create({
      data: { ...input, createdById: context.actorUserId ?? null },
    });
    await recordAudit(
      { ...context, companyId: application.companyId },
      {
        module: MODULE,
        eventType: "application_role.created",
        action: `Created role "${role.name}" for application "${application.name}"`,
        targetType: "application_role",
        targetId: role.id,
        targetLabel: role.name,
      },
      tx,
    );
    return role;
  });
}

export async function updateApplicationRole(context: AuditContext, id: string, input: ApplicationRoleInput) {
  const existing = await db.applicationRole.findFirst({
    where: { id, deletedAt: null },
    include: { application: true },
  });
  if (!existing) throw new NotFoundError("Application role not found.");
  if (existing.applicationId !== input.applicationId) {
    throw new BusinessRuleError("Roles cannot be moved between applications.");
  }
  const duplicate = await db.applicationRole.findFirst({
    where: {
      applicationId: input.applicationId,
      name: { equals: input.name, mode: "insensitive" },
      deletedAt: null,
      id: { not: id },
    },
  });
  if (duplicate) {
    throw new ValidationError(undefined, {
      name: "A role with this name already exists for this application.",
    });
  }
  return db.$transaction(async (tx) => {
    const role = await tx.applicationRole.update({
      where: { id },
      data: { name: input.name, description: input.description, updatedById: context.actorUserId ?? null },
    });
    await recordAudit(
      { ...context, companyId: existing.application.companyId },
      {
        module: MODULE,
        eventType: "application_role.updated",
        action: `Updated role "${role.name}"`,
        targetType: "application_role",
        targetId: id,
        targetLabel: role.name,
      },
      tx,
    );
    return role;
  });
}

export async function setApplicationRoleActive(context: AuditContext, id: string, isActive: boolean) {
  const existing = await db.applicationRole.findFirst({
    where: { id, deletedAt: null },
    include: { application: true },
  });
  if (!existing) throw new NotFoundError("Application role not found.");
  return db.$transaction(async (tx) => {
    const role = await tx.applicationRole.update({ where: { id }, data: { isActive } });
    await recordAudit(
      { ...context, companyId: existing.application.companyId },
      {
        module: MODULE,
        eventType: isActive ? "application_role.enabled" : "application_role.disabled",
        action: `${isActive ? "Enabled" : "Disabled"} role "${role.name}"`,
        targetType: "application_role",
        targetId: id,
        targetLabel: role.name,
      },
      tx,
    );
    return role;
  });
}

// ---------------------------------------------------------------------------
// Custom credential fields (Doc 08 Ch4)
// ---------------------------------------------------------------------------

export async function saveCredentialField(
  context: AuditContext,
  input: CredentialFieldInput,
  fieldId?: string,
) {
  const application = await db.application.findFirst({
    where: { id: input.applicationId, deletedAt: null },
  });
  if (!application) throw new NotFoundError("Application not found.");
  const duplicate = await db.applicationCredentialField.findFirst({
    where: {
      applicationId: input.applicationId,
      fieldName: { equals: input.fieldName, mode: "insensitive" },
      deletedAt: null,
      ...(fieldId ? { id: { not: fieldId } } : {}),
    },
  });
  if (duplicate) {
    throw new ValidationError(undefined, {
      fieldName: "A credential field with this name already exists for this application.",
    });
  }
  return db.$transaction(async (tx) => {
    const field = fieldId
      ? await tx.applicationCredentialField.update({ where: { id: fieldId }, data: input })
      : await tx.applicationCredentialField.create({ data: input });
    await recordAudit(
      { ...context, companyId: application.companyId },
      {
        module: MODULE,
        eventType: fieldId ? "credential_field.updated" : "credential_field.created",
        action: `${fieldId ? "Updated" : "Created"} credential field "${field.fieldName}" for "${application.name}"`,
        targetType: "application_credential_field",
        targetId: field.id,
        targetLabel: field.fieldName,
      },
      tx,
    );
    return field;
  });
}

export async function setCredentialFieldActive(context: AuditContext, id: string, isActive: boolean) {
  const existing = await db.applicationCredentialField.findFirst({
    where: { id, deletedAt: null },
    include: { application: true },
  });
  if (!existing) throw new NotFoundError("Credential field not found.");
  return db.$transaction(async (tx) => {
    const field = await tx.applicationCredentialField.update({ where: { id }, data: { isActive } });
    await recordAudit(
      { ...context, companyId: existing.application.companyId },
      {
        module: MODULE,
        eventType: isActive ? "credential_field.enabled" : "credential_field.disabled",
        action: `${isActive ? "Enabled" : "Disabled"} credential field "${field.fieldName}"`,
        targetType: "application_credential_field",
        targetId: id,
        targetLabel: field.fieldName,
      },
      tx,
    );
    return field;
  });
}

// ---------------------------------------------------------------------------
// Assignments (Doc 08 Ch5/11)
// ---------------------------------------------------------------------------

/**
 * Remove an application from the catalogue. Requests keep their own snapshot of
 * the application and role names, so history stays readable; active assignments
 * still block, since those represent access somebody currently holds.
 */
/** Requests snapshot the role name (roleNameSnapshot), so history survives the delete. */
export async function deleteApplicationRole(context: AuditContext, id: string) {
  const role = await db.applicationRole.findFirst({
    where: { id, deletedAt: null },
    include: {
      application: { select: { companyId: true } },
      _count: {
        select: { assignments: { where: { status: { in: ["ACTIVE", "PENDING", "SUSPENDED"] }, deletedAt: null } } },
      },
    },
  });
  if (!role) throw new NotFoundError("Role not found.");
  if (role._count.assignments > 0) {
    throw new BusinessRuleError(
      `This role has ${countOf(role._count.assignments, "active assignment")}. Change or remove them before deleting it.`,
    );
  }
  return db.$transaction(async (tx) => {
    await tx.applicationRole.update({
      where: { id },
      // Free the [applicationId, name] unique slot so the name can be re-created.
      data: {
        deletedAt: new Date(),
        isActive: false,
        updatedById: context.actorUserId ?? null,
        name: `${role.name} (deleted ${id.slice(0, 8)})`,
      },
    });
    await recordAudit(
      { ...context, companyId: role.application.companyId },
      {
        module: MODULE,
        eventType: "application_role.deleted",
        action: `Deleted application role "${role.name}"`,
        targetType: "application_role",
        targetId: id,
        targetLabel: role.name,
      },
      tx,
    );
  });
}

export async function deleteApplication(context: AuditContext, id: string) {
  const application = await db.application.findFirst({
    where: { id, deletedAt: null },
    include: {
      _count: {
        select: { assignments: { where: { status: { in: ["ACTIVE", "PENDING", "SUSPENDED"] }, deletedAt: null } } },
      },
    },
  });
  if (!application) throw new NotFoundError("Application not found.");
  if (application._count.assignments > 0) {
    throw new BusinessRuleError(
      `"${application.name}" still has ${countOf(application._count.assignments, "active assignment")}. Remove them before deleting it.`,
    );
  }
  const formCount = await db.form.count({ where: { applicationId: id, deletedAt: null } });
  if (formCount > 0) {
    throw new BusinessRuleError(
      `${countOf(formCount, "request form")} ${formCount === 1 ? "is" : "are"} dedicated to "${application.name}". Delete or repoint ${formCount === 1 ? "it" : "them"} first.`,
    );
  }
  return db.$transaction(async (tx) => {
    await tx.application.update({
      where: { id },
      // Free the [companyId, name] unique slot so the name can be re-created.
      data: {
        deletedAt: new Date(),
        isActive: false,
        deletedById: context.actorUserId ?? null,
        name: `${application.name} (deleted ${id.slice(0, 8)})`,
      },
    });
    // Nothing else points at an application that is gone: servers, contracts, budget lines.
    await tx.infraDeviceApplication.deleteMany({ where: { applicationId: id } });
    await tx.contractLink.deleteMany({ where: { entityType: "application", entityId: id } });
    await tx.budgetLine.updateMany({ where: { applicationId: id }, data: { applicationId: null } });
    await tx.applicationIntegration.deleteMany({ where: { OR: [{ applicationId: id }, { targetApplicationId: id }] } });
    await recordAudit(
      { ...context, companyId: application.companyId },
      {
        module: MODULE,
        eventType: "application.deleted",
        action: `Deleted application "${application.name}"`,
        targetType: "application",
        targetId: id,
        targetLabel: application.name,
      },
      tx,
    );
    return { id };
  });
}

export async function createAssignment(
  context: AuditContext,
  input: AssignmentInput,
  options: {
    requestItemId?: string;
    status?: "PENDING" | "ACTIVE";
    implementedById?: string;
    /** Answers to the application's request fields, kept live on the assignment. */
    fieldData?: Record<string, unknown> | null;
  } = {},
  client: DbClient = db,
) {
  const [person, application] = await Promise.all([
    client.person.findFirst({ where: { id: input.personId, deletedAt: null } }),
    client.application.findFirst({
      where: { id: input.applicationId, deletedAt: null },
      include: { usedAt: { select: { companyId: true } } },
    }),
  ]);
  if (!person) throw new NotFoundError("Employee not found.");
  if (!person.isActive) throw new BusinessRuleError("Only active employees may receive new assignments.");
  if (!application) throw new NotFoundError("Application not found.");
  if (!application.isActive) throw new BusinessRuleError("Disabled applications cannot be assigned.");
  // A request raised while it was still offered may finish; a new hand-made one may not.
  if (!application.requestable && !options.requestItemId) {
    throw new BusinessRuleError(`"${application.name}" is kept in the register only. Turn on "Can be requested" to give people access.`);
  }
  // Its own company's people, and those of the properties a shared one is used
  // at. A request approved before it was narrowed may still finish.
  if (!isUsableAt(application, person.companyId) && !(application.isShared && options.requestItemId)) {
    throw new BusinessRuleError(
      application.isShared
        ? `"${application.name}" is not used at the employee's property.`
        : "The employee and application must belong to the same company.",
    );
  }
  if (input.applicationRoleId) {
    const role = await client.applicationRole.findFirst({
      where: { id: input.applicationRoleId, applicationId: input.applicationId, deletedAt: null, isActive: true },
    });
    if (!role) throw new BusinessRuleError("The selected application role is not available.");
  }
  if (!application.allowMultipleAssignments) {
    const existing = await client.applicationAssignment.findFirst({
      where: {
        personId: input.personId,
        applicationId: input.applicationId,
        status: { in: ["PENDING", "ACTIVE", "SUSPENDED"] },
        deletedAt: null,
      },
    });
    if (existing) {
      throw new BusinessRuleError(
        `${person.firstName} ${person.lastName} already has an assignment for "${application.name}".`,
      );
    }
  }

  const assignment = await client.applicationAssignment.create({
    data: {
      personId: input.personId,
      applicationId: input.applicationId,
      applicationRoleId: input.applicationRoleId ?? null,
      username: input.username ?? null,
      notes: input.notes ?? null,
      status: options.status ?? "ACTIVE",
      // The answers to the application's request fields (which outlets, which
      // cost centre). Kept on the assignment so a person's page can show what
      // they actually hold, not only what was originally asked for.
      fieldData: (options.fieldData ?? undefined) as never,
      requestItemId: options.requestItemId ?? null,
      implementedById: options.implementedById ?? null,
      createdById: context.actorUserId ?? null,
      assignedByLabel: context.actorName ?? context.actorLabel,
    },
  });
  await recordAudit(
    { ...context, companyId: application.companyId },
    {
      module: MODULE,
      eventType: "assignment.created",
      action: `Assigned "${application.name}" to ${person.firstName} ${person.lastName}`,
      targetType: "application_assignment",
      targetId: assignment.id,
      targetLabel: application.name,
    },
    client,
  );
  return assignment;
}

/**
 * Change the role and/or request-field values on access somebody already has,
 * recording what it was, what it became, and the proof that authorised it
 * (Doc 08 Ch5, Doc 16).
 *
 * Every change writes an AssignmentChange row. That row is the audit story: the
 * assignment itself only ever shows the current state, so without it there is
 * no way to answer "who had which outlets in March, and who approved the
 * change". Proof is required for an inline edit because such a change carries
 * no approval workflow of its own; a change arriving from an approved request
 * passes its request item instead.
 */
export async function changeAssignmentAccess(
  context: AuditContext,
  assignmentId: string,
  input: {
    applicationRoleId?: string | null;
    fieldData?: Record<string, unknown> | null;
    reason?: string;
    proofDocumentId?: string;
    requestItemId?: string;
  },
  client: DbClient = db,
) {
  const assignment = await client.applicationAssignment.findFirst({
    where: { id: assignmentId, deletedAt: null },
    include: { application: true, person: true, applicationRole: true },
  });
  if (!assignment) throw new NotFoundError("Assignment not found.");
  if (!input.proofDocumentId && !input.requestItemId) {
    throw new BusinessRuleError(
      "A role or field change needs either an approved request or an attached proof document.",
    );
  }

  let newRole = null;
  if (input.applicationRoleId) {
    newRole = await client.applicationRole.findFirst({
      where: {
        id: input.applicationRoleId,
        applicationId: assignment.applicationId,
        deletedAt: null,
        isActive: true,
      },
    });
    if (!newRole) throw new BusinessRuleError("The selected application role is not available.");
  }

  const previousFieldData = (assignment.fieldData as Record<string, unknown> | null) ?? null;
  const nextFieldData = input.fieldData === undefined ? previousFieldData : input.fieldData;
  const nextRoleId =
    input.applicationRoleId === undefined ? assignment.applicationRoleId : input.applicationRoleId;

  const roleUnchanged = nextRoleId === assignment.applicationRoleId;
  const fieldsUnchanged = JSON.stringify(previousFieldData) === JSON.stringify(nextFieldData);
  if (roleUnchanged && fieldsUnchanged) {
    throw new BusinessRuleError("Nothing was changed.");
  }

  await client.applicationAssignment.update({
    where: { id: assignmentId },
    data: {
      applicationRoleId: nextRoleId,
      fieldData: (nextFieldData ?? undefined) as never,
      updatedById: context.actorUserId ?? null,
    },
  });

  await client.assignmentChange.create({
    data: {
      applicationAssignmentId: assignmentId,
      companyId: assignment.application.companyId,
      previousRoleId: assignment.applicationRoleId,
      newRoleId: nextRoleId,
      // Names are snapshotted so the record survives a role being renamed.
      previousRoleName: assignment.applicationRole?.name ?? null,
      newRoleName: newRole?.name ?? (nextRoleId ? null : null),
      previousFieldData: (previousFieldData ?? undefined) as never,
      newFieldData: (nextFieldData ?? undefined) as never,
      requestItemId: input.requestItemId ?? null,
      proofDocumentId: input.proofDocumentId ?? null,
      reason: input.reason ?? null,
      changedById: context.actorUserId ?? null,
      changedByLabel: context.actorName ?? context.actorLabel ?? null,
    },
  });

  await recordAudit(
    { ...context, companyId: assignment.application.companyId },
    {
      module: MODULE,
      eventType: "assignment.access_changed",
      action: `Changed ${assignment.person.firstName} ${assignment.person.lastName}'s access to "${assignment.application.name}"`,
      targetType: "application_assignment",
      targetId: assignmentId,
      targetLabel: assignment.application.name,
    },
    client,
  );
}

export async function updateAssignment(context: AuditContext, id: string, input: UpdateAssignmentInput) {
  const existing = await db.applicationAssignment.findFirst({
    where: { id, deletedAt: null },
    include: { application: true, person: true },
  });
  if (!existing) throw new NotFoundError("Assignment not found.");
  if (input.applicationRoleId) {
    const role = await db.applicationRole.findFirst({
      where: { id: input.applicationRoleId, applicationId: existing.applicationId, deletedAt: null },
    });
    if (!role) throw new BusinessRuleError("The selected role does not belong to this application.");
  }
  return db.$transaction(async (tx) => {
    const assignment = await tx.applicationAssignment.update({
      where: { id },
      data: {
        username: input.username ?? null,
        applicationRoleId: input.applicationRoleId ?? null,
        notes: input.notes ?? null,
        updatedById: context.actorUserId ?? null,
      },
    });
    const changes = diffRecords(
      existing as unknown as Record<string, unknown>,
      assignment as unknown as Record<string, unknown>,
      ["username", "applicationRoleId", "notes"],
    );
    await recordAudit(
      { ...context, companyId: existing.application.companyId },
      {
        module: MODULE,
        eventType: changes.some((c) => c.field === "username")
          ? "assignment.username_changed"
          : "assignment.updated",
        action: `Updated assignment of "${existing.application.name}" for ${existing.person.firstName} ${existing.person.lastName}`,
        targetType: "application_assignment",
        targetId: id,
        targetLabel: existing.application.name,
        fieldChanges: changes,
      },
      tx,
    );
    return assignment;
  });
}

export async function setAssignmentStatus(
  context: AuditContext,
  id: string,
  status: "ACTIVE" | "SUSPENDED",
) {
  const existing = await db.applicationAssignment.findFirst({
    where: { id, deletedAt: null },
    include: { application: true, person: true },
  });
  if (!existing) throw new NotFoundError("Assignment not found.");
  if (existing.status === "REMOVED") {
    throw new BusinessRuleError("Removed assignments cannot be changed. Historical records are preserved.");
  }
  return db.$transaction(async (tx) => {
    const assignment = await tx.applicationAssignment.update({
      where: { id },
      data: { status, updatedById: context.actorUserId ?? null },
    });
    await recordAudit(
      { ...context, companyId: existing.application.companyId },
      {
        module: MODULE,
        eventType: status === "SUSPENDED" ? "assignment.suspended" : "assignment.activated",
        action: `${status === "SUSPENDED" ? "Suspended" : "Activated"} "${existing.application.name}" assignment for ${existing.person.firstName} ${existing.person.lastName}`,
        targetType: "application_assignment",
        targetId: id,
        targetLabel: existing.application.name,
      },
      tx,
    );
    return assignment;
  });
}

export async function removeAssignment(context: AuditContext, id: string, reason: string) {
  const existing = await db.applicationAssignment.findFirst({
    where: { id, deletedAt: null },
    include: { application: true, person: true },
  });
  if (!existing) throw new NotFoundError("Assignment not found.");
  if (existing.status === "REMOVED") return existing;
  return db.$transaction(async (tx) => {
    const assignment = await tx.applicationAssignment.update({
      where: { id },
      data: {
        status: "REMOVED",
        removedAt: new Date(),
        removalReason: reason,
        updatedById: context.actorUserId ?? null,
      },
    });
    await recordAudit(
      { ...context, companyId: existing.application.companyId },
      {
        module: MODULE,
        eventType: "assignment.removed",
        action: `Removed "${existing.application.name}" access from ${existing.person.firstName} ${existing.person.lastName}`,
        targetType: "application_assignment",
        targetId: id,
        targetLabel: existing.application.name,
        details: { reason },
      },
      tx,
    );
    return assignment;
  });
}
