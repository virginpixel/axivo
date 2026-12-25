import { EmploymentStatus } from "@prisma/client";
import { chosenCompany, isGlobal } from "@/shared/auth/scope";
import Link from "next/link";
import { requirePermission } from "@/shared/auth/guard";
import { db } from "@/shared/db";
import { PageHeader, Pagination } from "@/shared/ui/page";
import { Table, THead, TBody, TR, TH, TD, EmptyState } from "@/shared/ui/table";
import { Breakable } from "@/shared/ui/breakable";
import { StatusBadge, Badge } from "@/shared/ui/badge";
import { Input, Select } from "@/shared/ui/input";
import { LiveSearch } from "@/shared/ui/live-search";
import { fullName, enumLabel, personNameMatch } from "@/shared/utils";
import { PersonDialog } from "./person-dialogs";
import { TicketAccessBulkDialog } from "./ticket-access-bulk";
import type { Prisma } from "@prisma/client";

export const metadata = { title: "People" };
export const dynamic = "force-dynamic";

/** People directory (SDS Doc 07 Ch11): search, filters, pagination. */
export default async function PeoplePage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; company?: string; department?: string; status?: string; page?: string }>;
}) {
  const { user } = await requirePermission("people.view");
  const params = await searchParams;
  const page = Math.max(1, Number(params.page) || 1);
  const pageSize = 25;
  const isGlobalAdmin = isGlobal(user);
  const canManage = user.permissions.has("people.manage");

  const companyScope = isGlobalAdmin ? {} : { companyId: { in: user.companyIds } };
  const where: Prisma.PersonWhereInput = {
    deletedAt: null,
    ...companyScope,
    ...(chosenCompany(user, params.company) ? { companyId: params.company } : {}),
    ...(params.department ? { departmentId: params.department } : {}),
    ...(params.status && params.status in EmploymentStatus ? { employmentStatus: params.status as EmploymentStatus } : {}),
    ...(params.q
      ? {
          OR: [
            { employeeId: { contains: params.q, mode: "insensitive" } },
            ...(personNameMatch(params.q) as Prisma.PersonWhereInput[]),
            { email: { contains: params.q, mode: "insensitive" } },
            { phone: { contains: params.q, mode: "insensitive" } },
            { extension: { contains: params.q, mode: "insensitive" } },
            { position: { name: { contains: params.q, mode: "insensitive" } } },
            { location: { name: { contains: params.q, mode: "insensitive" } } },
          ],
        }
      : {}),
  };

  const [rows, total, companies, departments, positions, locations] = await Promise.all([
    db.person.findMany({
      where,
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        company: { select: { name: true } },
        department: { select: { name: true } },
        position: { select: { name: true } },
        systemUser: { select: { id: true, username: true, isEnabled: true } },
      },
    }),
    db.person.count({ where }),
    db.company.findMany({
      where: { deletedAt: null, ...(isGlobalAdmin ? {} : { id: { in: user.companyIds } }) },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    db.department.findMany({
      where: { deletedAt: null, isActive: true, ...(isGlobalAdmin ? {} : { companyId: { in: user.companyIds } }) },
      orderBy: { name: "asc" },
      select: { id: true, name: true, companyId: true },
    }),
    db.position.findMany({
      where: { deletedAt: null, isActive: true, ...(isGlobalAdmin ? {} : { companyId: { in: user.companyIds } }) },
      orderBy: { name: "asc" },
      select: { id: true, name: true, companyId: true },
    }),
    db.location.findMany({
      where: { deletedAt: null, isActive: true, ...(isGlobalAdmin ? {} : { companyId: { in: user.companyIds } }) },
      orderBy: { name: "asc" },
      select: { id: true, name: true, companyId: true },
    }),
  ]);
  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  // Seen by those who can give one to the new person.
  const onHold = canManage && user.permissions.has("licenses.assignments.manage")
    ? await db.sharedAccount.findMany({
        where: { deletedAt: null, isActive: true, heldSince: { not: null }, heldPositionId: { not: null }, ...companyScope },
        orderBy: { heldSince: "asc" },
        select: { id: true, name: true, email: true, companyId: true, departmentId: true, heldPositionId: true },
      })
    : [];
  const orgData = {
    companies, departments, positions, locations,
    onHold: onHold.map(({ heldPositionId, ...account }) => ({ ...account, positionId: heldPositionId! })),
  };

  // People with no account yet, for turning ticket access on in bulk (Doc 26).
  const canManageAccounts = user.permissions.has("people.accounts.manage");
  const withoutAccount = canManageAccounts
    ? await db.person.findMany({
        where: { deletedAt: null, isActive: true, systemUser: null, ...companyScope },
        orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
        select: {
          id: true,
          firstName: true,
          lastName: true,
          employeeId: true,
          departmentId: true,
          company: { select: { name: true } },
          department: { select: { name: true } },
        },
      })
    : [];
  const companyName = new Map(companies.map((company) => [company.id, company.name]));

  return (
    <div>
      <PageHeader
        title="People"
        description="The employee directory."
        actions={
          canManage || canManageAccounts ? (
            <>
              {canManageAccounts ? (
                <TicketAccessBulkDialog
                  people={withoutAccount.map((person) => ({
                    id: person.id,
                    name: fullName(person),
                    hint: [person.employeeId, person.department?.name, person.company.name].filter(Boolean).join(" · "),
                    departmentId: person.departmentId,
                  }))}
                  departments={departments.map((department) => ({
                    id: department.id,
                    name: companies.length > 1 ? `${department.name} · ${companyName.get(department.companyId) ?? ""}` : department.name,
                  }))}
                />
              ) : null}
              {canManage ? <PersonDialog orgData={orgData} /> : null}
            </>
          ) : undefined
        }
      />

      <div className="mb-4 flex flex-wrap items-end gap-2">
        <LiveSearch placeholder="Search name, ID, email, phone, position, location" className="w-full sm:w-80" />
        <form method="get" className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="q" value={params.q ?? ""} />
          {companies.length > 1 ? (
            <Select name="company" defaultValue={params.company ?? ""} className="w-full sm:w-48" aria-label="Filter by company">
              <option value="">All companies</option>
              {companies.map((company) => (
                <option key={company.id} value={company.id}>{company.name}</option>
              ))}
            </Select>
          ) : null}
          <Select name="department" defaultValue={params.department ?? ""} className="w-full sm:w-48" aria-label="Filter by department">
            <option value="">All departments</option>
            {departments.map((department) => (
              <option key={department.id} value={department.id}>
                {companies.length > 1
                  ? `${department.name} — ${companies.find((c) => c.id === department.companyId)?.name ?? ""}`
                  : department.name}
              </option>
            ))}
          </Select>
          <Select name="status" defaultValue={params.status ?? ""} className="w-full sm:w-44" aria-label="Filter by employment status">
            <option value="">All statuses</option>
            {["ACTIVE", "ON_LEAVE", "SUSPENDED", "RESIGNED", "TERMINATED"].map((status) => (
              <option key={status} value={status}>{enumLabel(status)}</option>
            ))}
          </Select>
          <button type="submit" className="h-9 rounded-full border border-input bg-card px-4 text-sm font-medium transition-colors hover:border-primary/40 hover:bg-accent hover:text-accent-foreground">
            Filter
          </button>
        </form>
      </div>

      {rows.length === 0 ? (
        <EmptyState
          noMatch={params.q || params.company || params.department || params.status ? { what: "people", clearHref: "/people" } : null}
          title="No people yet"
          description="Add employees to the directory so they can receive applications, assets and licenses."
          action={canManage ? <PersonDialog orgData={orgData} /> : undefined}
        />
      ) : (
        <>
          <Table>
            <THead>
              <TR>
                <TH>Employee</TH><TH>Employee ID</TH><TH>Company</TH><TH>Department</TH><TH>Position</TH><TH>Portal account</TH><TH>Status</TH>
              </TR>
            </THead>
            <TBody>
              {rows.map((person) => (
                <TR key={person.id}>
                  <TD>
                    <Link href={`/people/${person.id}`} className="font-medium text-foreground hover:underline">
                      {fullName(person)}
                    </Link>
                    {person.isThirdParty ? (
                      <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                        Third party
                      </span>
                    ) : null}
                    <p className="text-xs text-muted-foreground"><Breakable text={person.email} /></p>
                  </TD>
                  <TD className="font-register text-muted-foreground">{person.employeeId}</TD>
                  <TD>
                    {/* A third party works at this property but for their own
                        employer, which is no company of ours. */}
                    {person.isThirdParty && person.externalCompanyName ? (
                      <>
                        {person.externalCompanyName}
                        <p className="text-xs text-muted-foreground">at {person.company.name}</p>
                      </>
                    ) : (
                      person.company.name
                    )}
                  </TD>
                  <TD>{person.department?.name ?? "None"}</TD>
                  <TD>{person.position?.name ?? "None"}</TD>
                  <TD>
                    {person.systemUser ? (
                      <span className="flex items-center gap-1.5 text-xs">
                        <span className="font-register">{person.systemUser.username}</span>
                        {!person.systemUser.isEnabled ? <Badge variant="destructive">Disabled</Badge> : null}
                      </span>
                    ) : (
                      <span className="text-xs text-muted-foreground">None</span>
                    )}
                  </TD>
                  <TD><StatusBadge status={person.employmentStatus} /></TD>
                </TR>
              ))}
            </TBody>
          </Table>
          <Pagination
            page={page}
            pageCount={pageCount}
            total={total}
            buildHref={(p) => {
              const search = new URLSearchParams();
              if (params.q) search.set("q", params.q);
              if (params.company) search.set("company", params.company);
              if (params.status) search.set("status", params.status);
              search.set("page", String(p));
              return `/people?${search.toString()}`;
            }}
          />
        </>
      )}
    </div>
  );
}
