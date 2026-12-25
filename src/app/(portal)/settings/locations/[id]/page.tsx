import { countOf } from "@/shared/utils";
import { recordTitle } from "@/shared/auth/record-title";
import { companyWhere, isGlobal } from "@/shared/auth/scope";
import { notFound } from "next/navigation";
import { requirePermission } from "@/shared/auth/guard";
import { db } from "@/shared/db";
import { PageHeader } from "@/shared/ui/page";
import { AssetListCard } from "../../asset-list-card";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return recordTitle("settings.view", "Location", async (user) => (await db.location.findFirst({ where: { id, deletedAt: null, ...companyWhere(user) }, select: { name: true } }))?.name);
}

/** Asset location detail: all assets at the location. */
export default async function LocationDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { user } = await requirePermission("settings.view");
  const { id } = await params;
  const isGlobalAdmin = isGlobal(user);
  const location = await db.location.findFirst({
    where: { id, deletedAt: null, ...(isGlobalAdmin ? {} : { companyId: { in: user.companyIds } }) },
    include: { company: { select: { name: true } } },
  });
  if (!location) notFound();

  const assets = await db.asset.findMany({
    // Assets of other companies may sit here too: only those the user covers.
    where: { deletedAt: null, locationId: location.id, ...companyWhere(user) },
    orderBy: { name: "asc" },
    include: { category: { select: { name: true } }, company: { select: { name: true } } },
  });

  return (
    <div>
      <PageHeader
        title={location.name}
        breadcrumbs={[{ label: "Settings", href: "/settings?tab=locations" }, { label: "Asset Locations", href: "/settings?tab=locations" }, { label: location.name }]}
        description={`${location.company.name} · ${countOf(assets.length, "asset")}`}
      />
      <AssetListCard
        title="Assets"
        showCompany
        assets={assets.map((asset) => ({
          id: asset.id,
          name: asset.name,
          assetTag: asset.assetTag,
          status: asset.status,
          category: asset.category?.name ?? null,
          company: asset.company.name,
        }))}
      />
    </div>
  );
}
