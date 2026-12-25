import { chosenCompany, isGlobal } from "@/shared/auth/scope";
import Link from "next/link";
import { requirePermission } from "@/shared/auth/guard";
import { db } from "@/shared/db";
import { getSetting, SETTING_KEYS } from "@/shared/settings/settings";
import { LiveSearch } from "@/shared/ui/live-search";
import { PageHeader, StatCard, Pagination } from "@/shared/ui/page";
import { Table, THead, TBody, TR, TH, TD, EmptyState } from "@/shared/ui/table";
import { StatusBadge } from "@/shared/ui/badge";
import { Input, Select } from "@/shared/ui/input";
import { formatDate, fullName, enumLabel } from "@/shared/utils";
import { ContractDialog, ContractRowActions } from "./contract-dialogs";
import type { Prisma, ContractStatus } from "@prisma/client";
import { VendorLink } from "@/shared/ui/vendor-link";

export const metadata = { title: "Contracts" };
export const dynamic = "force-dynamic";

const CONTRACT_STATUSES: ContractStatus[] = ["DRAFT", "ACTIVE", "EXPIRING", "EXPIRED", "RENEWED", "TERMINATED"];

/** Contracts repository (SDS Doc 23). */
export default async function ContractsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; status?: string; category?: string; company?: string; page?: string }>;
}) {
  const { user } = await requirePermission("contracts.view");
  const params = await searchParams;
  const q = params.q?.trim() ?? "";
  const page = Math.max(1, Number(params.page) || 1);
  const pageSize = 25;
  const isGlobalAdmin = isGlobal(user);
  const canManage = user.permissions.has("contracts.manage");
  const companyScope = isGlobalAdmin ? {} : { companyId: { in: user.companyIds } };

  const where: Prisma.ContractWhereInput = {
    deletedAt: null,
    ...companyScope,
    ...(chosenCompany(user, params.company) ? { companyId: params.company } : {}),
    ...(params.status && CONTRACT_STATUSES.includes(params.status as ContractStatus)
      ? { status: params.status as ContractStatus }
      : {}),
    ...(params.category ? { category: params.category } : {}),
    ...(q
      ? {
          OR: [
            { contractNumber: { contains: q, mode: "insensitive" } },
            { name: { contains: q, mode: "insensitive" } },
            { vendor: { name: { contains: q, mode: "insensitive" } } },
          ],
        }
      : {}),
  };

  const soon = new Date(Date.now() + 60 * 86_400_000);
  const [contracts, contractTotal, companies, activeCount, expiringCount, totalCost, catalogItems] = await Promise.all([
    db.contract.findMany({
      where,
      skip: (page - 1) * pageSize,
      take: pageSize,
      orderBy: [{ endDate: "asc" }, { contractNumber: "asc" }],
      include: {
        company: { select: { name: true } },
        vendor: { select: { id: true, name: true } },
        renewals: { orderBy: { renewalDate: "desc" }, take: 1 },
      },
    }),
    db.contract.count({ where }),
    db.company.findMany({
      where: { deletedAt: null, isActive: true, ...(isGlobalAdmin ? {} : { id: { in: user.companyIds } }) },
      orderBy: { name: "asc" }, select: { id: true, name: true },
    }),
    db.contract.count({ where: { deletedAt: null, ...companyScope, status: { in: ["ACTIVE", "EXPIRING", "RENEWED"] } } }),
    db.contract.count({
      where: {
        deletedAt: null, ...companyScope,
        status: { in: ["ACTIVE", "EXPIRING"] },
        OR: [{ endDate: { lte: soon, gte: new Date() } }, { renewalDate: { lte: soon, gte: new Date() } }],
      },
    }),
    db.contract.findMany({
      where: { deletedAt: null, ...companyScope, status: { in: ["ACTIVE", "EXPIRING", "RENEWED"] } },
      select: { cost: true, currency: true },
    }),
    db.catalogItem.findMany({
      where: { deletedAt: null, isActive: true, kind: "CONTRACT_CATEGORY" },
      orderBy: { name: "asc" },
      select: { id: true, kind: true, name: true },
    }),
  ]);

  const [vendorItems, currencyItems, general] = await Promise.all([
    // Every vendor that still exists, not just the active ones: a retired
    // vendor keeps its page, and the contracts naming it should still reach it.
    // The picker below offers only the active ones.
    db.vendor.findMany({
      where: { deletedAt: null },
      orderBy: { name: "asc" },
      select: { id: true, name: true, isActive: true, contactName: true, contactEmail: true, contactPhone: true },
    }),
    db.currency.findMany({ where: { deletedAt: null, isActive: true }, orderBy: { code: "asc" }, select: { code: true, name: true, rateToBase: true } }),
    getSetting<{ defaultCurrency?: string }>(SETTING_KEYS.GENERAL),
  ]);
  const baseCurrency = general.defaultCurrency ?? "USD";
  const rateFor = (code: string | null) => {
    if (!code) return 1;
    const match = currencyItems.find((c) => c.code === code);
    return match ? Number(match.rateToBase) : 1;
  };
  // Convert each active contract's cost to the base currency for a combined total.
  const totalCostBase = totalCost.reduce((sum, row) => sum + (row.cost ? Number(row.cost) * rateFor(row.currency) : 0), 0);
  const activeVendors = vendorItems.filter((vendor) => vendor.isActive);
  const catalogs = {
    vendors: activeVendors,
    categories: catalogItems.filter((item) => item.kind === "CONTRACT_CATEGORY"),
    currencies: currencyItems.map((c) => ({ code: c.code, name: c.name })),
  };


  return (
    <div>
      <PageHeader
        title="Contracts"
        description="Vendor contracts, subscriptions and warranties, with renewal reminders."
        actions={
          canManage ? (
            <ContractDialog companies={companies} catalogs={catalogs} />
          ) : undefined
        }
      />

      <div className="mb-5 grid grid-cols-2 gap-4 lg:grid-cols-3">
        <StatCard label="Active contracts" value={activeCount} tone="success" />
        <StatCard label="Expiring ≤ 60 days" value={expiringCount} tone={expiringCount > 0 ? "warning" : "default"} />
        <StatCard label={`Active value (${baseCurrency})`} value={totalCostBase ? Math.round(totalCostBase).toLocaleString() : "0"} />
      </div>

      <div className="mb-4 flex flex-wrap items-end gap-2">
        <LiveSearch placeholder="Search number, name, vendor" className="w-full sm:w-64" />
        <form method="get" className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="q" value={q} />
          {companies.length > 1 ? (
            <Select name="company" defaultValue={params.company ?? ""} className="w-full sm:w-40" aria-label="Filter by company">
              <option value="">All companies</option>
              {companies.map((company) => (
                <option key={company.id} value={company.id}>{company.name}</option>
              ))}
            </Select>
          ) : null}
          <Select name="status" defaultValue={params.status ?? ""} className="w-full sm:w-40" aria-label="Filter by status">
            <option value="">All statuses</option>
            {CONTRACT_STATUSES.map((status) => (
              <option key={status} value={status}>{enumLabel(status)}</option>
            ))}
          </Select>
          <Select name="category" defaultValue={params.category ?? ""} className="w-full sm:w-44" aria-label="Filter by category">
            <option value="">All categories</option>
            {catalogs.categories.map((category) => (
              <option key={category.id} value={category.name}>{category.name}</option>
            ))}
          </Select>
          <button type="submit" className="h-9 rounded-full border border-input bg-card px-4 text-sm font-medium transition-colors hover:border-primary/40 hover:bg-accent hover:text-accent-foreground">Filter</button>
        </form>
      </div>

      {contracts.length === 0 ? (
        <EmptyState noMatch={q || params.status || params.category || params.company ? { what: "contracts", clearHref: "/contracts" } : null} title="No contracts yet" description="Record vendor contracts to track costs, expiry and renewals." />
      ) : (
        <Table pinLast>
          <THead>
            <TR>
              <TH>Contract</TH><TH>Vendor / category</TH><TH>Company</TH><TH>Period / renewal</TH><TH>Cost</TH><TH>Contact</TH><TH>Status</TH>
              {canManage ? <TH className="text-right">Actions</TH> : null}
            </TR>
          </THead>
          <TBody>
            {contracts.map((contract) => (
              <TR key={contract.id}>
                <TD>
                  <Link href={`/contracts/${contract.id}`} className="font-medium text-foreground hover:underline">
                    {contract.name}
                  </Link>
                  {contract.contractNumber ? (
                    <p className="max-w-48 truncate text-xs text-muted-foreground">{contract.contractNumber}</p>
                  ) : null}
                </TD>
                <TD>
                  <VendorLink vendor={contract.vendor} />
                  <p className="text-xs text-muted-foreground">{contract.category}</p>
                </TD>
                <TD>{contract.company.name}</TD>
                <TD className="whitespace-nowrap text-xs">
                  <span className="one-line whitespace-nowrap">{contract.startDate ? formatDate(contract.startDate) : "None"} →</span>{" "}
                  <span className="one-line whitespace-nowrap">{contract.endDate ? formatDate(contract.endDate) : "None"}</span>
                  <p className="text-muted-foreground">
                    {contract.renewalDate ? `Renews ${formatDate(contract.renewalDate)} · ` : ""}
                    {enumLabel(contract.renewalType)} renewal
                  </p>
                </TD>
                <TD>{contract.cost ? `${Number(contract.cost).toLocaleString()} ${contract.currency ?? ""}` : "None"}</TD>
                <TD>
                  {contract.contactName ?? "None"}
                  {contract.contactEmail ? (
                    <p className="text-xs text-muted-foreground">{contract.contactEmail}</p>
                  ) : null}
                </TD>
                <TD><StatusBadge status={contract.status} /></TD>
                {canManage ? (
                  <TD className="text-right">
                    <ContractRowActions
                      contract={{
                        id: contract.id,
                        companyId: contract.companyId,
                        contractNumber: contract.contractNumber,
                        name: contract.name,
                        vendorId: contract.vendorId,
                        category: contract.category,
                        status: contract.status,
                        startDate: contract.startDate?.toISOString().slice(0, 10) ?? null,
                        endDate: contract.endDate?.toISOString().slice(0, 10) ?? null,
                        renewalDate: contract.renewalDate?.toISOString().slice(0, 10) ?? null,
                        renewalType: contract.renewalType,
                        cost: contract.cost ? Number(contract.cost) : null,
                        currency: contract.currency,
                        contactName: contract.contactName,
                        contactEmail: contract.contactEmail,
                        contactPhone: contract.contactPhone,
                        alertEmails: (contract.alertEmails as string[] | null) ?? [],
                        notes: contract.notes,
                      }}
                      companies={companies}
                      catalogs={catalogs}
                    />
                  </TD>
                ) : null}
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      <Pagination
        page={page}
        pageCount={Math.max(1, Math.ceil(contractTotal / pageSize))}
        total={contractTotal}
        buildHref={(next) => {
          const search = new URLSearchParams();
          if (q) search.set("q", q);
          if (params.status) search.set("status", params.status);
          if (params.category) search.set("category", params.category);
          if (params.company) search.set("company", params.company);
          search.set("page", String(next));
          return `/contracts?${search.toString()}`;
        }}
      />
    </div>
  );
}
