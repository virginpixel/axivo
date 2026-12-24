import { validateToken, peekToken } from "@/shared/tokens/secure-tokens";
import { db } from "@/shared/db";
import { getCurrentUser } from "@/shared/auth/session";
import { ToastProvider } from "@/shared/ui/toast";
import { ActionShell, InvalidTokenNotice } from "../shell";
import { CorrectionForm } from "./correction-form";
import { listActiveRequestFieldsFor } from "@/modules/request-fields/service";

export const dynamic = "force-dynamic";
export const metadata = { title: "Correct a request" };

/** Secure correction resubmission page (SDS Doc 09 Ch6). */
export default async function CorrectionActionPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;
  if (!token) return <InvalidTokenNotice reason="malformed" flow="correction" />;

  const validation = await validateToken(token, "CORRECTION_EDIT");
  // Submitting a correction consumes the token and re-renders this page.
  const spent =
    !validation.valid && validation.reason === "consumed"
      ? await peekToken(token, "CORRECTION_EDIT")
      : null;
  if (!validation.valid && !spent) {
    return <InvalidTokenNotice reason={validation.reason} flow="correction" />;
  }

  // As with an approver's link: it stops working when they leave.
  const personId = validation.valid ? validation.record.personId : null;
  if (personId && !(await db.person.findFirst({ where: { id: personId, deletedAt: null, isActive: true } }))) {
    return <InvalidTokenNotice reason="revoked" flow="correction" />;
  }

  const item = await db.requestItem.findFirst({
    where: { id: validation.valid ? validation.record.targetId : spent!.targetId, request: { deletedAt: null } },
    include: {
      request: { include: { formVersion: { include: { fields: { orderBy: { displayOrder: "asc" } } } } } },
      application: true,
      assetCategory: true,
      corrections: { where: { submittedAt: null }, orderBy: { requestedAt: "desc" }, take: 1 },
    },
  });
  if (!item) return <InvalidTokenNotice reason="not_found" flow="correction" />;
  if (item.status !== "CORRECTION_REQUESTED" || item.corrections.length === 0) {
    return (
      <ActionShell title="Nothing to correct">
        <div className="rounded-lg border bg-card p-8 text-center shadow-sm text-sm text-muted-foreground">
          This item is no longer awaiting correction. It may already have been resubmitted.
        </div>
      </ActionShell>
    );
  }

  const itemLabel =
    item.application?.name ??
    item.assetCategory?.name ??
    item.targetNameSnapshot ??
    item.description ??
    item.itemType;

  const viewer = await getCurrentUser();

  // The request fields of whatever this item targets. These are usually the
  // reason an approver sent it back, so they must be correctable here.
  const itemFields = await listActiveRequestFieldsFor(
    item.applicationId ? [item.applicationId] : [],
    item.assetCategoryId ? [item.assetCategoryId] : [],
  );

  // The department decides who approves, so it is picked, not typed.
  const { request } = item;
  const requesterCompanyId = request.requesterCompanyId ?? request.companyId;
  const requestedForCompanyId = request.requestedForCompanyId ?? request.companyId;
  const departments = await db.department.findMany({
    where: { companyId: { in: [requesterCompanyId, requestedForCompanyId] }, isActive: true, deletedAt: null },
    orderBy: { name: "asc" },
    select: { name: true, companyId: true },
  });
  const departmentsOf = (companyId: string) =>
    departments.filter((row) => row.companyId === companyId).map((row) => row.name);

  return (
    <ToastProvider>
      <ActionShell
        title="Correction requested"
        subtitle={`${itemLabel} on request ${item.request.requestNumber}`}
      >
        <div className="mb-4 rounded-lg border border-warning/40 bg-warning/5 p-4 text-sm">
          <p className="font-medium text-warning">Approver comments</p>
          <p className="mt-1">{item.corrections[0]!.requestComments}</p>
        </div>
        <CorrectionForm
          token={token}
          followHref={viewer?.permissions.has("tickets.submit") ? "/me/requests" : null}
          itemDescription={item.description}
          requesterDepartments={departmentsOf(requesterCompanyId)}
          requestedForDepartments={request.isThirdParty ? null : departmentsOf(requestedForCompanyId)}
          fields={item.request.formVersion.fields.map((field) => ({
            fieldKey: field.fieldKey,
            label: field.label,
            fieldType: field.fieldType,
            isRequired: field.isRequired,
            options: (field.options as string[] | null) ?? [],
          }))}
          currentValues={(item.request.fieldData ?? {}) as Record<string, string | string[]>}
          itemLabel={itemLabel}
          itemFields={itemFields.map((field) => ({
            fieldKey: field.fieldKey,
            label: field.label,
            fieldType: field.fieldType,
            isRequired: field.isRequired,
            options: (field.options as string[] | null) ?? [],
          }))}
          currentItemValues={(item.itemData ?? {}) as Record<string, string | string[]>}
          participant={{
            requesterName: item.request.requesterName,
            requesterEmail: item.request.requesterEmail,
            requesterEmployeeId: item.request.requesterEmployeeId ?? "",
            requesterDepartment: item.request.requesterDepartment ?? "",
            requesterPosition: item.request.requesterPosition ?? "",
            requestedForName: item.request.requestedForName,
            requestedForEmail: item.request.requestedForEmail,
            requestedForEmployeeId: item.request.requestedForEmployeeId ?? "",
            requestedForDepartment: item.request.requestedForDepartment ?? "",
            requestedForPosition: item.request.requestedForPosition ?? "",
          }}
          // Self-service forms (a role change / checkout raised for oneself)
          // store the same person on both sides, so show a single section.
          showRequestedFor={
            item.request.requesterEmail !== item.request.requestedForEmail ||
            item.request.requesterName !== item.request.requestedForName
          }
        />
      </ActionShell>
    </ToastProvider>
  );
}
