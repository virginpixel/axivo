"use server";

import { assertInCompany, requireInScope } from "@/shared/auth/scope";
import type { AuthenticatedUser } from "@/shared/auth/session";
import { db } from "@/shared/db";
import { NotFoundError } from "@/shared/errors";
import { revalidatePath } from "next/cache";
import { requirePermission } from "@/shared/auth/guard";
import { ok, toActionError, type ActionResult } from "@/shared/errors";
import { parseInput as parse } from "@/shared/validation/common";
import * as service from "./service";
import { formSchema, requestTypeSchema } from "./validators";

/** Forms server actions (SDS Doc 22). */

export async function createRequestTypeAction(raw: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit, user } = await requirePermission("forms.manage");
    const input = parse(requestTypeSchema, raw);
    assertInCompany(user, input.companyId, "Company");
    const requestType = await service.createRequestType(audit, input);
    revalidatePath("/forms");
    return ok({ id: requestType.id });
  } catch (error) {
    return toActionError(error);
  }
}

export async function setRequestTypeActiveAction(id: string, isActive: boolean): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("forms.manage");
    await requireInScope(user, "requestType", id);
    await service.setRequestTypeActive(audit, id, isActive);
    revalidatePath("/forms");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function createFormAction(raw: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit, user } = await requirePermission("forms.manage");
    const input = parse(formSchema, raw);
    if (input.companyId) assertInCompany(user, input.companyId, "Company");
    const form = await service.createForm(audit, input);
    revalidatePath("/forms");
    return ok({ id: form.id });
  } catch (error) {
    return toActionError(error);
  }
}

export async function updateFormAction(id: string, raw: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit, user } = await requirePermission("forms.manage");
    await requireForm(user, id);
    const input = parse(formSchema, raw);
    if (input.companyId) assertInCompany(user, input.companyId, "Company");
    const result = await service.updateForm(audit, id, input);
    revalidatePath("/forms");
    return ok({ id: result.formId });
  } catch (error) {
    return toActionError(error);
  }
}

export async function publishFormAction(id: string): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("forms.manage");
    await requireForm(user, id);
    await service.publishForm(audit, id);
    revalidatePath("/forms");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function archiveFormAction(id: string): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("forms.manage");
    await requireForm(user, id);
    await service.archiveForm(audit, id);
    revalidatePath("/forms");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function deleteFormAction(id: string): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("forms.manage");
    await requireForm(user, id);
    await service.deleteForm(audit, id);
    revalidatePath("/forms");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function duplicateFormAction(id: string): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit, user } = await requirePermission("forms.manage");
    await requireForm(user, id);
    const copy = await service.duplicateForm(audit, id);
    revalidatePath("/forms");
    return ok({ id: copy.id });
  } catch (error) {
    return toActionError(error);
  }
}

/** A form with no company is used by every property; one with a company must be yours. */
async function requireForm(user: AuthenticatedUser, id: string) {
  const form = await db.form.findUnique({ where: { id }, select: { companyId: true } });
  if (!form) throw new NotFoundError("Form not found.");
  if (form.companyId) assertInCompany(user, form.companyId, "Form");
}
