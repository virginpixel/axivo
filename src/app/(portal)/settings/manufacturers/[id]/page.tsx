import { countOf } from "@/shared/utils";
import { recordTitle } from "@/shared/auth/record-title";
import { notFound } from "next/navigation";
import { requirePermission } from "@/shared/auth/guard";
import { db } from "@/shared/db";
import { companyWhere } from "@/shared/auth/scope";
import { PageHeader } from "@/shared/ui/page";
import { Section } from "@/shared/ui/card";
import { Table, THead, TBody, TR, TH, TD, EmptyState } from "@/shared/ui/table";
import { AssetListCard } from "../../asset-list-card";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return recordTitle("settings.view", "Manufacturer", async () => (await db.manufacturer.findFirst({ where: { id, deletedAt: null }, select: { name: true } }))?.name);
}

/** Manufacturer detail: its models and all assets of that manufacturer. */
export default async function ManufacturerDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { user } = await requirePermission("settings.view");
  const { id } = await params;
  const manufacturer = await db.manufacturer.findFirst({
    where: { id, deletedAt: null },
    include: { models: { where: { deletedAt: null }, orderBy: { name: "asc" } } },
  });
  if (!manufacturer) notFound();

  const assets = await db.asset.findMany({
    where: { deletedAt: null, manufacturer: manufacturer.name, ...companyWhere(user) },
    orderBy: { name: "asc" },
    include: { category: { select: { name: true } }, location: { select: { name: true } } },
  });

  return (
    <div>
      <PageHeader
        title={manufacturer.name}
        breadcrumbs={[{ label: "Settings", href: "/settings?tab=manufacturers" }, { label: "Manufacturers", href: "/settings?tab=manufacturers" }, { label: manufacturer.name }]}
        description={`${countOf(manufacturer.models.length, "model")} · ${countOf(assets.length, "asset")}`}
      />
      <div className="space-y-8">
        <Section title="Models">
            {manufacturer.models.length === 0 ? (
              <EmptyState title="No models" description="No models recorded for this manufacturer." />
            ) : (
              <Table>
                <THead><TR><TH>Model</TH><TH>Status</TH></TR></THead>
                <TBody>
                  {manufacturer.models.map((model) => (
                    <TR key={model.id}>
                      <TD className="font-medium">{model.name}</TD>
                      <TD>{model.isActive ? "Active" : "Inactive"}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
        </Section>
        <div className="lg:col-span-2">
          <AssetListCard
            title="Assets"
            assets={assets.map((asset) => ({
              id: asset.id,
              name: asset.name,
              assetTag: asset.assetTag,
              status: asset.status,
              category: asset.category?.name ?? null,
              location: asset.location?.name ?? null,
            }))}
          />
        </div>
      </div>
    </div>
  );
}
