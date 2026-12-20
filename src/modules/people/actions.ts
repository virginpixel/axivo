"use server";

import { revalidatePath } from "next/cache";
import { requirePermission } from "@/shared/auth/guard";
import { ok, toActionError, type ActionResult } from "@/shared/errors";
import { parseInput as parse, uuidSchema } from "@/shared/validation/common";
import { db } from "@/shared/db";
import * as service from "./service";
import {
  personSchema,
  createPersonSchema,
  systemUserSchema,
  changeRoleSchema,
  resetPasswordSchema,
  transferCompanySchema,
  employmentStatusSchema,
} from "./validators";

/** People server actions (SDS Doc 07). */

export async function createPersonAction(raw: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit } = await requirePermission("people.manage");
    const person = await service.createPerson(audit, parse(createPersonSchema, raw));
    revalidatePath("/people");
    return ok({ id: person.id });
  } catch (error) {
    return toActionError(error);
  }
}

/** Remove a document from a person's profile (unlinks it; the file stays in Documents). */
export async function removePersonDocumentAction(personId: string, documentId: string): Promise<ActionResult<undefined>> {
  try {
    const { audit } = await requirePermission("people.manage");
    const { db } = await import("@/shared/db");
    await db.documentLink.updateMany({
      where: { entityType: "person", entityId: personId, documentId, removedAt: null },
      data: { removedAt: new Date(), removedById: audit.actorUserId ?? null },
    });
    revalidatePath(`/people/${personId}`);
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

/** Quick-create a person inline from a dropdown; returns the option to select. */
export async function quickCreatePersonAction(raw: unknown): Promise<ActionResult<{ value: string; label: string }>> {
  try {
    const { audit } = await requirePermission("people.manage");
    const person = await service.createPerson(audit, parse(createPersonSchema, raw));
    revalidatePath("/people", "layout");
    revalidatePath("/assets", "layout");
    revalidatePath("/contracts", "layout");
    return ok({ value: person.id, label: `${person.firstName} ${person.lastName}` });
  } catch (error) {
    return toActionError(error);
  }
}

/**
 * Departments and positions of one company, for the quick "new person" window,
 * which only knows the company until it opens.
 */
export async function personOrgOptionsAction(
  companyId: unknown,
): Promise<ActionResult<{ departments: { value: string; label: string }[]; positions: { value: string; label: string }[] }>> {
  try {
    await requirePermission("people.manage");
    const id = parse(uuidSchema, companyId);
    const where = { companyId: id, deletedAt: null, isActive: true };
    const [departments, positions] = await Promise.all([
      db.department.findMany({ where, orderBy: { name: "asc" }, select: { id: true, name: true } }),
      db.position.findMany({ where, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    ]);
    return ok({
      departments: departments.map((row) => ({ value: row.id, label: row.name })),
      positions: positions.map((row) => ({ value: row.id, label: row.name })),
    });
  } catch (error) {
    return toActionError(error);
  }
}

export async function updatePersonAction(id: string, raw: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit } = await requirePermission("people.manage");
    const person = await service.updatePerson(audit, id, parse(personSchema, raw));
    revalidatePath("/people");
    return ok({ id: person.id });
  } catch (error) {
    return toActionError(error);
  }
}

export async function setEmploymentStatusAction(id: string, status: unknown): Promise<ActionResult<undefined>> {
  try {
    const { audit } = await requirePermission("people.manage");
    await service.setEmploymentStatus(audit, id, parse(employmentStatusSchema, status));
    revalidatePath("/people");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function transferCompanyAction(raw: unknown): Promise<ActionResult<undefined>> {
  try {
    const { audit } = await requirePermission("people.transfer");
    await service.transferCompany(audit, parse(transferCompanySchema, raw));
    revalidatePath("/people");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function createSystemUserAction(raw: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit } = await requirePermission("people.accounts.manage");
    const user = await service.createSystemUser(audit, parse(systemUserSchema, raw));
    revalidatePath("/people");
    return ok({ id: user.id });
  } catch (error) {
    return toActionError(error);
  }
}

export async function resetSystemUserPasswordAction(raw: unknown): Promise<ActionResult<undefined>> {
  try {
    const { audit } = await requirePermission("people.accounts.manage");
    const input = parse(resetPasswordSchema, raw);
    await service.resetSystemUserPassword(audit, input.systemUserId, input.newPassword);
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function changeSystemUserRoleAction(raw: unknown): Promise<ActionResult<undefined>> {
  try {
    const { audit } = await requirePermission("people.accounts.manage");
    const input = parse(changeRoleSchema, raw);
    await service.changeSystemUserRole(audit, input.systemUserId, input.systemRoleId);
    revalidatePath("/people");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function setSystemUserEnabledAction(
  systemUserId: string,
  isEnabled: boolean,
): Promise<ActionResult<undefined>> {
  try {
    const { audit } = await requirePermission("people.accounts.manage");
    await service.setSystemUserEnabled(audit, systemUserId, isEnabled);
    revalidatePath("/people");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function deletePersonAction(id: string): Promise<ActionResult<undefined>> {
  try {
    const { audit } = await requirePermission("people.manage");
    await service.deletePerson(audit, id);
    revalidatePath("/people");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}
