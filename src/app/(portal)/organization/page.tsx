import { isGlobal } from "@/shared/auth/scope";
import Link from "next/link";
import { requirePermission } from "@/shared/auth/guard";
import { db } from "@/shared/db";
import { NameList } from "@/shared/ui/name-list";
import { LiveSearch } from "@/shared/ui/live-search";
import { CompanyPill } from "@/shared/ui/filter-pill";
import { CompanyLogo } from "@/shared/ui/company-logo";
import { companyLogoUrl } from "@/shared/company-logo";
import { DeleteButton } from "@/shared/ui/delete-button";
import { PageHeader } from "@/shared/ui/page";
import { EmptyState } from "@/shared/ui/table";
import { SortableTable } from "@/shared/ui/sortable-table";
import { StatusBadge } from "@/shared/ui/badge";
import { cn, fullName } from "@/shared/utils";
import {
  deleteCompanyAction,
  deleteDepartmentAction,
  deletePositionAction,
} from "@/modules/organization/actions";
import {
  CompanyDialog,
  OrgEntityDialog,
  DepartmentDialog,
  ToggleActiveButton,
  ApprovalRoleDialog,
} from "./org-dialogs";
import { ShowInactiveToggle } from "./org-filters";
import { AssignmentManager } from "./sections";

export const metadata = { title: "Organization" };
export const dynamic = "force-dynamic";

const TABS = [
  { key: "companies", label: "Companies" },
  { key: "departments", label: "Departments" },
  { key: "positions", label: "Positions" },
  { key: "approval-roles", label: "Approval Roles" },
] as const;

type TabKey = (typeof TABS)[number]["key"];

/**
 * Organization administration (SDS Doc 06). Department Heads are assigned on
 * the department itself; asset locations are managed under Settings.
 */
export default async function OrganizationPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; q?: string; showInactive?: string; company?: string }>;
}) {
  const { user } = await requirePermission("organization.view");
  const params = await searchParams;
  const tab: TabKey = (TABS.find((t) => t.key === params.tab)?.key ?? "companies") as TabKey;
  const q = params.q?.trim() ?? "";
  const showInactive = params.showInactive === "1";
  const canManage = user.permissions.has("organization.manage");
  const canManageCompanies = user.permissions.has("organization.company.manage");
  const canManageRoles = user.permissions.has("organization.approvalRoles.manage");
  const isGlobalAdmin = isGlobal(user);
  const companyScope = isGlobalAdmin ? {} : { id: { in: user.companyIds } };

  const companies = await db.company.findMany({
    where: { deletedAt: null, ...companyScope },
    orderBy: { name: "asc" },
  });
  const companyIds = companies.map((company) => company.id);
  const companyOptions = companies.map((company) => ({ id: company.id, name: company.name }));
  // Optional company filter for the departments/positions tabs.
  const selectedCompanyId = params.company && companyIds.includes(params.company) ? params.company : "";
  const scopedCompanyIds = selectedCompanyId ? [selectedCompanyId] : companyIds;
  const nameFilter = q ? { name: { contains: q, mode: "insensitive" as const } } : {};
  const activeFilter = showInactive ? {} : { isActive: true };

  const people = await db.person.findMany({
    where: { deletedAt: null, isActive: true, companyId: { in: companyIds } },
    orderBy: { lastName: "asc" },
    select: {
      id: true, firstName: true, lastName: true, companyId: true, employeeId: true,
      company: { select: { name: true } },
    },
  });
  const peopleByCompany: Record<string, { id: string; name: string; hint?: string }[]> = {};
  for (const person of people) {
    (peopleByCompany[person.companyId] ??= []).push({
      id: person.id,
      name: fullName(person),
      hint: person.employeeId,
    });
  }
  // Flat, company-labelled list for pickers whose choice is not company-bound,
  // such as Department Heads (a manager may head a department in another company).
  const allPeople = people.map((person) => ({
    id: person.id,
    name: fullName(person),
    employeeId: person.employeeId,
    companyName: person.company.name,
  }));

  return (
    <div>
      <PageHeader
        title="Organization"
        description="Companies, departments, positions and who approves what."
      />

      <nav className="mb-5 flex flex-wrap gap-1 border-b" aria-label="Organization sections">
        {TABS.map((entry) => (
          <Link
            key={entry.key}
            href={`/organization?tab=${entry.key}`}
            aria-current={tab === entry.key ? "page" : undefined}
            className={cn(
              "border-b-2 px-4 py-2 text-sm font-medium",
              tab === entry.key
                ? "border-primary text-link"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {entry.label}
          </Link>
        ))}
      </nav>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        {/* Company filter as pills for the departments/positions tabs. */}
        {companies.length > 1 && (tab === "departments" || tab === "positions") ? (
          <nav aria-label="Filter by company" className="flex flex-wrap gap-2">
            <CompanyPill href={`/organization?tab=${tab}`} label="All companies" active={!selectedCompanyId} />
            {companyOptions.map((company) => (
              <CompanyPill
                key={company.id}
                href={`/organization?tab=${tab}&company=${company.id}`}
                label={company.name}
                active={selectedCompanyId === company.id}
              />
            ))}
          </nav>
        ) : null}
        <LiveSearch placeholder="Search name" className="w-full sm:w-64" />
        {/* Only Departments and Positions can be disabled, so the toggle is
            only meaningful there (Companies and Approval Roles have no toggle). */}
        {tab === "departments" || tab === "positions" ? <ShowInactiveToggle /> : null}
      </div>

      {tab === "companies" ? (
        <section aria-label="Companies">
          <div className="mb-3 flex justify-end">
            {canManageCompanies ? <CompanyDialog /> : null}
          </div>
          {companies.length === 0 ? (
            <EmptyState title="No companies yet" description="Create the first company to begin structuring the organization." />
          ) : (
            <SortableTable
              initialSort={{ key: "name", dir: "asc" }}
              columns={[
                { key: "name", label: "Name" },
                { key: "logo", label: "Logo", sortable: false },
                { key: "status", label: "Status" },
                { key: "actions", label: "Actions", sortable: false, align: "right" },
              ]}
              rows={companies
                .filter((company) => !q || company.name.toLowerCase().includes(q.toLowerCase()))
                .filter((company) => showInactive || company.isActive)
                .map((company) => ({
                  key: company.id,
                  cells: {
                    name: { sortValue: company.name, node: company.name, className: "font-medium" },
                    logo: {
                      node: company.logoPath ? (
                        <CompanyLogo src={companyLogoUrl(company)!} name={`${company.name} logo`} className="h-9 max-w-28 object-left" />
                      ) : (
                        <span className="text-muted-foreground">None</span>
                      ),
                    },
                    status: {
                      sortValue: company.isActive ? 0 : 1,
                      node: <StatusBadge status={company.isActive ? "ACTIVE" : "CANCELLED"} />,
                    },
                    actions: {
                      node: canManageCompanies ? (
                        <div className="flex justify-end gap-2">
                          <CompanyDialog
                            company={{
                              id: company.id,
                              name: company.name,
                              description: company.description,
                              logoUrl: companyLogoUrl(company),
                            }}
                          />
                          <ToggleActiveButton entity="company" name={company.name} id={company.id} isActive={company.isActive} />
                          <DeleteButton action={deleteCompanyAction} id={company.id} entityLabel={company.name} successMessage="Company deleted." />
                        </div>
                      ) : null,
                    },
                  },
                }))}
            />
          )}
        </section>
      ) : null}

      {tab === "departments" ? (
        <DepartmentsSection
          companies={companyOptions}
          companyIds={scopedCompanyIds}
          allPeople={allPeople}
          nameFilter={nameFilter}
          activeFilter={activeFilter}
          canManage={canManage}
        />
      ) : null}

      {tab === "positions" ? (
        <PositionsSection
          companies={companyOptions}
          companyIds={scopedCompanyIds}
          nameFilter={nameFilter}
          activeFilter={activeFilter}
          canManage={canManage}
        />
      ) : null}

      {tab === "approval-roles" ? (
        <section aria-label="Approval roles" className="space-y-6">
          <div className="rounded-lg border bg-muted/30 p-4 text-sm text-muted-foreground">
            <strong className="text-foreground">How approval routing works:</strong> Department Head steps go to the heads of the employee&apos;s department (Departments tab). The roles below are company-wide, such as HR, General Manager and IT Implementation.
          </div>
          <div className="flex justify-end">{canManageRoles ? <ApprovalRoleDialog /> : null}</div>
          <ApprovalRolesTable canManage={canManageRoles} showInactive={showInactive} />
          <AssignmentManager canManage={canManageRoles} companies={companyOptions} />
        </section>
      ) : null}
    </div>
  );
}

async function DepartmentsSection({
  companies,
  companyIds,
  allPeople,
  nameFilter,
  activeFilter,
  canManage,
}: {
  companies: { id: string; name: string }[];
  companyIds: string[];
  allPeople: { id: string; name: string; employeeId: string; companyName: string }[];
  nameFilter: object;
  activeFilter: object;
  canManage: boolean;
}) {
  const rows = await db.department.findMany({
    where: { deletedAt: null, companyId: { in: companyIds }, ...nameFilter, ...activeFilter },
    orderBy: { name: "asc" },
    include: {
      company: { select: { name: true } },
      departmentHeads: {
        where: { deletedAt: null, isActive: true },
        include: { person: true },
      },
      _count: { select: { people: { where: { deletedAt: null, isActive: true } } } },
    },
  });
  // A head who has left approves nothing, so they do not count as one here.
  const departments = rows.map(({ departmentHeads, ...department }) => {
    const working = (head: (typeof departmentHeads)[number]) => head.person.isActive && !head.person.deletedAt;
    return { ...department, heads: departmentHeads.filter(working), left: departmentHeads.filter((head) => !working(head)) };
  });

  return (
    <section aria-label="Departments">
      <div className="mb-3 flex justify-end">
        {canManage ? <DepartmentDialog companies={companies} allPeople={allPeople} /> : null}
      </div>
      {departments.length === 0 ? (
        <EmptyState
          noMatch={Object.keys(nameFilter).length > 0 || companyIds.length < companies.length ? { what: "departments", clearHref: "/organization?tab=departments" } : null}
          title="No departments yet"
          description="Create departments and assign their Department Heads; approvals route to them automatically."
        />
      ) : (
        <SortableTable
          initialSort={{ key: "name", dir: "asc" }}
          columns={[
            { key: "name", label: "Name" },
            { key: "company", label: "Company" },
            { key: "heads", label: "Department heads" },
            { key: "people", label: "People", align: "right" },
            { key: "status", label: "Status" },
            { key: "actions", label: "Actions", sortable: false, align: "right" },
          ]}
          rows={departments.map((department) => ({
            key: department.id,
            cells: {
              name: { sortValue: department.name, node: department.name, className: "font-medium" },
              company: { sortValue: department.company.name, node: department.company.name },
              heads: {
                sortValue: department.heads.length,
                node:
                  department.heads.length === 0 ? (
                    <span className="text-xs text-danger">None (approvals cannot resolve)</span>
                  ) : (
                    <NameList title="Other heads" items={department.heads.map((head) => fullName(head.person))} />
                  ),
              },
              people: { sortValue: department._count.people, node: department._count.people, className: "text-right" },
              status: {
                sortValue: department.isActive ? 0 : 1,
                node: <StatusBadge status={department.isActive ? "ACTIVE" : "CANCELLED"} />,
              },
              actions: {
                node: canManage ? (
                  <div className="flex justify-end gap-2">
                    <DepartmentDialog
                      companies={companies}
                      allPeople={allPeople}
                      department={{
                        id: department.id,
                        companyId: department.companyId,
                        name: department.name,
                        description: department.description,
                        heads: department.heads.map((head) => ({ id: head.personId, name: fullName(head.person) })),
                        left: department.left.map((head) => fullName(head.person)),
                      }}
                    />
                    <ToggleActiveButton entity="department" id={department.id} isActive={department.isActive} />
                    <DeleteButton action={deleteDepartmentAction} id={department.id} entityLabel={department.name} successMessage="Department deleted." />
                  </div>
                ) : null,
              },
            },
          }))}
        />
      )}
    </section>
  );
}

async function PositionsSection({
  companies,
  companyIds,
  nameFilter,
  activeFilter,
  canManage,
}: {
  companies: { id: string; name: string }[];
  companyIds: string[];
  nameFilter: object;
  activeFilter: object;
  canManage: boolean;
}) {
  const positions = await db.position.findMany({
    where: { deletedAt: null, companyId: { in: companyIds }, ...nameFilter, ...activeFilter },
    orderBy: { name: "asc" },
    include: { company: { select: { name: true } } },
  });

  return (
    <section aria-label="Positions">
      <div className="mb-3 flex justify-end">
        {canManage ? <OrgEntityDialog entity="position" companies={companies} /> : null}
      </div>
      {positions.length === 0 ? (
        <EmptyState noMatch={Object.keys(nameFilter).length > 0 || companyIds.length < companies.length ? { what: "positions", clearHref: "/organization?tab=positions" } : null} title="No positions yet" description="Create positions to classify employees." />
      ) : (
        <SortableTable
          initialSort={{ key: "name", dir: "asc" }}
          columns={[
            { key: "name", label: "Name" },
            { key: "company", label: "Company" },
            { key: "description", label: "Description" },
            { key: "status", label: "Status" },
            { key: "actions", label: "Actions", sortable: false, align: "right" },
          ]}
          rows={positions.map((position) => ({
            key: position.id,
            cells: {
              name: { sortValue: position.name, node: position.name, className: "font-medium" },
              company: { sortValue: position.company.name, node: position.company.name },
              description: {
                sortValue: position.description ?? "",
                node: position.description ?? "None",
                className: "max-w-56 truncate",
              },
              status: {
                sortValue: position.isActive ? 0 : 1,
                node: <StatusBadge status={position.isActive ? "ACTIVE" : "CANCELLED"} />,
              },
              actions: {
                node: canManage ? (
                  <div className="flex justify-end gap-2">
                    <OrgEntityDialog
                      entity="position"
                      companies={companies}
                      record={{
                        id: position.id,
                        companyId: position.companyId,
                        name: position.name,
                        code: position.code,
                        description: position.description,
                      }}
                    />
                    <ToggleActiveButton entity="position" id={position.id} isActive={position.isActive} />
                    <DeleteButton action={deletePositionAction} id={position.id} entityLabel={position.name} successMessage="Position deleted." />
                  </div>
                ) : null,
              },
            },
          }))}
        />
      )}
    </section>
  );
}

async function ApprovalRolesTable({ canManage, showInactive }: { canManage: boolean; showInactive: boolean }) {
  const roles = await db.approvalRole.findMany({
    where: { deletedAt: null, ...(showInactive ? {} : { isActive: true }) },
    orderBy: { name: "asc" },
  });
  return (
    <SortableTable
      initialSort={{ key: "name", dir: "asc" }}
      columns={[
        { key: "name", label: "Role" },
        { key: "description", label: "Description" },
        { key: "type", label: "Type" },
        { key: "status", label: "Status" },
        { key: "actions", label: "Actions", sortable: false, align: "right" },
      ]}
      rows={roles.map((role) => ({
        key: role.id,
        cells: {
          name: { sortValue: role.name, node: role.name, className: "font-medium" },
          description: { sortValue: role.description ?? "", node: role.description ?? "None", className: "max-w-72 truncate" },
          type: { sortValue: role.isSystem ? "Built-in" : "Custom", node: role.isSystem ? "Built-in" : "Custom" },
          status: {
            sortValue: role.isActive ? 0 : 1,
            node: <StatusBadge status={role.isActive ? "ACTIVE" : "CANCELLED"} />,
          },
          actions: {
            node: canManage ? (
              <div className="flex justify-end gap-2">
                <ApprovalRoleDialog role={{ id: role.id, name: role.name, description: role.description }} />
                {!role.isSystem ? (
                  <ToggleActiveButton entity="approvalRole" id={role.id} isActive={role.isActive} />
                ) : null}
              </div>
            ) : null,
          },
        },
      }))}
    />
  );
}
