import { chosenCompany, companyWhere } from "@/shared/auth/scope";
import { requirePermission } from "@/shared/auth/guard";
import { db } from "@/shared/db";
import { PageHeader, Pagination } from "@/shared/ui/page";
import { Table, THead, TBody, TR, TH, TD, EmptyState } from "@/shared/ui/table";
import { StatusBadge } from "@/shared/ui/badge";
import { CompanyPill } from "@/shared/ui/filter-pill";
import { formatDate, fullName, todayAsPlainDate } from "@/shared/utils";
import { DelegationDialog, DelegationToggleButton } from "./delegation-dialogs";

export const metadata = { title: "Delegations" };
export const dynamic = "force-dynamic";

/**
 * Approval delegations (SDS Doc 13 Ch7). Each belongs to the company of the
 * approver who gives it, and only those who cover that company see it.
 */
export default async function DelegationsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; company?: string }>;
}) {
  const { user } = await requirePermission("workflows.view");
  const params = await searchParams;
  const page = Math.max(1, Number(params.page) || 1);
  const pageSize = 25;
  const canManage = user.permissions.has("workflows.manage");
  const picked = chosenCompany(user, params.company);
  const where = { deletedAt: null, ...companyWhere(user), ...(picked ? { companyId: picked } : {}) };
  const person = { select: { firstName: true, lastName: true, employeeId: true, companyId: true, company: { select: { name: true } } } };

  const [delegations, total, companies, people] = await Promise.all([
    db.delegation.findMany({
      where,
      skip: (page - 1) * pageSize,
      take: pageSize,
      orderBy: [{ startDate: "desc" }, { id: "asc" }],
      include: { fromPerson: person, toPerson: person, company: { select: { name: true } } },
    }),
    db.delegation.count({ where }),
    db.company.findMany({
      where: { deletedAt: null, isActive: true, ...(companyWhere(user).companyId ? { id: companyWhere(user).companyId } : {}) },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    canManage
      ? db.person.findMany({
          where: { deletedAt: null, isActive: true, ...companyWhere(user) },
          orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
          select: { id: true, firstName: true, lastName: true, employeeId: true, company: { select: { name: true } } },
        })
      : [],
  ]);
  const today = todayAsPlainDate();

  return (
    <div>
      <PageHeader
        title="Delegations"
        description="Let someone approve for an approver between two dates."
        actions={
          canManage ? (
            <DelegationDialog
              people={people.map((row) => ({ value: row.id, label: fullName(row), hint: `${row.employeeId} · ${row.company.name}` }))}
            />
          ) : undefined
        }
      />

      {companies.length > 1 ? (
        <nav aria-label="Filter by company" className="mb-4 flex flex-wrap gap-2">
          <CompanyPill href="/delegations" label="All companies" active={!picked} />
          {companies.map((company) => (
            <CompanyPill key={company.id} href={`/delegations?company=${company.id}`} label={company.name} active={picked === company.id} />
          ))}
        </nav>
      ) : null}

      {delegations.length === 0 ? (
        <EmptyState
          noMatch={picked ? { what: "delegations", clearHref: "/delegations" } : null}
          title="No delegations"
          description="When an approver is away, a delegation lets someone else approve for them."
        />
      ) : (
        <Table pinLast={canManage}>
          <THead>
            <TR>
              <TH>Company</TH>
              <TH>Approver</TH>
              <TH>Delegate</TH>
              <TH>Period</TH>
              <TH>Status</TH>
              {canManage ? <TH className="text-right">Actions</TH> : null}
            </TR>
          </THead>
          <TBody>
            {delegations.map((delegation) => {
              const status = !delegation.isActive
                ? "CANCELLED"
                : delegation.endDate < today
                  ? "EXPIRED"
                  : delegation.startDate > today
                    ? "PENDING"
                    : "ACTIVE";
              const { fromPerson, toPerson } = delegation;
              return (
                <TR key={delegation.id}>
                  <TD>{delegation.company.name}</TD>
                  <TD>
                    <span className="block font-medium">{fullName(fromPerson)}</span>
                    <span className="block text-xs text-muted-foreground">{fromPerson.employeeId}</span>
                  </TD>
                  <TD>
                    <span className="block font-medium">{fullName(toPerson)}</span>
                    <span className="block text-xs text-muted-foreground">
                      {toPerson.companyId === delegation.companyId ? toPerson.employeeId : `${toPerson.employeeId} · ${toPerson.company.name}`}
                    </span>
                  </TD>
                  <TD className="text-xs">
                    <span className="one-line whitespace-nowrap">{formatDate(delegation.startDate, "UTC")} →</span>{" "}
                    <span className="one-line whitespace-nowrap">{formatDate(delegation.endDate, "UTC")}</span>
                  </TD>
                  <TD><StatusBadge status={status} /></TD>
                  {canManage ? (
                    <TD className="text-right">
                      <DelegationToggleButton id={delegation.id} isActive={delegation.isActive} />
                    </TD>
                  ) : null}
                </TR>
              );
            })}
          </TBody>
        </Table>
      )}
      <Pagination
        page={page}
        pageCount={Math.max(1, Math.ceil(total / pageSize))}
        total={total}
        buildHref={(next) => {
          const search = new URLSearchParams();
          if (picked) search.set("company", picked);
          search.set("page", String(next));
          return `/delegations?${search.toString()}`;
        }}
      />
    </div>
  );
}
