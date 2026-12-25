import { recordTitle } from "@/shared/auth/record-title";
import { companyWhere, coversCompany, isGlobal } from "@/shared/auth/scope";
import { notFound } from "next/navigation";
import Link from "next/link";
import { requirePermission } from "@/shared/auth/guard";
import { db } from "@/shared/db";
import { PageHeader } from "@/shared/ui/page";
import { Card, CardContent, CardHeader, CardTitle, Section } from "@/shared/ui/card";
import { TR, TH, TD } from "@/shared/ui/table";
import { PaginatedTable } from "@/shared/ui/paginated-table";
import { StatusBadge } from "@/shared/ui/badge";
import { formatDate, formatDateTime, fullName, personHint } from "@/shared/utils";
import { DISPOSAL_CATEGORY } from "@/modules/documents/categories";
import { AssetDialog, AssetRowActions } from "../asset-dialogs";
import { AssetStatusControl } from "./asset-status-control";
import { AssetTransferDialog } from "./asset-transfer-dialog";
import { AssetImageControl } from "./asset-image-control";
import { DocumentDelete } from "../../documents/document-delete";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return recordTitle("assets.view", "Asset", async (user) => (await db.asset.findFirst({ where: { id, deletedAt: null, ...companyWhere(user) }, select: { name: true } }))?.name);
}

/** Asset detail: overview, status control, assignment/maintenance history (SDS Doc 11). */
export default async function AssetDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { user } = await requirePermission("assets.view");
  const { id } = await params;

  const asset = await db.asset.findFirst({
    where: { id, deletedAt: null },
    include: {
      company: true,
      category: true,
      vendor: { select: { id: true, name: true } },
      infraDevice: { select: { id: true, name: true, ipAddress: true, kind: true, deletedAt: true } },
      location: { include: { company: { select: { name: true } } } },
      assignments: {
        where: { deletedAt: null },
        include: { person: true, department: { select: { id: true, name: true, companyId: true, company: { select: { name: true } } } } },
        orderBy: { assignedAt: "desc" },
      },
      maintenance: { where: { deletedAt: null }, orderBy: { startDate: "desc" } },
      // The discard form itself is listed once in the Documents card below.
      disposal: true,
    },
  });
  if (!asset) notFound();
  if (!user.companyIds.includes(asset.companyId) && !isGlobal(user)) notFound();

  const canManage = user.permissions.has("assets.manage");
  const canAssign = user.permissions.has("assets.assignments.manage");
  const canMaintain = user.permissions.has("assets.maintenance.manage");
  const canDispose = user.permissions.has("assets.disposal.manage");

  // Transfers reach across companies, so locations, people and documents are
  // loaded for every company the user may see, not just the asset's own.
  const isGlobalAdmin = isGlobal(user);
  const companyScope = isGlobalAdmin ? {} : { companyId: { in: user.companyIds } };

  const [companies, categories, locations, people, departments, manufacturers, models, vendors, currencies, documents, assetDocuments, otherAssets] =
    await Promise.all([
    db.company.findMany({
      where: { deletedAt: null, isActive: true, ...(isGlobalAdmin ? {} : { id: { in: user.companyIds } }) },
      orderBy: { name: "asc" }, select: { id: true, name: true, currency: true },
    }),
    db.assetCategory.findMany({
      where: { deletedAt: null },
      orderBy: { name: "asc" }, select: { id: true, name: true },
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
        isThirdParty: true, externalCompanyName: true,
        company: { select: { name: true } },
      },
    }),
    db.department.findMany({
      where: { deletedAt: null, isActive: true, ...companyScope },
      orderBy: [{ company: { name: "asc" } }, { name: "asc" }],
      select: { id: true, name: true, companyId: true, company: { select: { name: true } } },
    }),
    db.manufacturer.findMany({ where: { deletedAt: null, isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    db.assetModel.findMany({
      where: { deletedAt: null, isActive: true },
      orderBy: { name: "asc" },
      include: {
        manufacturer: { select: { name: true } },
        fieldSet: { include: { fields: { orderBy: { sortOrder: "asc" }, include: { customField: true } } } },
      },
    }),
    db.vendor.findMany({ where: { deletedAt: null, isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    db.currency.findMany({
      where: { deletedAt: null, isActive: true },
      orderBy: { code: "asc" },
      select: { code: true, name: true },
    }),
    // Only discard forms are offered in the discard dialog, so the picker stays
    // short instead of listing every document in the repository.
    db.document.findMany({
      where: { ...companyScope, category: { name: DISPOSAL_CATEGORY } },
      orderBy: { createdAt: "desc" },
      take: 200,
      select: { id: true, name: true, company: { select: { name: true } } },
    }),
    // Everything filed against this asset, including the discard form, which is
    // stored once and linked to every asset the same form covers.
    db.documentLink.findMany({
      // A document deleted from Documents disappears from the asset page too.
      where: { entityType: "asset", entityId: id, removedAt: null, document: { deletedAt: null } },
      orderBy: { createdAt: "desc" },
      include: {
        document: {
          select: {
            id: true, name: true, kind: true, createdAt: true,
            // Drives the delete dialog's signed-evidence warning.
            handovers: { select: { status: true } },
            clearances: { select: { status: true } },
            disposals: { select: { id: true } },
            checkouts: { select: { id: true } },
          },
        },
      },
    }),
    // Candidates for a batch discard: one signed form often covers many assets.
    db.asset.findMany({
      where: { deletedAt: null, id: { not: id }, status: { notIn: ["DISCARDED", "ASSIGNED"] }, ...companyScope },
      orderBy: { name: "asc" },
      take: 300,
      select: { id: true, name: true, assetTag: true, company: { select: { name: true } } },
    }),
  ]);

  // Compose "Parent → Child" labels so sub-locations read clearly in pickers.
  const locationOptions = locations.map((location) => ({
    id: location.id,
    companyId: location.companyId,
    companyName: location.company.name,
    name: location.parent ? `${location.parent.name} → ${location.name}` : location.name,
  }));
  const catalogs = {
    manufacturers: manufacturers.map((m) => ({ name: m.name })),
    models: models.map((m) => ({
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
    vendors: vendors.map(({ id, name }) => ({ id, name })),
    currencies: currencies.map((c) => ({ code: c.code, name: c.name })),
  };
  // Custom field values to display, resolved against the asset's model fieldset.
  const assetModel = models.find((m) => m.name === asset.model);
  const assetManufacturer = manufacturers.find((m) => m.name === asset.manufacturer);
  // Catalog entries open their own page for people who can see Settings.
  const canOpenCatalog = user.permissions.has("settings.view");
  const catalogLink = (href: string, label: string) =>
    canOpenCatalog ? (
      <Link href={href} className="text-link underline decoration-link/40 underline-offset-4 hover:decoration-link">{label}</Link>
    ) : (
      label
    );
  const assetCustomFields = (asset.customFields as Record<string, string> | null) ?? {};
  const customFieldRows = (assetModel?.fieldSet?.fields ?? []).map((f) => ({
    label: f.customField.name,
    value: assetCustomFields[f.customFieldId] ?? "None",
  }));
  const activeAssignment = asset.assignments.find((assignment) =>
    ["ASSIGNED", "PENDING"].includes(assignment.status),
  );
  const activeMaintenance = asset.maintenance.find((entry) => entry.status === "IN_PROGRESS");
  // A department of any company may hold an asset, so each option names its
  // owning company - "IT" alone exists in every property.
  const departmentOptions = departments.map((department) => ({
    id: department.id,
    name: department.name,
    companyId: department.companyId,
    companyName: department.company.name,
  }));
  const peopleOptions = people.map((person) => ({
    id: person.id,
    name: fullName(person),
    employeeId: person.employeeId,
    isThirdParty: person.isThirdParty,
    externalCompanyName: person.externalCompanyName,
    companyId: person.companyId,
    companyName: person.company.name,
  }));
  const documentOptions = documents.map((document) => ({
    id: document.id,
    name: `${document.name} (${document.company.name})`,
  }));
  const discardCandidates = otherAssets.map((candidate) => ({
    id: candidate.id,
    name: candidate.name,
    assetTag: candidate.assetTag,
    companyName: candidate.company.name,
  }));

  return (
    <div>
      <PageHeader
        title={asset.name || asset.assetTag || "Asset"}
        breadcrumbs={[{ label: "Assets", href: "/assets" }, { label: asset.name || asset.assetTag || "Asset" }]}
        description={`${asset.category.name} · ${asset.company.name}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={asset.status} />
            {canManage && asset.status !== "DISCARDED" ? (
              <AssetStatusControl
                asset={{ id: asset.id, name: asset.name, companyId: asset.companyId, status: asset.status }}
                activeMaintenanceId={activeMaintenance?.id ?? null}
                canMaintain={canMaintain}
                canDispose={canDispose}
                otherAssets={discardCandidates}
                documents={documentOptions}
              />
            ) : null}
            {canManage && asset.status !== "DISCARDED" ? (
              <AssetTransferDialog
                asset={{ id: asset.id, name: asset.name, companyId: asset.companyId, locationId: asset.locationId }}
                companies={companies}
                locations={locationOptions}
                people={peopleOptions}
                currentHolder={
                  activeAssignment
                    ? {
                        assignmentId: activeAssignment.id,
                        name: activeAssignment.department
                          ? `${activeAssignment.department.name} department (${activeAssignment.department.company.name})`
                          : fullName(activeAssignment.person!),
                      }
                    : null
                }
              />
            ) : null}
            <AssetRowActions
              asset={{
                id: asset.id,
                companyId: asset.companyId,
                categoryId: asset.categoryId,
                name: asset.name,
                isShared: asset.isShared,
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
                customFields: assetCustomFields,
              }}
              activeAssignmentId={activeAssignment?.id ?? null}
              activeAssignmentAcknowledged={!!activeAssignment?.acknowledgedAt}
              currentHolderIds={asset.assignments
                .filter((assignment) => assignment.status === "ASSIGNED" || assignment.status === "PENDING")
                .map((assignment) => assignment.personId)
                .filter((id): id is string => !!id)}
              heldByDepartment={
                activeAssignment?.department
                  ? activeAssignment.department.companyId === asset.companyId
                    ? activeAssignment.department.name
                    : `${activeAssignment.department.name} (${activeAssignment.department.company.name})`
                  : null
              }
              activeMaintenanceId={activeMaintenance?.id ?? null}
              companies={companies}
              categories={categories}
              locations={locationOptions}
              catalogs={catalogs}
              people={peopleOptions.map((person) => ({
                id: person.id,
                name: person.name,
                hint: `${personHint(person)} · ${person.companyName}`,
              }))}
              departments={departmentOptions}
              permissions={{ canManage, canAssign, canMaintain, canDispose }}
            />
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>Details</CardTitle></CardHeader>
          <CardContent>
            <dl className="grid grid-cols-1 gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
              <Row label="Company" value={asset.company.name} />
              <Row label="Category" value={catalogLink(`/settings/categories/${asset.category.id}`, asset.category.name)} />
              <Row label="Asset tag" value={asset.assetTag ?? "None"} />
              <Row label="Serial number" value={asset.serialNumber ?? "None"} />
              <Row
                label="Manufacturer"
                value={
                  assetManufacturer
                    ? catalogLink(`/settings/manufacturers/${assetManufacturer.id}`, assetManufacturer.name)
                    : asset.manufacturer ?? "None"
                }
              />
              <Row
                label="Model"
                value={assetModel ? catalogLink(`/settings/models/${assetModel.id}`, assetModel.name) : asset.model ?? "None"}
              />
              <Row label="Vendor" value={asset.vendor ? catalogLink(`/settings/vendors/${asset.vendor.id}`, asset.vendor.name) : "None"} />
              <Row label="Location" value={
                  asset.location ? (
                    <>
                      {coversCompany(user, asset.location.companyId)
                        ? catalogLink(`/settings/locations/${asset.location.id}`, asset.location.name)
                        : asset.location.name}
                      {asset.location.companyId !== asset.companyId ? ` (${asset.location.company.name})` : null}
                    </>
                  ) : "None"
                }
              />
              {asset.infraDevice && !asset.infraDevice.deletedAt ? (
                <Row
                  label={asset.infraDevice.kind === "NETWORK" ? "Network device" : "Server"}
                  value={<Link href={`/infrastructure/devices/${asset.infraDevice.id}`} className="text-link underline decoration-link/40 underline-offset-4 hover:decoration-link">{asset.infraDevice.name}</Link>}
                />
              ) : null}
              <Row label="Purchase date" value={asset.purchaseDate ? formatDate(asset.purchaseDate) : "None"} />
              <Row
                label="Purchase price"
                value={
                  asset.purchasePrice === null
                    ? "None"
                    : `${Number(asset.purchasePrice).toLocaleString(undefined, {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}${asset.currency ? ` ${asset.currency}` : ""}`
                }
              />
              <Row label="Warranty expiry" value={asset.warrantyExpiry ? formatDate(asset.warrantyExpiry) : "None"} />
              {customFieldRows.map((row) => (
                <Row key={row.label} label={row.label} value={row.value} />
              ))}
            </dl>
            {asset.notes ? <p className="mt-3 border-t pt-3 text-sm">{asset.notes}</p> : null}
            {asset.disposal ? (
              <div className="mt-4 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm">
                <p className="font-semibold text-danger">Disposed {formatDate(asset.disposal.disposalDate)}</p>
                <p className="mt-1">{asset.disposal.method}: {asset.disposal.reason}</p>
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Image</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {(asset.imagePath || assetModel?.imagePath) ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={`/api/assets/${asset.id}/image`}
                alt={asset.name || "Asset"}
                className="max-h-56 w-full rounded-md border object-contain"
              />
            ) : (
              <div className="flex h-40 items-center justify-center rounded-md border border-dashed text-sm text-muted-foreground">
                No image
              </div>
            )}
            {canManage && asset.status !== "DISCARDED" ? (
              <AssetImageControl
                assetId={asset.id}
                hasOverride={!!asset.imagePath}
                hasModelImage={!!assetModel?.imagePath}
              />
            ) : null}
          </CardContent>
        </Card>
      </div>

      <Section
        title="Documents"
        className="mt-8"
      >
          <PaginatedTable
            emptyMessage="No documents linked to this asset."
            headers={<><TH>Document</TH><TH>Added</TH><TH className="text-right">File</TH>{canManage ? <TH className="text-right">Actions</TH> : null}</>}
            rows={assetDocuments.map((link) => ({
              key: link.id,
              node: (
                <TR>
                  <TD className="font-medium">{link.document.name}</TD>
                  <TD>{formatDate(link.createdAt)}</TD>
                  <TD className="text-right">
                    <a href={`/api/documents/${link.document.id}/download`} className="text-link underline decoration-link/40 underline-offset-4 hover:decoration-link">
                      Open
                    </a>
                  </TD>
                  {canManage ? (
                    <TD className="text-right">
                      <DocumentDelete
                        documentId={link.document.id}
                        documentName={link.document.name}
                        evidence={{
                          acknowledgedHandovers: link.document.handovers.filter((h) => h.status === "ACKNOWLEDGED").length,
                          completedClearances: link.document.clearances.filter((c) => c.status === "COMPLETED").length,
                          disposals: link.document.disposals.length,
                          checkouts: link.document.checkouts.length,
                        }}
                      />
                    </TD>
                  ) : null}
                </TR>
              ),
            }))}
          />
      </Section>

      <Section
        title="Assignment history"
        className="mt-8"
      >
          <PaginatedTable
            emptyMessage="Never assigned."
            headers={<><TH>Held by</TH><TH>Assigned</TH><TH>Assigned by</TH><TH>Returned</TH><TH>Acknowledged</TH><TH>Status</TH></>}
            rows={asset.assignments.map((assignment) => ({
              key: assignment.id,
              node: (
                <TR>
                  <TD>
                    {assignment.department ? (
                      <span className="font-medium text-foreground">
                        {assignment.department.companyId === asset.companyId
                          ? assignment.department.name
                          : `${assignment.department.name} (${assignment.department.company.name})`}
                        <span className="ml-1.5 rounded-full bg-muted px-1.5 py-0.5 text-xs font-normal text-muted-foreground">
                          Dept
                        </span>
                      </span>
                    ) : coversCompany(user, assignment.person!.companyId) ? (
                      <Link href={`/people/${assignment.personId}`} className="font-medium text-foreground hover:underline">
                        {fullName(assignment.person!)}
                      </Link>
                    ) : (
                      <span className="font-medium text-foreground">{fullName(assignment.person!)}</span>
                    )}
                    {/* The asset keeps the correction its holder's profile does
                        not, so the reason belongs here rather than only in the
                        audit trail. */}
                    {assignment.status === "CANCELLED" && assignment.notes ? (
                      <p className="text-xs text-muted-foreground">Assigned in error: {assignment.notes}</p>
                    ) : null}
                  </TD>
                  <TD>{formatDate(assignment.assignedAt)}</TD>
                  <TD>{assignment.assignedByLabel ?? "None"}</TD>
                  <TD>{assignment.returnedAt ? formatDate(assignment.returnedAt) : "None"}</TD>
                  <TD>{assignment.acknowledgedAt ? formatDate(assignment.acknowledgedAt) : "None"}</TD>
                  <TD><StatusBadge status={assignment.status} /></TD>
                </TR>
              ),
            }))}
          />
      </Section>

      <Section
        title="Maintenance history"
        className="mt-8"
      >
          <PaginatedTable
            emptyMessage="No maintenance recorded."
            headers={<><TH>Type</TH><TH>Description</TH><TH>Provider</TH><TH>Started</TH><TH>Completed</TH><TH>Status</TH></>}
            rows={asset.maintenance.map((entry) => ({
              key: entry.id,
              node: (
                <TR>
                  <TD className="font-medium">{entry.maintenanceType}</TD>
                  <TD className="max-w-72 truncate">{entry.description}</TD>
                  <TD>{entry.serviceProvider ?? "None"}</TD>
                  <TD>{formatDate(entry.startDate)}</TD>
                  <TD>{entry.completionDate ? formatDateTime(entry.completionDate) : "None"}</TD>
                  <TD><StatusBadge status={entry.status} /></TD>
                </TR>
              ),
            }))}
          />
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
