import { chosenCompany, isGlobal } from "@/shared/auth/scope";
import Link from "next/link";
import { requirePermission } from "@/shared/auth/guard";
import { db } from "@/shared/db";
import { PageHeader, Pagination } from "@/shared/ui/page";
import { Table, THead, TBody, TR, TH, TD, EmptyState } from "@/shared/ui/table";
import { StatusBadge, Badge } from "@/shared/ui/badge";
import { CompanyPill } from "@/shared/ui/filter-pill";
import { fullName } from "@/shared/utils";
import { LiveSearch } from "@/shared/ui/live-search";
import { QuerySelect } from "@/shared/ui/query-select";
import { SortableTable } from "@/shared/ui/sortable-table";
import type { Prisma } from "@prisma/client";
import { HOSTING_LABELS, HOSTING_TYPES, type CostPeriod, type HostingType } from "@/modules/applications/validators";
import { costLabel, costSortValue, effectiveCost } from "@/modules/applications/register-cost";
import {
  ApplicationDialog,
  ApplicationToggle,
  ApplicationDeleteButton,
  AssignmentDialog,
  AssignmentRowActions,
} from "./application-dialogs";

export const metadata = { title: "Applications" };
export const dynamic = "force-dynamic";

/** The application register: what each property uses, how it is hosted, what it costs; and who has access (SDS Doc 08). */
export default async function ApplicationsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; aq?: string; company?: string; hosting?: string; access?: string; apage?: string }>;
}) {
  const { user } = await requirePermission("applications.view");
  const params = await searchParams;
  const q = params.q?.trim() ?? "";
  // Assignments have their own search box, independent of the applications one.
  const aq = params.aq?.trim() ?? "";
  // Assignments paginate independently of the applications above them, a few
  // at a time, so the page stays about applications.
  const assignmentPage = Math.max(1, Number(params.apage) || 1);
  const assignmentPageSize = 5;
  const isGlobalAdmin = isGlobal(user);
  const canManage = user.permissions.has("applications.manage");
  const canAssign = user.permissions.has("applications.assignments.manage");
  const companyScope = isGlobalAdmin ? {} : { companyId: { in: user.companyIds } };
  const picked = chosenCompany(user, params.company);
  const companyFilter = picked ? { companyId: picked } : {};

  const hosting = HOSTING_TYPES.includes(params.hosting as HostingType) ? (params.hosting as HostingType) : undefined;
  // Every company sees the shared applications too: they are used at its property.
  const visible: Prisma.ApplicationWhereInput = isGlobalAdmin ? {} : { OR: [{ companyId: { in: user.companyIds } }, { isShared: true }] };
  // "Used at" a property: its own applications, and shared ones not narrowed to other properties.
  const usedAtFilter: Prisma.ApplicationWhereInput = picked
    ? {
        OR: [
          { companyId: picked },
          { isShared: true, usedAt: { none: {} } },
          { isShared: true, usedAt: { some: { companyId: picked } } },
        ],
      }
    : {};
  const applicationWhere: Prisma.ApplicationWhereInput = {
    deletedAt: null,
    AND: [
      visible,
      usedAtFilter,
      q
        ? {
            OR: [
              { name: { contains: q, mode: "insensitive" } },
              { description: { contains: q, mode: "insensitive" } },
              { vendor: { name: { contains: q, mode: "insensitive" } } },
            ],
          }
        : {},
    ],
    ...(hosting ? { hostingType: hosting } : {}),
    ...(params.access === "requestable" ? { requestable: true } : params.access === "register" ? { requestable: false } : {}),
  };
  const assignmentWhere = {
    deletedAt: null,
    application: { deletedAt: null, ...companyScope, ...companyFilter },
    ...(aq
      ? {
          OR: [
            { application: { name: { contains: aq, mode: "insensitive" as const } } },
            { username: { contains: aq, mode: "insensitive" as const } },
            { person: { lastName: { contains: aq, mode: "insensitive" as const } } },
            { person: { firstName: { contains: aq, mode: "insensitive" as const } } },
          ],
        }
      : {}),
  };
  // Every match is loaded and paged in the browser, so a column sort covers them all.
  const [applications, companies, people, assignments, assignmentTotal, workflows] = await Promise.all([
    db.application.findMany({
      where: applicationWhere,
      orderBy: [{ name: "asc" }],
      include: {
        company: { select: { name: true } },
        vendor: { select: { name: true } },
        usedAt: { include: { company: { select: { name: true } } } },
        roles: { where: { deletedAt: null }, orderBy: { name: "asc" } },
        credentialFields: { where: { deletedAt: null }, orderBy: { displayOrder: "asc" } },
        _count: { select: { assignments: { where: { status: { in: ["ACTIVE", "PENDING", "SUSPENDED"] } } } } },
      },
    }),
    db.company.findMany({
      where: { deletedAt: null, isActive: true, ...(isGlobalAdmin ? {} : { id: { in: user.companyIds } }) },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    db.person.findMany({
      where: { deletedAt: null, isActive: true, ...companyScope },
      orderBy: { lastName: "asc" },
      select: { id: true, firstName: true, lastName: true, companyId: true, employeeId: true },
    }),
    db.applicationAssignment.findMany({
      where: assignmentWhere,
      orderBy: { assignedAt: "desc" },
      skip: (assignmentPage - 1) * assignmentPageSize,
      take: assignmentPageSize,
      include: {
        person: true,
        application: { select: { id: true, name: true } },
        applicationRole: { select: { name: true } },
      },
    }),
    db.applicationAssignment.count({ where: assignmentWhere }),
    db.workflow.findMany({
      where: { deletedAt: null, isActive: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true, companyId: true },
    }),
  ]);

  const filterHref = (next: { company?: string }) => {
    const search = new URLSearchParams();
    if (q) search.set("q", q);
    const company = next.company ?? params.company;
    if (company) search.set("company", company);
    if (hosting) search.set("hosting", hosting);
    if (params.access) search.set("access", params.access);
    const query = search.toString();
    return `/applications${query ? `?${query}` : ""}`;
  };
  // Every property, so a shared application can be narrowed to some of them.
  const properties = isGlobalAdmin
    ? companies
    : await db.company.findMany({ where: { deletedAt: null, isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } });
  const contractLinks = await db.contractLink.findMany({
    where: { entityType: "application", entityId: { in: applications.map((a) => a.id) } },
    include: { contract: { select: { name: true, cost: true, currency: true, deletedAt: true } } },
  });
  const contractsOf = (applicationId: string) =>
    contractLinks
      .filter((link) => link.entityId === applicationId && !link.contract.deletedAt)
      .map((link) => ({ name: link.contract.name, cost: link.contract.cost !== null ? Number(link.contract.cost) : null, currency: link.contract.currency }));

  const peopleByCompany: Record<string, { id: string; name: string; hint?: string }[]> = {};
  for (const person of people) {
    (peopleByCompany[person.companyId] ??= []).push({
      id: person.id,
      name: fullName(person),
      hint: person.employeeId,
    });
  }

  return (
    <div>
      <PageHeader
        title="Applications"
        description="The applications each property uses, how they are hosted and what they cost."
        actions={canManage ? <ApplicationDialog companies={companies} properties={properties} workflows={workflows} /> : undefined}
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {companies.length > 1 ? (
          <nav aria-label="Filter by company" className="flex flex-wrap gap-2">
            <CompanyPill href={filterHref({ company: "" })} label="All properties" active={!params.company} />
            {companies.map((company) => (
              <CompanyPill
                key={company.id}
                href={filterHref({ company: company.id })}
                label={company.name}
                active={params.company === company.id}
              />
            ))}
          </nav>
        ) : null}
        <LiveSearch paramName="q" pageParam="page" placeholder="Search name, purpose or vendor" className="w-full sm:w-64" />
        <QuerySelect
          param="hosting"
          label="Filter by hosting"
          className="w-full sm:w-48"
          options={[{ value: "", label: "Any hosting" }, ...HOSTING_TYPES.map((type) => ({ value: type, label: HOSTING_LABELS[type] }))]}
        />
        <QuerySelect
          param="access"
          label="Filter by access"
          className="w-full sm:w-48"
          options={[
            { value: "", label: "All applications" },
            { value: "requestable", label: "Can be requested" },
            { value: "register", label: "Register only" },
          ]}
        />
      </div>

      {applications.length === 0 ? (
        <EmptyState
          title={q || params.company || hosting || params.access ? "Nothing matches" : "No applications"}
          description={q || params.company || hosting || params.access ? "Try another search or filter." : "Add the applications each property uses."}
        />
      ) : (
        <SortableTable
          syncUrl
          // Tighter cells than the default, so the actions stay in view at 1280.
          className="[&_td]:px-3 [&_th]:px-3"
          pageSize={25}
          // Only the applications' own filters: paging the assignments below
          // must not send this table back to its first page.
          resetKey={JSON.stringify({ q, company: params.company, hosting, access: params.access })}
          noun="application"
          initialSort={{ key: "name", dir: "asc" }}
          columns={[
            { key: "name", label: "Application" },
            { key: "usedAt", label: "Used at" },
            { key: "hosting", label: "Hosting" },
            { key: "vendor", label: "Vendor" },
            { key: "cost", label: "Cost" },
            { key: "access", label: "Access" },
            { key: "status", label: "Status" },
            ...(canManage ? [{ key: "actions", label: "Actions", sortable: false, align: "right" as const }] : []),
          ]}
          rows={applications.map((application) => {
            const usedAt = application.isShared
              ? application.usedAt.length > 0
                ? application.usedAt.map((u) => u.company.name).sort().join(", ")
                : "Every property"
              : application.company.name;
            const cost = effectiveCost(
              {
                costAmount: application.costAmount !== null ? Number(application.costAmount) : null,
                costCurrency: application.costCurrency,
                costPeriod: application.costPeriod as CostPeriod | null,
              },
              contractsOf(application.id),
            );
            const ownsIt = isGlobalAdmin || user.companyIds.includes(application.companyId);
            return {
              key: application.id,
              cells: {
                name: {
                  sortValue: application.name,
                  node: (
                    <>
                      <Link href={`/applications/${application.id}`} className="font-medium text-foreground hover:underline">{application.name}</Link>
                      {application.description ? <p className="max-w-72 truncate text-xs text-muted-foreground" title={application.description}>{application.description}</p> : null}
                    </>
                  ),
                },
                usedAt: {
                  sortValue: usedAt,
                  className: "text-xs",
                  node: (
                    <>
                      {usedAt}
                      {application.isShared ? <Badge variant="info" className="ml-1.5">Shared</Badge> : null}
                    </>
                  ),
                },
                hosting: {
                  sortValue: application.hostingType ? HOSTING_LABELS[application.hostingType as HostingType] : null,
                  node: application.hostingType ? HOSTING_LABELS[application.hostingType as HostingType] : <Blank />,
                  className: "whitespace-nowrap text-xs",
                },
                vendor: { sortValue: application.vendor?.name, node: application.vendor?.name ?? <Blank />, className: "text-xs" },
                cost: { sortValue: costSortValue(cost), node: costLabel(cost) ?? <Blank />, className: "whitespace-nowrap text-xs tabular-nums" },
                access: {
                  sortValue: application.requestable ? application._count.assignments : -1,
                  node: application.requestable ? (
                    <span className="whitespace-nowrap text-xs">
                      {application._count.assignments} assignment{application._count.assignments === 1 ? "" : "s"}
                      <span className="block text-muted-foreground">{application.roles.length} role{application.roles.length === 1 ? "" : "s"}</span>
                    </span>
                  ) : (
                    <Badge>Register only</Badge>
                  ),
                },
                status: { sortValue: application.isActive ? 0 : 1, node: <StatusBadge status={application.isActive ? "ACTIVE" : "CANCELLED"} /> },
                actions: {
                  node:
                    canManage && ownsIt ? (
                      <div className="flex items-center justify-end">
                        <ApplicationDialog
                          workflows={workflows}
                          companies={companies}
                          properties={properties}
                          application={{
                            id: application.id,
                            companyId: application.companyId,
                            name: application.name,
                            description: application.description,
                            allowMultipleAssignments: application.allowMultipleAssignments,
                            requiresLicense: application.requiresLicense,
                            isShared: application.isShared,
                            requestable: application.requestable,
                            usedAtCompanyIds: application.usedAt.map((u) => u.companyId),
                            workflowId: application.workflowId,
                          }}
                        />
                        <ApplicationToggle id={application.id} isActive={application.isActive} />
                        <ApplicationDeleteButton id={application.id} name={application.name} />
                      </div>
                    ) : null,
                },
              },
            };
          })}
        />
      )}

      <section aria-label="Assignments" className="mt-8">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">Recent assignments</h2>
          <div className="flex flex-wrap items-center gap-2">
            <LiveSearch
              paramName="aq"
              pageParam="apage"
              placeholder="Search assignments by user or username"
              className="w-full sm:w-72"
            />
          {canAssign ? (
            <AssignmentDialog
              applications={applications.filter((application) => application.requestable && application.isActive).map((application) => ({
                id: application.id,
                name: application.name,
                companyId: application.companyId,
                isShared: application.isShared,
                workflowId: application.workflowId,
                roles: application.roles.filter((role) => role.isActive).map((role) => ({ id: role.id, name: role.name })),
              }))}
              peopleByCompany={peopleByCompany}
              allPeople={people.map((person) => ({ id: person.id, name: fullName(person), hint: person.employeeId }))}
            />
          ) : null}
          </div>
        </div>
        {assignments.length === 0 ? (
          <EmptyState title="No assignments" description="Application assignments appear here, including those created by request implementations." />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Employee</TH><TH>Application</TH><TH>Role</TH><TH>Username</TH><TH>Status</TH>
                {canAssign ? <TH className="text-right">Actions</TH> : null}
              </TR>
            </THead>
            <TBody>
              {assignments.map((assignment) => (
                <TR key={assignment.id}>
                  <TD className="font-medium">{fullName(assignment.person)}</TD>
                  <TD>{assignment.application.name}</TD>
                  <TD>{assignment.applicationRole?.name ?? "None"}</TD>
                  <TD>{assignment.username ?? "None"}</TD>
                  <TD><StatusBadge status={assignment.status} /></TD>
                  {canAssign ? (
                    <TD className="text-right">
                      <AssignmentRowActions assignmentId={assignment.id} status={assignment.status} />
                    </TD>
                  ) : null}
                </TR>
              ))}
            </TBody>
          </Table>
        )}
        <Pagination
          page={assignmentPage}
          pageCount={Math.max(1, Math.ceil(assignmentTotal / assignmentPageSize))}
          total={assignmentTotal}
          scroll={false}
          buildHref={(next) => {
            const search = new URLSearchParams();
            if (q) search.set("q", q);
            if (aq) search.set("aq", aq);
            if (params.company) search.set("company", params.company);
            if (hosting) search.set("hosting", hosting);
            if (params.access) search.set("access", params.access);
            search.set("apage", String(next));
            return `/applications?${search.toString()}`;
          }}
        />
      </section>
    </div>
  );
}

/** Nothing recorded: a quiet dash, so the values that are there stand out. */
function Blank() {
  return (
    <span className="text-muted-foreground" aria-label="Not recorded" title="Not recorded">
      –
    </span>
  );
}
