"use server";

import { assertInCompany, companyIdsOf, isGlobal, requireInScope } from "@/shared/auth/scope";
import { isUsableAt } from "@/shared/auth/sharing";
import type { AuthenticatedUser } from "@/shared/auth/session";
import { db } from "@/shared/db";
import { AuthorizationError, NotFoundError, ValidationError } from "@/shared/errors";
import { revalidatePath } from "next/cache";
import { requirePermission } from "@/shared/auth/guard";
import { ok, toActionError, type ActionResult } from "@/shared/errors";
import { parseInput as parse } from "@/shared/validation/common";
import { z } from "zod";
import * as service from "./service";
import * as sharedAccounts from "./shared-accounts";
import {
  licenseSchema, licensePurchaseSchema, licenseAssignmentSchema,
  sharedAccountSchema, closeSharedAccountSchema, giveSharedAccountSchema,
} from "./validators";

/** Licenses server actions (SDS Doc 10). */

const licenseStatusSchema = z.enum(["DRAFT", "ACTIVE", "SUSPENDED", "EXPIRED", "RETIRED"]);

export async function createLicenseAction(raw: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit, user } = await requirePermission("licenses.manage");
    const input = parse(licenseSchema, raw);
    assertInCompany(user, input.companyId, "Company");
    const license = await service.createLicense(audit, input);
    revalidatePath("/licenses");
    return ok({ id: license.id });
  } catch (error) {
    return toActionError(error);
  }
}

export async function updateLicenseAction(id: string, raw: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit, user } = await requirePermission("licenses.manage");
    await requireInScope(user, "license", id);
    const input = parse(licenseSchema, raw);
    assertInCompany(user, input.companyId, "Company");
    const license = await service.updateLicense(audit, id, input);
    revalidatePath("/licenses");
    return ok({ id: license.id });
  } catch (error) {
    return toActionError(error);
  }
}

export async function setLicenseStatusAction(id: string, status: unknown): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("licenses.manage");
    await requireInScope(user, "license", id);
    await service.setLicenseStatus(audit, id, parse(licenseStatusSchema, status));
    revalidatePath("/licenses");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function deleteLicenseAction(id: string): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("licenses.manage");
    await requireInScope(user, "license", id);
    await service.deleteLicense(audit, id);
    revalidatePath("/licenses");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function recordPurchaseAction(raw: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit, user } = await requirePermission("licenses.manage");
    const input = parse(licensePurchaseSchema, raw);
    await requireInScope(user, "license", input.licenseId);
    const purchase = await service.recordPurchase(audit, input);
    revalidatePath("/licenses");
    return ok({ id: purchase.id });
  } catch (error) {
    return toActionError(error);
  }
}

/** Correct a purchase or renewal entered with the wrong details. */
export async function updatePurchaseAction(
  id: string,
  raw: unknown,
): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit, user } = await requirePermission("licenses.manage");
    await requireInScope(user, "licensePurchase", id);
    const input = parse(licensePurchaseSchema, raw);
    await requireInScope(user, "license", input.licenseId);
    const purchase = await service.updatePurchase(audit, id, input);
    revalidatePath("/licenses");
    return ok({ id: purchase.id });
  } catch (error) {
    return toActionError(error);
  }
}

/** Remove a purchase recorded in error. Soft-deleted, and audited. */
export async function deletePurchaseAction(id: string): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("licenses.manage");
    await requireInScope(user, "licensePurchase", id);
    await service.deletePurchase(audit, id);
    revalidatePath("/licenses");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function assignLicenseAction(raw: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit, user } = await requirePermission("licenses.assignments.manage");
    const input = parse(licenseAssignmentSchema, raw);
    await requireLicenseUse(user, input.licenseId, input);
    const assignment = await service.assignLicense(audit, input);
    revalidatePath("/licenses", "layout");
    return ok({ id: assignment.id });
  } catch (error) {
    return toActionError(error);
  }
}

export async function setLicenseAssignmentStatusAction(
  id: string,
  status: "ACTIVE" | "SUSPENDED",
): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("licenses.assignments.manage");
    await requireLicenseAssignment(user, id);
    await service.setLicenseAssignmentStatus(audit, id, status);
    revalidatePath("/licenses");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function removeLicenseAssignmentAction(id: string, notes?: string): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("licenses.assignments.manage");
    await requireLicenseAssignment(user, id);
    await service.removeLicenseAssignment(audit, id, notes);
    revalidatePath("/licenses");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

// ---------------------------------------------------------------------------
// Shared accounts (Doc 10 Ch4)
// ---------------------------------------------------------------------------

export async function createSharedAccountAction(raw: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit, user } = await requirePermission("licenses.manage");
    const input = parse(sharedAccountSchema, raw);
    assertInCompany(user, input.companyId, "Company");
    for (const personId of input.userIds) await requireInScope(user, "person", personId);
    const account = await sharedAccounts.createSharedAccount(audit, input);
    revalidatePath("/licenses", "layout");
    return ok({ id: account.id });
  } catch (error) {
    return toActionError(error);
  }
}

export async function updateSharedAccountAction(id: string, raw: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit, user } = await requirePermission("licenses.manage");
    await requireInScope(user, "sharedAccount", id);
    const input = parse(sharedAccountSchema, raw);
    assertInCompany(user, input.companyId, "Company");
    // Those on it now may be from a property you do not cover.
    const current = await db.sharedAccountUser.findMany({ where: { sharedAccountId: id, endedAt: null }, select: { personId: true } });
    for (const personId of input.userIds) {
      if (!current.some((row) => row.personId === personId)) await requireInScope(user, "person", personId);
    }
    const account = await sharedAccounts.updateSharedAccount(audit, id, input);
    revalidatePath("/licenses", "layout");
    return ok({ id: account.id });
  } catch (error) {
    return toActionError(error);
  }
}

/** Close one nobody needs any more. It frees its licenses, so that right is needed too when it holds any. */
export async function closeSharedAccountAction(id: string, raw: unknown): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("licenses.manage");
    await requireInScope(user, "sharedAccount", id);
    const { checks } = parse(closeSharedAccountSchema, raw);
    const seats = await db.licenseAssignment.count({ where: { sharedAccountId: id, deletedAt: null, status: { not: "REMOVED" } } });
    if (seats > 0 && !user.permissions.has("licenses.assignments.manage")) throw new AuthorizationError();
    await sharedAccounts.closeSharedAccount(audit, id, checks);
    revalidatePath("/licenses", "layout");
    revalidatePath("/people", "layout");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function reopenSharedAccountAction(id: string): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("licenses.manage");
    await requireInScope(user, "sharedAccount", id);
    await sharedAccounts.reopenSharedAccount(audit, id);
    revalidatePath("/licenses", "layout");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

/** Give one on hold to the replacement. Changing their primary email needs the people right as well. */
export async function giveSharedAccountAction(id: string, raw: unknown): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("licenses.assignments.manage");
    await requireInScope(user, "sharedAccount", id);
    const input = parse(giveSharedAccountSchema, raw);
    await requireInScope(user, "person", input.personId);
    if (!user.permissions.has("people.manage")) {
      const person = await db.person.findUnique({ where: { id: input.personId }, select: { email: true } });
      if (person?.email.toLowerCase() !== input.email) {
        throw new ValidationError(undefined, { email: "You do not have permission to change their primary email." });
      }
    }
    await sharedAccounts.giveSharedAccount(audit, id, input);
    revalidatePath("/licenses", "layout");
    revalidatePath("/people", "layout");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function deleteSharedAccountAction(id: string): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("licenses.manage");
    await requireInScope(user, "sharedAccount", id);
    await sharedAccounts.deleteSharedAccount(audit, id);
    revalidatePath("/licenses", "layout");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

/**
 * Someone, or a shared account, at your property, and a license one of your properties may use: its
 * own, or one shared with it (Doc 00 §7).
 */
async function requireLicenseUse(user: AuthenticatedUser, licenseId: string, holder: { personId?: string | null; sharedAccountId?: string | null }) {
  const license = await db.license.findUnique({ where: { id: licenseId }, select: { companyId: true, isShared: true, usedAt: { select: { companyId: true } } } });
  if (!license) throw new NotFoundError("License not found.");
  if (holder.sharedAccountId) await requireInScope(user, "sharedAccount", holder.sharedAccountId);
  else await requireInScope(user, "person", holder.personId);
  if (!isGlobal(user) && !companyIdsOf(user).some((id) => isUsableAt(license, id))) throw new NotFoundError("License not found.");
}

async function requireLicenseAssignment(user: AuthenticatedUser, assignmentId: string) {
  const assignment = await db.licenseAssignment.findUnique({ where: { id: assignmentId }, select: { licenseId: true, personId: true, sharedAccountId: true } });
  if (!assignment) throw new NotFoundError("Assignment not found.");
  await requireLicenseUse(user, assignment.licenseId, assignment);
}
