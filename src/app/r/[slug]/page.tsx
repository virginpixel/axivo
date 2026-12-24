import { notFound } from "next/navigation";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { db } from "@/shared/db";
import { getPublicForm } from "@/modules/forms/service";
import type { PublicField as PublicRequestField } from "./request-form";
import { RequestFormPage } from "./request-form-page";
import { listActiveRequestFieldsFor } from "@/modules/request-fields/service";
import { ToastProvider } from "@/shared/ui/toast";
import { recordTitle } from "@/shared/auth/record-title";
import { staffPageUser } from "@/app/me/staff-page";
import { sharedWithLabel, usableAt } from "@/shared/auth/sharing";
import { companyLogoUrl } from "@/shared/company-logo";
import { companyLogosInUse } from "@/modules/organization/logo";
import { getSetting, SETTING_KEYS } from "@/shared/settings/settings";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return recordTitle("tickets.submit", "Request form", async () => (await getPublicForm(slug))?.name);
}

/**
 * Single-page request form (SDS Doc 22, Doc 09 Ch3). Behind sign-in since
 * Doc 26; the requester's details start from their People record and can be
 * changed. Inline validation client-side, full validation server-side.
 */
export default async function PublicFormPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ c?: string }>;
}) {
  const { slug } = await params;
  // The company whose list the form was opened from.
  const { c: from } = await searchParams;
  const user = await staffPageUser(from ? `/r/${slug}?c=${encodeURIComponent(from)}` : `/r/${slug}`);
  const form = await getPublicForm(slug);
  if (!form || !form.currentVersion) notFound();

  const kind = form.requestType.kind;
  // The companies the form serves; null when that is every company.
  const servedIds = form.companyId
    ? [form.companyId]
    : form.companies.length > 0
      ? form.companies.map((row) => row.companyId)
      : null;
  const allowedCategoryIds = (form.allowedAssetCategoryIds as string[] | null) ?? null;
  const [applications, assetCategories, departments, positions] = await Promise.all([
    kind === "APPLICATION_ACCESS" || kind === "ROLE_CHANGE" || form.allowsMixedItems
      ? db.application.findMany({
          // Include the company's own applications plus any shared ones. A form
          // dedicated to one application offers only that one.
          where: {
            isActive: true,
            requestable: true,
            deletedAt: null,
            ...(form.applicationId ? { id: form.applicationId } : {}),
            // What the form's companies use. A shared form carries all of
            // theirs, and the browser narrows them once the requested-for
            // employee's company is chosen.
            ...(servedIds ? usableAt(servedIds) : {}),
          },
          orderBy: { name: "asc" },
          include: {
            usedAt: { select: { companyId: true } },
            roles: { where: { isActive: true, deletedAt: null }, orderBy: { name: "asc" } },
          },
        })
      : Promise.resolve([]),
    kind === "ASSET_REQUEST" || form.allowsMixedItems
      ? db.assetCategory.findMany({
          where: {
            isActive: true,
            deletedAt: null,
            ...(form.assetCategoryId ? { id: form.assetCategoryId } : {}),
            // Forms may restrict which asset categories can be requested.
            ...(allowedCategoryIds && allowedCategoryIds.length > 0
              ? { id: { in: allowedCategoryIds } }
              : {}),
          },
          orderBy: { name: "asc" },
        })
      : Promise.resolve([]),
    // Departments and positions for every active company: the requested-for
    // employee may belong to a different company when a form is shared.
    db.department.findMany({
      where: { isActive: true, deletedAt: null, company: { isActive: true, deletedAt: null } },
      orderBy: { name: "asc" },
      select: { id: true, name: true, companyId: true },
    }),
    db.position.findMany({
      where: { isActive: true, deletedAt: null, company: { isActive: true, deletedAt: null } },
      orderBy: { name: "asc" },
      select: { id: true, name: true, companyId: true },
    }),
  ]);

  const me = await db.person.findUnique({
    where: { id: user.personId },
    select: {
      firstName: true,
      lastName: true,
      email: true,
      employeeId: true,
      companyId: true,
      departmentId: true,
      position: { select: { name: true } },
    },
  });

  const companies = await db.company.findMany({
    where: { isActive: true, deletedAt: null },
    orderBy: { name: "asc" },
    select: { id: true, name: true, logoPath: true },
  });

  // Extra questions defined on each application and asset category this form
  // offers, keyed by target id so the form reveals them once one is chosen.
  const targetFields = await listActiveRequestFieldsFor(
    applications.map((application) => application.id),
    assetCategories.map((category) => category.id),
  );
  const requestFieldsByTarget: Record<string, PublicRequestField[]> = {};
  for (const field of targetFields) {
    const targetId = field.applicationId ?? field.assetCategoryId;
    if (!targetId) continue;
    (requestFieldsByTarget[targetId] ??= []).push({
      fieldKey: field.fieldKey,
      label: field.label,
      fieldType: field.fieldType,
      placeholder: field.placeholder,
      helpText: field.helpText,
      isRequired: field.isRequired,
      defaultValue: null,
      options: Array.isArray(field.options) ? (field.options as string[]) : [],
      visibilityRules: null,
    });
  }

  // A shared form opened from a company's list shows that company's logo until
  // the request names one; otherwise the signed-in person's own.
  const serves = (id: string | undefined) => !!id && (!servedIds || servedIds.includes(id)) && companies.some((c) => c.id === id);
  const startCompanyId = [from, me?.companyId].find(serves) ?? null;
  const logos: Record<string, string> = {};
  for (const company of companies) {
    const url = companyLogoUrl(company);
    if (url) logos[company.id] = url;
  }
  const earlierSet = (await companyLogosInUse())
    ? {}
    : await getSetting<Record<string, { storageKey?: string } | null>>(SETTING_KEYS.REQUEST_FORM_LOGOS);
  const earlierLogos = ["left", "center", "right"]
    .filter((position) => earlierSet[position]?.storageKey)
    .map((position) => `/api/branding/form-logo/${position}`);

  return (
    <ToastProvider>
      <main className="min-h-screen bg-background py-8">
        <div className="mx-auto w-full max-w-2xl px-4">
          <Link
            href={form.companyId || startCompanyId === from ? `/r?c=${form.companyId ?? from}` : "/r"}
            className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden /> Back to forms
          </Link>
          <RequestFormPage
            title={form.name}
            description={form.description}
            servesLabel={form.company?.name ?? sharedWithLabel(form.companies.map((row) => row.company.name))}
            logos={logos}
            startCompanyId={startCompanyId}
            earlierLogos={earlierLogos}
            form={{
              slug: form.slug,
              requestTypeKind: kind,
              // No file questions: the file was never sent (see modules/requests/service.ts).
              fields: form.currentVersion.fields.filter((field) => field.fieldType !== "FILE_UPLOAD").map((field) => ({
                fieldKey: field.fieldKey,
                label: field.label,
                fieldType: field.fieldType,
                placeholder: field.placeholder,
                helpText: field.helpText,
                isRequired: field.isRequired,
                defaultValue: field.defaultValue,
                options: (field.options as string[] | null) ?? [],
                visibilityRules: field.visibilityRules as never,
              })),
              applications: applications.map((application) => ({
                id: application.id,
                name: application.name,
                companyId: application.companyId,
                isShared: application.isShared,
                usedAt: application.usedAt,
                roles: application.roles.map((role) => ({ id: role.id, name: role.name, description: role.description })),
              })),
              assetCategories: assetCategories.map((category) => ({
                id: category.id,
                name: category.name,
              })),
              departments,
              positions,
              companies: companies.map(({ id, name }) => ({ id, name })),
              formCompanyId: form.companyId,
              servedCompanyIds: form.companyId ? null : servedIds,
              requestFieldsByTarget,
              allowsMixedItems: form.allowsMixedItems,
              allowsThirdParty: form.allowsThirdParty,
              fixedApplicationId: form.applicationId,
              fixedAssetCategoryId: form.assetCategoryId,
              signedIn: me
                ? {
                    name: `${me.firstName} ${me.lastName}`.trim(),
                    email: me.email,
                    employeeId: me.employeeId ?? "",
                    departmentId: me.departmentId ?? "",
                    positionTitle: me.position?.name ?? "",
                    companyId: me.companyId,
                  }
                : null,
            }}
          />
          <p className="mt-6 text-center text-xs text-muted-foreground">
            Your submission will be routed automatically for approval.
          </p>
        </div>
      </main>
    </ToastProvider>
  );
}
