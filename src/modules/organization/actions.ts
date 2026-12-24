"use server";

import { assertInCompany, requireAllInScope, requireInScope } from "@/shared/auth/scope";
import { revalidatePath } from "next/cache";
import { db } from "@/shared/db";
import { requirePermission } from "@/shared/auth/guard";
import { ok, toActionError, type ActionResult } from "@/shared/errors";
import { parseInput as parse } from "@/shared/validation/common";
import { storage } from "@/shared/storage/storage";
import { storeCompanyLogo } from "./logo";
import * as service from "./service";
import {
  companySchema,
  departmentSchema,
  locationSchema,
  positionSchema,
  approvalRoleSchema,
  approvalRoleAssignmentSchema,
  approvalRoleAssignmentBulkSchema,
  departmentHeadSchema,
} from "./validators";

/**
 * Organization server actions (SDS Doc 06 Ch8/12).
 * Every action: authenticate → authorize → validate → execute → audit.
 * Company management requires System Administrator; other entities require
 * organization.manage.
 */

// --- Companies ---

/**
 * Save a company with the logo sent alongside it: `logo` holds a new file, or
 * `removeLogo` takes the current one away. The rest of the form is checked
 * first, and a file whose company could not be saved is not left behind.
 */
async function withLogo<T>(form: FormData | undefined, save: (logoPath: string | null | undefined) => Promise<T>): Promise<T> {
  const file = form?.get("logo");
  if (!(file instanceof File) || file.size === 0) return save(form?.get("removeLogo") ? null : undefined);
  const logoPath = await storeCompanyLogo(file);
  try {
    return await save(logoPath);
  } catch (error) {
    await storage.delete(logoPath).catch(() => undefined);
    throw error;
  }
}

export async function createCompanyAction(raw: unknown, logo?: FormData): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit } = await requirePermission("organization.company.manage");
    const input = parse(companySchema, raw);
    const company = await withLogo(logo, (logoPath) => service.createCompany(audit, input, logoPath));
    revalidatePath("/organization");
    return ok({ id: company.id });
  } catch (error) {
    return toActionError(error);
  }
}

export async function updateCompanyAction(id: string, raw: unknown, logo?: FormData): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit, user } = await requirePermission("organization.company.manage");
    assertInCompany(user, id, "Company");
    const input = parse(companySchema, raw);
    const company = await withLogo(logo, (logoPath) => service.updateCompany(audit, id, input, logoPath));
    revalidatePath("/organization");
    revalidatePath("/r", "layout");
    return ok({ id: company.id });
  } catch (error) {
    return toActionError(error);
  }
}

export async function setCompanyActiveAction(id: string, isActive: boolean): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("organization.company.manage");
    assertInCompany(user, id, "Company");
    await service.setCompanyActive(audit, id, isActive);
    revalidatePath("/organization");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function deleteCompanyAction(id: string): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("organization.company.manage");
    assertInCompany(user, id, "Company");
    await service.deleteCompany(audit, id);
    revalidatePath("/organization");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function deleteDepartmentAction(id: string): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("organization.manage");
    await requireInScope(user, "department", id);
    await service.deleteDepartment(audit, id);
    revalidatePath("/organization");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function deletePositionAction(id: string): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("organization.manage");
    await requireInScope(user, "position", id);
    await service.deletePosition(audit, id);
    revalidatePath("/organization");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function deleteLocationAction(id: string): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("organization.manage");
    await requireInScope(user, "location", id);
    await service.deleteLocation(audit, id);
    revalidatePath("/organization");
    revalidatePath("/settings");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

// --- Departments ---

export async function createDepartmentAction(raw: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit, user } = await requirePermission("organization.manage");
    const input = parse(departmentSchema, raw);
    assertInCompany(user, input.companyId, "Company");
    await requireAllInScope(user, "person", input.headPersonIds);
    const department = await service.createDepartment(audit, input);
    revalidatePath("/organization");
    return ok({ id: department.id });
  } catch (error) {
    return toActionError(error);
  }
}

export async function updateDepartmentAction(id: string, raw: unknown): Promise<ActionResult<{ id: string; moved: number }>> {
  try {
    const { audit, user } = await requirePermission("organization.manage");
    await requireInScope(user, "department", id);
    const input = parse(departmentSchema, raw);
    assertInCompany(user, input.companyId, "Company");
    // A head from a property the user does not cover can stay, but not be added.
    const heads = await db.departmentHead.findMany({
      where: { departmentId: id, isActive: true, deletedAt: null },
      select: { personId: true },
    });
    const current = new Set(heads.map((head) => head.personId));
    await requireAllInScope(user, "person", input.headPersonIds.filter((personId) => !current.has(personId)));
    const { department, moved } = await service.updateDepartment(audit, id, input);
    revalidatePath("/organization");
    return ok({ id: department.id, moved: moved.moved.length });
  } catch (error) {
    return toActionError(error);
  }
}

export async function setDepartmentActiveAction(id: string, isActive: boolean): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("organization.manage");
    await requireInScope(user, "department", id);
    await service.setDepartmentActive(audit, id, isActive);
    revalidatePath("/organization");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

// --- Locations ---

export async function createLocationAction(raw: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit, user } = await requirePermission("organization.manage");
    const input = parse(locationSchema, raw);
    assertInCompany(user, input.companyId, "Company");
    const location = await service.createLocation(audit, input);
    revalidatePath("/organization");
    return ok({ id: location.id });
  } catch (error) {
    return toActionError(error);
  }
}

export async function updateLocationAction(id: string, raw: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit, user } = await requirePermission("organization.manage");
    await requireInScope(user, "location", id);
    const input = parse(locationSchema, raw);
    assertInCompany(user, input.companyId, "Company");
    const location = await service.updateLocation(audit, id, input);
    revalidatePath("/organization");
    return ok({ id: location.id });
  } catch (error) {
    return toActionError(error);
  }
}

export async function setLocationActiveAction(id: string, isActive: boolean): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("organization.manage");
    await requireInScope(user, "location", id);
    await service.setLocationActive(audit, id, isActive);
    revalidatePath("/organization");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

// --- Positions ---

export async function createPositionAction(raw: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit, user } = await requirePermission("organization.manage");
    const input = parse(positionSchema, raw);
    assertInCompany(user, input.companyId, "Company");
    const position = await service.createPosition(audit, input);
    revalidatePath("/organization");
    return ok({ id: position.id });
  } catch (error) {
    return toActionError(error);
  }
}

export async function updatePositionAction(id: string, raw: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit, user } = await requirePermission("organization.manage");
    await requireInScope(user, "position", id);
    const input = parse(positionSchema, raw);
    assertInCompany(user, input.companyId, "Company");
    const position = await service.updatePosition(audit, id, input);
    revalidatePath("/organization");
    return ok({ id: position.id });
  } catch (error) {
    return toActionError(error);
  }
}

export async function setPositionActiveAction(id: string, isActive: boolean): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("organization.manage");
    await requireInScope(user, "position", id);
    await service.setPositionActive(audit, id, isActive);
    revalidatePath("/organization");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

// --- Approval Roles (System Administrator only, Doc 06 Ch6) ---

export async function createApprovalRoleAction(raw: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit, user } = await requirePermission("organization.approvalRoles.manage");
    const role = await service.createApprovalRole(audit, parse(approvalRoleSchema, raw));
    revalidatePath("/organization");
    return ok({ id: role.id });
  } catch (error) {
    return toActionError(error);
  }
}

export async function updateApprovalRoleAction(id: string, raw: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit, user } = await requirePermission("organization.approvalRoles.manage");
    const role = await service.updateApprovalRole(audit, id, parse(approvalRoleSchema, raw));
    revalidatePath("/organization");
    return ok({ id: role.id });
  } catch (error) {
    return toActionError(error);
  }
}

export async function setApprovalRoleActiveAction(id: string, isActive: boolean): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("organization.approvalRoles.manage");
    await service.setApprovalRoleActive(audit, id, isActive);
    revalidatePath("/organization");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function assignApprovalRoleAction(raw: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit, user } = await requirePermission("organization.approvalRoles.manage");
    const input = parse(approvalRoleAssignmentSchema, raw);
    assertInCompany(user, input.companyId, "Company");
    await requireInScope(user, "person", input.personId);
    const assignment = await service.assignApprovalRole(audit, input);
    revalidatePath("/organization");
    return ok({ id: assignment.id });
  } catch (error) {
    return toActionError(error);
  }
}

export async function assignApprovalRolePeopleAction(raw: unknown): Promise<ActionResult<{ count: number }>> {
  try {
    const { audit, user } = await requirePermission("organization.approvalRoles.manage");
    const input = parse(approvalRoleAssignmentBulkSchema, raw);
    assertInCompany(user, input.companyId, "Company");
    await requireAllInScope(user, "person", input.personIds);
    const result = await service.assignApprovalRolePeople(audit, input);
    revalidatePath("/organization");
    return ok(result);
  } catch (error) {
    return toActionError(error);
  }
}

export async function removeApprovalRoleAssignmentAction(id: string): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("organization.approvalRoles.manage");
    await requireInScope(user, "approvalRoleAssignment", id);
    await service.removeApprovalRoleAssignment(audit, id);
    revalidatePath("/organization");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

// --- Department Heads ---

export async function assignDepartmentHeadAction(raw: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit, user } = await requirePermission("organization.manage");
    const input = parse(departmentHeadSchema, raw);
    await requireInScope(user, "department", input.departmentId);
    await requireInScope(user, "person", input.personId);
    const assignment = await service.assignDepartmentHead(audit, input);
    revalidatePath("/organization");
    return ok({ id: assignment.id });
  } catch (error) {
    return toActionError(error);
  }
}

export async function removeDepartmentHeadAction(id: string): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("organization.manage");
    await requireInScope(user, "departmentHead", id);
    await service.removeDepartmentHead(audit, id);
    revalidatePath("/organization");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}
