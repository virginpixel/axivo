import { isGlobal } from "@/shared/auth/scope";
import { mayManageShared, usableAt } from "@/shared/auth/sharing";
import { notFound } from "next/navigation";
import { requirePermission } from "@/shared/auth/guard";
import { db } from "@/shared/db";
import { PageHeader } from "@/shared/ui/page";
import { FormBuilder } from "./form-builder";

export const metadata = { title: "Form builder" };
export const dynamic = "force-dynamic";

/** Form builder (SDS Doc 22): create/edit draft; published versions immutable. */
export default async function FormBuilderPage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string }>;
}) {
  const { user } = await requirePermission("forms.manage");
  const { id } = await searchParams;
  const isGlobalAdmin = isGlobal(user);
  const companyScope = isGlobalAdmin ? {} : { companyId: { in: user.companyIds } };

  const [companies, requestTypes, workflows, assetCategories, applications] = await Promise.all([
    db.company.findMany({
      where: { deletedAt: null, isActive: true, ...(isGlobalAdmin ? {} : { id: { in: user.companyIds } }) },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    db.requestType.findMany({
      // The public-facing request types, provisioned per company automatically.
      // (Handover/clearance/general are internal and not built as public forms.)
      where: {
        deletedAt: null,
        isActive: true,
        kind: { in: ["APPLICATION_ACCESS", "ASSET_REQUEST", "ASSET_CHECKOUT", "ROLE_CHANGE"] },
        ...companyScope,
      },
      orderBy: { name: "asc" },
      select: { id: true, name: true, kind: true, companyId: true },
    }),
    db.workflow.findMany({
      where: { deletedAt: null, isActive: true, ...companyScope },
      orderBy: { name: "asc" },
      select: { id: true, name: true, companyId: true },
    }),
    db.assetCategory.findMany({
      where: { deletedAt: null, isActive: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    // Offered when a form is dedicated to a single application.
    db.application.findMany({
      where: { deletedAt: null, isActive: true, requestable: true, ...(isGlobalAdmin ? {} : usableAt(user.companyIds)) },
      orderBy: { name: "asc" },
      select: { id: true, name: true, companyId: true, isShared: true, usedAt: { select: { companyId: true } } },
    }),
  ]);

  let existing = null;
  if (id) {
    const form = await db.form.findFirst({
      where: { id, deletedAt: null },
      include: {
        currentVersion: { include: { fields: { orderBy: { displayOrder: "asc" } } } },
        companies: { select: { companyId: true } },
      },
    });
    // Changing a shared form takes covering every company it serves.
    if (!form || !mayManageShared({ all: isGlobalAdmin, companyIds: user.companyIds }, form)) notFound();
    existing = {
      id: form.id,
      companyId: form.companyId,
      companyIds: form.companies.map((row) => row.companyId),
      requestTypeId: form.requestTypeId,
      workflowId: form.workflowId,
      name: form.name,
      description: form.description,
      confirmationMessage: form.confirmationMessage,
      allowedAssetCategoryIds: (form.allowedAssetCategoryIds as string[] | null) ?? [],
      applicationId: form.applicationId,
      assetCategoryId: form.assetCategoryId,
      allowsMixedItems: form.allowsMixedItems,
      allowsThirdParty: form.allowsThirdParty,
      thirdPartyWorkflowId: form.thirdPartyWorkflowId,
      status: form.status,
      fields: (form.currentVersion?.fields ?? []).map((field) => ({
        fieldKey: field.fieldKey,
        label: field.label,
        fieldType: field.fieldType,
        placeholder: field.placeholder ?? "",
        helpText: field.helpText ?? "",
        isRequired: field.isRequired,
        defaultValue: field.defaultValue ?? "",
        options: (field.options as string[] | null) ?? [],
        visibilityRules: field.visibilityRules as never,
      })),
    };
  }

  return (
    <div>
      <PageHeader
        title={existing ? `Edit form: ${existing.name}` : "New form"}
        breadcrumbs={[{ label: "Forms", href: "/forms" }, { label: existing ? "Edit" : "New" }]}
        description={
          existing?.status === "PUBLISHED"
            ? "This form is published. Saving creates a new draft version; the published version stays live until you publish again."
            : "Design the public request form and its fields."
        }
      />
      <FormBuilder
        companies={companies}
        canShareWithAll={isGlobalAdmin}
        requestTypes={requestTypes}
        workflows={workflows}
        assetCategories={assetCategories}
        applications={applications}
        existing={existing}
      />
    </div>
  );
}
