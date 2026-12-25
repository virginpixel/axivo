import { chosenCompany, isGlobal } from "@/shared/auth/scope";
import Link from "next/link";
import { db } from "@/shared/db";
import type { AuthenticatedUser } from "@/shared/auth/session";
import { NameList } from "@/shared/ui/name-list";
import { PageHeader, StatCard } from "@/shared/ui/page";
import { EmptyState } from "@/shared/ui/table";
import { SortableTable } from "@/shared/ui/sortable-table";
import { StatusBadge } from "@/shared/ui/badge";
import { Select } from "@/shared/ui/input";
import { LiveSearch } from "@/shared/ui/live-search";
import { enumLabel } from "@/shared/utils";
import { ipToNumber } from "@/modules/infrastructure/ip-math";
import { DEVICE_STATUSES, type DeviceKind, type DeviceStatus } from "@/modules/infrastructure/validators";
import type { Prisma } from "@prisma/client";
import { loadDeviceCatalogs, loadLocationNames, locationText } from "./catalogs";
import { DeviceDialog } from "./device-dialogs";
import { AssetLinkDialog } from "./asset-link-dialog";

export interface RegisterParams {
  q?: string;
  company?: string;
  type?: string;
  status?: string;
}

const PAGE_SIZE = 50;

/** One register page: network devices or servers & hosts (SDS Doc 24). */
export async function DeviceRegister({
  kind,
  user,
  params,
}: {
  kind: DeviceKind;
  user: AuthenticatedUser;
  params: RegisterParams;
}) {
  const isGlobalAdmin = isGlobal(user);
  const canManage = user.permissions.has("infrastructure.manage");
  const companyScope = isGlobalAdmin ? {} : { companyId: { in: user.companyIds } };
  const q = params.q?.trim() ?? "";
  const status = DEVICE_STATUSES.includes(params.status as DeviceStatus) ? (params.status as DeviceStatus) : undefined;
  const isServer = kind === "SERVER";

  const serviceMatch: Prisma.InfraServiceWhereInput = {
    OR: [
      { name: { contains: q, mode: "insensitive" } },
      { ports: { contains: q } },
      { url: { contains: q, mode: "insensitive" } },
    ],
  };
  const where: Prisma.InfraDeviceWhereInput = {
    deletedAt: null,
    kind,
    ...companyScope,
    ...(chosenCompany(user, params.company) ? { companyId: params.company } : {}),
    ...(params.type ? { typeId: params.type } : {}),
    // Decommissioned devices stay on record but out of the way unless asked for.
    ...(status ? { status } : { status: { not: "DECOMMISSIONED" } }),
    ...(q
      ? {
          OR: [
            { name: { contains: q, mode: "insensitive" } },
            { hostname: { contains: q, mode: "insensitive" } },
            { ipAddress: { startsWith: q } },
            { serialNumber: { contains: q, mode: "insensitive" } },
            { model: { contains: q, mode: "insensitive" } },
            { operatingSystem: { contains: q, mode: "insensitive" } },
            { purpose: { contains: q, mode: "insensitive" } },
            { location: { name: { contains: q, mode: "insensitive" } } },
            // A server is found by the services it runs, too.
            ...(isServer ? [{ services: { some: serviceMatch } }] : []),
          ],
        }
      : {}),
  };

  // Every match is loaded and paged in the browser, so a column sort covers them all.
  const [devices, counts, catalogs, allLocations] = await Promise.all([
    db.infraDevice.findMany({
      where,
      orderBy: [{ name: "asc" }],
      include: {
        company: { select: { name: true } },
        type: { select: { name: true } },
        manufacturer: { select: { name: true } },
        host: { select: { id: true, name: true } },
        applications: { select: { applicationId: true } },
        asset: { select: { id: true, name: true, assetTag: true } },
        _count: { select: { credentials: true } },
        ...(isServer && q ? { services: { where: serviceMatch, orderBy: { name: "asc" }, select: { id: true, name: true, ports: true } } } : {}),
      },
    }),
    db.infraDevice.groupBy({
      by: ["status"],
      where: { deletedAt: null, kind, ...companyScope, ...(chosenCompany(user, params.company) ? { companyId: params.company } : {}) },
      _count: { _all: true },
    }),
    loadDeviceCatalogs(user),
    loadLocationNames(),
  ]);
  const countOf = (s: DeviceStatus) => counts.find((c) => c.status === s)?._count._all ?? 0;
  const typesOfKind = catalogs.types.filter((type) => type.kind === kind);

  const title = isServer ? "Servers & hosts" : "Network devices";

  return (
    <div>
      <PageHeader
        title={title}
        description={
          isServer
            ? "Physical servers, virtual machines, storage and appliances, with the applications they run and the logins that manage them."
            : "Switches, firewalls, routers and wireless controllers, with their firmware and the logins that manage them."
        }
        actions={
          canManage ? (
            <div className="flex flex-wrap items-center gap-2">
              <AssetLinkDialog kind={kind} categories={catalogs.canCreateAssets ? catalogs.assetCategories : []} />
              <DeviceDialog kind={kind} catalogs={catalogs} />
            </div>
          ) : undefined
        }
      />

      <div className="mb-5 grid grid-cols-2 gap-4 lg:grid-cols-3">
        <StatCard label="Active" value={countOf("ACTIVE")} tone="success" />
        <StatCard label="Standby" value={countOf("STANDBY")} hint="Kept off until needed" />
        <StatCard label="Decommissioned" value={countOf("DECOMMISSIONED")} hint="Hidden unless filtered" />
      </div>

      <div className="mb-4 flex flex-wrap items-end gap-2">
        <LiveSearch placeholder={isServer ? "Search name, IP, serial, model, location, service" : "Search name, IP, serial, model, location"} className="w-full sm:w-80" />
        <form method="get" className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="q" value={q} />
          {catalogs.companies.length > 1 ? (
            <Select name="company" defaultValue={params.company ?? ""} className="w-full sm:w-44" aria-label="Filter by company">
              <option value="">All companies</option>
              {catalogs.companies.map((company) => (
                <option key={company.id} value={company.id}>{company.name}</option>
              ))}
            </Select>
          ) : null}
          <Select name="type" defaultValue={params.type ?? ""} className="w-full sm:w-44" aria-label="Filter by type">
            <option value="">All types</option>
            {typesOfKind.map((type) => (
              <option key={type.id} value={type.id}>{type.name}</option>
            ))}
          </Select>
          <Select name="status" defaultValue={params.status ?? ""} className="w-full sm:w-44" aria-label="Filter by status">
            <option value="">In service</option>
            {DEVICE_STATUSES.map((value) => (
              <option key={value} value={value}>{enumLabel(value)}</option>
            ))}
          </Select>
          <button type="submit" className="h-9 rounded-full border border-input bg-card px-4 text-sm font-medium transition-colors hover:border-primary/40 hover:bg-accent hover:text-accent-foreground">Filter</button>
        </form>
      </div>

      {devices.length === 0 ? (
        <EmptyState
          noMatch={
            q || params.type || params.status || params.company
              ? { what: title.toLowerCase(), clearHref: isServer ? "/infrastructure/servers" : "/infrastructure/network" }
              : null
          }
          title={`No ${title.toLowerCase()} yet`}
          description={
            canManage ? "Add one here, or bring in your spreadsheet from the Import tab." : "Nothing has been recorded yet."
          }
        />
      ) : (
        <SortableTable
          syncUrl
          pageSize={PAGE_SIZE}
          resetKey={JSON.stringify(params)}
          noun="device"
          initialSort={{ key: "name", dir: "asc" }}
          columns={[
            { key: "name", label: "Name" },
            { key: "type", label: isServer ? "Type / runs on" : "Type" },
            { key: "ip", label: "IP address" },
            { key: "location", label: catalogs.companies.length > 1 ? "Company / location" : "Location" },
            { key: "make", label: "Make / model" },
            { key: "software", label: isServer ? "OS" : "Firmware" },
            { key: "logins", label: "Logins" },
            { key: "status", label: "Status" },
            ...(canManage ? [{ key: "actions", label: "Actions", sortable: false, align: "right" as const }] : []),
          ]}
          rows={devices.map((device) => {
            const location = locationText(device.locationId, allLocations, device.companyId);
            const make = [device.manufacturer?.name, device.model].filter(Boolean).join(" ");
            return {
              key: device.id,
              cells: {
                name: {
                  sortValue: device.name,
                  node: (
                    <>
                      <Link href={`/infrastructure/devices/${device.id}`} className="font-medium text-foreground hover:underline">
                        {device.name}
                      </Link>
                      {device.hostname ? <p className="max-w-56 truncate text-xs text-muted-foreground">{device.hostname}</p> : null}
                      {device.asset ? (
                        <Link href={`/assets/${device.asset.id}`} className="block max-w-56 truncate text-xs text-muted-foreground hover:underline">
                          Asset {device.asset.assetTag ?? device.asset.name}
                        </Link>
                      ) : null}
                      {"services" in device && device.services.length > 0 ? (
                        <p className="whitespace-nowrap text-xs text-link">
                          {device.services.length === 1 ? "Service: " : "Services: "}
                          <NameList
                            title="Also runs"
                            items={device.services.map((service) => (service.ports ? `${service.name} (${service.ports})` : service.name))}
                          />
                        </p>
                      ) : null}
                    </>
                  ),
                },
                type: {
                  sortValue: `${device.type.name} ${device.host?.name ?? ""}`,
                  node: device.host ? (
                    <>
                      {device.type.name}
                      <p className="text-xs text-muted-foreground">
                        on <Link href={`/infrastructure/devices/${device.host.id}`} className="hover:underline">{device.host.name}</Link>
                      </p>
                    </>
                  ) : device.type.name,
                },
                ip: {
                  sortValue: device.ipAddress ? ipToNumber(device.ipAddress) ?? device.ipAddress : null,
                  node: device.ipAddress ?? "None",
                  className: "font-mono text-xs tabular-nums",
                },
                // Sorted by company first, so each property's places stay together.
                location:
                  catalogs.companies.length > 1
                    ? {
                        sortValue: `${device.company.name} ${location ?? ""}`,
                        node: (
                          <>
                            {device.company.name}
                            {location ? <p className="text-xs text-muted-foreground">{location}</p> : null}
                          </>
                        ),
                      }
                    : { sortValue: location, node: location ?? "None", className: "text-xs" },
                make: {
                  sortValue: make || null,
                  node: (
                    <>
                      {device.manufacturer?.name ?? ""}
                      {device.model ? <p className="text-xs text-muted-foreground">{device.model}</p> : null}
                      {!device.manufacturer && !device.model ? "None" : null}
                    </>
                  ),
                },
                software: {
                  sortValue: isServer ? device.operatingSystem : device.version,
                  className: "text-xs",
                  node: isServer ? (
                    <>
                      {device.operatingSystem ?? "None"}
                      {device.version ? <p className="text-muted-foreground">{device.version}</p> : null}
                    </>
                  ) : (
                    <>
                      {device.version ?? "None"}
                      {device.operatingSystem ? <p className="text-muted-foreground">{device.operatingSystem}</p> : null}
                    </>
                  ),
                },
                logins: { sortValue: device._count.credentials, node: device._count.credentials || "None", className: "tabular-nums" },
                status: { sortValue: device.status, node: <StatusBadge status={device.status} /> },
                actions: {
                  node: canManage ? (
                    <DeviceDialog
                      kind={kind}
                      catalogs={catalogs}
                      device={{
                        id: device.id,
                        companyId: device.companyId,
                        typeId: device.typeId,
                        name: device.name,
                        hostname: device.hostname,
                        ipAddress: device.ipAddress,
                        locationId: device.locationId,
                        locationLabel: location,
                        manufacturerId: device.manufacturerId,
                        model: device.model,
                        serialNumber: device.serialNumber,
                        operatingSystem: device.operatingSystem,
                        version: device.version,
                        domain: device.domain,
                        purpose: device.purpose,
                        status: device.status,
                        hostDeviceId: device.hostDeviceId,
                        notes: device.notes,
                        applicationIds: device.applications.map((link) => link.applicationId),
                        assetLabel: device.asset ? (device.asset.assetTag ? `${device.asset.name} (${device.asset.assetTag})` : device.asset.name) : null,
                      }}
                    />
                  ) : null,
                },
              },
            };
          })}
        />
      )}
    </div>
  );
}
