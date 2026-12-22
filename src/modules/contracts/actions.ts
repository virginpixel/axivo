"use server";

import { formatDate } from "@/shared/utils";
import { assertInCompany, requireInScope } from "@/shared/auth/scope";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/shared/db";
import { requirePermission } from "@/shared/auth/guard";
import { ok, toActionError, NotFoundError, ValidationError, type ActionResult } from "@/shared/errors";
import { parseInput as parse } from "@/shared/validation/common";
import { createUploadedDocument } from "@/modules/documents/service";
import * as service from "./service";
import { contractSchema, contractRenewalSchema, contractLinkSchema } from "./validators";

/** Contracts server actions (SDS Doc 23). */

const contractStatusSchema = z.enum(["DRAFT", "ACTIVE", "EXPIRING", "EXPIRED", "RENEWED", "TERMINATED"]);

export async function createContractAction(raw: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit, user } = await requirePermission("contracts.manage");
    const input = parse(contractSchema, raw);
    assertInCompany(user, input.companyId, "Company");
    const contract = await service.createContract(audit, input);
    revalidatePath("/contracts");
    return ok({ id: contract.id });
  } catch (error) {
    return toActionError(error);
  }
}

export async function updateContractAction(id: string, raw: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit, user } = await requirePermission("contracts.manage");
    await requireInScope(user, "contract", id);
    const input = parse(contractSchema, raw);
    assertInCompany(user, input.companyId, "Company");
    const contract = await service.updateContract(audit, id, input);
    revalidatePath("/contracts");
    return ok({ id: contract.id });
  } catch (error) {
    return toActionError(error);
  }
}

export async function setContractStatusAction(id: string, status: unknown): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("contracts.manage");
    await requireInScope(user, "contract", id);
    await service.setContractStatus(audit, id, parse(contractStatusSchema, status));
    revalidatePath("/contracts");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function renewContractAction(raw: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit, user } = await requirePermission("contracts.manage");
    const input = parse(contractRenewalSchema, raw);
    await requireInScope(user, "contract", input.contractId);
    const renewal = await service.renewContract(audit, input);
    revalidatePath("/contracts");
    return ok({ id: renewal.id });
  } catch (error) {
    return toActionError(error);
  }
}

export async function linkContractAction(raw: unknown): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("contracts.manage");
    const input = parse(contractLinkSchema, raw);
    await requireInScope(user, "contract", input.contractId);
    await service.linkContract(audit, input);
    revalidatePath("/contracts");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

/** Attach the signed contract PDF; it is stored in Documents and linked (Doc 23). */
export async function attachContractPdfAction(
  contractId: string,
  formData: FormData,
): Promise<ActionResult<{ documentId: string }>> {
  try {
    const { audit, user } = await requirePermission("contracts.manage");
    const contract = await db.contract.findFirst({ where: { id: contractId, deletedAt: null } });
    if (!contract) throw new NotFoundError("Contract not found.");
    assertInCompany(user, contract.companyId, "Contract");
    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) {
      throw new ValidationError(undefined, { file: "Choose the contract PDF to attach." });
    }
    if (!file.name.toLowerCase().endsWith(".pdf")) {
      throw new ValidationError(undefined, { file: "Contract attachments must be PDF files." });
    }
    const document = await createUploadedDocument(audit, {
      companyId: contract.companyId,
      name: `Contract - ${contract.name}${contract.contractNumber ? ` (${contract.contractNumber})` : ""} - ${formatDate(new Date())}`,
      categoryName: "Contract",
      fileName: file.name,
      content: Buffer.from(await file.arrayBuffer()),
      links: [{ entityType: "contract", entityId: contractId }],
    });
    revalidatePath("/contracts", "layout");
    return ok({ documentId: document.id });
  } catch (error) {
    return toActionError(error);
  }
}

/** Unlink a contract PDF (removes it from the contract's Documents list). */
export async function removeContractPdfAction(contractId: string, documentId: string): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("contracts.manage");
    await requireInScope(user, "contract", contractId);
    await db.documentLink.updateMany({
      where: { entityType: "contract", entityId: contractId, documentId, removedAt: null },
      data: { removedAt: new Date(), removedById: audit.actorUserId ?? null },
    });
    revalidatePath("/contracts", "layout");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function unlinkContractAction(linkId: string): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("contracts.manage");
    await requireInScope(user, "contractLink", linkId);
    await service.unlinkContract(audit, linkId);
    revalidatePath("/contracts");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function deleteContractAction(id: string): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("contracts.manage");
    await requireInScope(user, "contract", id);
    await service.deleteContract(audit, id);
    revalidatePath("/contracts");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}
