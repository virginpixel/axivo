"use server";

import { assertInCompany, requireAllInScope, requireInScope } from "@/shared/auth/scope";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission } from "@/shared/auth/guard";
import { ok, toActionError, ValidationError, type ActionResult } from "@/shared/errors";
import { uuidSchema, parseInput as parse } from "@/shared/validation/common";
import * as service from "./service";

/** Documents server actions (SDS Doc 12). */

/** What a document can be filed under. Each kind belongs to a property. */
const LINKABLE = ["asset", "application", "contract", "license", "person", "request"] as const;

const uploadMetaSchema = z
  .object({
    companyId: uuidSchema,
    name: z.string().trim().min(1, "Document name is required.").max(200),
    categoryName: z.string().trim().max(100).optional(),
    linkEntityType: z.enum(LINKABLE).optional(),
    linkEntityId: uuidSchema.optional(),
    // A single form (a signed discard form, for instance) often covers several
    // assets, so an upload may be linked to a whole batch at once.
    linkAssetIds: z.array(uuidSchema).default([]),
    notes: z.string().trim().max(2000).optional(),
  })
  .strict();

export async function uploadDocumentAction(formData: FormData): Promise<ActionResult<{ id: string }>> {
  try {
    const { audit, user } = await requirePermission("documents.manage");
    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) {
      throw new ValidationError(undefined, { file: "Please choose a file to upload." });
    }
    const meta = parse(uploadMetaSchema, {
      companyId: formData.get("companyId"),
      name: formData.get("name") || (file instanceof File ? file.name : ""),
      categoryName: formData.get("categoryName") || undefined,
      linkEntityType: formData.get("linkEntityType") || undefined,
      linkEntityId: formData.get("linkEntityId") || undefined,
      linkAssetIds: formData.getAll("linkAssetIds").filter((value) => typeof value === "string" && value),
      notes: formData.get("notes") || undefined,
    });
    assertInCompany(user, meta.companyId, "Company");
    await requireAllInScope(user, "asset", meta.linkAssetIds);
    if (meta.linkEntityType && meta.linkEntityId) await requireInScope(user, meta.linkEntityType, meta.linkEntityId);
    const content = Buffer.from(await file.arrayBuffer());
    const document = await service.createUploadedDocument(audit, {
      companyId: meta.companyId,
      name: meta.name,
      categoryName: meta.categoryName,
      fileName: file.name,
      content,
      notes: meta.notes,
      links: [
        ...(meta.linkEntityType && meta.linkEntityId
          ? [{ entityType: meta.linkEntityType, entityId: meta.linkEntityId }]
          : []),
        ...meta.linkAssetIds.map((assetId) => ({ entityType: "asset", entityId: assetId })),
      ],
    });
    revalidatePath("/documents");
    revalidatePath("/assets", "layout");
    return ok({ id: document.id });
  } catch (error) {
    return toActionError(error);
  }
}

export async function uploadNewVersionAction(
  documentId: string,
  formData: FormData,
): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("documents.manage");
    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) {
      throw new ValidationError(undefined, { file: "Please choose a file to upload." });
    }
    const changeSummary = String(formData.get("changeSummary") ?? "").trim() || undefined;
    const content = Buffer.from(await file.arrayBuffer());
    await requireInScope(user, "document", documentId);
    await service.uploadNewVersion(audit, documentId, file.name, content, changeSummary);
    revalidatePath("/documents");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

const linkSchema = z
  .object({
    documentId: uuidSchema,
    entityType: z.enum(LINKABLE),
    entityId: uuidSchema,
  })
  .strict();

export async function addDocumentLinkAction(raw: unknown): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("documents.manage");
    const input = parse(linkSchema, raw);
    await requireInScope(user, "document", input.documentId);
    await requireInScope(user, input.entityType, input.entityId);
    await service.addDocumentLink(audit, input.documentId, {
      entityType: input.entityType,
      entityId: input.entityId,
    });
    revalidatePath("/documents");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function removeDocumentLinkAction(
  documentId: string,
  linkId: string,
): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("documents.manage");
    await requireInScope(user, "document", documentId);
    await service.removeDocumentLink(audit, documentId, linkId);
    revalidatePath("/documents");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

/**
 * Delete a document everywhere. Soft: it disappears from Documents, profiles and
 * asset pages, while the stored file and any signed evidence it carries are
 * preserved and it can be restored from the Documents page.
 */
export async function deleteDocumentAction(documentId: string): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("documents.manage");
    await requireInScope(user, "document", documentId);
    await service.deleteDocument(audit, documentId);
    revalidatePath("/documents", "layout");
    revalidatePath("/people", "layout");
    revalidatePath("/assets", "layout");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function restoreDocumentAction(documentId: string): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("documents.manage");
    await requireInScope(user, "document", documentId);
    await service.restoreDocument(audit, documentId);
    revalidatePath("/documents", "layout");
    revalidatePath("/people", "layout");
    revalidatePath("/assets", "layout");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

/**
 * Permanently destroy a soft-deleted document and its files. Irreversible;
 * offered only from the deleted view.
 */
export async function purgeDocumentAction(documentId: string): Promise<ActionResult<undefined>> {
  try {
    const { audit, user } = await requirePermission("documents.manage");
    await requireInScope(user, "document", documentId);
    await service.purgeDocument(audit, documentId);
    revalidatePath("/documents", "layout");
    revalidatePath("/people", "layout");
    revalidatePath("/assets", "layout");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}
