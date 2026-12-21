import { chosenCompany, isGlobal } from "@/shared/auth/scope";
import Link from "next/link";
import { requirePermission } from "@/shared/auth/guard";
import { db } from "@/shared/db";
import { LiveSearch } from "@/shared/ui/live-search";
import { PageHeader, Pagination } from "@/shared/ui/page";
import { Table, THead, TBody, TR, TH, TD, EmptyState } from "@/shared/ui/table";
import { StatusBadge } from "@/shared/ui/badge";
import { formatDateTime } from "@/shared/utils";
import { QuerySelect } from "@/shared/ui/query-select";
import { AutoRefresh } from "@/shared/ui/auto-refresh";
import type { Prisma, RequestStatus } from "@prisma/client";

export const metadata = { title: "Requests" };
export const dynamic = "force-dynamic";

const REQUEST_STATUSES: RequestStatus[] = [
  "SUBMITTED",
  "PENDING_APPROVAL",
  "CORRECTION_REQUESTED",
  "APPROVED",
  "IMPLEMENTATION_PENDING",
  "PENDING_ACKNOWLEDGEMENT",
  "COMPLETED",
  "REJECTED",
  "CANCELLED",
];

/** "PENDING_APPROVAL" as the status badge writes it: "Pending Approval". */
function statusLabel(status: string) {
  return status
    .toLowerCase()
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

/** Requests administration list (SDS Doc 09 Ch10). */
export default async function RequestsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; status?: string; company?: string; form?: string; page?: string }>;
}) {
  const { user } = await requirePermission("requests.view");
  const params = await searchParams;
  const page = Math.max(1, Number(params.page) || 1);
  const pageSize = 25;
  const isGlobalAdmin = isGlobal(user);

  const where: Prisma.RequestWhereInput = {
    deletedAt: null,
    ...(isGlobalAdmin ? {} : { companyId: { in: user.companyIds } }),
    ...(params.status && REQUEST_STATUSES.includes(params.status as RequestStatus)
      ? { status: params.status as RequestStatus }
      : {}),
    ...(chosenCompany(user, params.company) ? { companyId: params.company } : {}),
    ...(params.form ? { formId: params.form } : {}),
    ...(params.q
      ? {
          OR: [
            { requestNumber: { contains: params.q, mode: "insensitive" } },
            { requesterName: { contains: params.q, mode: "insensitive" } },
            { requesterEmail: { contains: params.q, mode: "insensitive" } },
            { requestedForName: { contains: params.q, mode: "insensitive" } },
            { requestedForEmail: { contains: params.q, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const [rows, total, companies, forms] = await Promise.all([
    db.request.findMany({
      where,
      orderBy: { submittedAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        company: { select: { name: true } },
        form: { select: { name: true } },
        items: { select: { id: true, status: true } },
      },
    }),
    db.request.count({ where }),
    db.company.findMany({ where: { deletedAt: null, ...(isGlobalAdmin ? {} : { id: { in: user.companyIds } }) }, orderBy: { name: "asc" } }),
    // Forms to filter by: an all-company form (companyId null) is offered to
    // everyone; otherwise a non-admin sees only their own company's forms.
    db.form.findMany({
      where: {
        deletedAt: null,
        ...(isGlobalAdmin ? {} : { OR: [{ companyId: { in: user.companyIds } }, { companyId: null }] }),
      },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
  ]);
  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  const query = (overrides: Record<string, string | number | undefined>) => {
    const search = new URLSearchParams();
    const merged = { q: params.q, status: params.status, company: params.company, form: params.form, page: undefined, ...overrides };
    for (const [key, value] of Object.entries(merged)) {
      if (value !== undefined && value !== "") search.set(key, String(value));
    }
    const qs = search.toString();
    return qs ? `/requests?${qs}` : "/requests";
  };

  return (
    <div>
      <AutoRefresh />
      <PageHeader title="Requests" description="All requests and where they are in approval." />

      {/* Each filter applies as soon as it changes, like the other lists. */}
      <div className="mb-4 flex flex-wrap items-end gap-2">
        <LiveSearch placeholder="Search number, requester, employee" className="w-full sm:w-64" />
        <QuerySelect
          param="status"
          label="Filter by status"
          className="w-full sm:w-52"
          // The same words as the status badges in the list.
          options={[{ value: "", label: "All statuses" }, ...REQUEST_STATUSES.map((status) => ({ value: status, label: statusLabel(status) }))]}
        />
        {companies.length > 1 ? (
          <QuerySelect
            param="company"
            label="Filter by company"
            className="w-full sm:w-52"
            options={[{ value: "", label: "All companies" }, ...companies.map((company) => ({ value: company.id, label: company.name }))]}
          />
        ) : null}
        {forms.length > 0 ? (
          <QuerySelect
            param="form"
            label="Filter by form"
            className="w-full sm:w-52"
            options={[{ value: "", label: "All forms" }, ...forms.map((form) => ({ value: form.id, label: form.name }))]}
          />
        ) : null}
      </div>

      {rows.length === 0 ? (
        <EmptyState
          title="No requests found"
          description={
            params.q || params.status || params.company || params.form
              ? "Nothing matches this search or filter."
              : "Requests submitted through public forms appear here with their approval progress."
          }
        />
      ) : (
        <>
          {/* Tighter cells than the default, so every column, Status last, fits a 1280 screen. */}
          <Table className="[&_td]:px-3 [&_th]:px-3">
            <THead>
              <TR>
                <TH>Request</TH>
                <TH>Requested for</TH>
                <TH>Form</TH>
                <TH>Company</TH>
                <TH>Submitted</TH>
                <TH>Status</TH>
              </TR>
            </THead>
            <TBody>
              {rows.map((request) => (
                <TR key={request.id}>
                  <TD className="whitespace-nowrap">
                    <Link href={`/requests/${request.id}`} className="font-medium text-foreground hover:underline">
                      <span className="font-register">{request.requestNumber}</span>
                    </Link>
                    {/* The item count rides on this line, so the status stays in view at 1280. */}
                    <p className="max-w-44 truncate text-xs text-muted-foreground" title={`by ${request.requesterName}`}>
                      by {request.requesterName} · {request.items.length} {request.items.length === 1 ? "item" : "items"}
                    </p>
                  </TD>
                  <TD>
                    <p>{request.requestedForName}</p>
                    <p className="max-w-48 truncate text-xs text-muted-foreground" title={request.requestedForEmail ?? undefined}>{request.requestedForEmail}</p>
                  </TD>
                  <TD className="max-w-44">
                    {/* Two lines at most, and the whole name on hover. */}
                    <span className="line-clamp-2" title={request.form.name}>{request.form.name}</span>
                  </TD>
                  <TD>{request.company.name}</TD>
                  <TD className="whitespace-nowrap text-xs">{formatDateTime(request.submittedAt)}</TD>
                  <TD className="whitespace-nowrap">
                    <StatusBadge status={request.status} />
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
          <Pagination page={page} pageCount={pageCount} total={total} buildHref={(p) => query({ page: p })} />
        </>
      )}
    </div>
  );
}
