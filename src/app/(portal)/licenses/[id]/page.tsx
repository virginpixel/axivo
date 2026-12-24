import { recordTitle } from "@/shared/auth/record-title";
import { coversCompany, isGlobal } from "@/shared/auth/scope";
import { isUsableAt, sharedWithNames, usableAt } from "@/shared/auth/sharing";
import { notFound } from "next/navigation";
import { requirePermission } from "@/shared/auth/guard";
import { db } from "@/shared/db";
import { holderName } from "@/modules/licenses/shared-accounts";
import { getLicenseAvailability, getLicenseCoverage } from "@/modules/licenses/service";
import { NameList } from "@/shared/ui/name-list";
import { PageHeader, StatCard, Pagination } from "@/shared/ui/page";
import { Section } from "@/shared/ui/card";
import { Table, THead, TBody, TR, TH, TD } from "@/shared/ui/table";
import { StatusBadge, Badge } from "@/shared/ui/badge";
import { countOf, formatDate, fullName, enumLabel } from "@/shared/utils";
import { UtilizationBar } from "@/shared/ui/utilization-bar";
import { VendorLink } from "@/shared/ui/vendor-link";
import {
  LicenseAssignDialog,
  LicenseAssignmentActions,
  PurchaseDialog,
  DeletePurchaseButton,
} from "../license-dialogs";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return recordTitle("licenses.view", "License", async (user) => (await db.license.findFirst({ where: { id, deletedAt: null, ...(isGlobal(user) ? {} : usableAt(user.companyIds)) }, select: { name: true } }))?.name);
}

/** License detail: availability, full assignment history and purchases (SDS Doc 10). */
export default async function LicenseDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ hpage?: string }>;
}) {
  const { user } = await requirePermission("licenses.view");
  const { id } = await params;
  const { hpage } = await searchParams;
  // Removed assignments are history: they accumulate forever and are never the
  // reason someone opens this page, so they get their own paginated card.
  const historyPage = Math.max(1, Number(hpage) || 1);
  const historyPageSize = 10;
  const ACTIVE_ASSIGNMENT_STATUSES = ["PENDING", "ACTIVE", "SUSPENDED"] as const;

  const license = await db.license.findFirst({
    where: { id, deletedAt: null },
    include: {
      company: true,
      usedAt: { include: { company: { select: { name: true } } } },
      application: true,
      contract: true,
      purchases: {
        where: { deletedAt: null },
        orderBy: { purchaseDate: "desc" },
        include: { vendor: { select: { id: true, name: true } } },
      },
      assignments: {
        where: { deletedAt: null, status: { in: ["PENDING", "ACTIVE", "SUSPENDED"] } },
        include: { person: true, sharedAccount: true },
        orderBy: { assignedAt: "desc" },
      },
    },
  });
  if (!license) notFound();
  if (!isGlobal(user) && !user.companyIds.some((companyId) => isUsableAt(license, companyId))) notFound();
  // The owning company looks after the license, so it sees every seat. Others
  // see only their own people's and shared accounts'.
  const ownsIt = coversCompany(user, license.companyId);
  const holderCompany = (row: (typeof license.assignments)[number]) => (row.person ?? row.sharedAccount)?.companyId;
  const seats = ownsIt ? license.assignments : license.assignments.filter((row) => coversCompany(user, holderCompany(row)));

  const availability = await getLicenseAvailability(license.id);
  const coverage = getLicenseCoverage(license.purchases);
  const alertEmails = (license.alertEmails as string[] | null) ?? [];
  const historyWhere = {
    licenseId: license.id,
    deletedAt: null,
    status: { notIn: [...ACTIVE_ASSIGNMENT_STATUSES] },
    ...(ownsIt
      ? {}
      : { OR: [{ person: { companyId: { in: user.companyIds } } }, { sharedAccount: { companyId: { in: user.companyIds } } }] }),
  };
  const [history, historyTotal] = await Promise.all([
    db.licenseAssignment.findMany({
      where: historyWhere,
      include: { person: true, sharedAccount: true },
      orderBy: { removedAt: "desc" },
      skip: (historyPage - 1) * historyPageSize,
      take: historyPageSize,
    }),
    db.licenseAssignment.count({ where: historyWhere }),
  ]);
  const canManage = ownsIt && user.permissions.has("licenses.manage");
  const canAssign = user.permissions.has("licenses.assignments.manage");

  // Those the user looks after, at the companies the license is for.
  const holderWhere = {
    deletedAt: null,
    isActive: true,
    AND: [
      isGlobal(user) ? {} : { companyId: { in: user.companyIds } },
      !license.isShared
        ? { companyId: license.companyId }
        : license.usedAt.length > 0
          ? { companyId: { in: [license.companyId, ...license.usedAt.map((row) => row.companyId)] } }
          : {},
    ],
  };
  const [people, accounts] = canAssign
    ? await Promise.all([
        db.person.findMany({
          where: holderWhere,
          orderBy: { lastName: "asc" },
          select: { id: true, firstName: true, lastName: true, employeeId: true },
        }),
        db.sharedAccount.findMany({
          where: {
            ...holderWhere,
            licenseAssignments: { none: { licenseId: license.id, deletedAt: null, status: { in: [...ACTIVE_ASSIGNMENT_STATUSES] } } },
          },
          orderBy: { name: "asc" },
          select: { id: true, name: true, email: true },
        }),
      ])
    : [[], []];
  const vendorRecords = await db.vendor.findMany({
    where: { deletedAt: null },
    orderBy: { name: "asc" },
    select: { id: true, name: true, isActive: true },
  });
  // Only active vendors are offered; an inactive one already chosen keeps
  // showing, because the purchase references it rather than copying its name.
  const vendorOptions = canManage
    ? vendorRecords.filter((vendor) => vendor.isActive).map(({ id, name }) => ({ id, name }))
    : [];

  return (
    <div>
      <PageHeader
        title={license.name}
        breadcrumbs={[{ label: "Licenses", href: "/licenses" }, { label: license.name }]}
        description={
          <>
            {license.application ? `${license.application.name} · ` : ""}
            {!license.isShared ? (
              license.company.name
            ) : license.usedAt.length === 0 ? (
              "All companies"
            ) : (
              <NameList title="Also used at" items={sharedWithNames([license.company.name, ...license.usedAt.map((row) => row.company.name)])} />
            )}
            {` · ${enumLabel(license.licenseType)}`}
            {license.purchases[0]?.vendor ? ` · ${license.purchases[0].vendor.name}` : ""}
          </>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={license.status} />
            {coverage.expiresAt ? (
              <Badge
                variant={
                  coverage.state === "expired"
                    ? "destructive"
                    : coverage.state === "expiring"
                      ? "warning"
                      : "success"
                }
              >
                {coverage.state === "expired" ? "Expired" : "Covered until"} {formatDate(coverage.expiresAt)}
              </Badge>
            ) : null}
            {canManage ? <PurchaseDialog licenseId={license.id} licenseType={license.licenseType} vendors={vendorOptions} /> : null}
            {canAssign ? (
              <LicenseAssignDialog
                licenseId={license.id}
                people={people.map((person) => ({ id: person.id, name: fullName(person), hint: person.employeeId }))}
                accounts={accounts.map((account) => ({ id: account.id, name: account.name, hint: account.email }))}
                available={availability.available}
              />
            ) : null}
          </div>
        }
      />

      {availability.over > 0 ? (
        <div className="mb-4 rounded-md border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-danger">
          <strong>{countOf(availability.over, "seat")} over.</strong> {availability.assigned} assigned against{" "}
          {availability.purchased} currently paid for. This can happen without anybody doing
          anything - a term ends and the seats it covered stop counting. Release seats or record a
          purchase; nothing is revoked automatically.
        </div>
      ) : null}

      <div className="mb-5 grid grid-cols-3 gap-4">
        <StatCard label="Purchased seats" value={availability.purchased} />
        <StatCard
          label="Available"
          value={availability.over > 0 ? `0 · ${availability.over} over` : availability.available}
          tone={availability.over > 0 ? "warning" : availability.available === 0 ? "warning" : "success"}
        />
        <StatCard label="Assigned" value={availability.assigned} />
      </div>

      <p className="mb-5 text-xs text-muted-foreground">
        Expiry alerts go to{" "}
        <span className="text-foreground">
          {alertEmails.length > 0 ? <NameList title="Also alerted" items={alertEmails} /> : "the default recipients set in Settings"}
        </span>
        .
      </p>

      <div className="space-y-8">
        <Section title="Current assignments">
          <UtilizationBar used={availability.assigned} total={availability.purchased} className="mb-4 w-full" />
            <Table empty={seats.length === 0 ? "No one holds a seat on this license." : null}>
              <THead>
                <TR>
                  <TH>Held by</TH><TH>Assigned</TH><TH>Status</TH>
                  {canAssign ? <TH /> : null}
                </TR>
              </THead>
              <TBody>
                {seats.map((assignment) => (
                  <TR key={assignment.id}>
                    <TD className="font-medium"><Holder seat={assignment} /></TD>
                    <TD>{formatDate(assignment.assignedAt)}</TD>
                    <TD><StatusBadge status={assignment.status} /></TD>
                    {canAssign ? (
                      <TD className="text-right">
                        {coversCompany(user, holderCompany(assignment)) ? (
                          <LicenseAssignmentActions assignmentId={assignment.id} status={assignment.status} />
                        ) : null}
                      </TD>
                    ) : null}
                  </TR>
                ))}
              </TBody>
            </Table>
        </Section>

        <Section title="Assignment history">
            <>
              <Table empty={historyTotal === 0 ? "No seats have been released yet." : null}>
                <THead>
                  <TR><TH>Held by</TH><TH>Assigned</TH><TH>Removed</TH><TH>Status</TH></TR>
                </THead>
                <TBody>
                  {history.map((assignment) => (
                    <TR key={assignment.id}>
                      <TD className="font-medium"><Holder seat={assignment} /></TD>
                      <TD>{formatDate(assignment.assignedAt)}</TD>
                      <TD>{assignment.removedAt ? formatDate(assignment.removedAt) : "-"}</TD>
                      <TD><StatusBadge status={assignment.status} /></TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
              {historyTotal > 0 ? (
                <Pagination
                  page={historyPage}
                  pageCount={Math.max(1, Math.ceil(historyTotal / historyPageSize))}
                  total={historyTotal}
                  buildHref={(next) => `/licenses/${license.id}?hpage=${next}`}
                />
              ) : null}
            </>
        </Section>

        <Section title="Purchases & renewals">
            <Table empty={license.purchases.length === 0 ? "No purchases recorded." : null}>
              <THead>
                <TR>
                  <TH>Type</TH><TH>Qty</TH><TH>Purchased</TH><TH>Start</TH><TH>Expiry</TH>
                  <TH>Price</TH><TH>Supplier</TH>{canManage ? <TH /> : null}
                </TR>
              </THead>
              <TBody>
                {license.purchases.map((purchase) => (
                  <TR key={purchase.id}>
                    <TD>{enumLabel(purchase.purchaseType)}</TD>
                    <TD>{purchase.quantity}</TD>
                    <TD>{formatDate(purchase.purchaseDate)}</TD>
                    <TD>{purchase.startDate ? formatDate(purchase.startDate) : "None"}</TD>
                    <TD>{purchase.expiryDate ? formatDate(purchase.expiryDate) : "None"}</TD>
                    <TD>{purchase.price ? `${Number(purchase.price).toLocaleString()} ${purchase.currency ?? ""}` : "None"}</TD>
                    <TD>
                      <VendorLink vendor={purchase.vendor} />
                    </TD>
                    {canManage ? (
                      <TD className="text-right">
                        <span className="flex items-center justify-end">
                        <PurchaseDialog
                          licenseId={license.id}
                          licenseType={license.licenseType}
                          vendors={vendorOptions}
                          purchase={{
                            id: purchase.id,
                            purchaseType: purchase.purchaseType,
                            quantity: purchase.quantity,
                            purchaseDate: purchase.purchaseDate.toISOString().slice(0, 10),
                            startDate: purchase.startDate?.toISOString().slice(0, 10) ?? null,
                            expiryDate: purchase.expiryDate?.toISOString().slice(0, 10) ?? null,
                            price: purchase.price === null ? null : Number(purchase.price),
                            currency: purchase.currency,
                            purchaseReference: purchase.purchaseReference,
                            vendorId: purchase.vendorId,
                          }}
                        />
                        <DeletePurchaseButton
                          purchaseId={purchase.id}
                          summary={`${enumLabel(purchase.purchaseType)} of ${countOf(purchase.quantity, "seat")}${
                            purchase.expiryDate ? `, expiring ${formatDate(purchase.expiryDate)}` : ""
                          }`}
                        />
                        </span>
                      </TD>
                    ) : null}
                  </TR>
                ))}
              </TBody>
            </Table>
            {license.licenseKey ? (
              <p className="mt-3 rounded-md bg-muted px-3 py-2 font-mono text-xs">
                License key: {license.licenseKey}
              </p>
            ) : null}
        </Section>
      </div>
    </div>
  );
}

/** Who holds the seat, with a shared account's address so it is not read as a person. */
function Holder({ seat }: { seat: { person: { firstName: string; lastName: string } | null; sharedAccount: { name: string; email: string; heldSince: Date | null } | null } }) {
  return (
    <>
      {holderName(seat)}
      {seat.sharedAccount ? (
        <p className="text-xs font-normal text-muted-foreground">{seat.sharedAccount.heldSince ? "On hold" : "Shared account"} · {seat.sharedAccount.email}</p>
      ) : null}
    </>
  );
}
