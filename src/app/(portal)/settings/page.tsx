import { companyWhere, isGlobal, isSystemAdministrator } from "@/shared/auth/scope";
import Link from "next/link";
import { requirePermission } from "@/shared/auth/guard";
import { db } from "@/shared/db";
import { redisConnection } from "@/shared/queue/queue";
import { getSetting, getSmtpConfig, SETTING_KEYS } from "@/shared/settings/settings";
import type { PasswordPolicy } from "@/shared/crypto/password";
import { NameList } from "@/shared/ui/name-list";
import { PageHeader, StatCard } from "@/shared/ui/page";
import { Table, THead, TBody, TR, TH, TD } from "@/shared/ui/table";
import { countOf, formatDateTime, fullName, cn } from "@/shared/utils";
import {
  SecuritySettingsForm,
  SmtpSettingsForm,
  NotificationSettingsForm,
  MaintenanceForm,
  UploadSettingsForm,
  ForceLogoutButton,
} from "./settings-forms";
import { LogoUploadForm, TimezoneForm, AssetCategoryToggle, CatalogSection } from "./settings-catalogs";
import { SoftwareUpdateForm } from "./software-update";
import { TunnelAccessForm } from "./tunnel-access";
import { getTunnelStatus } from "@/modules/tunnel/service";
import { BackupRestore } from "./backup-restore";
import {
  ManufacturerDialog, ManufacturerToggle,
  VendorDialog, VendorToggle,
  AssetModelDialog, AssetModelToggle, ModelImageControl,
  CustomFieldDialog, CustomFieldToggle,
  FieldSetDialog, FieldSetToggle,
  CurrencyDialog, CurrencyToggle, BaseCurrencyForm,
  VendorLogoControl,
} from "./catalog-dialogs";
import { CUSTOM_FIELD_FORMAT_LABELS, type CustomFieldFormat } from "@/modules/catalogs/format";
import { CategoryDialog } from "../assets/asset-dialogs";
import { OrgEntityDialog, ToggleActiveButton } from "../organization/org-dialogs";
import { DeleteButton } from "@/shared/ui/delete-button";
import { deleteLocationAction } from "@/modules/organization/actions";
import { deleteDeviceTypeAction } from "@/modules/infrastructure/actions";
import { DeviceTypeDialog, DeviceTypeToggle } from "./device-type-dialogs";
import { TicketCategoryDialog, TicketCategoryRowActions, TicketSettingsForm } from "./ticket-settings";
import { TelegramChatsForm, TelegramTokenForm } from "./telegram-settings";
import { availableChats, getTelegramConfig, readListenerStatus } from "@/modules/telegram/config";
import { groupedPermissions, listRoles } from "@/modules/roles/service";
import { RolePermissionsMatrix } from "./role-permissions";
import { Section } from "@/shared/ui/card";
import { searchRows, searchWords } from "@/shared/search-rows";
import { ListSearch, noRows } from "./list-search";

export const metadata = { title: "Settings" };
export const dynamic = "force-dynamic";

const TABS = [
  { key: "general", label: "General & Branding" },
  { key: "custom-fields", label: "Custom Fields" },
  { key: "manufacturers", label: "Manufacturers" },
  { key: "models", label: "Asset Models" },
  { key: "vendors", label: "Vendors" },
  { key: "asset-categories", label: "Asset Categories" },
  { key: "locations", label: "Asset Locations" },
  { key: "contract-categories", label: "Contract Categories" },
  { key: "integration-types", label: "Integration Types" },
  { key: "currencies", label: "Currencies" },
  { key: "device-types", label: "Device Types" },
  { key: "tickets", label: "Tickets" },
  { key: "telegram", label: "Telegram" },
  { key: "security", label: "Security" },
  { key: "roles", label: "Roles & Permissions" },
  { key: "email", label: "Email (SMTP)" },
  { key: "notifications", label: "Notifications" },
  { key: "health", label: "System Health" },
  { key: "sessions", label: "Active Sessions" },
] as const;

/** System administration & configuration (SDS Doc 17) with a settings side nav. */
export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; q?: string; "sets-q"?: string }>;
}) {
  const { user } = await requirePermission("settings.view");
  const params = await searchParams;
  const tab = TABS.find((entry) => entry.key === params.tab)?.key ?? "general";
  const q = params.q;
  const canManage = user.permissions.has("settings.manage");
  const canSecurity = user.permissions.has("settings.security.manage");

  return (
    <div>
      <PageHeader title="Settings" description="Every change here is recorded in the audit log." />
      <div className="flex flex-col gap-6 lg:flex-row">
        <nav
          aria-label="Settings sections"
          className="flex shrink-0 flex-row flex-wrap gap-1 lg:w-52 lg:flex-col"
        >
          {TABS.map((entry) => (
            <Link
              key={entry.key}
              href={`/settings?tab=${entry.key}`}
              aria-current={tab === entry.key ? "page" : undefined}
              className={cn(
                "rounded-full px-4 py-2 text-sm font-medium transition-colors",
                tab === entry.key
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground",
              )}
            >
              {entry.label}
            </Link>
          ))}
        </nav>
        <div className="min-w-0 flex-1">
          {tab === "general" ? <GeneralTab canManage={canManage} /> : null}
          {tab === "manufacturers" ? <ManufacturersTab q={q} canManage={canManage} scope={companyWhere(user)} /> : null}
          {tab === "models" ? <ModelsTab q={q} canManage={canManage} scope={companyWhere(user)} /> : null}
          {tab === "vendors" ? <VendorsTab q={q} canManage={canManage} scope={companyWhere(user)} /> : null}
          {tab === "custom-fields" ? <CustomFieldsTab q={q} setsQ={params["sets-q"]} canManage={canManage} /> : null}
          {tab === "asset-categories" ? <AssetCategoriesTab q={q} canManage={canManage} scope={companyWhere(user)} /> : null}
          {tab === "locations" ? <LocationsTab q={q} canManage={canManage} isGlobalAdmin={isGlobal(user)} companyIds={user.companyIds} /> : null}
          {tab === "contract-categories" ? <ContractCategoriesTab q={q} /> : null}
          {tab === "integration-types" ? <IntegrationTypesTab q={q} /> : null}
          {tab === "currencies" ? <CurrenciesTab q={q} canManage={canManage} /> : null}
          {tab === "device-types" ? <DeviceTypesTab q={q} canManage={canManage} /> : null}
          {tab === "tickets" ? <TicketsTab q={q} canManage={user.permissions.has("tickets.manage")} /> : null}
          {tab === "telegram" ? <TelegramTab canManage={user.permissions.has("tickets.manage")} /> : null}
          {tab === "security" ? <SecurityTab canManage={canSecurity} /> : null}
          {tab === "roles" ? <RolesTab canManage={canSecurity} /> : null}
          {tab === "email" ? <EmailTab canManage={canManage} /> : null}
          {tab === "notifications" ? <NotificationsTab canManage={canManage} /> : null}
          {tab === "health" ? (
            <HealthTab
              canBackup={user.permissions.has("settings.backup.manage")}
              canRestore={isSystemAdministrator(user)}
            />
          ) : null}
          {tab === "sessions" ? <SessionsTab q={q} canManage={canSecurity} currentSessionId={user.sessionId} /> : null}
        </div>
      </div>
    </div>
  );
}

async function ManufacturersTab({ q, canManage, scope }: { q?: string; canManage: boolean; scope: ReturnType<typeof companyWhere> }) {
  const all = await db.manufacturer.findMany({
    where: { deletedAt: null },
    orderBy: { name: "asc" },
    include: { _count: { select: { models: { where: { deletedAt: null } } } } },
  });
  const assetCounts = await db.asset.groupBy({
    by: ["manufacturer"],
    where: { deletedAt: null, manufacturer: { not: null }, ...scope },
    _count: { _all: true },
  });
  const countFor = (name: string) => assetCounts.find((row) => row.manufacturer === name)?._count._all ?? 0;
  const manufacturers = searchRows(all, q, (m) => [m.name]);
  return (
    <section aria-label="Manufacturers">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Click a manufacturer to see its assets.</p>
        <div className="flex flex-wrap items-center gap-2">
          <ListSearch total={all.length} query={q} placeholder="Search manufacturers" />
          {canManage ? <ManufacturerDialog /> : null}
        </div>
      </div>
      <Table pinLast pageParam="page" empty={noRows(manufacturers, q, "manufacturers")}>
        <THead><TR><TH>Name</TH><TH>Models</TH><TH>Assets</TH><TH>Status</TH>{canManage ? <TH className="text-right">Actions</TH> : null}</TR></THead>
        <TBody>
          {manufacturers.map((manufacturer) => (
            <TR key={manufacturer.id}>
              <TD className="font-medium">
                <Link href={`/settings/manufacturers/${manufacturer.id}`} className="hover:underline">{manufacturer.name}</Link>
              </TD>
              <TD>{manufacturer._count.models}</TD>
              <TD>{countFor(manufacturer.name)}</TD>
              <TD>{manufacturer.isActive ? "Active" : "Inactive"}</TD>
              {canManage ? (
                <TD className="text-right">
                  <div className="flex justify-end gap-1">
                    <ManufacturerDialog manufacturer={{ id: manufacturer.id, name: manufacturer.name }} />
                    <ManufacturerToggle id={manufacturer.id} isActive={manufacturer.isActive} />
                  </div>
                </TD>
              ) : null}
            </TR>
          ))}
        </TBody>
      </Table>
    </section>
  );
}

async function ModelsTab({ q, canManage, scope }: { q?: string; canManage: boolean; scope: ReturnType<typeof companyWhere> }) {
  const [all, manufacturers, fieldSets] = await Promise.all([
    db.assetModel.findMany({
      where: { deletedAt: null },
      orderBy: { name: "asc" },
      include: { manufacturer: { select: { name: true } }, fieldSet: { select: { name: true } } },
    }),
    db.manufacturer.findMany({ where: { deletedAt: null, isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    db.fieldSet.findMany({ where: { deletedAt: null, isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  const assetCounts = await db.asset.groupBy({
    by: ["model"],
    where: { deletedAt: null, model: { not: null }, ...scope },
    _count: { _all: true },
  });
  const countFor = (name: string) => assetCounts.find((row) => row.model === name)?._count._all ?? 0;
  const models = searchRows(all, q, (m) => [m.name, m.manufacturer?.name, m.fieldSet?.name]);
  return (
    <section aria-label="Asset models">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Click a model to see its assets.</p>
        <div className="flex flex-wrap items-center gap-2">
          <ListSearch total={all.length} query={q} placeholder="Search model or manufacturer" />
          {canManage ? <AssetModelDialog manufacturers={manufacturers} fieldSets={fieldSets} /> : null}
        </div>
      </div>
      <Table pinLast pageParam="page" empty={noRows(models, q, "models")}>
        <THead><TR><TH>Model</TH><TH>Manufacturer</TH><TH>Fieldset</TH><TH>Assets</TH><TH>Image</TH><TH>Status</TH>{canManage ? <TH className="text-right">Actions</TH> : null}</TR></THead>
        <TBody>
          {models.map((model) => (
            <TR key={model.id}>
              <TD className="font-medium">
                <Link href={`/settings/models/${model.id}`} className="hover:underline">{model.name}</Link>
              </TD>
              <TD>{model.manufacturer?.name ?? "None"}</TD>
              <TD>{model.fieldSet?.name ?? "None"}</TD>
              <TD>{countFor(model.name)}</TD>
              <TD>{canManage ? <ModelImageControl modelId={model.id} hasImage={!!model.imagePath} /> : model.imagePath ? "Yes" : "None"}</TD>
              <TD>{model.isActive ? "Active" : "Inactive"}</TD>
              {canManage ? (
                <TD className="text-right">
                  <div className="flex justify-end gap-1">
                    <AssetModelDialog
                      manufacturers={manufacturers}
                      fieldSets={fieldSets}
                      model={{ id: model.id, name: model.name, manufacturerId: model.manufacturerId, fieldSetId: model.fieldSetId, notes: model.notes }}
                    />
                    <AssetModelToggle id={model.id} isActive={model.isActive} />
                  </div>
                </TD>
              ) : null}
            </TR>
          ))}
        </TBody>
      </Table>
    </section>
  );
}

async function VendorsTab({ q, canManage, scope }: { q?: string; canManage: boolean; scope: ReturnType<typeof companyWhere> }) {
  const all = await db.vendor.findMany({ where: { deletedAt: null }, orderBy: { name: "asc" } });
  const vendors = searchRows(all, q, (v) => [v.name, v.contactName, v.contactPhone, v.contactEmail]);
  const [assetCounts, contractCounts] = await Promise.all([
    db.asset.groupBy({ by: ["vendorId"], where: { deletedAt: null, vendorId: { not: null }, ...scope }, _count: { _all: true } }),
    db.contract.groupBy({ by: ["vendorId"], where: { deletedAt: null, ...scope }, _count: { _all: true } }),
  ]);
  const assetFor = (id: string) => assetCounts.find((row) => row.vendorId === id)?._count._all ?? 0;
  // Contracts reference the vendor, so these count by id rather than by name.
  const contractFor = (id: string) => contractCounts.find((row) => row.vendorId === id)?._count._all ?? 0;
  return (
    <section aria-label="Vendors">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Suppliers of assets and contracts.</p>
        <div className="flex flex-wrap items-center gap-2">
          <ListSearch total={all.length} query={q} placeholder="Search vendor or contact" />
          {canManage ? <VendorDialog /> : null}
        </div>
      </div>
      <Table pinLast pageParam="page" empty={noRows(vendors, q, "vendors")}>
        <THead><TR><TH>Name</TH><TH>Logo</TH><TH>Contact</TH><TH>Assets</TH><TH>Contracts</TH><TH>Status</TH>{canManage ? <TH className="text-right">Actions</TH> : null}</TR></THead>
        <TBody>
          {vendors.map((vendor) => (
            <TR key={vendor.id}>
              <TD className="font-medium">
                <Link href={`/settings/vendors/${vendor.id}`} className="hover:underline">{vendor.name}</Link>
              </TD>
              <TD>
                {vendor.logoPath ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={`/api/vendors/${vendor.id}/logo`} alt={vendor.name} className="h-6 max-w-24 object-contain" />
                ) : canManage ? (
                  <VendorLogoControl vendorId={vendor.id} hasLogo={false} />
                ) : "None"}
              </TD>
              <TD>{vendor.contactName ?? "None"}{vendor.contactPhone ? ` (${vendor.contactPhone})` : ""}</TD>
              <TD>{assetFor(vendor.id)}</TD>
              <TD>{contractFor(vendor.id)}</TD>
              <TD>{vendor.isActive ? "Active" : "Inactive"}</TD>
              {canManage ? (
                <TD className="text-right">
                  <div className="flex justify-end gap-1">
                    {vendor.logoPath ? <VendorLogoControl vendorId={vendor.id} hasLogo /> : null}
                    <VendorDialog vendor={{ id: vendor.id, name: vendor.name, contactName: vendor.contactName, contactPhone: vendor.contactPhone, contactEmail: vendor.contactEmail, notes: vendor.notes }} />
                    <VendorToggle id={vendor.id} isActive={vendor.isActive} />
                  </div>
                </TD>
              ) : null}
            </TR>
          ))}
        </TBody>
      </Table>
    </section>
  );
}

async function CustomFieldsTab({ q, setsQ, canManage }: { q?: string; setsQ?: string; canManage: boolean }) {
  const [allFields, allSets, activeFields] = await Promise.all([
    db.customField.findMany({ where: { deletedAt: null }, orderBy: { name: "asc" } }),
    db.fieldSet.findMany({
      where: { deletedAt: null },
      orderBy: { name: "asc" },
      include: {
        fields: { orderBy: { sortOrder: "asc" }, include: { customField: { select: { name: true } } } },
        _count: { select: { models: { where: { deletedAt: null } } } },
      },
    }),
    db.customField.findMany({ where: { deletedAt: null, isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  const fields = searchRows(allFields, q, (f) => [f.name, f.helpText]);
  const fieldSets = searchRows(allSets, setsQ, (s) => [s.name, ...s.fields.map((f) => f.customField.name)]);
  return (
    <div className="space-y-8">
      <section aria-label="Custom fields">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">Custom fields</h2>
            <p className="text-sm text-muted-foreground">Extra fields for assets, such as MAC, IMEI or extension.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
          <ListSearch total={allFields.length} query={q} placeholder="Search custom fields" />
          {canManage ? <CustomFieldDialog /> : null}
        </div>
        </div>
        <Table pinLast pageParam="page" empty={noRows(fields, q, "custom fields")}>
          <THead><TR><TH>Name</TH><TH>Format</TH><TH>Help text</TH><TH>Status</TH>{canManage ? <TH className="text-right">Actions</TH> : null}</TR></THead>
          <TBody>
            {fields.map((field) => (
              <TR key={field.id}>
                <TD className="font-medium">{field.name}</TD>
                <TD>{CUSTOM_FIELD_FORMAT_LABELS[field.format as CustomFieldFormat]}</TD>
                <TD className="max-w-72 truncate">{field.helpText ?? "None"}</TD>
                <TD>{field.isActive ? "Active" : "Inactive"}</TD>
                {canManage ? (
                  <TD className="text-right">
                    <div className="flex justify-end gap-1">
                      <CustomFieldDialog field={{ id: field.id, name: field.name, format: field.format as CustomFieldFormat, helpText: field.helpText }} />
                      <CustomFieldToggle id={field.id} isActive={field.isActive} />
                    </div>
                  </TD>
                ) : null}
              </TR>
            ))}
          </TBody>
        </Table>
      </section>

      <section aria-label="Fieldsets">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">Fieldsets</h2>
            <p className="text-sm text-muted-foreground">Groups of custom fields. Attach one to an asset model.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
          <ListSearch total={allSets.length} query={setsQ} placeholder="Search fieldset or field" paramName="sets-q" pageParam="sets-page" />
          {canManage ? <FieldSetDialog customFields={activeFields} /> : null}
        </div>
        </div>
        <Table pinLast pageParam="sets-page" empty={noRows(fieldSets, setsQ, "fieldsets")}>
          <THead><TR><TH>Fieldset</TH><TH>Fields</TH><TH>Models</TH><TH>Status</TH>{canManage ? <TH className="text-right">Actions</TH> : null}</TR></THead>
          <TBody>
            {fieldSets.map((fieldSet) => (
              <TR key={fieldSet.id}>
                <TD className="font-medium">{fieldSet.name}</TD>
                <TD className="max-w-96">
                  <NameList title="Other fields" items={fieldSet.fields.map((f) => `${f.customField.name}${f.required ? "*" : ""}`)} />
                </TD>
                <TD>{fieldSet._count.models}</TD>
                <TD>{fieldSet.isActive ? "Active" : "Inactive"}</TD>
                {canManage ? (
                  <TD className="text-right">
                    <div className="flex justify-end gap-1">
                      <FieldSetDialog
                        customFields={activeFields}
                        fieldSet={{ id: fieldSet.id, name: fieldSet.name, fields: fieldSet.fields.map((f) => ({ customFieldId: f.customFieldId, required: f.required })) }}
                      />
                      <FieldSetToggle id={fieldSet.id} isActive={fieldSet.isActive} />
                    </div>
                  </TD>
                ) : null}
              </TR>
            ))}
          </TBody>
        </Table>
      </section>
    </div>
  );
}

async function ContractCategoriesTab({ q }: { q?: string }) {
  const items = await db.catalogItem.findMany({
    where: { deletedAt: null, kind: "CONTRACT_CATEGORY" },
    orderBy: { name: "asc" },
    select: { id: true, kind: true, name: true, parentId: true, isActive: true },
  });
  return (
    <CatalogSection
      kind="CONTRACT_CATEGORY"
      title="Contract categories"
      description="Selectable when creating contracts."
      items={searchRows(items, q, (item) => [item.name])}
      total={items.length}
      query={q}
    />
  );
}

/** How applications talk to each other: FIAS, OHIP, API, email, SFTP upload... (Doc 08). */
async function IntegrationTypesTab({ q }: { q?: string }) {
  const items = await db.catalogItem.findMany({
    where: { deletedAt: null, kind: "INTEGRATION_TYPE" },
    orderBy: { name: "asc" },
    select: { id: true, kind: true, name: true, parentId: true, isActive: true },
  });
  return (
    <CatalogSection
      kind="INTEGRATION_TYPE"
      title="Integration types"
      description="How one application talks to another, such as FIAS or SFTP."
      items={searchRows(items, q, (item) => [item.name])}
      total={items.length}
      query={q}
    />
  );
}

/** Ticket categories and the reopen window (Doc 26). */
async function TicketsTab({ q, canManage }: { q?: string; canManage: boolean }) {
  const [all, settings] = await Promise.all([
    db.ticketCategory.findMany({
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      include: { _count: { select: { tickets: true } } },
    }),
    getSetting<{ reopenDays: number }>(SETTING_KEYS.TICKET_SETTINGS),
  ]);
  const categories = searchRows(all, q, (c) => [c.name]);
  const kindLabel = { STANDARD: "", APPLICATIONS: "Then pick the application", OTHER: "Then type the topic" } as const;
  return (
    <div className="space-y-8">
      <section aria-label="Ticket categories">
        <div className="mb-3 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">Ticket categories</h2>
            <p className="text-sm text-muted-foreground">What people pick when they report a problem, in this order.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
          <ListSearch total={all.length} query={q} placeholder="Search ticket categories" />
          {canManage ? <TicketCategoryDialog /> : null}
        </div>
        </div>
        <Table pinLast pageParam="page" empty={noRows(categories, q, "ticket categories")}>
          <THead><TR><TH>Category</TH><TH>Tickets</TH><TH>Status</TH>{canManage ? <TH className="text-right">Actions</TH> : null}</TR></THead>
          <TBody>
            {categories.map((category) => (
              <TR key={category.id}>
                <TD>
                  <span className="font-medium">{category.name}</span>
                  {kindLabel[category.kind] ? <p className="text-xs text-muted-foreground">{kindLabel[category.kind]}</p> : null}
                </TD>
                <TD className="tabular-nums">{category._count.tickets}</TD>
                <TD>{category.isActive ? "Shown" : "Hidden"}</TD>
                {canManage ? (
                  <TD>
                    <TicketCategoryRowActions
                      category={{ id: category.id, name: category.name, isActive: category.isActive }}
                      first={category.id === all[0]?.id}
                      last={category.id === all.at(-1)?.id}
                      used={category._count.tickets > 0}
                    />
                  </TD>
                ) : null}
              </TR>
            ))}
          </TBody>
        </Table>
      </section>
      <section aria-label="Reopening">
        <h2 className="mb-3 text-base font-semibold">Reopening</h2>
        <TicketSettingsForm reopenDays={settings.reopenDays} canManage={canManage} />
      </section>
    </div>
  );
}

/** The Telegram bot for tickets (Doc 26). */
async function TelegramTab({ canManage }: { canManage: boolean }) {
  const [config, chats, companies, status, linked] = await Promise.all([
    getTelegramConfig(),
    availableChats(),
    db.company.findMany({ where: { isActive: true, deletedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    readListenerStatus(),
    db.telegramLink.count(),
  ]);
  const connected = !!config.tokenCiphertext && !!config.botUsername;
  const fresh = status && Date.now() - new Date(status.at).getTime() < 3 * 60_000;
  let health: { text: string; tone: string } | null = null;
  if (connected && config.enabled) {
    if (status && !status.ok && fresh) health = { text: status.error ?? "Telegram is not answering.", tone: "text-danger" };
    else if (status?.ok && fresh) health = { text: `Listening for messages. ${linked} ${linked === 1 ? "person has" : "people have"} linked Telegram.`, tone: "text-muted-foreground" };
    else health = { text: "Not listening. Check that the worker is running.", tone: "text-danger" };
  }
  return (
    <div className="space-y-8">
      <section aria-label="Bot">
        <h2 className="text-base font-semibold">Bot</h2>
        <p className="mb-3 text-sm text-muted-foreground">
          New tickets are posted to your IT group with an Acknowledge button. The rest happens in each person&apos;s private chat with the bot.
        </p>
        <TelegramTokenForm botUsername={connected ? config.botUsername! : null} canManage={canManage} />
        {health ? <p className={`mt-2 text-sm ${health.tone}`}>{health.text}</p> : null}
      </section>
      {connected ? (
        <section aria-label="Chats">
          <h2 className="mb-3 text-base font-semibold">Chats</h2>
          <TelegramChatsForm
            key={JSON.stringify([config.enabled, config.defaultChatId, config.chats])}
            topics={config.topics ?? {}}
            enabled={config.enabled}
            defaultChatId={config.defaultChatId ?? null}
            chats={config.chats}
            companies={companies}
            available={chats}
            canManage={canManage}
          />
        </section>
      ) : null}
    </div>
  );
}

/** Infrastructure device types (Doc 24). Global: every company picks from the same list. */
async function DeviceTypesTab({ q, canManage }: { q?: string; canManage: boolean }) {
  const all = await db.infraDeviceType.findMany({
    where: { deletedAt: null },
    orderBy: [{ kind: "asc" }, { sortOrder: "asc" }, { name: "asc" }],
    include: { _count: { select: { devices: { where: { deletedAt: null } } } } },
  });
  const types = searchRows(all, q, (t) => [t.name]);
  return (
    <section aria-label="Device types">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">Device types</h2>
          <p className="text-sm text-muted-foreground">Kinds of network devices and servers.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ListSearch total={all.length} query={q} placeholder="Search device types" />
          {canManage ? <DeviceTypeDialog /> : null}
        </div>
      </div>
      <Table pinLast pageParam="page" empty={noRows(types, q, "device types")}>
        <THead><TR><TH>Type</TH><TH>Listed under</TH><TH>Devices</TH><TH>Status</TH>{canManage ? <TH className="text-right">Actions</TH> : null}</TR></THead>
        <TBody>
          {types.map((type) => (
            <TR key={type.id}>
              <TD className="font-medium">{type.name}</TD>
              <TD>{type.kind === "NETWORK" ? "Network devices" : "Servers & hosts"}</TD>
              <TD className="tabular-nums">{type._count.devices}</TD>
              <TD>{type.isActive ? "Active" : "Inactive"}</TD>
              {canManage ? (
                <TD className="text-right">
                  <div className="flex items-center justify-end gap-1">
                    <DeviceTypeDialog type={{ id: type.id, name: type.name, kind: type.kind }} />
                    <DeviceTypeToggle id={type.id} isActive={type.isActive} />
                    {type._count.devices === 0 ? (
                      <DeleteButton action={deleteDeviceTypeAction} id={type.id} entityLabel={type.name} successMessage="Device type deleted." />
                    ) : null}
                  </div>
                </TD>
              ) : null}
            </TR>
          ))}
        </TBody>
      </Table>
    </section>
  );
}

async function CurrenciesTab({ q, canManage }: { q?: string; canManage: boolean }) {
  const [currencies, general] = await Promise.all([
    db.currency.findMany({ where: { deletedAt: null }, orderBy: { code: "asc" } }),
    getSetting<{ defaultCurrency?: string }>(SETTING_KEYS.GENERAL),
  ]);
  const base = general.defaultCurrency ?? "USD";
  const shown = searchRows(currencies, q, (c) => [c.code, c.name]);
  return (
    <section aria-label="Currencies">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">Currencies</h2>
          <p className="text-sm text-muted-foreground">
            Base currency is <span className="font-medium">{base}</span>. Rates express the value of one unit in the base currency; contract totals convert to the base.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ListSearch total={currencies.length} query={q} placeholder="Search code or name" />
          {canManage ? <CurrencyDialog /> : null}
        </div>
      </div>
      {canManage ? (
        <div className="mb-4">
          <BaseCurrencyForm current={base} currencies={currencies.filter((c) => c.isActive).map((c) => ({ code: c.code, name: c.name }))} />
        </div>
      ) : null}
      <Table pinLast pageParam="page" empty={noRows(shown, q, "currencies")}>
        <THead><TR><TH>Code</TH><TH>Name</TH><TH>Rate to base</TH><TH>Base</TH><TH>Status</TH>{canManage ? <TH className="text-right">Actions</TH> : null}</TR></THead>
        <TBody>
          {shown.map((currency) => (
            <TR key={currency.id}>
              <TD className="font-medium">{currency.code}</TD>
              <TD>{currency.name}</TD>
              <TD>{Number(currency.rateToBase).toLocaleString(undefined, { maximumFractionDigits: 6 })}</TD>
              <TD>{currency.code === base ? "Base" : ""}</TD>
              <TD>{currency.isActive ? "Active" : "Inactive"}</TD>
              {canManage ? (
                <TD className="text-right">
                  <div className="flex justify-end gap-1">
                    <CurrencyDialog currency={{ id: currency.id, code: currency.code, name: currency.name, rateToBase: Number(currency.rateToBase) }} />
                    <CurrencyToggle id={currency.id} isActive={currency.isActive} />
                  </div>
                </TD>
              ) : null}
            </TR>
          ))}
        </TBody>
      </Table>
    </section>
  );
}

/** Asset categories are global, so this tab is not company-scoped. */
async function AssetCategoriesTab({ q, canManage, scope }: { q?: string; canManage: boolean; scope: ReturnType<typeof companyWhere> }) {
  const [all, workflows] = await Promise.all([
    db.assetCategory.findMany({
      where: { deletedAt: null },
      orderBy: { name: "asc" },
      include: { _count: { select: { assets: { where: { deletedAt: null, ...scope } } } } },
    }),
    db.workflow.findMany({
      where: { deletedAt: null, isActive: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
  ]);
  const categories = searchRows(all, q, (c) => [c.name]);
  return (
    <section aria-label="Asset categories">
      <div className="mb-3 flex flex-wrap items-center justify-end gap-2">
        <ListSearch total={all.length} query={q} placeholder="Search asset categories" />
        {canManage ? <CategoryDialog workflows={workflows} /> : null}
      </div>
      <Table pinLast pageParam="page" empty={noRows(categories, q, "asset categories")}>
        <THead>
          <TR>
            <TH>Category</TH><TH>Approval chain</TH><TH>Handover ack.</TH><TH>Clearance</TH><TH>Assets</TH><TH>Status</TH>
            {canManage ? <TH className="text-right">Actions</TH> : null}
          </TR>
        </THead>
        <TBody>
          {categories.map((category) => (
            <TR key={category.id}>
              <TD className="font-medium">
                <Link href={`/settings/categories/${category.id}`} className="hover:underline">{category.name}</Link>
              </TD>
              <TD>
                {category.workflowId ? (
                  workflows.find((workflow) => workflow.id === category.workflowId)?.name ?? "Unknown chain"
                ) : (
                  <span className="text-muted-foreground">Form&apos;s chain</span>
                )}
              </TD>
              <TD>{category.requireHandoverAcceptance ? "Required" : "None"}</TD>
              <TD>{category.requireClearanceRecovery ? "Required" : "None"}</TD>
              <TD>{category._count.assets}</TD>
              <TD>{category.isActive ? "Active" : "Inactive"}</TD>
              {canManage ? (
                <TD className="text-right">
                  <div className="flex items-center justify-end gap-1">
                    <CategoryDialog
                      workflows={workflows}
                      category={{
                        id: category.id,
                        name: category.name,
                        description: category.description,
                        workflowId: category.workflowId,
                        requireHandoverAcceptance: category.requireHandoverAcceptance,
                        requireClearanceRecovery: category.requireClearanceRecovery,
                      }}
                    />
                    <AssetCategoryToggle id={category.id} isActive={category.isActive} />
                  </div>
                </TD>
              ) : null}
            </TR>
          ))}
        </TBody>
      </Table>
    </section>
  );
}

async function LocationsTab({
  q,
  canManage,
  isGlobalAdmin,
  companyIds,
}: {
  q?: string;
  canManage: boolean;
  isGlobalAdmin: boolean;
  companyIds: string[];
}) {
  const [all, companies] = await Promise.all([
    db.location.findMany({
      where: { deletedAt: null, ...(isGlobalAdmin ? {} : { companyId: { in: companyIds } }) },
      orderBy: { name: "asc" },
      include: {
        company: { select: { name: true } },
        parent: { select: { name: true } },
        // Assets of other companies may sit here; count only those the user covers.
        _count: { select: { assets: { where: { deletedAt: null, ...(isGlobalAdmin ? {} : { companyId: { in: companyIds } }) } } } },
      },
    }),
    db.company.findMany({
      where: { deletedAt: null, isActive: true, ...(isGlobalAdmin ? {} : { id: { in: companyIds } }) },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
  ]);
  // Only top-level locations can be a parent (one-level sub-locations).
  const parentOptions = all
    .filter((location) => !location.parentId)
    .map((location) => ({ id: location.id, name: location.name, companyId: location.companyId }));
  const locations = searchRows(all, q, (l) => [l.name, l.parent?.name, l.code, l.company.name]);
  return (
    <section aria-label="Asset locations">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Where assets are kept, such as offices and stores.</p>
        <div className="flex flex-wrap items-center gap-2">
          <ListSearch total={all.length} query={q} placeholder="Search location or company" />
          {canManage ? <OrgEntityDialog entity="location" companies={companies} parents={parentOptions} /> : null}
        </div>
      </div>
      <Table pinLast pageParam="page" empty={noRows(locations, q, "locations")}>
        <THead>
          <TR>
            <TH>Location</TH><TH>Company</TH><TH>Assets</TH><TH>Status</TH>
            {canManage ? <TH className="text-right">Actions</TH> : null}
          </TR>
        </THead>
        <TBody>
          {locations.map((location) => (
            <TR key={location.id}>
              <TD className="font-medium">
                <Link href={`/settings/locations/${location.id}`} className="hover:underline">
                  {location.parent ? `${location.parent.name} → ${location.name}` : location.name}
                </Link>
              </TD>
              <TD>{location.company.name}</TD>
              <TD>{location._count.assets}</TD>
              <TD>{location.isActive ? "Active" : "Inactive"}</TD>
              {canManage ? (
                <TD className="text-right">
                  <div className="flex justify-end gap-1">
                    <OrgEntityDialog
                      entity="location"
                      companies={companies}
                      parents={parentOptions}
                      record={{
                        id: location.id,
                        companyId: location.companyId,
                        name: location.name,
                        code: location.code,
                        description: location.description,
                        parentId: location.parentId,
                      }}
                    />
                    <ToggleActiveButton entity="location" id={location.id} isActive={location.isActive} />
                    <DeleteButton action={deleteLocationAction} id={location.id} entityLabel={location.name} successMessage="Location deleted." />
                  </div>
                </TD>
              ) : null}
            </TR>
          ))}
        </TBody>
      </Table>
    </section>
  );
}

async function GeneralTab({ canManage }: { canManage: boolean }) {
  const [branding, general, maintenance, uploadMaxMb, allowedTypes, tunnel] = await Promise.all([
    getSetting<{ systemName: string; primaryColor: string; secondaryColor: string; logoStorageKey?: string }>(
      SETTING_KEYS.BRANDING,
    ),
    getSetting<{ defaultTimezone?: string }>(SETTING_KEYS.GENERAL),
    getSetting<{ enabled: boolean; message: string }>(SETTING_KEYS.MAINTENANCE_MODE),
    getSetting<number>(SETTING_KEYS.UPLOAD_MAX_MB),
    getSetting<string[]>(SETTING_KEYS.UPLOAD_ALLOWED_TYPES),
    getTunnelStatus(),
  ]);
  const timezones: string[] = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] })
    .supportedValuesOf?.("timeZone") ?? ["UTC"];
  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
      <div className="space-y-5">
        {canManage ? <LogoUploadForm hasLogo={!!branding.logoStorageKey} /> : null}
        {canManage ? (
          <TimezoneForm current={general.defaultTimezone ?? "UTC"} timezones={timezones} />
        ) : null}
        <UploadSettingsForm current={{ maxMb: uploadMaxMb, allowedTypes }} readOnly={!canManage} />
      </div>
      <div className="space-y-5">
        {canManage ? (
          <SoftwareUpdateForm
            currentVersion={process.env.AXIVO_VERSION || "dev"}
            updaterAvailable={!!process.env.AGENT_SECRET}
          />
        ) : null}
        {canManage ? <TunnelAccessForm status={tunnel} /> : null}
        <MaintenanceForm current={maintenance} readOnly={!canManage} />
      </div>
    </div>
  );
}

async function RolesTab({ canManage }: { canManage: boolean }) {
  const roles = await listRoles();
  return (
    <div className="space-y-8">
      <Section title="Roles">
        <dl className="divide-y rounded-xl border">
          {roles.map((role) => (
            <div key={role.id} className="px-4 py-3">
              <div className="flex items-baseline justify-between gap-4">
                <dt className="font-medium">{role.name}</dt>
                <dd className="shrink-0 text-sm text-muted-foreground">
                  {role.users} {role.users === 1 ? "person" : "people"}
                </dd>
              </div>
              <dd className="mt-0.5 text-sm text-muted-foreground">{role.description}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-sm text-muted-foreground">
          A person has one role, set on their account in People. The role is what they can do; their property access,
          also set in People, is where. System Administrator always has every permission and covers every property. Staff
          only raise tickets. Neither can be changed here.
        </p>
      </Section>
      <Section title="Permissions">
        {canManage ? null : (
          <p className="mb-3 text-sm text-muted-foreground">Only a System Administrator can change these.</p>
        )}
        <RolePermissionsMatrix
          roles={roles.map(({ id, key, name, locked, permissions }) => ({ id, key, name, locked, permissions }))}
          groups={groupedPermissions()}
          canManage={canManage}
        />
      </Section>
    </div>
  );
}

async function SecurityTab({ canManage }: { canManage: boolean }) {
  const [idle, absolute, maxAttempts, cooldown, tokenExpiry, credentialExpiry, publicRate, policy] =
    await Promise.all([
      getSetting<number>(SETTING_KEYS.SESSION_IDLE_MINUTES),
      getSetting<number>(SETTING_KEYS.SESSION_ABSOLUTE_HOURS),
      getSetting<number>(SETTING_KEYS.LOGIN_MAX_ATTEMPTS),
      getSetting<number>(SETTING_KEYS.LOGIN_COOLDOWN_MINUTES),
      getSetting<number>(SETTING_KEYS.TOKEN_EXPIRY_HOURS),
      getSetting<number>(SETTING_KEYS.CREDENTIAL_SECRET_EXPIRY_HOURS),
      getSetting<number>(SETTING_KEYS.PUBLIC_FORM_RATE_PER_HOUR),
      getSetting<PasswordPolicy>(SETTING_KEYS.PASSWORD_POLICY),
    ]);
  return (
    <SecuritySettingsForm
      current={{
        sessionIdleMinutes: idle,
        sessionAbsoluteHours: absolute,
        loginMaxAttempts: maxAttempts,
        loginCooldownMinutes: cooldown,
        tokenExpiryHours: tokenExpiry,
        credentialSecretExpiryHours: credentialExpiry,
        publicFormRatePerHour: publicRate,
        passwordMinLength: policy.minLength,
      }}
      readOnly={!canManage}
    />
  );
}

async function EmailTab({ canManage }: { canManage: boolean }) {
  const config = await getSmtpConfig();
  return (
    <SmtpSettingsForm
      current={
        config
          ? {
              host: config.host,
              port: config.port,
              encryption: config.encryption,
              authMethod: config.authMethod,
              username: config.username ?? "",
              senderName: config.senderName,
              senderEmail: config.senderEmail,
              replyTo: config.replyTo ?? "",
              hasPassword: !!config.passwordCiphertext,
            }
          : null
      }
      readOnly={!canManage}
    />
  );
}

async function NotificationsTab({ canManage }: { canManage: boolean }) {
  const [
    approvalHours, implementationHours, ackHours, onRejection, onFinal,
    contractDays, licenseDays, contractAlerts, licenseAlerts,
  ] =
    await Promise.all([
      getSetting<number>(SETTING_KEYS.REMINDER_APPROVAL_HOURS),
      getSetting<number>(SETTING_KEYS.REMINDER_IMPLEMENTATION_HOURS),
      getSetting<number>(SETTING_KEYS.REMINDER_ACK_HOURS),
      getSetting<boolean>(SETTING_KEYS.NOTIFY_REQUESTER_ON_REJECTION),
      getSetting<boolean>(SETTING_KEYS.NOTIFY_REQUESTER_ON_FINAL_APPROVAL),
      getSetting<number[]>(SETTING_KEYS.CONTRACT_REMINDER_DAYS),
      getSetting<number[]>(SETTING_KEYS.LICENSE_REMINDER_DAYS),
      getSetting<string[]>(SETTING_KEYS.CONTRACT_ALERT_EMAILS),
      getSetting<string[]>(SETTING_KEYS.LICENSE_ALERT_EMAILS),
    ]);
  return (
    <NotificationSettingsForm
      current={{
        reminderApprovalHours: approvalHours,
        reminderImplementationHours: implementationHours,
        reminderAckHours: ackHours,
        notifyRequesterOnRejection: onRejection,
        notifyRequesterOnFinalApproval: onFinal,
        contractReminderDays: contractDays,
        licenseReminderDays: licenseDays,
        contractAlertEmails: contractAlerts ?? [],
        licenseAlertEmails: licenseAlerts ?? [],
      }}
      readOnly={!canManage}
    />
  );
}

async function HealthTab({ canBackup, canRestore }: { canBackup: boolean; canRestore: boolean }) {
  // Health checks (SDS Doc 02 Ch12): DB, Redis, worker heartbeat, queues, storage.
  let databaseOk = false;
  try {
    await db.$queryRaw`SELECT 1`;
    databaseOk = true;
  } catch {
    databaseOk = false;
  }
  let redisOk = false;
  try {
    const pong = await redisConnection().ping();
    redisOk = pong === "PONG";
  } catch {
    redisOk = false;
  }
  const [queued, failed, activeSessions, recentWorkerEvent, storageDocs] = await Promise.all([
    db.notification.count({ where: { status: "QUEUED" } }),
    db.notification.count({ where: { status: "FAILED" } }),
    db.session.count({ where: { revokedAt: null, absoluteExpiresAt: { gt: new Date() } } }),
    db.auditEvent.findFirst({
      where: { module: { in: ["system", "credentials"] }, eventType: { startsWith: "maintenance." } },
      orderBy: { occurredAt: "desc" },
    }),
    db.documentVersion.aggregate({ _sum: { fileSize: true }, _count: true }),
  ]);

  return (
    <div>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Database" value={databaseOk ? "Online" : "Offline"} tone={databaseOk ? "success" : "destructive"} />
        <StatCard label="Redis / queues" value={redisOk ? "Online" : "Offline"} tone={redisOk ? "success" : "destructive"} />
        <StatCard label="Queued emails" value={queued} tone={queued > 20 ? "warning" : "default"} />
        <StatCard label="Failed emails" value={failed} tone={failed > 0 ? "destructive" : "default"} />
      </div>
      <div className="mt-4 grid grid-cols-2 gap-4 lg:grid-cols-3">
        <StatCard label="Active portal sessions" value={activeSessions} />
        <StatCard
          label="Last maintenance job"
          value={recentWorkerEvent ? formatDateTime(recentWorkerEvent.occurredAt) : "No record yet"}
          hint={recentWorkerEvent?.action}
          tone={recentWorkerEvent ? "default" : "warning"}
        />
        <StatCard
          label="Document storage"
          value={`${(((storageDocs._sum.fileSize ?? 0) / 1024 / 1024)).toFixed(1)} MB`}
          hint={countOf(storageDocs._count, "stored file version")}
        />
      </div>
      {canBackup ? (
        <div className="mt-6 max-w-xl">
          <BackupRestore canRestore={canRestore} />
        </div>
      ) : null}
    </div>
  );
}

async function SessionsTab({ q, canManage, currentSessionId }: { q?: string; canManage: boolean; currentSessionId: string }) {
  const live = { revokedAt: null, absoluteExpiresAt: { gt: new Date() } };
  // The latest 100 are listed, so the search asks the database: it finds older ones too.
  const [total, sessions] = await Promise.all([
    db.session.count({ where: live }),
    db.session.findMany({
      where: {
        ...live,
        AND: searchWords(q).map((word) => {
          const contains = { contains: word, mode: "insensitive" as const };
          return {
            OR: [
              { ipAddress: contains },
              { systemUser: { username: contains } },
              { systemUser: { person: { firstName: contains } } },
              { systemUser: { person: { lastName: contains } } },
            ],
          };
        }),
      },
      orderBy: { lastActivityAt: "desc" },
      include: { systemUser: { include: { person: true } } },
      take: 100,
    }),
  ]);
  return (
    <div className="space-y-3">
      <ListSearch total={total} query={q} placeholder="Search user or IP address" />
      <Table pinLast pageParam="page" empty={noRows(sessions, q, "sessions")}>
        <THead>
          <TR>
            <TH>User</TH><TH>IP address</TH><TH>Signed in</TH><TH>Last activity</TH><TH>Expires</TH>
            {canManage ? <TH className="text-right">Actions</TH> : null}
          </TR>
        </THead>
        <TBody>
          {sessions.map((session) => (
            <TR key={session.id}>
              <TD>
                <span className="font-medium">{session.systemUser.username}</span>
                <p className="text-xs text-muted-foreground">{fullName(session.systemUser.person)}</p>
              </TD>
              <TD className="font-mono text-xs">{session.ipAddress ?? "None"}</TD>
              <TD className="text-xs">{formatDateTime(session.createdAt)}</TD>
              <TD className="text-xs">{formatDateTime(session.lastActivityAt)}</TD>
              <TD className="text-xs">
                {session.absoluteExpiresAt.getUTCFullYear() >= 9999
                  ? "Never expires"
                  : formatDateTime(session.absoluteExpiresAt)}
              </TD>
              {canManage ? (
                <TD className="text-right">
                  {session.id === currentSessionId ? (
                    <span className="text-xs text-muted-foreground">Current session</span>
                  ) : (
                    <ForceLogoutButton sessionId={session.id} name={fullName(session.systemUser.person)} />
                  )}
                </TD>
              ) : null}
            </TR>
          ))}
        </TBody>
      </Table>
    </div>
  );
}
