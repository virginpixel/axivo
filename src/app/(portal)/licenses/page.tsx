import { coversCompany, isGlobal } from "@/shared/auth/scope";
import { isUsableAt, usableAt, sharedWithNames } from "@/shared/auth/sharing";
import Link from "next/link";
import { requirePermission } from "@/shared/auth/guard";
import { db } from "@/shared/db";
import { getLicenseAvailability, getLicenseCoverage } from "@/modules/licenses/service";
import { NameList } from "@/shared/ui/name-list";
import { PageHeader, StatCard, Pagination } from "@/shared/ui/page";
import { Table, THead, TBody, TR, TH, TD, EmptyState } from "@/shared/ui/table";
import { StatusBadge, Badge } from "@/shared/ui/badge";
import { UtilizationBar } from "@/shared/ui/utilization-bar";
import { formatDate, fullName, enumLabel } from "@/shared/utils";
import { VendorLink } from "@/shared/ui/vendor-link";
import { LiveSearch } from "@/shared/ui/live-search";
import { LicenseTabs } from "./license-tabs";
import { LicenseDialog, PurchaseDialog, LicenseAssignDialog, LicenseDeleteButton } from "./license-dialogs";

export const metadata = { title: "Licenses" };
export const dynamic = "force-dynamic";

/** License management with availability tracking (SDS Doc 10). */
export default async function LicensesPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string }> }) {
  const { user } = await requirePermission("licenses.view");
  const params = await searchParams;
  const q = params.q?.trim() ?? "";
  const page = Math.max(1, Number(params.page) || 1);
  const pageSize = 25;
  const isGlobalAdmin = isGlobal(user);
  const canManage = user.permissions.has("licenses.manage");
  const canAssign = user.permissions.has("licenses.assignments.manage");
  const companyScope = isGlobalAdmin ? {} : { companyId: { in: user.companyIds } };

  const licenseWhere = {
    deletedAt: null,
    // Its own, and those shared with a company the user covers.
    ...(isGlobalAdmin ? {} : usableAt(user.companyIds)),
    ...(q ? { name: { contains: q, mode: "insensitive" as const } } : {}),
  };
  const [licenses, licenseTotal, companies, applications, people, contracts, vendorItems, properties, sharedAccounts] = await Promise.all([
    db.license.findMany({
      where: licenseWhere,
      skip: (page - 1) * pageSize,
      take: pageSize,
      orderBy: [{ company: { name: "asc" } }, { name: "asc" }],
      include: {
        company: { select: { name: true } },
        usedAt: { include: { company: { select: { name: true } } } },
        application: { select: { name: true } },
        contract: { select: { contractNumber: true, name: true } },
        purchases: {
          where: { deletedAt: null },
          orderBy: { purchaseDate: "desc" },
          include: { vendor: { select: { id: true, name: true } } },
        },
      },
    }),
    db.license.count({ where: licenseWhere }),
    db.company.findMany({
      where: { deletedAt: null, isActive: true, ...(isGlobalAdmin ? {} : { id: { in: user.companyIds } }) },
      orderBy: { name: "asc" }, select: { id: true, name: true },
    }),
    db.application.findMany({
      where: { deletedAt: null, ...companyScope },
      orderBy: { name: "asc" }, select: { id: true, name: true, companyId: true },
    }),
    db.person.findMany({
      where: { deletedAt: null, isActive: true, ...companyScope },
      orderBy: { lastName: "asc" },
      select: { id: true, firstName: true, lastName: true, companyId: true, employeeId: true },
    }),
    db.contract.findMany({
      where: { deletedAt: null, ...companyScope },
      orderBy: { contractNumber: "asc" }, select: { id: true, contractNumber: true, name: true, companyId: true },
    }),
    // All of them for the name lookup; the picker takes the active subset.
    db.vendor.findMany({
      where: { deletedAt: null },
      orderBy: { name: "asc" }, select: { id: true, name: true, isActive: true },
    }),
    // Every company, so a license can be shared with some of them.
    db.company.findMany({ where: { deletedAt: null, isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    canAssign
      ? db.sharedAccount.findMany({
          where: { deletedAt: null, isActive: true, ...companyScope },
          orderBy: { name: "asc" },
          select: {
            id: true, name: true, email: true, companyId: true,
            licenseAssignments: { where: { deletedAt: null, status: { not: "REMOVED" } }, select: { licenseId: true } },
          },
        })
      : [],
  ]);
  const vendors = vendorItems.filter((item) => item.isActive).map(({ id, name }) => ({ id, name }));

  const availability = new Map<string, { purchased: number; assigned: number; available: number }>();
  for (const license of licenses) {
    availability.set(license.id, await getLicenseAvailability(license.id));
  }
  const totals = Array.from(availability.values()).reduce(
    (acc, entry) => ({
      purchased: acc.purchased + entry.purchased,
      assigned: acc.assigned + entry.assigned,
      available: acc.available + entry.available,
    }),
    { purchased: 0, assigned: 0, available: 0 },
  );
  const soon = new Date(Date.now() + 60 * 86_400_000);
  const expiringCount = licenses.filter((license) =>
    license.purchases.some((purchase) => purchase.expiryDate && purchase.expiryDate <= soon && purchase.expiryDate >= new Date()),
  ).length;

  // The people a seat can go to: those of the companies the license is for.
  const peopleFor = (license: (typeof licenses)[number]) =>
    people
      .filter((person) => isUsableAt(license, person.companyId))
      .map((person) => ({ id: person.id, name: fullName(person), hint: person.employeeId }));

  const accountsFor = (license: (typeof licenses)[number]) =>
    sharedAccounts
      .filter((account) => isUsableAt(license, account.companyId) && !account.licenseAssignments.some((seat) => seat.licenseId === license.id))
      .map((account) => ({ id: account.id, name: account.name, hint: account.email }));

  return (
    <div>
      <PageHeader
        title="Licenses"
        description="Software licenses, renewals and free seats."
        actions={
          canManage ? (
            <LicenseDialog companies={companies} properties={properties} applications={applications} contracts={contracts} />
          ) : undefined
        }
      />

      <LicenseTabs active="licenses" user={user} />

      <div className="mb-5 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Purchased seats" value={totals.purchased} />
        <StatCard label="Available" value={totals.available} tone={totals.available <= 0 ? "warning" : "success"} />
        <StatCard label="Assigned" value={totals.assigned} />
        <StatCard label="Expiring ≤ 60 days" value={expiringCount} tone={expiringCount > 0 ? "warning" : "default"} />
      </div>

      <div className="mb-4">
        <LiveSearch placeholder="Search license name" />
      </div>

      {licenses.length === 0 ? (
        <EmptyState noMatch={q ? { what: "licenses", clearHref: "/licenses" } : null} title="No licenses yet" description="Record license definitions and purchases to track seat availability." />
      ) : (
        <Table pinLast>
          <THead>
            <TR>
              <TH>License</TH>
              <TH>Vendor</TH>
              <TH className="text-right">Seats</TH>
              <TH className="text-right">Used</TH>
              <TH>Utilization</TH>
              <TH>Expires</TH>
              <TH>Status</TH>
              {canManage || canAssign ? <TH className="text-right">Actions</TH> : null}
            </TR>
          </THead>
          <TBody>
            {licenses.map((license) => {
              const stats = availability.get(license.id)!;
              const coverage = getLicenseCoverage(license.purchases);
              return (
                <TR key={license.id}>
                  <TD>
                    <Link href={`/licenses/${license.id}`} className="font-medium text-foreground hover:underline">
                      {license.name}
                    </Link>
                    <p className="text-xs text-muted-foreground">
                      {license.application ? `${license.application.name} · ` : ""}
                      {!license.isShared
                        ? license.company.name
                        : license.usedAt.length === 0
                          ? "All companies"
                          : <NameList title="Also used at" items={sharedWithNames([license.company.name, ...license.usedAt.map((row) => row.company.name)])} />}{" "}
                      · {enumLabel(license.licenseType)}
                      {license.contract
                        ? ` · contract ${license.contract.contractNumber ?? license.contract.name}`
                        : ""}
                    </p>
                  </TD>
                  <TD className="text-muted-foreground">
                    <VendorLink vendor={license.purchases[0]?.vendor} />
                  </TD>
                  <TD className="text-right tabular-nums">{stats.purchased}</TD>
                  <TD className="text-right tabular-nums">{stats.assigned}</TD>
                  <TD>
                    <UtilizationBar used={stats.assigned} total={stats.purchased} />
                  </TD>
                  <TD className="whitespace-nowrap">
                    {coverage.expiresAt ? (
                      formatDate(coverage.expiresAt)
                    ) : (
                      <span className="text-muted-foreground">No expiry</span>
                    )}
                  </TD>
                  <TD>
                    <LicenseStatusChip status={license.status} state={coverage.state} />
                  </TD>
                  {canManage || canAssign ? (
                    <TD>
                      <div className="flex items-center justify-end gap-1">
                        {canAssign ? (
                          <LicenseAssignDialog
                            licenseId={license.id}
                            people={peopleFor(license)}
                            accounts={accountsFor(license)}
                            available={stats.available}
                          />
                        ) : null}
                        {canManage && coversCompany(user, license.companyId) ? (
                          <>
                            <PurchaseDialog licenseId={license.id} licenseType={license.licenseType} vendors={vendors} />
                            <LicenseDialog
                              companies={companies}
                              properties={properties}
                              applications={applications}
                              contracts={contracts}
                              license={{
                                id: license.id,
                                companyId: license.companyId,
                                applicationId: license.applicationId,
                                name: license.name,
                                licenseType: license.licenseType,
                                isShared: license.isShared,
                                usedAtCompanyIds: license.usedAt.map((row) => row.companyId),
                                licenseKey: license.licenseKey,
                                alertEmails: (license.alertEmails as string[] | null) ?? [],
                                contractId: license.contractId,
                                notes: license.notes,
                              }}
                            />
                            <LicenseDeleteButton id={license.id} name={license.name} />
                          </>
                        ) : null}
                      </div>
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
        pageCount={Math.max(1, Math.ceil(licenseTotal / pageSize))}
        total={licenseTotal}
        buildHref={(next) => {
          const search = new URLSearchParams();
          if (q) search.set("q", q);
          search.set("page", String(next));
          return `/licenses?${search.toString()}`;
        }}
      />
    </div>
  );
}

/**
 * One status column, not two. While a license is Active its cover is the thing
 * worth reading, so the chip carries that; Draft, Suspended and Retired are
 * states an operator set deliberately and must not be hidden behind a date.
 */
function LicenseStatusChip({ status, state }: { status: string; state: "none" | "valid" | "expiring" | "expired" }) {
  if (status !== "ACTIVE") return <StatusBadge status={status} />;
  if (state === "expired") return <Badge variant="destructive">Expired</Badge>;
  if (state === "expiring") return <Badge variant="warning">Expiring soon</Badge>;
  return <Badge variant="success">Valid</Badge>;
}
