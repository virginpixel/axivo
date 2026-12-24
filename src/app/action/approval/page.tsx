import { validateToken, peekToken } from "@/shared/tokens/secure-tokens";
import { db } from "@/shared/db";
import { ToastProvider } from "@/shared/ui/toast";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/ui/card";
import { StatusBadge } from "@/shared/ui/badge";
import { formatDateTime } from "@/shared/utils";
import { ApprovalActionForm } from "./approval-form";
import { ActionShell, InvalidTokenNotice } from "../shell";
import { loadRuntimeConfig } from "@/shared/settings/runtime";

export const dynamic = "force-dynamic";
export const metadata = { title: "Approve a request" };

/** Secure email approval page (SDS Doc 09 Ch6, Doc 05 Ch8). */
export default async function ApprovalActionPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;
  if (!token) return <InvalidTokenNotice reason="malformed" flow="approval" />;
  // Public pages skip the authorized-request warm-up, so load the org timezone
  // before rendering any date, or timestamps here read as UTC.
  await loadRuntimeConfig();

  const validation = await validateToken(token, "APPROVAL_ACTION");
  // A consumed token usually means this very page just submitted the decision:
  // the Server Action re-renders the page, and the token is already spent by
  // then. Show what was decided rather than a misleading expiry error.
  if (!validation.valid && validation.reason === "consumed") {
    const spent = await peekToken(token, "APPROVAL_ACTION");
    const decided = spent
      ? await db.workflowStepInstance.findUnique({
          where: { id: spent.targetId },
          include: {
            actions: { orderBy: { createdAt: "desc" }, take: 1, include: { person: true } },
            workflowInstance: { include: { requestItem: { include: { request: true } } } },
          },
        })
      : null;
    if (decided) {
      const last = decided.actions[0];
      return (
        <ActionShell
          title="Decision recorded"
          subtitle={`Request ${decided.workflowInstance.requestItem.request.requestNumber}`}
        >
          <div className="rounded-md bg-success/10 p-6 text-center">
            <p className="text-sm font-medium">
              {last
                ? `This step was ${last.action.replace(/_/g, " ").toLowerCase()} by ${last.person.firstName} ${last.person.lastName}.`
                : "This step has already been decided."}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">You may close this page.</p>
          </div>
        </ActionShell>
      );
    }
  }
  if (!validation.valid) {
    return <InvalidTokenNotice reason={validation.reason} flow="approval" />;
  }

  const stepInstance = await db.workflowStepInstance.findUnique({
    where: { id: validation.record.targetId },
    include: {
      workflowInstance: {
        include: {
          requestItem: {
            include: {
              request: true,
              application: true,
              applicationRole: true,
              assetCategory: true,
            },
          },
        },
      },
      actions: { include: { person: true }, orderBy: { createdAt: "asc" } },
    },
  });
  if (!stepInstance) return <InvalidTokenNotice reason="not_found" flow="approval" />;

  const item = stepInstance.workflowInstance.requestItem;
  const request = item.request;
  // An approver needs to know which "Ahmed" this is and who he works for. For a
  // third party that is the firm they actually work for, not the business unit.
  const partyCompanyIds = [request.requesterCompanyId, request.requestedForCompanyId]
    .filter((id): id is string => !!id);
  const partyCompanies = partyCompanyIds.length
    ? await db.company.findMany({ where: { id: { in: partyCompanyIds } }, select: { id: true, name: true } })
    : [];
  const companyNameOf = (id: string | null) =>
    id ? partyCompanies.find((company) => company.id === id)?.name ?? null : null;
  const requesterCompanyName = companyNameOf(request.requesterCompanyId);
  const requestedForCompanyName = request.isThirdParty
    ? request.requestedForExternalCompany ?? null
    : companyNameOf(request.requestedForCompanyId);
  const itemLabel =
    item.application?.name ?? item.assetCategory?.name ?? item.description ?? item.itemType;
  const alreadyDone = stepInstance.status !== "ACTIVE";
  const fieldData = (request.fieldData ?? {}) as Record<string, unknown>;

  // The answers to the target's own request fields (which cost centres, which
  // outlets, and so on) live on the item, not the request, so they must be read
  // separately or the approver sees only the form-level questions. Labels come
  // from the snapshot taken at submission.
  const itemData = (item.itemData ?? {}) as Record<string, unknown>;
  const itemLabels = (item.fieldLabelsSnapshot ?? {}) as Record<string, string>;
  const itemDetails = Object.entries(itemData).filter(
    ([, value]) =>
      value !== null && value !== "" && !(Array.isArray(value) && value.length === 0),
  );

  return (
    <ToastProvider>
      <ActionShell title="Approval required" subtitle={`Request ${request.requestNumber}`}>
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle>{itemLabel}</CardTitle>
              <StatusBadge status={item.status} />
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
              <Detail label="Request number" value={request.requestNumber} />
              <Detail label="Submitted" value={formatDateTime(request.submittedAt)} />
              <Detail label="Requested by" value={describeParty(request.requesterName, request.requesterEmployeeId, requesterCompanyName, request.requesterEmail)} />
              <Detail label="Requested for" value={describeParty(request.requestedForName, request.requestedForEmployeeId, requestedForCompanyName, request.requestedForEmail)} />
              {item.applicationRole ? <Detail label="Access role" value={item.applicationRole.name} /> : null}
              {item.description ? <Detail label="Notes" value={item.description} /> : null}
              <Detail label="Approval step" value={stepInstance.stepName} />
            </dl>

            {itemDetails.length > 0 ? (
              <div className="rounded-md border bg-muted/40 p-3">
                <h3 className="mb-2 label-caps text-muted-foreground">
                  What was requested
                </h3>
                <dl className="grid grid-cols-1 gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
                  {itemDetails.map(([key, value]) => (
                    <Detail
                      key={key}
                      label={itemLabels[key] ?? key.replace(/_/g, " ")}
                      value={Array.isArray(value) ? value.join(", ") : String(value ?? "None")}
                    />
                  ))}
                </dl>
              </div>
            ) : null}

            {Object.keys(fieldData).length > 0 ? (
              <div className="rounded-md border bg-muted/40 p-3">
                <h3 className="mb-2 label-caps text-muted-foreground">
                  Submitted details
                </h3>
                <dl className="grid grid-cols-1 gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
                  {Object.entries(fieldData).map(([key, value]) => (
                    <Detail
                      key={key}
                      label={key.replace(/_/g, " ")}
                      value={Array.isArray(value) ? value.join(", ") : String(value ?? "None")}
                    />
                  ))}
                </dl>
              </div>
            ) : null}

            {stepInstance.actions.length > 0 ? (
              <div className="rounded-md border p-3 text-sm">
                <h3 className="mb-2 label-caps text-muted-foreground">
                  Actions on this step
                </h3>
                <ul className="space-y-1">
                  {stepInstance.actions.map((action) => (
                    <li key={action.id} className="text-muted-foreground">
                      {action.person.firstName} {action.person.lastName}: {action.action.toLowerCase().replace("_", " ")}
                      {action.comments ? `: "${action.comments}"` : ""}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {alreadyDone ? (
              <p className="rounded-md bg-muted px-4 py-3 text-sm text-muted-foreground">
                This approval step has already been completed (status:{" "}
                {stepInstance.status.toLowerCase().replace("_", " ")}). No further action is required.
              </p>
            ) : (
              <ApprovalActionForm token={token} />
            )}
          </CardContent>
        </Card>
      </ActionShell>
    </ToastProvider>
  );
}

/** "Ahmed Hasin (CM0894, Crossroads) — ahmed@…", skipping whatever is unknown. */
function describeParty(
  name: string,
  employeeId: string | null,
  company: string | null,
  email: string,
): string {
  const qualifiers = [employeeId, company].filter((part): part is string => !!part && part.trim().length > 0);
  return `${name}${qualifiers.length > 0 ? ` (${qualifiers.join(", ")})` : ""} — ${email}`;
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="text-foreground">{value}</dd>
    </div>
  );
}
