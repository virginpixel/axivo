import { recordTitle } from "@/shared/auth/record-title";
import { companyWhere, coversCompany, isGlobal } from "@/shared/auth/scope";
import { isUsableAt, usableAt } from "@/shared/auth/sharing";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePermission } from "@/shared/auth/guard";
import { db } from "@/shared/db";
import { NameList } from "@/shared/ui/name-list";
import { PageHeader } from "@/shared/ui/page";
import { Card, CardContent, CardHeader, CardTitle, Section } from "@/shared/ui/card";
import { Table, THead, TBody, TR, TH, TD, EmptyState } from "@/shared/ui/table";
import { StatusBadge, Badge } from "@/shared/ui/badge";
import { VendorLink } from "@/shared/ui/vendor-link";
import { cn, formatDate, fullName } from "@/shared/utils";
import { DIRECTION_LABELS, HOSTING_LABELS, type CostPeriod, type HostingType } from "@/modules/applications/validators";
import { listIntegrations } from "@/modules/applications/integrations";
import { SortableTable } from "@/shared/ui/sortable-table";
import { costLabel, effectiveCost, formatMoney } from "@/modules/applications/register-cost";
import { share } from "@/modules/budgets/budget-math";
import {
  ApplicationDialog,
  ApplicationToggle,
  ApplicationDeleteButton,
  AppRoleDialog,
  RoleToggle,
  RoleDeleteButton,
  CredentialFieldDialog,
  CredentialFieldToggle,
  AssignmentRowActions,
} from "../application-dialogs";
import {
  ApplicationDetailsDialog,
  IntegrationDialog,
  LinkBudgetLineDialog,
  LinkContractDialog,
  RemoveIntegrationButton,
  UnlinkButton,
} from "../register-dialogs";
import { RequestFieldsCard } from "@/shared/ui/request-fields-card";
import { listRequestFields } from "@/modules/request-fields/service";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return recordTitle("applications.view", "Application", async (user) => (await db.application.findFirst({ where: { id, deletedAt: null, ...(isGlobal(user) ? {} : usableAt(user.companyIds)) }, select: { name: true } }))?.name);
}

/**
 * One application: what it is, where it is used and hosted, who supports it,
 * the contracts and budget behind it (Overview), and who may use it (Access).
 * SDS Doc 08.
 */
export default async function ApplicationDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { user } = await requirePermission("applications.view");
  const { id } = await params;
  const { tab } = await searchParams;
  const isGlobalAdmin = isGlobal(user);
  const canAssign = user.permissions.has("applications.assignments.manage");
  const canViewContracts = user.permissions.has("contracts.view");
  const canViewBudgets = user.permissions.has("budgets.view");
  const canViewInfra = user.permissions.has("infrastructure.view");

  const application = await db.application.findFirst({
    where: { id, deletedAt: null },
    include: {
      company: { select: { name: true } },
      vendor: { select: { id: true, name: true, contactName: true, contactEmail: true, contactPhone: true } },
      usedAt: { include: { company: { select: { id: true, name: true } } }, orderBy: { company: { name: "asc" } } },
      infraDevices: {
        where: { device: { deletedAt: null } },
        include: { device: { select: { id: true, name: true, ipAddress: true, company: { select: { name: true } } } } },
      },
      // Budget lines: anyone but a System Administrator sees only those their
      // property pays for, and their share (Doc 25).
      budgetLines: {
        where: isGlobalAdmin ? {} : { allocations: { some: { companyId: { in: user.companyIds } } } },
        include: { budget: { select: { id: true, year: true } }, allocations: { select: { companyId: true, percent: true } } },
        orderBy: { createdAt: "asc" },
      },
      roles: { where: { deletedAt: null }, orderBy: { name: "asc" } },
      credentialFields: { where: { deletedAt: null }, orderBy: { displayOrder: "asc" } },
    },
  });
  if (!application) notFound();
  if (!isGlobalAdmin && !user.companyIds.some((companyId) => isUsableAt(application, companyId))) notFound();
  // Only the owning company (or someone who covers every property) changes it.
  const ownsIt = coversCompany(user, application.companyId);
  const canManage = ownsIt && user.permissions.has("applications.manage");

  const contractLinks = await db.contractLink.findMany({ where: { entityType: "application", entityId: application.id } });
  const [integrations, integrationTypes, integrationTargets] = await Promise.all([
    listIntegrations(application.id),
    canManage
      ? db.catalogItem.findMany({ where: { kind: "INTEGRATION_TYPE", deletedAt: null, isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } })
      : [],
    // The same property's applications and shared ones; a shared one may talk to any.
    canManage
      ? db.application.findMany({
          where: {
            deletedAt: null,
            id: { not: application.id },
            ...(application.isShared ? {} : { OR: [{ companyId: application.companyId }, { isShared: true }] }),
          },
          orderBy: { name: "asc" },
          select: { id: true, name: true, isShared: true, company: { select: { name: true } } },
        })
      : [],
  ]);
  const [companies, assignments, requestFields, workflows, contracts, vendors, currencies, serverOptions, contractOptions, lineOptions] =
    await Promise.all([
      db.company.findMany({ where: { deletedAt: null, isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
      db.applicationAssignment.findMany({
        // The owning company sees everyone who has it; others, their own people.
        where: {
          deletedAt: null,
          applicationId: application.id,
          ...(ownsIt ? {} : { person: { companyId: { in: user.companyIds } } }),
        },
        orderBy: { assignedAt: "desc" },
        include: { person: true, applicationRole: { select: { name: true } } },
      }),
      listRequestFields({ applicationId: id }),
      db.workflow.findMany({ where: { deletedAt: null, isActive: true, ...companyWhere(user) }, orderBy: { name: "asc" }, select: { id: true, name: true, companyId: true } }),
      db.contract.findMany({
        where: { id: { in: contractLinks.map((l) => l.contractId) }, deletedAt: null },
        orderBy: { name: "asc" },
        include: { vendor: { select: { id: true, name: true } }, company: { select: { name: true } } },
      }),
      canManage
        ? db.vendor.findMany({
            where: { deletedAt: null, isActive: true },
            orderBy: { name: "asc" },
            select: { id: true, name: true, contactName: true, contactEmail: true, contactPhone: true },
          })
        : [],
      canManage ? db.currency.findMany({ where: { deletedAt: null, isActive: true }, orderBy: { code: "asc" }, select: { code: true } }) : [],
      canManage && canViewInfra
        ? db.infraDevice.findMany({
            where: { deletedAt: null, kind: "SERVER", ...(application.isShared ? {} : { companyId: application.companyId }) },
            orderBy: { name: "asc" },
            select: { id: true, name: true, ipAddress: true, company: { select: { name: true } } },
          })
        : [],
      canManage && canViewContracts
        ? db.contract.findMany({
            where: {
              deletedAt: null,
              id: { notIn: contractLinks.map((l) => l.contractId) },
              ...(application.isShared ? (isGlobalAdmin ? {} : { companyId: { in: user.companyIds } }) : { companyId: application.companyId }),
            },
            orderBy: { name: "asc" },
            select: { id: true, name: true, vendor: { select: { name: true } }, company: { select: { name: true } } },
          })
        : [],
      canManage && canViewBudgets
        ? db.budgetLine.findMany({
            where: {
              applicationId: null,
              budget: { kind: "OPEX" },
              ...(isGlobalAdmin ? {} : { allocations: { some: { companyId: { in: user.companyIds } } } }),
            },
            orderBy: [{ budget: { year: "desc" } }, { sortOrder: "asc" }],
            select: { id: true, reference: true, description: true, budget: { select: { year: true } } },
          })
        : [],
    ]);

  const cost = effectiveCost(
    {
      costAmount: application.costAmount !== null ? Number(application.costAmount) : null,
      costCurrency: application.costCurrency,
      costPeriod: application.costPeriod as CostPeriod | null,
    },
    contracts.map((c) => ({ name: c.name, cost: c.cost !== null ? Number(c.cost) : null, currency: c.currency })),
  );
  const costText = costLabel(cost);
  // Its own contact first; else a linked contract's; else the vendor record's.
  const hasContact = (c: { contactName: string | null; contactEmail: string | null; contactPhone: string | null } | null | undefined) =>
    !!c && !!(c.contactName || c.contactEmail || c.contactPhone);
  const contractContact = contracts.find(hasContact);
  const contact = hasContact(application)
    ? { name: application.contactName, email: application.contactEmail, phone: application.contactPhone, from: null }
    : contractContact
      ? { name: contractContact.contactName, email: contractContact.contactEmail, phone: contractContact.contactPhone, from: `From contract ${contractContact.name}` }
      : hasContact(application.vendor)
        ? { name: application.vendor!.contactName, email: application.vendor!.contactEmail, phone: application.vendor!.contactPhone, from: "From the vendor record" }
        : null;
  const usedAt = application.isShared
    ? application.usedAt.length > 0 ? application.usedAt.map((u) => u.company.name) : ["Every property"]
    : [application.company.name];

  const showAccess = application.requestable || assignments.length > 0;
  const activeTab = tab === "access" && showAccess ? "access" : "overview";
  const tabHref = (value: string) => `/applications/${application.id}${value === "overview" ? "" : `?tab=${value}`}`;

  return (
    <div>
      <PageHeader
        title={application.name}
        breadcrumbs={[{ label: "Applications", href: "/applications" }, { label: application.name }]}
        description={application.description ?? (application.isShared ? <>Shared: <NameList title="Also used at" items={usedAt} /></> : application.company.name)}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {application.isShared ? <Badge variant="info">Shared</Badge> : null}
            {application.requestable ? <Badge variant="success">Can be requested</Badge> : <Badge>Register only</Badge>}
            <StatusBadge status={application.isActive ? "ACTIVE" : "CANCELLED"} />
            {canManage ? (
              <>
                <ApplicationDialog
                  workflows={workflows}
                  companies={companies}
                  properties={companies}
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
                <ApplicationToggle id={application.id} name={application.name} isActive={application.isActive} />
                <ApplicationDeleteButton id={application.id} name={application.name} />
              </>
            ) : null}
          </div>
        }
      />

      <nav aria-label="Application sections" className="mb-5 flex w-fit rounded-full border bg-card p-0.5 shadow-sm">
        {[
          { value: "overview", label: "Overview" },
          ...(showAccess ? [{ value: "access", label: `Access (${assignments.filter((a) => a.status !== "REMOVED").length})` }] : []),
        ].map((item) => (
          <Link
            key={item.value}
            href={tabHref(item.value)}
            aria-current={activeTab === item.value ? "page" : undefined}
            className={cn(
              "rounded-full px-4 py-1.5 text-sm font-medium transition-colors",
              activeTab === item.value ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {item.label}
          </Link>
        ))}
      </nav>

      {activeTab === "overview" ? (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <Card>
            <CardHeader className="flex-row items-center justify-between gap-3">
              <CardTitle>About</CardTitle>
              {canManage ? (
                <ApplicationDetailsDialog
                  application={{
                    id: application.id,
                    hostingType: application.hostingType as HostingType | null,
                    serverIds: application.infraDevices.map((link) => link.deviceId),
                    loginUrl: application.loginUrl,
                    vendorId: application.vendorId,
                    contactName: application.contactName,
                    contactEmail: application.contactEmail,
                    contactPhone: application.contactPhone,
                    costAmount: application.costAmount !== null ? Number(application.costAmount) : null,
                    costCurrency: application.costCurrency,
                    costPeriod: application.costPeriod as CostPeriod | null,
                  }}
                  servers={serverOptions.map((s) => ({
                    id: s.id,
                    name: s.name,
                    hint: [s.ipAddress, application.isShared ? s.company.name : null].filter(Boolean).join(" · "),
                  }))}
                  vendors={vendors}
                  currencies={currencies.map((c) => c.code)}
                />
              ) : null}
            </CardHeader>
            <CardContent>
              <dl className="space-y-2 text-sm">
                <Row label="Purpose" value={application.description ?? "Not recorded"} />
                <Row label="Used at" value={<NameList title="Also used at" items={usedAt} />} />
                <Row label="Hosting" value={application.hostingType ? HOSTING_LABELS[application.hostingType as HostingType] : "Not recorded"} />
                {application.infraDevices.length > 0 ? (
                  <Row
                    label="Runs on"
                    value={
                      <span className="flex flex-col items-end gap-0.5">
                        {application.infraDevices.map((link) =>
                          canViewInfra ? (
                            <Link key={link.id} href={`/infrastructure/devices/${link.device.id}`} className="hover:underline">
                              {link.device.name}
                            </Link>
                          ) : (
                            <span key={link.id}>{link.device.name}</span>
                          ),
                        )}
                      </span>
                    }
                  />
                ) : null}
                <Row
                  label="Link"
                  value={
                    application.loginUrl ? (
                      <a href={application.loginUrl} target="_blank" rel="noopener noreferrer" className="break-all hover:underline">
                        {application.loginUrl}
                      </a>
                    ) : "None"
                  }
                />
                <Row label="Vendor" value={<VendorLink vendor={application.vendor} />} />
                <Row
                  label="Vendor contact"
                  value={
                    contact ? (
                      <span className="flex flex-col items-end gap-0.5">
                        {contact.name ? <span>{contact.name}</span> : null}
                        {contact.email ? <a href={`mailto:${contact.email}`} className="hover:underline">{contact.email}</a> : null}
                        {contact.phone ? <span>{contact.phone}</span> : null}
                        {contact.from ? <span className="text-xs font-normal text-muted-foreground">{contact.from}</span> : null}
                      </span>
                    ) : "None"
                  }
                />
              </dl>
            </CardContent>
          </Card>

          <div className="space-y-5">
            <Card>
              <CardHeader className="flex-row items-center justify-between gap-3">
                <CardTitle>Contracts and cost</CardTitle>
                {canManage && canViewContracts ? (
                  <LinkContractDialog
                    applicationId={application.id}
                    contracts={contractOptions.map((c) => ({
                      id: c.id,
                      name: c.name,
                      hint: [c.vendor.name, application.isShared ? c.company.name : null].filter(Boolean).join(" · "),
                    }))}
                  />
                ) : null}
              </CardHeader>
              <CardContent>
                <p className="text-sm">
                  <span className="font-display text-2xl tabular-nums">{costText ?? "Not recorded"}</span>
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {cost.source === "application"
                    ? contracts.length > 0
                      ? "Typed in on this application, in place of the linked contracts' cost."
                      : "Typed in on this application."
                    : cost.source === "contracts"
                      ? "What the linked contracts cost, each for its own term. Type a cost in the details to show another figure."
                      : "Link a contract, or type a cost in the details."}
                </p>
                {contracts.length > 0 ? (
                  <ul className="mt-4 space-y-2 border-t pt-3 text-sm">
                    {contracts.map((contract) => (
                      <li key={contract.id} className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          {canViewContracts ? (
                            <Link href={`/contracts/${contract.id}`} className="font-medium hover:underline">{contract.name}</Link>
                          ) : (
                            <span className="font-medium">{contract.name}</span>
                          )}
                          <p className="text-xs text-muted-foreground">
                            {[
                              contract.vendor.name,
                              application.isShared ? contract.company.name : null,
                              contract.startDate || contract.endDate
                                ? `${contract.startDate ? formatDate(contract.startDate) : "?"} to ${contract.endDate ? formatDate(contract.endDate) : "?"}`
                                : null,
                              contract.cost !== null ? formatMoney(Number(contract.cost), contract.currency ?? "") : null,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <StatusBadge status={contract.status} />
                          {canManage ? (
                            <UnlinkButton kind="contract" applicationId={application.id} targetId={contract.id} label={contract.name} />
                          ) : null}
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </CardContent>
            </Card>

            {canViewBudgets ? (
              <Card>
                <CardHeader className="flex-row items-center justify-between gap-3">
                  <CardTitle>OPEX budget</CardTitle>
                  {canManage ? (
                    <LinkBudgetLineDialog
                      applicationId={application.id}
                      lines={lineOptions.map((l) => ({
                        id: l.id,
                        name: `${l.budget.year} · ${l.reference ? `${l.reference} ` : ""}${l.description}`,
                      }))}
                    />
                  ) : null}
                </CardHeader>
                <CardContent>
                  {application.budgetLines.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No budget line linked. Linking one is optional.</p>
                  ) : (
                    <ul className="space-y-2 text-sm">
                      {application.budgetLines.map((line) => (
                        <li key={line.id} className="flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <Link href={`/budgets/${line.budget.id}`} className="font-medium hover:underline">
                              {line.budget.year} · {line.reference ? `${line.reference} ` : ""}{line.description}
                            </Link>
                            <p className="text-xs text-muted-foreground">{line.budget.year} OPEX</p>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <span className="tabular-nums">
                              {formatMoney(
                                isGlobalAdmin
                                  ? Number(line.amount)
                                  : share(
                                      Number(line.amount),
                                      line.allocations.filter((a) => user.companyIds.includes(a.companyId)).reduce((sum, a) => sum + Number(a.percent), 0),
                                    ),
                                "USD",
                              )}
                            </span>
                            {canManage ? (
                              <UnlinkButton
                                kind="budget"
                                applicationId={application.id}
                                targetId={line.id}
                                label={`${line.budget.year} ${line.reference ?? ""} ${line.description}`.replace(/\s+/g, " ").trim()}
                              />
                            ) : null}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>
            ) : null}
          </div>

          <Section
            title="Integrations"
            className="lg:col-span-2"
            actions={canManage ? (
                <IntegrationDialog
                  application={{ id: application.id, name: application.name }}
                  applications={integrationTargets.map((a) => ({ id: a.id, name: a.name, hint: a.isShared ? "Shared" : a.company.name }))}
                  types={integrationTypes}
                />
              ) : null}
          >
              <SortableTable emptyMessage="No integrations recorded. Add what it is connected to, such as Opera over FIAS or a bank's SFTP server."
                pageSize={25}
                noun="integration"
                initialSort={{ key: "other", dir: "asc" }}
                columns={[
                  { key: "other", label: "Connects to" },
                  { key: "type", label: "Kind" },
                  { key: "direction", label: "Direction" },
                  { key: "description", label: "What goes across" },
                  ...(canManage ? [{ key: "actions", label: "Actions", sortable: false, align: "right" as const }] : []),
                ]}
                rows={integrations.map((integration) => ({
                  key: integration.id,
                  cells: {
                    other: {
                      sortValue: integration.other.name,
                      node: integration.other.id ? (
                        <Link href={`/applications/${integration.other.id}`} className="font-medium hover:underline">{integration.other.name}</Link>
                      ) : (
                        <span className="font-medium">{integration.other.name}</span>
                      ),
                    },
                    type: { sortValue: integration.typeName, node: <Badge>{integration.typeName}</Badge> },
                    direction: { sortValue: integration.direction, node: DIRECTION_LABELS[integration.direction], className: "text-xs" },
                    description: { sortValue: integration.description, node: integration.description ?? "", className: "max-w-96 text-xs text-muted-foreground" },
                    actions: {
                      node: canManage ? (
                        <div className="flex justify-end">
                          <IntegrationDialog
                            application={{ id: application.id, name: application.name }}
                            applications={integrationTargets.map((a) => ({ id: a.id, name: a.name, hint: a.isShared ? "Shared" : a.company.name }))}
                            types={integrationTypes}
                            integration={{
                              id: integration.id,
                              other: integration.other,
                              typeId: integration.typeId,
                              direction: integration.direction,
                              description: integration.description,
                            }}
                          />
                          <RemoveIntegrationButton applicationId={application.id} integrationId={integration.id} label={integration.other.name} />
                        </div>
                      ) : null,
                    },
                  },
                }))}
              />
          </Section>
        </div>
      ) : (
        <AccessTab
          application={application}
          assignments={assignments}
          requestFields={requestFields}
          canManage={canManage}
          canAssign={canAssign}
        />
      )}
    </div>
  );
}

function AccessTab({
  application,
  assignments,
  requestFields,
  canManage,
  canAssign,
}: {
  application: {
    id: string;
    requestable: boolean;
    roles: { id: string; name: string; description: string | null; isActive: boolean }[];
    credentialFields: { id: string; fieldName: string; fieldType: string; isRequired: boolean; helpText: string | null; isActive: boolean }[];
  };
  assignments: {
    id: string;
    status: string;
    username: string | null;
    person: { firstName: string; lastName: string };
    applicationRole: { name: string } | null;
  }[];
  requestFields: Awaited<ReturnType<typeof listRequestFields>>;
  canManage: boolean;
  canAssign: boolean;
}) {
  return (
    <div>
      {!application.requestable ? (
        <div className="mb-5 rounded-2xl border bg-card px-5 py-3 text-sm">
          <span className="font-medium">Kept in the register only.</span>{" "}
          <span className="text-muted-foreground">
            It is not offered in request forms and nobody new can be given access. Turn on &quot;Can be requested&quot; to manage access here.
          </span>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <Section
              title="Access roles"
              actions={canManage ? <AppRoleDialog applicationId={application.id} /> : null}
            >
                {application.roles.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No roles defined.</p>
                ) : (
                  <ul className="space-y-2">
                    {application.roles.map((role) => (
                      <li key={role.id} className={`flex items-center justify-between rounded-md border px-3 py-2 text-sm ${role.isActive ? "" : "opacity-70"}`}>
                        <div>
                          <p className="font-medium">{role.name}</p>
                          {role.description ? <p className="text-xs text-muted-foreground">{role.description}</p> : null}
                        </div>
                        {canManage ? (
                          <span className="flex items-center gap-1">
                            <AppRoleDialog applicationId={application.id} role={{ id: role.id, name: role.name, description: role.description }} />
                            <RoleToggle id={role.id} isActive={role.isActive} />
                            <RoleDeleteButton id={role.id} name={role.name} />
                          </span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
            </Section>

            <Section
              title="Credential fields"
              actions={canManage ? <CredentialFieldDialog applicationId={application.id} /> : null}
            >
                {application.credentialFields.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Username and temporary password only.</p>
                ) : (
                  <ul className="space-y-2">
                    {application.credentialFields.map((field) => (
                      <li key={field.id} className={`flex items-center justify-between rounded-md border px-3 py-2 text-sm ${field.isActive ? "" : "opacity-70"}`}>
                        <div>
                          <p className="font-medium">
                            {field.fieldName}{field.isRequired ? <span className="text-danger"> *</span> : null}
                          </p>
                          {field.helpText ? <p className="text-xs text-muted-foreground">{field.helpText}</p> : null}
                        </div>
                        {canManage ? (
                          <span className="flex items-center gap-1">
                            <CredentialFieldDialog
                              applicationId={application.id}
                              field={{ id: field.id, fieldName: field.fieldName, fieldType: field.fieldType as never, isRequired: field.isRequired, helpText: field.helpText }}
                            />
                            <CredentialFieldToggle id={field.id} isActive={field.isActive} />
                          </span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
            </Section>
          </div>

          <div className="mt-5">
            <RequestFieldsCard
              owner={{ applicationId: application.id }}
              canManage={canManage}
              description="No extra questions yet. Add the details a requester must provide when asking for this application."
              fields={requestFields.map((field) => ({
                id: field.id,
                label: field.label,
                fieldType: field.fieldType,
                placeholder: field.placeholder,
                helpText: field.helpText,
                isRequired: field.isRequired,
                options: Array.isArray(field.options) ? (field.options as string[]) : [],
                displayOrder: field.displayOrder,
                isActive: field.isActive,
              }))}
            />
          </div>
        </>
      )}

      <Section
        title={<>Assignments ({assignments.length})</>}
        className="mt-8"
      >
          {assignments.length === 0 ? (
            <EmptyState title="No assignments" description="Assignments for this application appear here." />
          ) : (
            <Table pinLast>
              <THead>
                <TR><TH>Employee</TH><TH>Role</TH><TH>Username</TH><TH>Status</TH>{canAssign ? <TH className="text-right">Actions</TH> : null}</TR>
              </THead>
              <TBody>
                {assignments.map((assignment) => (
                  <TR key={assignment.id}>
                    <TD className="font-medium">{fullName(assignment.person)}</TD>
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
      </Section>
    </div>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 border-b pb-2 last:border-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium">{value}</dd>
    </div>
  );
}
