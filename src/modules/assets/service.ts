import { db, type DbClient } from "@/shared/db";
import { emailButton, html } from "@/shared/email/template";
import { countOf, formatDate, formatDateTimeWithZone } from "@/shared/utils";
import { recordAudit, diffRecords, withVendorName, type AuditContext } from "@/shared/audit/audit";
import { signatureHash } from "@/shared/audit/signature";
import { handoverTerms, HANDOVER_TERMS_VERSION } from "./handover-terms";
import { AuthorizationError, BusinessRuleError, NotFoundError, ValidationError } from "@/shared/errors";
import { approverDuties, moveWaitingApprovals, replaceApprover, type ApproverDuty, type DutyKind, type MovedApprovals } from "@/modules/workflow/leavers";
import { assertCanHold, holdForReplacement } from "@/modules/licenses/shared-accounts";
import { createGeneratedPdf } from "@/modules/documents/service";
import { renderPdf } from "@/shared/pdf/pdf";
import { headerLogos } from "@/modules/organization/logo";
import { queueNotification } from "@/modules/notifications/service";
import { issueToken, tokenActionUrl, revokeTokensForTarget } from "@/shared/tokens/secure-tokens";
import { validateCustomFieldValue, type CustomFieldFormat } from "@/modules/catalogs/format";
import type { AssetStatus } from "@prisma/client";
import type {
  AssetCategoryInput,
  AssetInput,
  AssetAssignmentInput,
  MaintenanceInput,
  DisposalInput,
  AssetTransferInput,
  ClearanceVerifyInput,
} from "./validators";

/**
 * Assets module business logic (SDS Doc 11).
 * Lifecycle: Available → Assigned → Returned → ... → Discarded. One active
 * assignment per asset; handover acknowledgement via secure email link when
 * the category requires it; clearance recovers all assigned assets; disposal
 * requires a linked disposal document. All history immutable.
 */

const MODULE = "assets";

// ---------------------------------------------------------------------------
// Categories (Doc 11 Ch3)
// ---------------------------------------------------------------------------

export async function createAssetCategory(context: AuditContext, input: AssetCategoryInput) {
  const duplicate = await db.assetCategory.findFirst({
    where: {
      name: { equals: input.name, mode: "insensitive" },
      deletedAt: null,
    },
  });
  if (duplicate) {
    throw new ValidationError(undefined, { name: "A category with this name already exists." });
  }
  return db.$transaction(async (tx) => {
    const category = await tx.assetCategory.create({
      data: { ...input, createdById: context.actorUserId ?? null },
    });
    await recordAudit(
      context,
      {
        module: MODULE,
        eventType: "category.created",
        action: `Created asset category "${category.name}"`,
        targetType: "asset_category",
        targetId: category.id,
        targetLabel: category.name,
      },
      tx,
    );
    return category;
  });
}

export async function updateAssetCategory(context: AuditContext, id: string, input: AssetCategoryInput) {
  const existing = await db.assetCategory.findFirst({ where: { id, deletedAt: null } });
  if (!existing) throw new NotFoundError("Asset category not found.");
  const duplicate = await db.assetCategory.findFirst({
    where: {
      name: { equals: input.name, mode: "insensitive" },
      deletedAt: null,
      id: { not: id },
    },
  });
  if (duplicate) {
    throw new ValidationError(undefined, { name: "A category with this name already exists." });
  }
  return db.$transaction(async (tx) => {
    const category = await tx.assetCategory.update({
      where: { id },
      data: { ...input, updatedById: context.actorUserId ?? null },
    });
    await recordAudit(
      context,
      {
        module: MODULE,
        eventType: "category.updated",
        action: `Updated asset category "${category.name}"`,
        targetType: "asset_category",
        targetId: id,
        targetLabel: category.name,
        fieldChanges: diffRecords(
          existing as unknown as Record<string, unknown>,
          category as unknown as Record<string, unknown>,
          ["name", "description", "requireHandoverAcceptance", "requireClearanceRecovery", "workflowId"],
        ),
      },
      tx,
    );
    return category;
  });
}

export async function setAssetCategoryActive(context: AuditContext, id: string, isActive: boolean) {
  const existing = await db.assetCategory.findFirst({ where: { id, deletedAt: null } });
  if (!existing) throw new NotFoundError("Asset category not found.");
  return db.$transaction(async (tx) => {
    const category = await tx.assetCategory.update({ where: { id }, data: { isActive } });
    await recordAudit(
      context,
      {
        module: MODULE,
        eventType: isActive ? "category.enabled" : "category.disabled",
        action: `${isActive ? "Enabled" : "Disabled"} asset category "${category.name}"`,
        targetType: "asset_category",
        targetId: id,
        targetLabel: category.name,
      },
      tx,
    );
    return category;
  });
}

/** Soft-delete an asset category; refused while assets or requests still use it. */
export async function deleteAssetCategory(context: AuditContext, id: string) {
  const category = await db.assetCategory.findFirst({ where: { id, deletedAt: null } });
  if (!category) throw new NotFoundError("Asset category not found.");
  const [assets, requestItems] = await Promise.all([
    db.asset.count({ where: { categoryId: id, deletedAt: null } }),
    db.requestItem.count({ where: { assetCategoryId: id } }),
  ]);
  if (assets > 0 || requestItems > 0) {
    throw new BusinessRuleError(
      `"${category.name}" is still used by ${countOf(assets, "asset")} and ${countOf(requestItems, "request item")}. Clear them before deleting it.`,
    );
  }
  return db.$transaction(async (tx) => {
    await tx.assetCategory.update({
      where: { id },
      data: { isActive: false, deletedAt: new Date(), name: `${category.name} (deleted ${id.slice(0, 8)})` },
    });
    await recordAudit(
      context,
      {
        module: MODULE,
        eventType: "category.deleted",
        action: `Deleted asset category "${category.name}"`,
        targetType: "asset_category",
        targetId: id,
        targetLabel: category.name,
      },
      tx,
    );
  });
}

// ---------------------------------------------------------------------------
// Assets (Doc 11 Ch2/4)
// ---------------------------------------------------------------------------

/**
 * Validate and clean custom field values against the asset model's fieldset.
 * Enforces required fields and per-field formats; returns only recognised keys.
 */
async function normalizeAssetCustomFields(
  modelName: string | null | undefined,
  values: Record<string, string> | undefined,
): Promise<Record<string, string> | undefined> {
  if (!modelName) return undefined;
  const model = await db.assetModel.findFirst({
    where: { name: modelName, deletedAt: null },
    include: { fieldSet: { include: { fields: { orderBy: { sortOrder: "asc" }, include: { customField: true } } } } },
  });
  const fields = model?.fieldSet?.fields ?? [];
  if (fields.length === 0) return undefined;
  const clean: Record<string, string> = {};
  for (const field of fields) {
    const raw = (values?.[field.customFieldId] ?? "").trim();
    if (!raw) {
      if (field.required) {
        throw new ValidationError(undefined, { [`cf_${field.customFieldId}`]: `${field.customField.name} is required.` });
      }
      continue;
    }
    const error = validateCustomFieldValue(field.customField.format as CustomFieldFormat, raw);
    if (error) throw new ValidationError(undefined, { [`cf_${field.customFieldId}`]: error });
    clean[field.customFieldId] = raw;
  }
  return clean;
}

/**
 * An asset's identifying fields must not repeat within a company. A duplicate
 * name or serial is nearly always the same unit entered twice, and the second
 * record silently splits that unit's history - assignments on one row, the
 * handover on the other. Case-insensitive, because "shmv0370" and "SHMV0370"
 * are the same device.
 *
 * On an edit, only a field the user actually changed is checked: an install
 * that already contains a duplicate pair must stay editable, or its owner
 * cannot correct the very records that need correcting.
 */
async function assertAssetIdentifiersAreFree(
  input: AssetInput,
  existing?: { id: string; name: string; assetTag: string | null; serialNumber: string | null },
) {
  const unchanged = (value: string | null | undefined, previous: string | null) =>
    !!existing && (value ?? "").toLowerCase() === (previous ?? "").toLowerCase();
  const scope = {
    companyId: input.companyId,
    deletedAt: null,
    ...(existing ? { id: { not: existing.id } } : {}),
  };
  const [duplicateTag, duplicateName, duplicateSerial] = await Promise.all([
    input.assetTag && !unchanged(input.assetTag, existing?.assetTag ?? null)
      ? db.asset.findFirst({ where: { ...scope, assetTag: { equals: input.assetTag, mode: "insensitive" } } })
      : Promise.resolve(null),
    !unchanged(input.name, existing?.name ?? null)
      ? db.asset.findFirst({ where: { ...scope, name: { equals: input.name, mode: "insensitive" } } })
      : Promise.resolve(null),
    input.serialNumber && !unchanged(input.serialNumber, existing?.serialNumber ?? null)
      ? db.asset.findFirst({
          where: { ...scope, serialNumber: { equals: input.serialNumber, mode: "insensitive" } },
        })
      : Promise.resolve(null),
  ]);

  // Reported together: fixing one at a time, with a round trip each, is a poor
  // way to learn that two fields clash.
  const errors: Record<string, string> = {};
  if (duplicateTag) {
    errors.assetTag = "This asset tag already exists in this company.";
  }
  if (duplicateName) {
    errors.name = `An asset named "${duplicateName.name}" already exists in this company${
      duplicateName.serialNumber ? ` (serial ${duplicateName.serialNumber})` : ""
    }.`;
  }
  if (duplicateSerial) {
    errors.serialNumber = `This serial number is already recorded on "${duplicateSerial.name}".`;
  }
  if (Object.keys(errors).length > 0) throw new ValidationError(undefined, errors);
}

/**
 * An asset may sit at a location of any company: what one property owns is
 * often used at another. Whether the user covers that company is checked by the
 * action. The location the asset already has may stay, even when disabled.
 */
async function assertUsableLocation(locationId: string | null | undefined, currentId: string | null = null) {
  if (!locationId || locationId === currentId) return;
  const location = await db.location.findFirst({ where: { id: locationId, deletedAt: null } });
  if (!location) throw new ValidationError(undefined, { locationId: "Location not found." });
  if (!location.isActive) throw new ValidationError(undefined, { locationId: "This location is disabled. Pick another one." });
}

export async function createAsset(context: AuditContext, input: AssetInput) {
  const category = await db.assetCategory.findFirst({
    where: { id: input.categoryId, deletedAt: null },
  });
  if (!category) throw new BusinessRuleError("Asset category not found.");
  if (!category.isActive) throw new BusinessRuleError("Disabled categories cannot receive new assets.");
  await assertAssetIdentifiersAreFree(input);
  await assertUsableLocation(input.locationId);
  const customFields = await normalizeAssetCustomFields(input.model, input.customFields);
  return db.$transaction(async (tx) => {
    const asset = await tx.asset.create({
      data: { ...input, customFields: customFields ?? undefined, assetTag: input.assetTag ?? null, createdById: context.actorUserId ?? null },
    });
    await recordAudit(
      { ...context, companyId: input.companyId },
      {
        module: MODULE,
        eventType: "asset.created",
        action: `Created asset "${asset.name}"${asset.assetTag ? ` (${asset.assetTag})` : ""}`,
        targetType: "asset",
        targetId: asset.id,
        targetLabel: asset.name,
      },
      tx,
    );
    return asset;
  });
}

export async function updateAsset(context: AuditContext, id: string, input: AssetInput) {
  const existing = await db.asset.findFirst({
    where: { id, deletedAt: null },
    include: { vendor: { select: { name: true } } },
  });
  if (!existing) throw new NotFoundError("Asset not found.");
  if (existing.companyId !== input.companyId) {
    throw new BusinessRuleError("Assets cannot be moved between companies unless explicitly transferred.");
  }
  await assertAssetIdentifiersAreFree(input, existing);
  await assertUsableLocation(input.locationId, existing.locationId);
  const customFields = await normalizeAssetCustomFields(input.model, input.customFields);
  return db.$transaction(async (tx) => {
    const asset = await tx.asset.update({
      where: { id },
      data: { ...input, customFields: customFields ?? undefined, assetTag: input.assetTag ?? null, updatedById: context.actorUserId ?? null },
      include: { vendor: { select: { name: true } } },
    });
    await recordAudit(
      { ...context, companyId: input.companyId },
      {
        module: MODULE,
        eventType: "asset.updated",
        action: `Updated asset "${asset.name}"`,
        targetType: "asset",
        targetId: id,
        targetLabel: asset.name,
        fieldChanges: diffRecords(
          withVendorName(existing),
          withVendorName(asset),
          // Every field the edit form can change, so a correction is always
          // traceable - the price especially, now that it can be edited.
          [
            "name", "assetTag", "serialNumber", "manufacturer", "model", "categoryId",
            "locationId", "vendor", "purchaseDate", "purchasePrice", "currency",
            "warrantyExpiry", "isShared", "notes",
          ],
        ),
      },
      tx,
    );
    return asset;
  });
}

const MANUAL_STATUS_TRANSITIONS: Record<AssetStatus, AssetStatus[]> = {
  AVAILABLE: ["IN_USE", "RESERVED", "OUT_OF_ORDER", "UNDER_REPAIR"],
  ASSIGNED: [], // leave via return / clearance only
  IN_USE: ["AVAILABLE", "OUT_OF_ORDER", "UNDER_REPAIR"],
  UNDER_REPAIR: ["AVAILABLE", "OUT_OF_ORDER"],
  OUT_OF_ORDER: ["AVAILABLE", "UNDER_REPAIR"],
  RESERVED: ["AVAILABLE"],
  DISCARDED: [], // permanent (Doc 11 Ch4)
};

export async function setAssetStatus(context: AuditContext, id: string, status: AssetStatus) {
  const existing = await db.asset.findFirst({ where: { id, deletedAt: null } });
  if (!existing) throw new NotFoundError("Asset not found.");
  if (existing.status === status) return existing;
  if (status === "DISCARDED") {
    throw new BusinessRuleError("Assets are discarded through the disposal process.");
  }
  if (status === "ASSIGNED") {
    throw new BusinessRuleError("Assets become Assigned through the assignment process.");
  }
  if (!MANUAL_STATUS_TRANSITIONS[existing.status].includes(status)) {
    throw new BusinessRuleError(`An asset cannot move from ${existing.status} to ${status}.`);
  }
  return db.$transaction(async (tx) => {
    const asset = await tx.asset.update({
      where: { id },
      data: { status, updatedById: context.actorUserId ?? null },
    });
    await recordAudit(
      { ...context, companyId: asset.companyId },
      {
        module: MODULE,
        eventType: "asset.status_changed",
        action: `Changed asset "${asset.name}" status to ${status}`,
        targetType: "asset",
        targetId: id,
        targetLabel: asset.name,
        fieldChanges: [{ field: "status", previousValue: existing.status, newValue: status }],
      },
      tx,
    );
    return asset;
  });
}

// ---------------------------------------------------------------------------
// Assignments & returns (Doc 11 Ch5)
// ---------------------------------------------------------------------------

export async function assignAsset(
  context: AuditContext,
  input: AssetAssignmentInput,
  options: { requestItemId?: string; skipHandover?: boolean } = {},
  client?: DbClient,
) {
  const run = async (tx: DbClient) => {
    const [asset, person, department] = await Promise.all([
      tx.asset.findFirst({ where: { id: input.assetId, deletedAt: null }, include: { category: true } }),
      input.personId
        ? tx.person.findFirst({ where: { id: input.personId, deletedAt: null } })
        : Promise.resolve(null),
      input.departmentId
        ? tx.department.findFirst({ where: { id: input.departmentId, deletedAt: null }, include: { company: true } })
        : Promise.resolve(null),
    ]);
    if (!asset) throw new NotFoundError("Asset not found.");
    if (input.personId && !person) throw new NotFoundError("Employee not found.");
    if (person && !person.isActive) throw new BusinessRuleError("Only active employees may receive assets.");
    if (input.departmentId && !department) throw new NotFoundError("Department not found.");
    if (department && !department.isActive) {
      throw new BusinessRuleError("Only active departments may hold assets.");
    }
    // Assets are not company-locked for assignment: an asset owned by one company
    // may be given to an employee - or a department - of another (e.g. an HRH
    // laptop to a CXR staff member, or a CXR phone to the HRH IT department).
    // Shared equipment (a department phone used by every concierge) may be held
    // by several people at once, so it stays assignable while already ASSIGNED.
    // A department holds an asset on its own: nobody else may hold it at the same
    // time, shared or not, because the department is already the collective
    // holder. So department assignment needs a free asset.
    const assignableStatuses: AssetStatus[] = asset.isShared && !department
      ? ["AVAILABLE", "RESERVED", "ASSIGNED"]
      : ["AVAILABLE", "RESERVED"];
    if (!assignableStatuses.includes(asset.status)) {
      throw new BusinessRuleError(`Only Available assets may be assigned (current status: ${asset.status}).`);
    }
    const activeAssignment = await tx.assetAssignment.findFirst({
      where: {
        assetId: input.assetId,
        status: { in: ["PENDING", "ASSIGNED"] },
        deletedAt: null,
        ...(asset.isShared && !department ? { personId: input.personId } : {}),
      },
      include: { department: true },
    });
    if (activeAssignment) {
      throw new BusinessRuleError(
        activeAssignment.department
          ? `This asset is held by the ${activeAssignment.department.name} department. Return it before assigning it to anyone else.`
          : asset.isShared && !department
            ? "This person already holds this shared asset."
            : "This asset already has an active assignment.",
      );
    }

    const assignment = await tx.assetAssignment.create({
      data: {
        assetId: input.assetId,
        personId: input.personId ?? null,
        departmentId: input.departmentId ?? null,
        requestItemId: options.requestItemId ?? null,
        status: "ASSIGNED",
        assignedById: context.actorUserId ?? null,
        assignedByLabel: context.actorName ?? context.actorLabel,
        notes: input.notes ?? null,
      },
    });
    await tx.asset.update({ where: { id: input.assetId }, data: { status: "ASSIGNED" } });
    await recordAudit(
      { ...context, companyId: asset.companyId },
      {
        module: MODULE,
        eventType: "asset.assigned",
        action: department
          ? `Assigned asset "${asset.name}" to the ${department.name} department (${department.company.name})`
          : `Assigned asset "${asset.name}" to ${person!.firstName} ${person!.lastName}`,
        targetType: "asset_assignment",
        targetId: assignment.id,
        targetLabel: asset.name,
      },
      tx,
    );
    // skipHandover means this assignment raises no handover at all: completing a
    // request is not the same as handing the equipment over. The form is
    // generated later from the employee's profile, when they actually collect
    // it, so the acknowledgement is signed against a real handover.
    // A department has nobody to sign, so its form is raised by a department
    // head from their own profile instead.
    return {
      assignment,
      requiresHandover:
        !!input.personId && asset.category.requireHandoverAcceptance && !options.skipHandover,
    };
  };

  if (client) return run(client);
  const result = await db.$transaction(async (tx) => run(tx));
  // Handover generation happens after the assignment transaction commits so a
  // PDF/email failure never rolls back the assignment (Doc 02 Ch13). A failure
  // here must not surface as an error - the assignment already succeeded.
  if (result.requiresHandover) {
    try {
      await createHandoverForAssignments(context, result.assignment.personId!, [result.assignment.id]);
    } catch (error) {
      console.error("[axivo] Asset assigned but handover generation failed:", error);
    }
  }
  return result;
}

export async function returnAsset(context: AuditContext, assignmentId: string, notes?: string | null) {
  const existing = await db.assetAssignment.findFirst({
    where: { id: assignmentId, deletedAt: null },
    include: { asset: true, person: true, department: { include: { company: true } } },
  });
  if (!existing) throw new NotFoundError("Asset assignment not found.");
  if (existing.status !== "ASSIGNED" && existing.status !== "PENDING") {
    throw new BusinessRuleError("Only active assignments can be returned.");
  }
  return db.$transaction(async (tx) => {
    const assignment = await tx.assetAssignment.update({
      where: { id: assignmentId },
      data: {
        status: "RETURNED",
        returnedAt: new Date(),
        returnedById: context.actorUserId ?? null,
        notes: notes ?? existing.notes,
      },
    });
    // Returning restores Available unless another operational status applies (Doc 11 Ch5).
    // A shared asset stays Assigned while anyone else still holds it; only the
    // last holder returning frees it.
    const otherHolders = await tx.assetAssignment.count({
      where: {
        assetId: existing.assetId,
        id: { not: assignmentId },
        status: { in: ["PENDING", "ASSIGNED"] },
        deletedAt: null,
      },
    });
    if (otherHolders === 0) {
      await tx.asset.update({ where: { id: existing.assetId }, data: { status: "AVAILABLE" } });
    }
    await recordAudit(
      { ...context, companyId: existing.asset.companyId },
      {
        module: MODULE,
        eventType: "asset.returned",
        action: existing.department
          ? `Returned asset "${existing.asset.name}" from the ${existing.department.name} department (${existing.department.company.name})`
          : `Returned asset "${existing.asset.name}" from ${existing.person!.firstName} ${existing.person!.lastName}`,
        targetType: "asset_assignment",
        targetId: assignmentId,
        targetLabel: existing.asset.name,
      },
      tx,
    );
    return assignment;
  });
}

/**
 * Undo an assignment that should never have been made: the wrong employee was
 * picked and the equipment never changed hands.
 *
 * Deliberately not a return. A return states that somebody held the asset and
 * gave it back, which would be untrue of them - and their profile is the record
 * of what they are answerable for. So the cancelled assignment leaves no trace
 * there, while the asset's own history keeps it (its chain of custody must be
 * complete) and the audit trail records who corrected it and why.
 *
 * Refused once the handover has been acknowledged: at that point the person has
 * signed for the asset, and the way back is a return.
 */
export async function cancelAssignment(context: AuditContext, assignmentId: string, reason: string) {
  const existing = await db.assetAssignment.findFirst({
    where: { id: assignmentId, deletedAt: null },
    include: {
      asset: true,
      person: true,
      department: { include: { company: true } },
      handoverAssets: { include: { handover: true } },
    },
  });
  if (!existing) throw new NotFoundError("Asset assignment not found.");
  if (existing.status !== "ASSIGNED" && existing.status !== "PENDING") {
    throw new BusinessRuleError("Only an active assignment can be cancelled.");
  }
  const signed =
    !!existing.acknowledgedAt ||
    existing.handoverAssets.some((entry) => entry.handover.status === "ACKNOWLEDGED");
  if (signed) {
    throw new BusinessRuleError(
      "This handover has been acknowledged, so the assignment stands. Return the asset instead.",
    );
  }
  // A form already sent names the wrong holder, so it is void - including any
  // other assets on it, which need a fresh form once the mix-up is sorted out.
  const openHandovers = existing.handoverAssets
    .filter((entry) => entry.handover.status === "PENDING")
    .map((entry) => entry.handover);
  const holder = existing.department
    ? `the ${existing.department.name} department (${existing.department.company.name})`
    : `${existing.person!.firstName} ${existing.person!.lastName}`;

  const result = await db.$transaction(async (tx) => {
    const assignment = await tx.assetAssignment.update({
      where: { id: assignmentId },
      data: { status: "CANCELLED", notes: reason },
    });
    for (const handover of openHandovers) {
      await tx.handover.update({ where: { id: handover.id }, data: { status: "CANCELLED" } });
    }
    // Returning frees the asset unless somebody else still holds it; cancelling
    // an assignment that should not exist is no different.
    const otherHolders = await tx.assetAssignment.count({
      where: {
        assetId: existing.assetId,
        id: { not: assignmentId },
        status: { in: ["PENDING", "ASSIGNED"] },
        deletedAt: null,
      },
    });
    if (otherHolders === 0) {
      await tx.asset.update({ where: { id: existing.assetId }, data: { status: "AVAILABLE" } });
    }
    await recordAudit(
      { ...context, companyId: existing.asset.companyId },
      {
        module: MODULE,
        eventType: "asset.assignment_cancelled",
        action: `Cancelled assignment of "${existing.asset.name}" to ${holder} (assigned in error: ${reason})`,
        targetType: "asset_assignment",
        targetId: assignmentId,
        targetLabel: existing.asset.name,
        details: {
          reason,
          cancelledHandovers: openHandovers.length,
        },
      },
      tx,
    );
    return assignment;
  });

  // Outside the transaction: the links are dead either way, and a token-store
  // failure must not undo the correction itself.
  for (const handover of openHandovers) {
    await revokeTokensForTarget("handover", handover.id);
  }
  return result;
}

// ---------------------------------------------------------------------------
// Handover (Doc 11 Ch6)
// ---------------------------------------------------------------------------

/**
 * Build and store the handover PDF for one handover, reflecting its current
 * acknowledgement state. Passing an existing document id regenerates that same
 * document as a new version rather than creating a second one: once the
 * employee acknowledges, the single form on file is replaced by the signed
 * version so no stale "Not yet acknowledged" copy is left behind.
 */
/**
 * The handover form itself, independent of whether it is being previewed or
 * filed. Preview renders this straight to a PDF and stores nothing: a form is
 * only recorded in Documents once it is actually sent.
 */
function handoverPdfDefinition(
  person: { firstName: string; lastName: string; employeeId: string; email: string;
    isThirdParty: boolean; externalCompanyName: string | null; companyId: string;
    company: { name: string }; department: { name: string } | null; position: { name: string } | null },
  assignments: { assignedAt: Date; department: { name: string; company: { name: string } } | null;
    asset: { name: string; assetTag: string | null; serialNumber: string | null;
    model: string | null; isShared: boolean; category: { name: string } } }[],
  acknowledgement: {
    acknowledgedAt: Date | null; acknowledgedIp: string | null; acknowledgedUserAgent: string | null;
    acknowledgedTermsVersion: string | null; acknowledgedHash: string | null;
  },
) {
  // A department head signs for their own equipment and for their department's
  // on one form, so the holder is spelled out per row whenever both appear.
  const departmentAssets = assignments.filter((a) => a.department);
  const showHolder = departmentAssets.length > 0;
  return {
      title: "Asset Handover Form",
      branding: { systemName: "Axivo", companyName: person.company.name, companyId: person.companyId },
      sections: [
        {
          // A third party is not staff, so the block names their employer in
          // place of our department and position, which are empty for them.
          heading: person.isThirdParty ? "Recipient" : "Employee",
          fields: person.isThirdParty
            ? [
                { label: "Name", value: `${person.firstName} ${person.lastName}` },
                { label: "Employee ID", value: person.employeeId },
                { label: "Company", value: person.externalCompanyName ?? "External" },
                { label: "Property", value: person.company.name },
                { label: "Email", value: person.email },
              ]
            : [
                { label: "Name", value: `${person.firstName} ${person.lastName}` },
                { label: "Employee ID", value: person.employeeId },
                { label: "Company", value: person.company.name },
                { label: "Department", value: person.department?.name ?? "None" },
                { label: "Position", value: person.position?.name ?? "None" },
                { label: "Email", value: person.email },
              ],
        },
        {
          heading: "Assets",
          table: {
            headers: [
              "Asset",
              ...(showHolder ? ["Held By"] : []),
              "Category",
              "Tag",
              "Serial Number",
              "Model",
              "Assigned",
            ],
            rows: assignments.map((a) => [
              a.asset.name,
              ...(showHolder
                ? [
                    a.department
                      ? `${a.department.name} department (${a.department.company.name})`
                      : `${person.firstName} ${person.lastName}`,
                  ]
                : []),
              a.asset.category.name,
              a.asset.assetTag ?? "None",
              a.asset.serialNumber ?? "None",
              a.asset.model ?? "None",
              formatDate(a.assignedAt),
            ]),
          },
        },
        {
          heading: "Terms of Responsibility",
          paragraphs: [
            handoverTerms({
              companyName: person.company.name,
              includesSharedAsset: assignments.some((a) => a.asset.isShared),
              includesDepartmentAsset: showHolder,
              signerIsThirdParty: person.isThirdParty,
              signerCompanyName: person.externalCompanyName,
            }),
          ],
        },
        {
          // Filled in once the employee acknowledges through the secure link.
          // Present but blank beforehand, so a printed copy has a place for it.
          // When signed it records the full electronic-signature evidence: who
          // signed, when, from where, the terms version, and a verification hash
          // of the exact signed content so any later change is detectable.
          heading: "Acknowledgement",
          fields: acknowledgement.acknowledgedAt
            ? [
                { label: "Acknowledged by", value: `${person.firstName} ${person.lastName} (${person.employeeId})` },
                { label: "Identity confirmed with", value: "Employee ID entered by signer" },
                { label: "Acknowledged on", value: formatDateTimeWithZone(acknowledgement.acknowledgedAt) },
                { label: "IP address", value: acknowledgement.acknowledgedIp ?? "Not recorded" },
                { label: "Device", value: acknowledgement.acknowledgedUserAgent ?? "Not recorded" },
                { label: "Terms version", value: acknowledgement.acknowledgedTermsVersion ?? "—" },
                { label: "Verification hash (SHA-256)", value: acknowledgement.acknowledgedHash ?? "—" },
              ]
            : [{ label: "Acknowledged on", value: "Not yet acknowledged" }],
        },
      ],
    footerNote:
      "Electronic acknowledgement is recorded with the signer's identity, timestamp, originating address and a verification hash of the signed content, and is binding within company policy.",
  };
}

/** The people/assets a handover form covers, loaded the same way for both paths. */
const handoverFormInclude = {
  person: { include: { company: true, department: true, position: true } },
  assets: {
    include: {
      assetAssignment: {
        include: {
          asset: { include: { category: true } },
          department: { select: { name: true, company: { select: { name: true } } } },
        },
      },
    },
  },
} as const;

/**
 * The departments this person is an active head of. Equipment held by a
 * department is signed for by its head, so those assignments are offered on the
 * head's own profile alongside their personal ones.
 */
export async function headedDepartmentIds(personId: string): Promise<string[]> {
  const heads = await db.departmentHead.findMany({
    where: { personId, isActive: true, deletedAt: null, department: { deletedAt: null } },
    select: { departmentId: true },
  });
  return heads.map((head) => head.departmentId);
}

/** Assignments a given person may sign a handover for: their own, plus their departments'. */
async function handoverHolderFilter(personId: string) {
  const departmentIds = await headedDepartmentIds(personId);
  return departmentIds.length > 0
    ? { OR: [{ personId }, { departmentId: { in: departmentIds } }] }
    : { personId };
}

/**
 * Render the form for a set of assignments without recording anything, so it can
 * be reviewed before the decision to send it is taken.
 */
export async function renderHandoverPreview(personId: string, assignmentIds: string[]): Promise<Buffer> {
  const person = await db.person.findFirstOrThrow({
    where: { id: personId, deletedAt: null },
    include: { company: true, department: true, position: true },
  });
  const assignments = await db.assetAssignment.findMany({
    where: {
      id: { in: assignmentIds },
      status: "ASSIGNED",
      deletedAt: null,
      ...(await handoverHolderFilter(personId)),
    },
    include: {
      asset: { include: { category: true } },
      department: { select: { name: true, company: { select: { name: true } } } },
    },
    orderBy: { assignedAt: "asc" },
  });
  if (assignments.length === 0) throw new BusinessRuleError("No eligible assignments for handover.");
  const definition = handoverPdfDefinition(person, assignments, {
    acknowledgedAt: null, acknowledgedIp: null, acknowledgedUserAgent: null,
    acknowledgedTermsVersion: null, acknowledgedHash: null,
  });
  const logos = await headerLogos(person.companyId);
  return renderPdf({ ...definition, branding: { ...definition.branding, ...(logos ? { logos } : {}) } });
}

async function generateHandoverDocument(
  context: AuditContext,
  handoverId: string,
  existingDocumentId?: string,
) {
  const handover = await db.handover.findFirstOrThrow({
    where: { id: handoverId },
    include: handoverFormInclude,
  });
  const person = handover.person;
  // Only the assets selected for this handover belong on the form; the employee's
  // licenses are a separate record and were never part of what is handed over.
  const assignments = handover.assets.map((entry) => entry.assetAssignment);

  return createGeneratedPdf(context, {
    companyId: person.companyId,
    ...(existingDocumentId ? { existingDocumentId, changeSummary: "Acknowledged" } : {}),
    name: `Asset Handover - ${person.firstName} ${person.lastName} - ${formatDate(new Date())}`,
    categoryName: "Asset Handover",
    links: [
      { entityType: "handover", entityId: handover.id },
      { entityType: "person", entityId: person.id },
      ...assignments.map((a) => ({ entityType: "asset", entityId: a.assetId })),
    ],
    definition: handoverPdfDefinition(person, assignments, handover),
  });
}

/**
 * Generate a handover document covering one or more assignments and email a
 * secure acknowledgement link to the employee.
 */
export async function createHandoverForAssignments(
  context: AuditContext,
  personId: string,
  assignmentIds: string[],
  send = true,
) {
  const person = await db.person.findFirst({
    where: { id: personId, deletedAt: null },
  });
  if (!person) throw new NotFoundError("Employee not found.");
  const assignments = await db.assetAssignment.findMany({
    where: {
      id: { in: assignmentIds },
      status: "ASSIGNED",
      deletedAt: null,
      ...(await handoverHolderFilter(personId)),
    },
  });
  if (assignments.length === 0) {
    throw new BusinessRuleError("No eligible assignments for handover.");
  }

  const handover = await db.$transaction(async (tx) => {
    const created = await tx.handover.create({
      data: {
        companyId: person.companyId,
        personId,
        status: "PENDING",
        createdById: context.actorUserId ?? null,
        assets: { create: assignments.map((a) => ({ assetAssignmentId: a.id })) },
      },
    });
    await recordAudit(
      { ...context, companyId: person.companyId },
      {
        module: MODULE,
        eventType: "handover.generated",
        action: `Generated asset handover for ${person.firstName} ${person.lastName} (${countOf(assignments.length, "asset")})`,
        targetType: "handover",
        targetId: created.id,
      },
      tx,
    );
    return created;
  });

  // Generate the handover PDF and link it.
  const document = await generateHandoverDocument(context, handover.id);
  await db.handover.update({ where: { id: handover.id }, data: { documentId: document.id } });

  // When generated manually the form is previewed first, then sent explicitly
  // via sendHandover. Automatic (assignment-triggered) handovers send now.
  if (send) {
    await sendHandover(context, handover.id);
  }
  return db.handover.findUniqueOrThrow({ where: { id: handover.id } });
}

/** Send (or resend) the secure acknowledgement email for a generated handover. */
export async function sendHandover(
  context: AuditContext,
  handoverId: string,
  overrideEmail?: string,
) {
  const handover = await db.handover.findFirst({
    where: { id: handoverId },
    include: {
      person: true,
      assets: {
        include: {
          assetAssignment: {
            include: {
              asset: { include: { category: true } },
              department: { select: { name: true, company: { select: { name: true } } } },
            },
          },
        },
      },
    },
  });
  if (!handover) throw new NotFoundError("Handover not found.");
  if (handover.status === "ACKNOWLEDGED") {
    throw new BusinessRuleError("This handover has already been acknowledged.");
  }
  const person = handover.person;
  // Resending invalidates any previous link and, when given, uses a one-off
  // address without touching the employee profile.
  const recipientEmail = overrideEmail?.trim() || person.email;
  await revokeTokensForTarget("handover", handover.id);
  const { token } = await issueToken({
    purpose: "ASSET_HANDOVER",
    email: recipientEmail,
    personId: person.id,
    targetType: "handover",
    targetId: handover.id,
  });
  const url = await tokenActionUrl("/action/handover", token);
  // Itemise the assigned assets with their category so the email is clear about
  // exactly what is being handed over, not just how many.
  const assetLines = handover.assets.map((entry) => {
    const asset = entry.assetAssignment.asset;
    const name = asset.name || asset.assetTag || "Asset";
    const department = entry.assetAssignment.department;
    // Department equipment is signed for as its head, not for personal use, so
    // the email says which rows those are.
    return [
      name,
      asset.category.name,
      department ? `${department.name} department (${department.company.name})` : null,
    ]
      .filter(Boolean)
      .join(" · ");
  });
  const assetList =
    assetLines.length > 0
      ? html`<br/><br/><strong>Assets assigned</strong>${assetLines.map((line) => html`<br/>${line}`)}<br/>`
      : "";
  await queueNotification({
    companyId: handover.companyId,
    eventType: "ASSET_HANDOVER",
    templateKey: "asset_handover",
    variables: {
      employeeName: `${person.firstName} ${person.lastName}`,
      assetCount: String(handover.assets.length),
      assetList,
      actionButton: emailButton(url, "Review & acknowledge"),
    },
    subject: "Asset handover acknowledgement required",
    body: html`Dear ${person.firstName},<br/><br/>Company assets have been assigned to you. Please review and acknowledge receipt using the button below.${assetList}<br/>${emailButton(url, "Review & acknowledge")}`,
    recipients: [{ email: recipientEmail, name: `${person.firstName} ${person.lastName}`, personId: person.id }],
    entityType: "handover",
    entityId: handover.id,
    dedupeKey: `handover:${handover.id}:sent:${Date.now()}`,
  });
  await db.handover.update({ where: { id: handover.id }, data: { sentAt: new Date() } });
  await recordAudit(
    { ...context, companyId: handover.companyId },
    {
      module: MODULE,
      eventType: "handover.sent",
      action: `Sent handover acknowledgement to ${person.firstName} ${person.lastName}${overrideEmail ? ` at ${recipientEmail}` : ""}`,
      targetType: "handover",
      targetId: handover.id,
    },
  );
  return handover;
}

/** Acknowledge a handover through its secure token (public action). */
export async function acknowledgeHandover(context: AuditContext, handoverId: string) {
  const handover = await db.handover.findFirst({
    where: { id: handoverId },
    include: {
      person: { include: { company: true } },
      assets: {
        include: {
          assetAssignment: {
            include: {
              asset: { include: { category: true } },
              department: { select: { name: true, company: { select: { name: true } } } },
            },
          },
        },
      },
    },
  });
  if (!handover) throw new NotFoundError("Handover not found.");
  if (handover.status === "ACKNOWLEDGED") {
    throw new BusinessRuleError("This handover has already been acknowledged.");
  }
  const now = new Date();
  // Hash exactly what the employee agreed to — their identity, the assets, and
  // the terms in force — so any later change to any of it is detectable.
  const acknowledgedHash = signatureHash({
    handoverId: handover.id,
    termsVersion: HANDOVER_TERMS_VERSION,
    terms: handoverTerms({
      companyName: handover.person.company.name,
      includesSharedAsset: handover.assets.some((entry) => entry.assetAssignment.asset.isShared),
      includesDepartmentAsset: handover.assets.some((entry) => !!entry.assetAssignment.departmentId),
      signerIsThirdParty: handover.person.isThirdParty,
      signerCompanyName: handover.person.externalCompanyName,
    }),
    person: {
      id: handover.person.id,
      employeeId: handover.person.employeeId,
      name: `${handover.person.firstName} ${handover.person.lastName}`,
      email: handover.person.email,
    },
    assets: handover.assets.map((entry) => {
      const asset = entry.assetAssignment.asset;
      return {
        name: asset.name,
        assetTag: asset.assetTag,
        serialNumber: asset.serialNumber,
        manufacturer: asset.manufacturer,
        model: asset.model,
        category: asset.category.name,
        heldByDepartment: entry.assetAssignment.department?.name ?? null,
        heldByDepartmentCompany: entry.assetAssignment.department?.company.name ?? null,
        assignedAt: entry.assetAssignment.assignedAt.toISOString(),
      };
    }),
  });
  await db.$transaction(async (tx) => {
    await tx.handover.update({
      where: { id: handoverId },
      data: {
        status: "ACKNOWLEDGED",
        acknowledgedAt: now,
        acknowledgedIp: context.ipAddress ?? null,
        acknowledgedUserAgent: context.userAgent ?? null,
        acknowledgedTermsVersion: HANDOVER_TERMS_VERSION,
        acknowledgedHash,
      },
    });
    await tx.assetAssignment.updateMany({
      where: { id: { in: handover.assets.map((a) => a.assetAssignmentId) } },
      data: { acknowledgedAt: now },
    });
    await recordAudit(
      { ...context, companyId: handover.companyId },
      {
        module: MODULE,
        eventType: "handover.acknowledged",
        action: `Handover acknowledged by ${handover.person.firstName} ${handover.person.lastName}`,
        targetType: "handover",
        targetId: handoverId,
      },
      tx,
    );
  });

  // Replace the stored form with its acknowledged version, so the document on
  // file carries the signature timestamp instead of "Not yet acknowledged".
  // Regenerating the same document (rather than adding a second one) means the
  // pending copy does not linger in the employee's document list.
  if (handover.documentId) {
    await generateHandoverDocument(context, handoverId, handover.documentId);
  } else {
    const document = await generateHandoverDocument(context, handoverId);
    await db.handover.update({ where: { id: handoverId }, data: { documentId: document.id } });
  }
}

// ---------------------------------------------------------------------------
// Clearance (Doc 11 Ch7)
// ---------------------------------------------------------------------------

export async function startClearance(context: AuditContext, personId: string, notes?: string) {
  const person = await db.person.findFirst({ where: { id: personId, deletedAt: null } });
  if (!person) throw new NotFoundError("Employee not found.");
  const openClearance = await db.clearance.findFirst({
    where: { personId, status: "IN_PROGRESS" },
  });
  if (openClearance) {
    throw new BusinessRuleError("A clearance is already in progress for this employee.");
  }
  // Every open assignment is identified automatically: assets, application
  // access and license seats (Doc 11 Ch7). Each becomes a clearance item.
  const [assetAssignments, appAssignments, licenseAssignments] = await Promise.all([
    db.assetAssignment.findMany({ where: { personId, status: "ASSIGNED", deletedAt: null }, include: { asset: true } }),
    db.applicationAssignment.findMany({ where: { personId, status: "ACTIVE", deletedAt: null }, include: { application: true } }),
    // A suspended seat is still paid for, so it has to be settled as well.
    db.licenseAssignment.findMany({ where: { personId, status: { in: ["ACTIVE", "PENDING", "SUSPENDED"] }, deletedAt: null }, include: { license: true } }),
  ]);
  const totalItems = assetAssignments.length + appAssignments.length + licenseAssignments.length;

  return db.$transaction(async (tx) => {
    const clearance = await tx.clearance.create({
      data: {
        companyId: person.companyId,
        personId,
        status: "IN_PROGRESS",
        notes,
        itRepresentativeId: context.actorUserId ?? null,
        createdById: context.actorUserId ?? null,
        items: {
          create: [
            ...assetAssignments.map((assignment) => ({ kind: "ASSET" as const, assetAssignmentId: assignment.id })),
            ...appAssignments.map((assignment) => ({ kind: "APPLICATION" as const, applicationAssignmentId: assignment.id })),
            ...licenseAssignments.map((assignment) => ({ kind: "LICENSE" as const, licenseAssignmentId: assignment.id })),
          ],
        },
      },
    });
    await recordAudit(
      { ...context, companyId: person.companyId },
      {
        module: MODULE,
        eventType: "clearance.started",
        action: `Started clearance for ${person.firstName} ${person.lastName} (${countOf(totalItems, "item")})`,
        targetType: "clearance",
        targetId: clearance.id,
      },
      tx,
    );
    return clearance;
  });
}

/** Cancel an in-progress clearance without changing any assignments (Doc 11 Ch7). */
export async function cancelClearance(context: AuditContext, clearanceId: string) {
  const clearance = await db.clearance.findFirst({ where: { id: clearanceId }, include: { person: true } });
  if (!clearance) throw new NotFoundError("Clearance not found.");
  if (clearance.status !== "IN_PROGRESS") throw new BusinessRuleError("This clearance is no longer in progress.");
  await db.clearance.update({ where: { id: clearanceId }, data: { status: "CANCELLED" } });
  await recordAudit(
    { ...context, companyId: clearance.companyId },
    {
      module: MODULE,
      eventType: "clearance.cancelled",
      action: `Cancelled clearance for ${clearance.person.firstName} ${clearance.person.lastName}`,
      targetType: "clearance",
      targetId: clearanceId,
    },
  );
  return clearance.id;
}

/** Remove a single item from an in-progress clearance (e.g. handled separately). */
export async function removeClearanceItem(context: AuditContext, clearanceItemId: string) {
  const item = await db.clearanceItem.findFirst({ where: { id: clearanceItemId }, include: { clearance: true } });
  if (!item) throw new NotFoundError("Clearance item not found.");
  if (item.clearance.status !== "IN_PROGRESS") throw new BusinessRuleError("This clearance is no longer in progress.");
  await db.clearanceItem.delete({ where: { id: clearanceItemId } });
  await recordAudit(
    { ...context, companyId: item.clearance.companyId },
    {
      module: MODULE,
      eventType: "clearance.item_removed",
      action: `Removed an item from clearance`,
      targetType: "clearance",
      targetId: item.clearanceId,
    },
  );
  return item.clearanceId;
}

export async function verifyClearanceItem(context: AuditContext, input: ClearanceVerifyInput) {
  const item = await db.clearanceItem.findFirst({
    where: { id: input.clearanceItemId },
    include: {
      clearance: true,
      assetAssignment: { include: { asset: true } },
      applicationAssignment: { include: { application: true } },
      licenseAssignment: { include: { license: true } },
    },
  });
  if (!item) throw new NotFoundError("Clearance item not found.");
  if (item.clearance.status !== "IN_PROGRESS") {
    throw new BusinessRuleError("This clearance is no longer in progress.");
  }
  const label =
    item.assetAssignment?.asset.name ??
    item.applicationAssignment?.application.name ??
    item.licenseAssignment?.license.name ??
    "item";
  const keep = input.status === "KEPT";
  if (keep) {
    if (item.kind !== "LICENSE") throw new BusinessRuleError("Only a license can be kept for a replacement.");
    // Nothing moves until the clearance completes; this only says early that it could not.
    await assertCanHold(item.clearance.companyId, input.keptEmail!);
  }
  const comments = keep
    ? [`Sign-in blocked. Kept with ${input.keptEmail} for a replacement.`, input.comments].filter(Boolean).join(" ")
    : (input.comments ?? null);
  return db.$transaction(async (tx) => {
    await tx.clearanceItem.update({
      where: { id: item.id },
      data: {
        status: input.status,
        comments,
        keptEmail: keep ? input.keptEmail! : null,
        verifiedAt: new Date(),
        verifiedById: context.actorUserId ?? null,
      },
    });
    await recordAudit(
      { ...context, companyId: item.clearance.companyId },
      {
        module: MODULE,
        eventType: "clearance.item_verified",
        action: keep
          ? `Kept license "${label}" with ${input.keptEmail} for a replacement`
          : `Verified ${item.kind.toLowerCase()} "${label}" as ${input.status}`,
        targetType: "clearance_item",
        targetId: item.id,
        targetLabel: label,
        details: input.comments ? { comments: input.comments } : undefined,
      },
      tx,
    );
  });
}

/** Back to not verified, for a license marked the wrong way. */
export async function undoClearanceItem(context: AuditContext, clearanceItemId: string) {
  const item = await db.clearanceItem.findFirst({
    where: { id: clearanceItemId },
    include: { clearance: true, licenseAssignment: { include: { license: true } } },
  });
  if (!item) throw new NotFoundError("Clearance item not found.");
  if (item.clearance.status !== "IN_PROGRESS") throw new BusinessRuleError("This clearance is no longer in progress.");
  if (item.kind !== "LICENSE") throw new BusinessRuleError("Only a license can be chosen again.");
  await db.clearanceItem.update({
    where: { id: item.id },
    data: { status: "PENDING", comments: null, keptEmail: null, verifiedAt: null, verifiedById: null },
  });
  await recordAudit(
    { ...context, companyId: item.clearance.companyId },
    {
      module: MODULE,
      eventType: "clearance.item_reopened",
      action: `Marked license "${item.licenseAssignment?.license.name ?? "license"}" as not verified`,
      targetType: "clearance_item",
      targetId: item.id,
    },
  );
}

interface TakeOver {
  /** One answer for each thing they approve: who takes over, or null for nobody yet. */
  replacements: { dutyId: string; personId: string | null }[];
  /** The properties the user may change; the rest is left to those who cover them. */
  covers: (companyId: string) => boolean;
  mayChoose: Record<DutyKind, boolean>;
}

/** Match every answer to what the leaver approves today, and check who was picked. */
async function resolveReplacements(leaverId: string, takeOver: TakeOver) {
  const duties = (await approverDuties(leaverId)).filter((duty) => takeOver.covers(duty.companyId));
  const answers = new Map(takeOver.replacements.map((row) => [row.dutyId, row.personId]));
  const people = await db.person.findMany({
    where: {
      id: { in: [...answers.values()].filter((id): id is string => !!id), not: leaverId },
      isActive: true,
      deletedAt: null,
    },
  });
  const errors: Record<string, string> = {};
  const chosen: { duty: ApproverDuty; person: (typeof people)[number] | null }[] = [];
  for (const duty of duties) {
    const personId = answers.get(duty.id);
    const person = people.find((row) => row.id === personId) ?? null;
    if (personId === undefined) errors[`replacement-${duty.id}`] = `Choose who takes over ${duty.name}, or tick that there is nobody yet.`;
    else if (personId && !takeOver.mayChoose[duty.kind]) throw new AuthorizationError(`You can't choose who takes over ${duty.name}.`);
    else if (personId && !person) errors[`replacement-${duty.id}`] = "Pick someone who still works here.";
    else chosen.push({ duty, person });
  }
  if (Object.keys(errors).length > 0) throw new ValidationError(undefined, errors);
  return chosen;
}

export async function completeClearance(
  context: AuditContext,
  clearanceId: string,
  finalStatus: "RESIGNED" | "TERMINATED",
  takeOver: TakeOver,
): Promise<MovedApprovals> {
  const clearance = await db.clearance.findFirst({
    where: { id: clearanceId },
    include: {
      person: { include: { company: true, department: true, position: true } },
      items: {
        include: {
          assetAssignment: { include: { asset: true } },
          applicationAssignment: { include: { application: true } },
          licenseAssignment: { include: { license: true } },
          sharedAccount: true,
        },
      },
    },
  });
  if (!clearance) throw new NotFoundError("Clearance not found.");
  if (clearance.status !== "IN_PROGRESS") {
    throw new BusinessRuleError("This clearance is not in progress.");
  }
  const unverified = clearance.items.filter((item) => item.status === "PENDING");
  if (unverified.length > 0) {
    throw new BusinessRuleError(
      `${countOf(unverified.length, "item")} ${unverified.length === 1 ? "has" : "have"} not been verified yet. Verify every item before completing clearance.`,
    );
  }

  // A leaver still knows the password of every shared account they use, so
  // each is settled first (Doc 10 Ch4).
  const sharedAccounts = await db.sharedAccountUser.count({
    where: { personId: clearance.personId, endedAt: null, sharedAccount: { deletedAt: null } },
  });
  if (sharedAccounts > 0) {
    throw new BusinessRuleError(
      `This employee still uses ${countOf(sharedAccounts, "shared account")}. Take them off each one before completing clearance.`,
    );
  }

  const replacements = await resolveReplacements(clearance.personId, takeOver);

  // Licenses kept for the replacement, by the address they stay with. One
  // removed by hand in the meantime is no longer there to keep.
  const kept = new Map<string, string[]>();
  for (const item of clearance.items) {
    if (item.status !== "KEPT" || !item.keptEmail || !item.licenseAssignment || item.licenseAssignment.status === "REMOVED") continue;
    kept.set(item.keptEmail, [...(kept.get(item.keptEmail) ?? []), item.licenseAssignment.id]);
  }

  const now = new Date();
  await db.$transaction(async (tx) => {
    // Two people completing it at once must not both succeed.
    const completed = await tx.clearance.updateMany({
      where: { id: clearanceId, status: "IN_PROGRESS" },
      data: { status: "COMPLETED", completedAt: now, completedById: context.actorUserId ?? null },
    });
    if (completed.count !== 1) throw new BusinessRuleError("This clearance is not in progress.");
    for (const [email, seatIds] of kept) await holdForReplacement(context, tx, clearance.person, email, seatIds);
    for (const item of clearance.items) {
      if (item.kind === "ASSET" && item.assetAssignment) {
        // Received assets return to the pool; missing/damaged go out of order.
        await tx.assetAssignment.update({
          where: { id: item.assetAssignment.id },
          data: { status: "RETURNED", returnedAt: now, returnedById: context.actorUserId ?? null },
        });
        const newStatus: AssetStatus = item.status === "RECEIVED" ? "AVAILABLE" : "OUT_OF_ORDER";
        await tx.asset.update({ where: { id: item.assetAssignment.assetId }, data: { status: newStatus } });
      } else if (item.kind === "APPLICATION" && item.applicationAssignment) {
        // Revoke application access as part of clearance.
        await tx.applicationAssignment.update({
          where: { id: item.applicationAssignment.id },
          data: { status: "REMOVED", removedAt: now, removalReason: "Employee clearance" },
        });
      } else if (item.kind === "LICENSE" && item.licenseAssignment && item.status !== "KEPT") {
        // Return the license seat to the pool.
        await tx.licenseAssignment.update({
          where: { id: item.licenseAssignment.id },
          data: { status: "REMOVED", removedAt: now, removedById: context.actorUserId ?? null },
        });
      }
    }
    for (const { duty, person } of replacements) await replaceApprover(context, tx, duty, clearance.person, person);
    // The departing employee's status is set to the chosen outcome.
    await tx.person.update({
      where: { id: clearance.personId },
      data: { employmentStatus: finalStatus, isActive: false },
    });
    await recordAudit(
      { ...context, companyId: clearance.companyId },
      {
        module: MODULE,
        eventType: "clearance.completed",
        action: `Completed clearance for ${clearance.person.firstName} ${clearance.person.lastName} (${finalStatus.toLowerCase()})`,
        targetType: "clearance",
        targetId: clearanceId,
      },
      tx,
    );
  });

  // Requests waiting on them go to whoever approves now. The clearance is done
  // by this point, so a failure is logged rather than shown as if it were not.
  let approvals: MovedApprovals = { moved: [], stuck: [] };
  try {
    approvals = await moveWaitingApprovals(context, { leaverIds: [clearance.personId] });
  } catch (error) {
    console.error("[axivo] Clearance completed but waiting approvals were not moved:", error);
  }

  // Generate the permanent clearance document after commit. A failure here must
  // not surface as an error - the clearance is already completed in the database.
  try {
  const document = await createGeneratedPdf(context, {
    companyId: clearance.companyId,
    name: `Clearance - ${clearance.person.firstName} ${clearance.person.lastName} - ${formatDate(now)}`,
    categoryName: "Clearance",
    links: [
      { entityType: "clearance", entityId: clearance.id },
      { entityType: "person", entityId: clearance.personId },
    ],
    definition: {
      title: "Clearance Form",
      branding: { systemName: "Axivo", companyName: clearance.person.company.name, companyId: clearance.person.companyId },
      sections: [
        {
          heading: "Employee",
          fields: [
            { label: "Name", value: `${clearance.person.firstName} ${clearance.person.lastName}` },
            { label: "Employee ID", value: clearance.person.employeeId },
            { label: "Company", value: clearance.person.company.name },
            { label: "Department", value: clearance.person.department?.name ?? "None" },
            { label: "Position", value: clearance.person.position?.name ?? "None" },
          ],
        },
        {
          heading: "Recovered Items",
          table: {
            headers: ["Type", "Item", "Reference", "Status", "Comments"],
            rows: clearance.items.map((item) => {
              const type = item.kind.charAt(0) + item.kind.slice(1).toLowerCase();
              if (item.kind === "ASSET" && item.assetAssignment) {
                return [type, item.assetAssignment.asset.name, item.assetAssignment.asset.assetTag ?? "None", item.status, item.comments ?? "None"];
              }
              if (item.kind === "APPLICATION" && item.applicationAssignment) {
                return [type, item.applicationAssignment.application.name, item.applicationAssignment.username ?? "None", item.status, item.comments ?? "None"];
              }
              if (item.kind === "LICENSE" && item.licenseAssignment) {
                return [type, item.licenseAssignment.license.name, "seat", item.status, item.comments ?? "None"];
              }
              if (item.kind === "SHARED_ACCOUNT" && item.sharedAccount) {
                return ["Shared account", item.sharedAccount.name, item.sharedAccount.email, item.status === "KEPT" ? "ON HOLD" : "DONE", item.comments ?? "None"];
              }
              return [type, "None", "None", item.status, item.comments ?? "None"];
            }),
          },
        },
        {
          heading: "Completion",
          fields: [
            { label: "Completed at", value: formatDateTimeWithZone(now) },
            { label: "Outcome", value: finalStatus.charAt(0) + finalStatus.slice(1).toLowerCase() },
            { label: "IT representative", value: context.actorLabel },
          ],
        },
      ],
      footerNote: "This clearance record is part of the employee's permanent history.",
    },
  });
  await db.clearance.update({ where: { id: clearanceId }, data: { documentId: document.id } });
  } catch (error) {
    console.error("[axivo] Clearance completed but document generation failed:", error);
  }
  return approvals;
}

// ---------------------------------------------------------------------------
// Maintenance (Doc 11 Ch8)
// ---------------------------------------------------------------------------

export async function createMaintenance(context: AuditContext, input: MaintenanceInput) {
  const asset = await db.asset.findFirst({ where: { id: input.assetId, deletedAt: null } });
  if (!asset) throw new NotFoundError("Asset not found.");
  if (asset.status === "ASSIGNED") {
    throw new BusinessRuleError("Assigned assets must be returned before maintenance begins.");
  }
  if (asset.status === "DISCARDED") {
    throw new BusinessRuleError("Discarded assets cannot receive maintenance.");
  }
  return db.$transaction(async (tx) => {
    const maintenance = await tx.assetMaintenance.create({
      data: {
        assetId: input.assetId,
        maintenanceType: input.maintenanceType,
        description: input.description,
        serviceProvider: input.serviceProvider ?? null,
        startDate: input.startDate,
        completionDate: input.completionDate ?? null,
        cost: input.cost ?? null,
        currency: input.currency ?? null,
        notes: input.notes ?? null,
        status: "SCHEDULED",
        previousAssetStatus: asset.status,
        createdById: context.actorUserId ?? null,
      },
    });
    await recordAudit(
      { ...context, companyId: asset.companyId },
      {
        module: MODULE,
        eventType: "maintenance.created",
        action: `Scheduled ${input.maintenanceType} maintenance for "${asset.name}"`,
        targetType: "asset_maintenance",
        targetId: maintenance.id,
        targetLabel: asset.name,
      },
      tx,
    );
    return maintenance;
  });
}

export async function setMaintenanceStatus(
  context: AuditContext,
  id: string,
  status: "IN_PROGRESS" | "COMPLETED" | "CANCELLED",
) {
  const existing = await db.assetMaintenance.findFirst({
    where: { id, deletedAt: null },
    include: { asset: true },
  });
  if (!existing) throw new NotFoundError("Maintenance record not found.");
  if (existing.status === "COMPLETED" || existing.status === "CANCELLED") {
    throw new BusinessRuleError("Completed or cancelled maintenance cannot be changed.");
  }
  return db.$transaction(async (tx) => {
    await tx.assetMaintenance.update({
      where: { id },
      data: {
        status,
        completionDate: status === "COMPLETED" ? new Date() : existing.completionDate,
        updatedById: context.actorUserId ?? null,
      },
    });
    if (status === "IN_PROGRESS") {
      await tx.asset.update({ where: { id: existing.assetId }, data: { status: "UNDER_REPAIR" } });
    } else {
      // Completing restores the previous operational status (Doc 11 Ch8).
      const restored = existing.previousAssetStatus ?? "AVAILABLE";
      await tx.asset.update({ where: { id: existing.assetId }, data: { status: restored } });
    }
    await recordAudit(
      { ...context, companyId: existing.asset.companyId },
      {
        module: MODULE,
        eventType: `maintenance.${status.toLowerCase()}`,
        action: `Maintenance for "${existing.asset.name}" marked ${status}`,
        targetType: "asset_maintenance",
        targetId: id,
        targetLabel: existing.asset.name,
      },
      tx,
    );
  });
}

// ---------------------------------------------------------------------------
// Disposal (Doc 11 Ch9)
// ---------------------------------------------------------------------------

/**
 * Discard one or more assets against a single approved discard form (Doc 11
 * Ch9). One signed form routinely covers a whole batch, so the document is
 * linked to every asset in the batch and each asset keeps its own disposal
 * record.
 */
export async function discardAssets(context: AuditContext, input: DisposalInput) {
  const assets = await db.asset.findMany({ where: { id: { in: input.assetIds }, deletedAt: null } });
  if (assets.length !== input.assetIds.length) throw new NotFoundError("One of the selected assets was not found.");
  for (const asset of assets) {
    if (asset.status === "ASSIGNED") {
      throw new BusinessRuleError(`"${asset.name}" is still assigned. Return it before discarding.`);
    }
    if (asset.status === "DISCARDED") {
      throw new BusinessRuleError(`"${asset.name}" has already been discarded.`);
    }
  }
  // A completed disposal document is required (Doc 11 Ch9). Discard forms live
  // in the shared document repository so one form can cover several companies.
  const document = await db.document.findFirst({ where: { id: input.documentId } });
  if (!document) throw new BusinessRuleError("An approved discard form is required.");

  return db.$transaction(async (tx) => {
    for (const asset of assets) {
      await tx.assetDisposal.create({
        data: {
          assetId: asset.id,
          disposalDate: input.disposalDate,
          method: input.method,
          reason: input.reason,
          disposalValue: input.disposalValue ?? null,
          currency: input.currency ?? null,
          documentId: input.documentId,
          approvedById: context.actorUserId ?? null,
          notes: input.notes ?? null,
          createdById: context.actorUserId ?? null,
        },
      });
      await tx.asset.update({ where: { id: asset.id }, data: { status: "DISCARDED" } });
      const existingLink = await tx.documentLink.findFirst({
        where: { documentId: input.documentId, entityType: "asset", entityId: asset.id },
      });
      if (!existingLink) {
        await tx.documentLink.create({
          data: {
            documentId: input.documentId,
            entityType: "asset",
            entityId: asset.id,
            createdById: context.actorUserId ?? null,
          },
        });
      }
      await recordAudit(
        { ...context, companyId: asset.companyId },
        {
          module: MODULE,
          eventType: "asset.discarded",
          action: `Discarded asset "${asset.name}" (${input.method})`,
          targetType: "asset",
          targetId: asset.id,
          targetLabel: asset.name,
          details: { reason: input.reason, method: input.method, documentId: input.documentId },
        },
        tx,
      );
    }
    return { count: assets.length };
  });
}

/**
 * Permanently remove an asset record. Used for records created in error; real
 * end-of-life goes through the Discarded status so the disposal history stays.
 */
export async function deleteAsset(context: AuditContext, id: string) {
  const asset = await db.asset.findFirst({ where: { id, deletedAt: null } });
  if (!asset) throw new NotFoundError("Asset not found.");
  const activeAssignment = await db.assetAssignment.findFirst({
    where: { assetId: id, status: { in: ["PENDING", "ASSIGNED"] }, deletedAt: null },
  });
  if (activeAssignment) {
    throw new BusinessRuleError("Return the asset from its current holder before deleting the record.");
  }
  return db.$transaction(async (tx) => {
    await tx.asset.update({
      where: { id },
      data: { deletedAt: new Date(), updatedById: context.actorUserId ?? null },
    });
    await recordAudit(
      { ...context, companyId: asset.companyId },
      {
        module: MODULE,
        eventType: "asset.deleted",
        action: `Deleted asset record "${asset.name}"`,
        targetType: "asset",
        targetId: id,
        targetLabel: asset.name,
      },
      tx,
    );
    return { id };
  });
}

// ---------------------------------------------------------------------------
// Transfers
// ---------------------------------------------------------------------------

/**
 * Move an asset to another company, location and/or holder in one step, the way
 * it happens in practice when someone physically carries it somewhere else.
 * The current assignment is only closed when the caller asks for it: a person in
 * one company may legitimately keep holding an asset owned by another.
 */
export async function transferAsset(context: AuditContext, input: AssetTransferInput) {
  const asset = await db.asset.findFirst({ where: { id: input.assetId, deletedAt: null } });
  if (!asset) throw new NotFoundError("Asset not found.");
  if (asset.status === "DISCARDED") throw new BusinessRuleError("Discarded assets cannot be transferred.");

  const targetCompanyId = input.companyId ?? asset.companyId;
  if (input.companyId && input.companyId !== asset.companyId) {
    const company = await db.company.findFirst({ where: { id: input.companyId, deletedAt: null, isActive: true } });
    if (!company) throw new BusinessRuleError("The destination company is not available.");
  }
  await assertUsableLocation(input.locationId, asset.locationId);

  const activeAssignment = await db.assetAssignment.findFirst({
    where: { assetId: input.assetId, status: { in: ["PENDING", "ASSIGNED"] }, deletedAt: null },
  });
  if (input.personId && activeAssignment && !input.returnCurrentAssignment) {
    throw new BusinessRuleError("Return the current assignment before handing the asset to someone else.");
  }
  if (activeAssignment && input.returnCurrentAssignment) {
    await returnAsset(context, activeAssignment.id, input.notes);
  }

  const changes: string[] = [];
  await db.$transaction(async (tx) => {
    const data: { companyId?: string; locationId?: string | null } = {};
    if (input.companyId && input.companyId !== asset.companyId) {
      data.companyId = input.companyId;
      changes.push("company");
      // The old property's location is dropped unless one was picked.
      data.locationId = input.locationId ?? null;
    }
    if (input.locationId && input.locationId !== asset.locationId) {
      data.locationId = input.locationId;
      if (!changes.includes("company")) changes.push("location");
    }
    if (Object.keys(data).length > 0) {
      await tx.asset.update({ where: { id: input.assetId }, data: { ...data, updatedById: context.actorUserId ?? null } });
    }
    await recordAudit(
      { ...context, companyId: targetCompanyId },
      {
        module: MODULE,
        eventType: "asset.transferred",
        action: `Transferred asset "${asset.name}"`,
        targetType: "asset",
        targetId: input.assetId,
        targetLabel: asset.name,
        details: {
          fromCompanyId: asset.companyId,
          toCompanyId: targetCompanyId,
          toLocationId: input.locationId ?? null,
          toPersonId: input.personId ?? null,
          returnedPreviousAssignment: !!(activeAssignment && input.returnCurrentAssignment),
        },
      },
      tx,
    );
  });

  if (input.personId) {
    await assignAsset(context, { assetId: input.assetId, personId: input.personId, notes: input.notes });
    changes.push("holder");
  }
  return { id: input.assetId, changes };
}
