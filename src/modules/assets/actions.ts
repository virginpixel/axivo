"use server";

import { pictureExtension } from "@/shared/images";
import { recordAudit } from "@/shared/audit/audit";
import { assertInCompany, coversCompany, requireAllInScope, requireInScope } from "@/shared/auth/scope";
import { revalidatePath } from "next/cache";
import { requirePermission } from "@/shared/auth/guard";
import { db } from "@/shared/db";
import { ok, toActionError, BusinessRuleError, NotFoundError, type ActionResult } from "@/shared/errors";
import { parseInput as parse } from "@/shared/validation/common";
import { z } from "zod";
import { uuidSchema } from "@/shared/validation/common";
import { leaveSharedAccount } from "@/modules/licenses/shared-accounts";
import { leaveSharedAccountSchema } from "@/modules/licenses/validators";
import * as service from "./service";
import {
  assetCategorySchema,
  assetSchema,
  assetStatusSchema,
  assetAssignmentSchema,
  assignmentCancelSchema,
  maintenanceSchema,
  disposalSchema,
  assetTransferSchema,
  clearanceVerifySchema,
  clearanceCompleteSchema,
} from "./validators";

/** Assets server actions (SDS Doc 11). */

export async function createAssetCategoryAction(raw: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit, user } = await requirePermission("assets.manage");
    const category = await service.createAssetCategory(audit, parse(assetCategorySchema, raw));
    revalidatePath("/assets");
    return ok({ id: category.id });
  } catch (error) {
    return toActionError(error);
  }
}

export async function updateAssetCategoryAction(id: string, raw: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit, user } = await requirePermission("assets.manage");
    const category = await service.updateAssetCategory(audit, id, parse(assetCategorySchema, raw));
    revalidatePath("/assets");
    return ok({ id: category.id });
  } catch (error) {
    return toActionError(error);
  }
}

export async function setAssetCategoryActiveAction(id: string, isActive: boolean): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("assets.manage");
    await service.setAssetCategoryActive(audit, id, isActive);
    revalidatePath("/assets");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function deleteAssetCategoryAction(id: string): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("assets.manage");
    await service.deleteAssetCategory(audit, id);
    revalidatePath("/assets");
    revalidatePath("/settings");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function createAssetAction(raw: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit, user } = await requirePermission("assets.manage");
    const input = parse(assetSchema, raw);
    assertInCompany(user, input.companyId, "Company");
    if (input.locationId) await requireInScope(user, "location", input.locationId);
    const asset = await service.createAsset(audit, input);
    revalidatePath("/assets");
    return ok({ id: asset.id });
  } catch (error) {
    return toActionError(error);
  }
}

export async function updateAssetAction(id: string, raw: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit, user } = await requirePermission("assets.manage");
    await requireInScope(user, "asset", id);
    const input = parse(assetSchema, raw);
    assertInCompany(user, input.companyId, "Company");
    // It may already sit somewhere this user does not cover; that may stay.
    const { locationId: current } = await db.asset.findUniqueOrThrow({ where: { id }, select: { locationId: true } });
    if (input.locationId && input.locationId !== current) await requireInScope(user, "location", input.locationId);
    const asset = await service.updateAsset(audit, id, input);
    revalidatePath("/assets");
    revalidatePath(`/assets/${id}`);
    return ok({ id: asset.id });
  } catch (error) {
    return toActionError(error);
  }
}

export async function setAssetStatusAction(id: string, status: unknown): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("assets.manage");
    await requireInScope(user, "asset", id);
    await service.setAssetStatus(audit, id, parse(assetStatusSchema, status));
    revalidatePath("/assets");
    revalidatePath(`/assets/${id}`);
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}


export async function uploadAssetImageAction(assetId: string, formData: FormData): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("assets.manage");
    const { db } = await import("@/shared/db");
    const asset = await db.asset.findFirst({ where: { id: assetId, deletedAt: null } });
    if (!asset) throw new NotFoundError("Asset not found.");
    assertInCompany(user, asset.companyId, "Asset");
    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) throw new BusinessRuleError("Choose an image (PNG, JPG or WEBP).");
    if (file.size > 5 * 1024 * 1024) throw new BusinessRuleError("Image must be 5 MB or smaller.");
    const content = Buffer.from(await file.arrayBuffer());
    const extension = pictureExtension(content);
    if (!extension) throw new BusinessRuleError("Images must be PNG, JPG or WEBP.");
    const { storage } = await import("@/shared/storage/storage");
    const stored = await storage.save(content, extension, "assets");
    if (asset.imagePath) await storage.delete(asset.imagePath).catch(() => undefined);
    await db.asset.update({ where: { id: assetId }, data: { imagePath: stored.storageKey } });
    await recordAudit(
      { ...audit, companyId: asset.companyId },
      { module: "assets", eventType: "asset.image_set", action: `Set picture of asset "${asset.name}"`, targetType: "asset", targetId: assetId, targetLabel: asset.name },
    );
    revalidatePath("/assets", "layout");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function removeAssetImageAction(assetId: string): Promise<ActionResult<undefined>> {
  try {
    const { user } = await requirePermission("assets.manage");
    const { db } = await import("@/shared/db");
    const asset = await db.asset.findFirst({ where: { id: assetId, deletedAt: null } });
    if (!asset) throw new BusinessRuleError("Asset not found.");
    assertInCompany(user, asset.companyId, "Asset");
    if (asset.imagePath) {
      const { storage } = await import("@/shared/storage/storage");
      await storage.delete(asset.imagePath).catch(() => undefined);
    }
    await db.asset.update({ where: { id: assetId }, data: { imagePath: null } });
    revalidatePath("/assets", "layout");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function assignAssetAction(raw: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit, user } = await requirePermission("assets.assignments.manage");
    // Manual assignment does not auto-generate/email the handover: assign as many
    // assets as needed, then use "Generate handover form" to send one email.
    const input = parse(assetAssignmentSchema, raw);
    // The holder may work at another property than the asset's, as long as the
    // user covers both.
    await requireInScope(user, "asset", input.assetId);
    if (input.personId) await requireInScope(user, "person", input.personId);
    if (input.departmentId) await requireInScope(user, "department", input.departmentId);
    const result = await service.assignAsset(audit, input, { skipHandover: true });
    revalidatePath("/assets", "layout");
    revalidatePath("/people", "layout");
    return ok({ id: result.assignment.id });
  } catch (error) {
    return toActionError(error);
  }
}

/**
 * Undo an assignment made against the wrong person. Not a return: see
 * service.cancelAssignment for why the distinction is kept.
 */
export async function cancelAssignmentAction(
  assignmentId: string,
  reason: string,
): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit, user } = await requirePermission("assets.assignments.manage");
    const input = parse(assignmentCancelSchema, { assignmentId, reason });
    await requireInScope(user, "assetAssignment", input.assignmentId);
    const assignment = await service.cancelAssignment(audit, input.assignmentId, input.reason);
    revalidatePath("/assets", "layout");
    revalidatePath("/people", "layout");
    return ok({ id: assignment.id });
  } catch (error) {
    return toActionError(error);
  }
}

/** Check an asset back in after a period of leave (Doc 11). */
export async function checkInAssetCheckoutAction(checkoutId: string): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("assets.assignments.manage");
    const { checkInAsset } = await import("./checkouts");
    await requireInScope(user, "assetCheckout", checkoutId);
    await checkInAsset(audit, checkoutId);
    revalidatePath("/people", "layout");
    revalidatePath("/assets", "layout");
    revalidatePath("/reports");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function returnAssetAction(assignmentId: string, notes?: string): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("assets.assignments.manage");
    await requireInScope(user, "assetAssignment", assignmentId);
    await service.returnAsset(audit, assignmentId, notes);
    revalidatePath("/assets", "layout");
    revalidatePath("/people", "layout");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

const handoverSchema = z
  .object({ personId: uuidSchema, assignmentIds: z.array(uuidSchema).min(1) })
  .strict();

export async function createHandoverAction(raw: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit, user } = await requirePermission("assets.assignments.manage");
    const input = parse(handoverSchema, raw);
    await requireAllInScope(user, "assetAssignment", input.assignmentIds);
    const handover = await service.createHandoverForAssignments(audit, input.personId, input.assignmentIds);
    revalidatePath("/assets");
    return ok({ id: handover.id });
  } catch (error) {
    return toActionError(error);
  }
}

/**
 * Generate a handover form covering every asset currently assigned to a person.
 * The form is created but NOT sent - the UI previews it, then calls
 * sendHandoverAction to dispatch the acknowledgement email.
 */
export async function generatePersonHandoverAction(
  personId: string,
): Promise<ActionResult<{ id: string; documentId: string | null }>> {
  try {
    const { audit, user } = await requirePermission("assets.assignments.manage");
    await requireInScope(user, "person", personId);
    const { db } = await import("@/shared/db");
    const activeAssignments = await db.assetAssignment.findMany({
      where: { personId, status: "ASSIGNED", deletedAt: null },
      select: { id: true },
    });
    if (activeAssignments.length === 0) {
      throw new BusinessRuleError("This employee has no currently assigned assets to hand over.");
    }
    const handover = await service.createHandoverForAssignments(
      audit,
      personId,
      activeAssignments.map((a) => a.id),
      false,
    );
    revalidatePath(`/people/${personId}`);
    return ok({ id: handover.id, documentId: handover.documentId });
  } catch (error) {
    return toActionError(error);
  }
}

/**
 * Record and send the handover form for a chosen subset of the person's assigned
 * assets. Nothing is created until this point: the form is previewed straight
 * from the assignments, so abandoning a review leaves no document behind.
 */
export async function sendHandoverForAssetsAction(
  personId: string,
  assignmentIds: string[],
): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit, user } = await requirePermission("assets.assignments.manage");
    if (assignmentIds.length === 0) {
      throw new BusinessRuleError("Select at least one asset to include on the handover form.");
    }
    await requireAllInScope(user, "assetAssignment", assignmentIds);
    const handover = await service.createHandoverForAssignments(audit, personId, assignmentIds, true);
    revalidatePath(`/people/${personId}`);
    revalidatePath("/documents", "layout");
    return ok({ id: handover.id });
  } catch (error) {
    return toActionError(error);
  }
}

/** Send the acknowledgement email for a previously generated handover. */
export async function sendHandoverAction(
  handoverId: string,
  overrideEmail?: string,
): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("assets.assignments.manage");
    await requireInScope(user, "handover", handoverId);
    await service.sendHandover(audit, handoverId, overrideEmail || undefined);
    revalidatePath("/people", "layout");
    revalidatePath("/requests", "layout");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function startClearanceAction(personId: string, notes?: string): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit, user } = await requirePermission("assets.assignments.manage");
    await requireInScope(user, "person", personId);
    const clearance = await service.startClearance(audit, personId, notes);
    revalidatePath("/assets", "layout");
    revalidatePath(`/people/${personId}`);
    return ok({ id: clearance.id });
  } catch (error) {
    return toActionError(error);
  }
}

export async function verifyClearanceItemAction(raw: unknown): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("assets.assignments.manage");
    const input = parse(clearanceVerifySchema, raw);
    await requireInScope(user, "clearanceItem", input.clearanceItemId);
    await service.verifyClearanceItem(audit, input);
    revalidatePath("/assets", "layout");
    revalidatePath("/people", "layout");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

/** Mark a verified license as not verified yet, to choose again (Doc 11 Ch7). */
export async function undoClearanceItemAction(clearanceItemId: string): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("assets.assignments.manage");
    await requireInScope(user, "clearanceItem", clearanceItemId);
    await service.undoClearanceItem(audit, clearanceItemId);
    revalidatePath("/people", "layout");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

/**
 * Take the leaver off one of their shared accounts (Doc 11 Ch7). They can be on
 * another property's account; closing that one is left to those who cover it.
 */
export async function leaveSharedAccountAction(raw: unknown): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("assets.assignments.manage");
    const input = parse(leaveSharedAccountSchema, raw);
    await requireInScope(user, "clearance", input.clearanceId);
    for (const personId of input.newUserIds) await requireInScope(user, "person", personId);
    if (input.outcome === "CLOSED") await requireInScope(user, "sharedAccount", input.sharedAccountId);
    await leaveSharedAccount(audit, input);
    revalidatePath("/licenses", "layout");
    revalidatePath("/people", "layout");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

/**
 * Complete a clearance and hand on what the leaver approved. Choosing who takes
 * over needs the same rights as choosing a department head or an approver, and
 * covers only the user's own properties.
 */
export async function completeClearanceAction(raw: unknown): Promise<ActionResult<{ moved: string[]; stuck: string[] }>> {
  try {
    const { audit, user } = await requirePermission("assets.assignments.manage");
    const input = parse(clearanceCompleteSchema, raw);
    await requireInScope(user, "clearance", input.clearanceId);
    await requireAllInScope(user, "person", input.replacements.flatMap((row) => row.personId ?? []));
    const { moved, stuck } = await service.completeClearance(audit, input.clearanceId, input.finalStatus, {
      replacements: input.replacements,
      covers: (companyId) => coversCompany(user, companyId),
      mayChoose: {
        DEPARTMENT: user.permissions.has("organization.manage"),
        ROLE: user.permissions.has("organization.approvalRoles.manage"),
      },
    });
    revalidatePath("/assets", "layout");
    revalidatePath("/people", "layout");
    revalidatePath("/organization");
    revalidatePath("/requests");
    const covered = (rows: { requestNumber: string; companyId: string }[]) => [
      ...new Set(rows.filter((row) => coversCompany(user, row.companyId)).map((row) => row.requestNumber)),
    ];
    return ok({ moved: covered(moved), stuck: covered(stuck) });
  } catch (error) {
    return toActionError(error);
  }
}

export async function cancelClearanceAction(clearanceId: string): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("assets.assignments.manage");
    await requireInScope(user, "clearance", clearanceId);
    await service.cancelClearance(audit, clearanceId);
    revalidatePath("/assets", "layout");
    revalidatePath("/people", "layout");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function removeClearanceItemAction(clearanceItemId: string): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("assets.assignments.manage");
    await requireInScope(user, "clearanceItem", clearanceItemId);
    await service.removeClearanceItem(audit, clearanceItemId);
    revalidatePath("/assets", "layout");
    revalidatePath("/people", "layout");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function createMaintenanceAction(raw: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit, user } = await requirePermission("assets.maintenance.manage");
    const input = parse(maintenanceSchema, raw);
    await requireInScope(user, "asset", input.assetId);
    const maintenance = await service.createMaintenance(audit, input);
    revalidatePath("/assets", "layout");
    return ok({ id: maintenance.id });
  } catch (error) {
    return toActionError(error);
  }
}

export async function setMaintenanceStatusAction(
  id: string,
  status: "IN_PROGRESS" | "COMPLETED" | "CANCELLED",
): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("assets.maintenance.manage");
    await requireInScope(user, "maintenance", id);
    await service.setMaintenanceStatus(audit, id, status);
    revalidatePath("/assets", "layout");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function discardAssetsAction(raw: unknown): Promise<ActionResult<{ count: number }>> {
  try {
    const { audit, user } = await requirePermission("assets.disposal.manage");
    const input = parse(disposalSchema, raw);
    await requireAllInScope(user, "asset", input.assetIds);
    const result = await service.discardAssets(audit, input);
    revalidatePath("/assets", "layout");
    revalidatePath("/documents");
    return ok(result);
  } catch (error) {
    return toActionError(error);
  }
}

export async function deleteAssetAction(id: string): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit, user } = await requirePermission("assets.manage");
    await requireInScope(user, "asset", id);
    const result = await service.deleteAsset(audit, parse(uuidSchema, id));
    revalidatePath("/assets", "layout");
    return ok(result);
  } catch (error) {
    return toActionError(error);
  }
}

export async function transferAssetAction(raw: unknown): Promise<ActionResult<{ id: string; changes: string[] }>> {
  try {
    const { audit, user } = await requirePermission("assets.manage");
    const input = parse(assetTransferSchema, raw);
    await requireInScope(user, "asset", input.assetId);
    if (input.companyId) assertInCompany(user, input.companyId, "Company");
    if (input.locationId) await requireInScope(user, "location", input.locationId);
    if (input.personId) await requireInScope(user, "person", input.personId);
    const result = await service.transferAsset(audit, input);
    revalidatePath("/assets", "layout");
    revalidatePath("/people", "layout");
    return ok(result);
  } catch (error) {
    return toActionError(error);
  }
}
