import { isGlobal } from "@/shared/auth/scope";
import "server-only";
import { db } from "@/shared/db";
import type { AuthenticatedUser } from "@/shared/auth/session";
import { locationLabel, type LocationOption } from "@/shared/location-label";
import type { DeviceCatalogs } from "./device-dialogs";

export const LOCATION_SELECT = { id: true, name: true, companyId: true, parentId: true, company: { select: { name: true } } } as const;

interface LocationRow {
  id: string;
  name: string;
  companyId: string;
  parentId: string | null;
  company: { name: string };
}

/**
 * Every location, to name where a record sits. A device may sit at a company
 * the reader does not cover; the page then shows that name and nothing more.
 */
export function loadLocationNames(): Promise<LocationRow[]> {
  return db.location.findMany({ where: { deletedAt: null }, select: LOCATION_SELECT });
}

/** The locations a picker offers, by their full path. */
export function locationOptions(locations: LocationRow[]): LocationOption[] {
  return locations
    .map((l) => ({ id: l.id, name: locationPath(l.id, locations), companyId: l.companyId, companyName: l.company.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Where a record of `ownCompanyId` sits: the path, and the company when it is another one. */
export function locationText(id: string | null, all: LocationRow[], ownCompanyId: string): string | null {
  const location = id ? all.find((l) => l.id === id) : undefined;
  if (!location) return null;
  return locationLabel({ name: locationPath(location.id, all), companyId: location.companyId, companyName: location.company.name }, ownCompanyId);
}

/** Everything the device form offers, limited to what the user may see. */
export async function loadDeviceCatalogs(user: AuthenticatedUser): Promise<DeviceCatalogs> {
  const isGlobalAdmin = isGlobal(user);
  const scope = isGlobalAdmin ? {} : { companyId: { in: user.companyIds } };
  const [companies, types, locations, manufacturers, hosts, applications, assetCategories] = await Promise.all([
    db.company.findMany({
      where: { deletedAt: null, isActive: true, ...(isGlobalAdmin ? {} : { id: { in: user.companyIds } }) },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    db.infraDeviceType.findMany({
      where: { deletedAt: null },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, name: true, kind: true, isActive: true },
    }),
    db.location.findMany({
      where: { deletedAt: null, isActive: true, ...scope },
      select: LOCATION_SELECT,
    }),
    db.manufacturer.findMany({ where: { deletedAt: null, isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    db.infraDevice.findMany({
      where: { deletedAt: null, kind: "SERVER", ...scope },
      orderBy: { name: "asc" },
      select: { id: true, name: true, companyId: true },
    }),
    db.application.findMany({
      where: { deletedAt: null, ...(isGlobalAdmin ? {} : { OR: [{ companyId: { in: user.companyIds } }, { isShared: true }] }) },
      orderBy: { name: "asc" },
      select: { id: true, name: true, companyId: true, isShared: true },
    }),
    db.assetCategory.findMany({ where: { deletedAt: null, isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  return {
    companies,
    types,
    locations: locationOptions(locations),
    manufacturers,
    hosts,
    applications,
    assetCategories,
    canCreateAssets: user.permissions.has("assets.manage"),
  };
}

/** "Township › BOH Data Center › Rack 3", walking parents (guarding against loops). */
function locationPath(id: string, all: { id: string; name: string; parentId: string | null }[]): string {
  const byId = new Map(all.map((location) => [location.id, location]));
  const parts: string[] = [];
  let cursor = byId.get(id);
  for (let depth = 0; cursor && depth < 10; depth += 1) {
    parts.unshift(cursor.name);
    cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
  }
  return parts.join(" › ");
}
