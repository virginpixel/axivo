import { coversCompany, isGlobal } from "@/shared/auth/scope";
import Link from "next/link";
import { requirePermission } from "@/shared/auth/guard";
import { db } from "@/shared/db";
import { PageHeader, StatCard, Pagination } from "@/shared/ui/page";
import { Table, THead, TBody, TR, TH, TD, EmptyState } from "@/shared/ui/table";
import { StatusBadge } from "@/shared/ui/badge";
import { Input, Select } from "@/shared/ui/input";
import { LiveSearch } from "@/shared/ui/live-search";
import { fullName, personHint, enumLabel, personNameMatch } from "@/shared/utils";
import { AssetDialog, AssetRowActions } from "./asset-dialogs";
import { NameList } from "@/shared/ui/name-list";
import type { Prisma, AssetStatus } from "@prisma/client";

export const metadata = { title: "Assets" };
export const dynamic = "force-dynamic";

const ASSET_STATUSES: AssetStatus[] = ["AVAILABLE", "ASSIGNED", "IN_USE", "UNDER_REPAIR", "OUT_OF_ORDER", "RESERVED", "DISCARDED"];

/** Asset management (SDS Doc 11). Categories and catalogs are managed in Settings. */
export default async function AssetsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; status?: string; category?: string; page?: string }>;
}) {
  const { user } = await requirePermission("assets.view");
  const params = await searchParams;
  const q = params.q?.trim() ?? "";
  const page = Math.max(1, Number(params.page) || 1);
  const pageSize = 25;
  const isGlobalAdmin = isGlobal(user);
  // The company column, for anyone who sees more than one property.
  const manyCompanies = isGlobalAdmin || user.companyIds.length > 1;
  const canManage = user.permissions.has("assets.manage");
  const canAssign = user.permissions.has("assets.assignments.manage");
  const canMaintain = user.permissions.has("assets.maintenance.manage");
  const canDispose = user.permissions.has("assets.disposal.manage");
  const companyScope = isGlobalAdmin ? {} : { companyId: { in: user.companyIds } };

  const where: Prisma.AssetWhereInput = {
    deletedAt: null,
    ...companyScope,
    ...(params.status && ASSET_STATUSES.includes(params.status as AssetStatus)
      ? { status: params.status as AssetStatus }
      : {}),
    ...(params.category ? { categoryId: params.category } : {}),
    ...(q
      ? {
          OR: [
            { name: { contains: q, mode: "insensitive" } },
            { assetTag: { contains: q, mode: "insensitive" } },
            { serialNumber: { contains: q, mode: "insensitive" } },
            { manufacturer: { contains: q, mode: "insensitive" } },
            { model: { contains: q, mode: "insensitive" } },
            { location: { name: { contains: q, mode: "insensitive" } } },
            {
              assignments: {
                some: {
                  status: { in: ["ASSIGNED", "PENDING"] },
                  deletedAt: null,
                  person: { OR: personNameMatch(q) as Prisma.PersonWhereInput[] },
                },
              },
            },
          ],
        }
      : {}),
  };

  const [assets, total, categories, companies, locations, people, departments, statusCounts, catalogItems] =
    await Promise.all([
      db.asset.findMany({
        where,
        orderBy: { name: "asc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          company: { select: { name: true } },
          category: true,
          location: { select: { name: true, companyId: true, company: { select: { name: true } } } },
          // A shared asset can have several current holders, so take them all.
          assignments: {
            where: { status: { in: ["ASSIGNED", "PENDING"] }, deletedAt: null },
            include: { person: true, department: { select: { id: true, name: true, companyId: true, company: { select: { name: true } } } } },
            orderBy: { assignedAt: "asc" },
          },
          maintenance: {
            where: { status: "IN_PROGRESS", deletedAt: null },
            orderBy: { startDate: "desc" },
            take: 1,
            select: { id: true },
          },
        },
      }),
      db.asset.count({ where }),
      db.assetCategory.findMany({
        where: { deletedAt: null },
        orderBy: { name: "asc" },
        select: { id: true, name: true },
      }),
      db.company.findMany({
        where: { deletedAt: null, isActive: true, ...(isGlobalAdmin ? {} : { id: { in: user.companyIds } }) },
        orderBy: { name: "asc" }, select: { id: true, name: true, currency: true },
      }),
      db.location.findMany({
        where: { deletedAt: null, isActive: true, ...companyScope },
        orderBy: [{ parent: { name: "asc" } }, { name: "asc" }],
        select: { id: true, name: true, companyId: true, company: { select: { name: true } }, parent: { select: { name: true } } },
      }),
      db.person.findMany({
        where: { deletedAt: null, isActive: true, ...companyScope },
        orderBy: { lastName: "asc" },
        select: {
          id: true, firstName: true, lastName: true, companyId: true, employeeId: true,
          isThirdParty: true, externalCompanyName: true, company: { select: { name: true } },
        },
      }),
      db.department.findMany({
        where: { deletedAt: null, isActive: true, ...companyScope },
        orderBy: [{ company: { name: "asc" } }, { name: "asc" }],
        select: { id: true, name: true, companyId: true, company: { select: { name: true } } },
      }),
      db.asset.groupBy({ by: ["status"], where: { deletedAt: null, ...companyScope }, _count: true }),
      db.assetModel.findMany({
        where: { deletedAt: null, isActive: true },
        orderBy: { name: "asc" },
        include: {
          manufacturer: { select: { name: true } },
          fieldSet: { include: { fields: { orderBy: { sortOrder: "asc" }, include: { customField: true } } } },
        },
      }),
    ]);

  const [manufacturerList, vendorList, currencyList] = await Promise.all([
    db.manufacturer.findMany({ where: { deletedAt: null, isActive: true }, orderBy: { name: "asc" }, select: { name: true } }),
    db.vendor.findMany({ where: { deletedAt: null, isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    db.currency.findMany({
      where: { deletedAt: null, isActive: true },
      orderBy: { code: "asc" },
      select: { code: true, name: true },
    }),
  ]);

  // Compose "Parent → Child" labels so sub-locations read clearly in pickers
  // and in the list.
  const locationOptions = locations.map((location) => ({
    id: location.id,
    companyId: location.companyId,
    companyName: location.company.name,
    name: location.parent ? `${location.parent.name} → ${location.name}` : location.name,
  }));
  const locationLabels = new Map(locationOptions.map((location) => [location.id, location.name]));
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const counts = Object.fromEntries(statusCounts.map((entry) => [entry.status, entry._count]));
  // An asset may be given to somebody of another company, so everyone the user
  // covers is offered, with their company named.
  const peopleOptions = people.map((person) => ({
    id: person.id,
    name: fullName(person),
    hint: `${personHint(person)} · ${person.company.name}`,
  }));
  // A department of any company may hold an asset, just as an employee of
  // another company may. Department names repeat across companies ("IT" exists
  // in each), so every option names its owning company.
  const departmentOptions = departments.map((department) => ({
    id: department.id,
    name: department.name,
    companyId: department.companyId,
    companyName: department.company.name,
  }));
  const catalogs = {
    manufacturers: manufacturerList.map((m) => ({ name: m.name })),
    models: catalogItems.map((m) => ({
      name: m.name,
      manufacturer: m.manufacturer?.name ?? null,
      fields: (m.fieldSet?.fields ?? []).map((f) => ({
        customFieldId: f.customFieldId,
        name: f.customField.name,
        format: f.customField.format,
        required: f.required,
        helpText: f.customField.helpText,
      })),
    })),
    vendors: vendorList.map(({ id, name }) => ({ id, name })),
    currencies: currencyList.map((c) => ({ code: c.code, name: c.name })),
  };
  const categoryOptions = categories.map((category) => ({
    id: category.id,
    name: category.name,
  }));
  // Assets store their model as a free string; map it back to a catalog model id
  // so the model can link to its page when it matches a known model.
  const modelIdByName = new Map(catalogItems.map((model) => [model.name.toLowerCase(), model.id]));

  return (
    <div>
      <PageHeader
        title="Assets"
        description="Company assets. Categories, models and suppliers are set in Settings."
        actions={
          canManage ? (
            <AssetDialog
              companies={companies}
              categories={categoryOptions}
              locations={locationOptions}
              catalogs={catalogs}
              people={peopleOptions}
              departments={departmentOptions}
            />
          ) : undefined
        }
      />

      <div className="mb-5 grid grid-cols-2 gap-4 lg:grid-cols-5">
        <StatCard label="Available" value={counts.AVAILABLE ?? 0} tone="success" />
        <StatCard label="Assigned" value={counts.ASSIGNED ?? 0} tone="info" />
        <StatCard label="In use" value={counts.IN_USE ?? 0} hint="Installed, e.g. switches" />
        <StatCard label="Under repair / out of order" value={(counts.UNDER_REPAIR ?? 0) + (counts.OUT_OF_ORDER ?? 0)} tone="warning" />
        <StatCard label="Discarded" value={counts.DISCARDED ?? 0} />
      </div>

      <div className="mb-4 flex flex-wrap items-end gap-2">
        <LiveSearch placeholder="Search name, tag, serial, model, location, holder" className="w-full sm:w-80" />
        <form method="get" className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="q" value={q} />
          <Select name="status" defaultValue={params.status ?? ""} className="w-full sm:w-44" aria-label="Filter by status">
            <option value="">All statuses</option>
            {ASSET_STATUSES.map((status) => (
              <option key={status} value={status}>{enumLabel(status)}</option>
            ))}
          </Select>
          <Select name="category" defaultValue={params.category ?? ""} className="w-full sm:w-44" aria-label="Filter by category">
            <option value="">All categories</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>{category.name}</option>
            ))}
          </Select>
          <button type="submit" className="h-9 rounded-full border border-input bg-card px-4 text-sm font-medium transition-colors hover:border-primary/40 hover:bg-accent hover:text-accent-foreground">Filter</button>
        </form>
      </div>

      {assets.length === 0 ? (
        <EmptyState noMatch={q || params.status || params.category ? { what: "assets", clearHref: "/assets" } : null} title="No assets yet" description="Register company assets to track assignment, maintenance and disposal." />
      ) : (
        <>
          <Table pinLast>
            <THead>
              <TR>
                <TH>Asset</TH>{manyCompanies ? <TH>Company</TH> : null}<TH>Category</TH><TH>Model / serial</TH><TH>Assigned to</TH><TH>Location</TH><TH>Status</TH>
                <TH className="text-right">Actions</TH>
              </TR>
            </THead>
            <TBody>
              {assets.map((asset) => {
                // Return-from-the-list only makes sense with a single holder; a
                // shared asset with several is returned from each person's profile.
                const soleAssignment = asset.assignments.length === 1 ? asset.assignments[0] : undefined;
                return (
                  <TR key={asset.id}>
                    <TD>
                      <Link href={`/assets/${asset.id}`} className="font-medium text-foreground hover:underline">
                        {asset.name || asset.assetTag || "Unnamed asset"}
                      </Link>
                      {asset.isShared ? (
                        <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">Shared</span>
                      ) : null}
                      {asset.assetTag ? (
                        <p className="font-register text-xs text-muted-foreground">{asset.assetTag}</p>
                      ) : null}
                    </TD>
                    {manyCompanies ? (
                      <TD>
                        <Link href={`/organization?company=${asset.companyId}`} className="hover:underline">
                          {asset.company.name}
                        </Link>
                      </TD>
                    ) : null}
                    <TD>
                      <Link href={`/settings/categories/${asset.categoryId}`} className="hover:underline">
                        {asset.category.name}
                      </Link>
                    </TD>
                    <TD>
                      {(() => {
                        const modelId = asset.model ? modelIdByName.get(asset.model.toLowerCase()) : undefined;
                        if (!asset.manufacturer && !asset.model) return asset.serialNumber ? null : "None";
                        return (
                          <>
                            {asset.manufacturer ? `${asset.manufacturer} ` : ""}
                            {asset.model
                              ? modelId
                                ? <Link href={`/settings/models/${modelId}`} className="hover:underline">{asset.model}</Link>
                                : asset.model
                              : null}
                          </>
                        );
                      })()}
                      {asset.serialNumber ? (
                        <p className="font-register text-xs text-muted-foreground">{asset.serialNumber}</p>
                      ) : null}
                    </TD>
                    <TD>
                      <NameList
                        title="Also assigned to"
                        items={asset.assignments.map((assignment) =>
                          assignment.department
                            ? {
                                id: assignment.department.id,
                                // A department of another company may hold it, so
                                // its own company is named when it is not this
                                // asset's - "IT" exists in every property.
                                name:
                                  assignment.department.companyId === asset.companyId
                                    ? assignment.department.name
                                    : `${assignment.department.name} (${assignment.department.company.name})`,
                                tag: "Dept",
                              }
                            : { id: assignment.person!.id, name: fullName(assignment.person!), href: coversCompany(user, assignment.person!.companyId) ? `/people/${assignment.person!.id}` : undefined },
                        )}
                      />
                    </TD>
                    <TD className="text-xs">
                      {asset.locationId ? (locationLabels.get(asset.locationId) ?? asset.location?.name ?? "None") : "None"}
                      {asset.location && asset.location.companyId !== asset.companyId ? (
                        <p className="text-muted-foreground">{asset.location.company.name}</p>
                      ) : null}
                    </TD>
                    <TD><StatusBadge status={asset.status} /></TD>
                    <TD className="text-right">
                      <AssetRowActions
                        asset={{
                          id: asset.id,
                          companyId: asset.companyId,
                          categoryId: asset.categoryId,
                          name: asset.name,
                          assetTag: asset.assetTag,
                          serialNumber: asset.serialNumber,
                          manufacturer: asset.manufacturer,
                          model: asset.model,
                          locationId: asset.locationId,
                          locationName: asset.location ? `${asset.location.name} (${asset.location.company.name})` : null,
                          vendorId: asset.vendorId,
                          purchaseDate: asset.purchaseDate?.toISOString().slice(0, 10) ?? null,
                          purchasePrice: asset.purchasePrice === null ? null : Number(asset.purchasePrice),
                          currency: asset.currency,
                          warrantyExpiry: asset.warrantyExpiry?.toISOString().slice(0, 10) ?? null,
                          notes: asset.notes,
                          status: asset.status,
                          isShared: asset.isShared,
                          customFields: (asset.customFields as Record<string, string> | null) ?? null,
                        }}
                        activeAssignmentId={soleAssignment?.id ?? null}
                        activeAssignmentAcknowledged={!!soleAssignment?.acknowledgedAt}
                        currentHolderIds={asset.assignments
                          .map((assignment) => assignment.personId)
                          .filter((id): id is string => !!id)}
                        heldByDepartment={(() => {
                          const holder = asset.assignments.find((assignment) => assignment.department)?.department;
                          if (!holder) return null;
                          return holder.companyId === asset.companyId
                            ? holder.name
                            : `${holder.name} (${holder.company.name})`;
                        })()}
                        activeMaintenanceId={asset.maintenance[0]?.id ?? null}
                        companies={companies}
                        categories={categoryOptions}
                        locations={locationOptions}
                        catalogs={catalogs}
                        people={peopleOptions}
                        departments={departmentOptions}
                        permissions={{ canManage, canAssign, canMaintain, canDispose }}
                      />
                    </TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
          <Pagination
            page={page}
            pageCount={pageCount}
            total={total}
            buildHref={(p) => {
              const search = new URLSearchParams();
              if (q) search.set("q", q);
              if (params.status) search.set("status", params.status);
              if (params.category) search.set("category", params.category);
              search.set("page", String(p));
              return `/assets?${search.toString()}`;
            }}
          />
        </>
      )}
    </div>
  );
}
