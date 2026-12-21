"use server";

import { revalidatePath } from "next/cache";
import { requirePermission } from "@/shared/auth/guard";
import { ok, toActionError, type ActionResult } from "@/shared/errors";
import { parseInput as parse, uuidSchema } from "@/shared/validation/common";
import { db } from "@/shared/db";
import { assertCanGiveAccess, assertCanManageAccount, assertInCompany, requireInScope } from "@/shared/auth/scope";
import { z } from "zod";
import { setPropertyAccess } from "./property-access";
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
    const { audit, user } = await requirePermission("people.manage");
    const input = parse(createPersonSchema, raw);
    assertInCompany(user, input.companyId, "Company");
    const person = await service.createPerson(audit, input);
    revalidatePath("/people");
    return ok({ id: person.id });
  } catch (error) {
    return toActionError(error);
  }
}

/** Remove a document from a person's profile (unlinks it; the file stays in Documents). */
export async function removePersonDocumentAction(personId: string, documentId: string): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("people.manage");
    await requireInScope(user, "person", personId);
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
    const { audit, user } = await requirePermission("people.manage");
    const input = parse(createPersonSchema, raw);
    assertInCompany(user, input.companyId, "Company");
    const person = await service.createPerson(audit, input);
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
    const { user } = await requirePermission("people.manage");
    const id = parse(uuidSchema, companyId);
    assertInCompany(user, id, "Company");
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
    const { audit, user } = await requirePermission("people.manage");
    await requireInScope(user, "person", id);
    const input = parse(personSchema, raw);
    assertInCompany(user, input.companyId, "Company");
    const person = await service.updatePerson(audit, id, input);
    revalidatePath("/people");
    return ok({ id: person.id });
  } catch (error) {
    return toActionError(error);
  }
}

export async function setEmploymentStatusAction(id: string, status: unknown): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("people.manage");
    await requireInScope(user, "person", id);
    await service.setEmploymentStatus(audit, id, parse(employmentStatusSchema, status));
    revalidatePath("/people");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function transferCompanyAction(raw: unknown): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("people.transfer");
    const input = parse(transferCompanySchema, raw);
    // Moving someone away is the point; they must start at your property.
    await requireInScope(user, "person", input.personId);
    await service.transferCompany(audit, input);
    revalidatePath("/people");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function createSystemUserAction(raw: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit, user } = await requirePermission("people.accounts.manage");
    const input = parse(systemUserSchema, raw);
    await requireInScope(user, "person", input.personId);
    await assertCanManageAccount(user, { giveRoleId: input.systemRoleId });
    const account = await service.createSystemUser(audit, input);
    revalidatePath("/people");
    return ok({ id: account.id });
  } catch (error) {
    return toActionError(error);
  }
}

export async function resetSystemUserPasswordAction(raw: unknown): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("people.accounts.manage");
    const input = parse(resetPasswordSchema, raw);
    await assertCanManageAccount(user, { systemUserId: input.systemUserId });
    await service.resetSystemUserPassword(audit, input.systemUserId, input.newPassword);
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function changeSystemUserRoleAction(raw: unknown): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("people.accounts.manage");
    const input = parse(changeRoleSchema, raw);
    await assertCanManageAccount(user, { systemUserId: input.systemUserId, giveRoleId: input.systemRoleId });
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
    const { audit, user } = await requirePermission("people.accounts.manage");
    await assertCanManageAccount(user, { systemUserId });
    await service.setSystemUserEnabled(audit, systemUserId, isEnabled);
    revalidatePath("/people");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

/**
 * Set the properties an account covers (Doc 00 §7). Only someone who may
 * manage the account, never for themselves, and only properties they cover.
 */
export async function setPropertyAccessAction(raw: unknown): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("people.accounts.manage");
    const input = parse(
      z.object({ systemUserId: uuidSchema, all: z.boolean(), companyIds: z.array(uuidSchema).max(100) }).strict(),
      raw,
    );
    await assertCanGiveAccess(user, input);
    await setPropertyAccess(audit, input.systemUserId, input);
    revalidatePath("/people", "layout");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function deletePersonAction(id: string): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("people.manage");
    await requireInScope(user, "person", id);
    // Deleting someone with an account is managing that account too.
    const account = await db.systemUser.findUnique({ where: { personId: id }, select: { id: true } });
    if (account) await assertCanManageAccount(user, { systemUserId: account.id });
    await service.deletePerson(audit, id);
    revalidatePath("/people");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}
