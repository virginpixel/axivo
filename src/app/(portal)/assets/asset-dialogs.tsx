"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Plus, Copy, UserPlus, Undo2, Wrench, Trash2, ClipboardCheck, Ban } from "lucide-react";
import { NameList } from "@/shared/ui/name-list";
import { ActionMenu, ActionMenuItem } from "@/shared/ui/dropdown";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  createAssetAction,
  updateAssetAction,
  setAssetStatusAction,
  createAssetCategoryAction,
  updateAssetCategoryAction,
  assignAssetAction,
  returnAssetAction,
  createMaintenanceAction,
  setMaintenanceStatusAction,
  deleteAssetAction,
  startClearanceAction,
  verifyClearanceItemAction,
  completeClearanceAction,
  cancelClearanceAction,
  leaveSharedAccountAction,
  undoClearanceItemAction,
  removeClearanceItemAction,
} from "@/modules/assets/actions";
import {
  quickCreateManufacturerAction,
  quickCreateAssetModelAction,
  quickCreateCategoryAction,
  quickCreateLocationAction,
  quickCreateCurrencyAction,
} from "@/modules/catalogs/actions";
import { VendorPicker } from "@/shared/ui/vendor-picker";
import { useAction } from "@/shared/ui/use-action";
import { useToast } from "@/shared/ui/toast";
import { Button } from "@/shared/ui/button";
import { Input, Select, Textarea, Label, FieldError, HelperText } from "@/shared/ui/input";
import { Combobox } from "@/shared/ui/combobox";
import { PersonPicker } from "@/shared/ui/person-picker";
import { PersonMultiPicker } from "@/shared/ui/person-multi-picker";
import { NO_CHECKS, ResetChecks, resetConfirmed, Tick, type Checks } from "../licenses/shared-accounts/account-checks";
import { Dialog, DialogContent, DialogTrigger } from "@/shared/ui/dialog";
import { Badge, StatusBadge } from "@/shared/ui/badge";
import { CUSTOM_FIELD_PLACEHOLDERS, type CustomFieldFormat } from "@/modules/catalogs/format";
import { cn, countOf, todayForInput } from "@/shared/utils";
import { CancelAssignmentDialog } from "./cancel-assignment";
import type { ActionResult } from "@/shared/errors";

/** Wrap a quick-create action into the Combobox onCreate contract, toasting failures. */
function useCreateHandler() {
  const { toast } = useToast();
  return function handler(fn: (label: string) => Promise<ActionResult<{ value: string; label: string }>>) {
    return async (label: string) => {
      const result = await fn(label);
      if (result.ok) return result.data;
      toast("error", result.error);
      return null;
    };
  };
}

interface Company { id: string; name: string; currency?: string }
interface Category { id: string; name: string }
interface LocationOption { id: string; name: string; companyId: string; companyName: string }
interface PersonOption { id: string; name: string; hint?: string }
interface DepartmentOption { id: string; name: string; companyId: string; companyName: string }

/**
 * Equipment used by a whole team (a back-office printer, a department phone) is
 * held by the department itself, so it is not tied to whoever happens to use it.
 * Both choices lead to one assignment, so they share one control.
 */
function HolderKindToggle({
  value,
  onChange,
  departmentDisabledReason,
}: {
  value: "person" | "department";
  onChange: (value: "person" | "department") => void;
  departmentDisabledReason?: string;
}) {
  return (
    <div className="mb-2 inline-flex rounded-full border bg-muted/40 p-0.5 text-sm">
      {(["person", "department"] as const).map((kind) => (
        <button
          key={kind}
          type="button"
          onClick={() => onChange(kind)}
          disabled={kind === "department" && !!departmentDisabledReason}
          title={kind === "department" ? departmentDisabledReason : undefined}
          aria-pressed={value === kind}
          className={cn(
            "rounded-full px-3 py-1 transition-colors disabled:cursor-not-allowed disabled:opacity-50",
            value === kind ? "bg-card font-medium shadow-sm" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {kind === "person" ? "Employee" : "Department"}
        </button>
      ))}
    </div>
  );
}

export interface AssetCategoryRecord {
  id: string;
  name: string;
  description: string | null;
  workflowId: string | null;
  requireHandoverAcceptance: boolean;
  requireClearanceRecovery: boolean;
}

/** Categories are global, so this dialog has no company selector. */
export function CategoryDialog({
  workflows = [],
  category,
}: {
  workflows?: { id: string; name: string }[];
  /** Present when editing an existing category rather than creating one. */
  category?: AssetCategoryRecord;
}) {
  const { run, loading, fieldErrors, setFieldErrors } = useAction();
  const [open, setOpen] = useState(false);
  const initial = () => ({
    workflowId: category?.workflowId ?? "",
    name: category?.name ?? "",
    description: category?.description ?? "",
    requireHandoverAcceptance: category?.requireHandoverAcceptance ?? true,
    requireClearanceRecovery: category?.requireClearanceRecovery ?? true,
  });
  const [form, setForm] = useState(initial);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // A closed dialog keeps what was typed, so every opening starts afresh.
        if (next) {
          setForm(initial());
          setFieldErrors({});
        }
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        {category ? (
          <Button variant="ghost" size="icon" aria-label={`Edit ${category.name}`} title="Edit category">
            <Pencil className="h-4 w-4" />
          </Button>
        ) : (
          <Button variant="outline" size="sm">
            <Plus className="h-4 w-4" /> New category
          </Button>
        )}
      </DialogTrigger>
      <DialogContent title={category ? `Edit category: ${category.name}` : "New asset category"}>
        <div className="space-y-3">
          <div>
            <Label htmlFor="cat-name" required>Category name</Label>
            <Input id="cat-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Laptop, Mobile Phone, SIM Card" />
            <FieldError message={fieldErrors.name} />
          </div>
          <div>
            <Label htmlFor="cat-description">Description</Label>
            <Textarea id="cat-description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </div>
          <div>
            <Label htmlFor="cat-workflow">Approval chain</Label>
            <Select id="cat-workflow" value={form.workflowId}
              onChange={(e) => setForm({ ...form, workflowId: e.target.value })}>
              <option value="">Use the form&apos;s approval chain</option>
              {workflows.map((workflow) => (
                <option key={workflow.id} value={workflow.id}>{workflow.name}</option>
              ))}
            </Select>
            <HelperText>
              Requests for this kind of asset go to this chain, even from an all-in-one form. A chain with only an implementation step sends them straight to IT.
            </HelperText>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.requireHandoverAcceptance}
              onChange={(e) => setForm({ ...form, requireHandoverAcceptance: e.target.checked })} className="h-4 w-4" />
            Require electronic handover acknowledgement
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.requireClearanceRecovery}
              onChange={(e) => setForm({ ...form, requireClearanceRecovery: e.target.checked })} className="h-4 w-4" />
            Require recovery during clearance
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button
              loading={loading}
              onClick={() => {
                const payload = {
                  // Empty means "use the form's chain" and must be sent, not
                  // omitted, so an existing override can be cleared.
                  workflowId: form.workflowId || null,
                  name: form.name,
                  description: form.description || undefined,
                  requireHandoverAcceptance: form.requireHandoverAcceptance,
                  requireClearanceRecovery: form.requireClearanceRecovery,
                };
                run(
                  () =>
                    category
                      ? updateAssetCategoryAction(category.id, payload)
                      : createAssetCategoryAction(payload),
                  {
                    successMessage: category ? "Category updated." : "Category created.",
                    onSuccess: () => setOpen(false),
                  },
                );
              }}
            >
              {category ? "Save changes" : "Create category"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export interface AssetFormRecord {
  id: string;
  companyId: string;
  categoryId: string;
  name: string;
  assetTag: string | null;
  serialNumber: string | null;
  manufacturer: string | null;
  model: string | null;
  locationId: string | null;
  /** Named here because the list may leave it out: disabled, or not a company the user covers. */
  locationName: string | null;
  vendorId: string | null;
  purchaseDate: string | null;
  purchasePrice: number | null;
  currency: string | null;
  warrantyExpiry: string | null;
  notes: string | null;
  status: string;
  isShared: boolean;
  customFields: Record<string, string> | null;
}

export interface AssetModelOption {
  name: string;
  manufacturer: string | null;
  fields: { customFieldId: string; name: string; format: CustomFieldFormat; required: boolean; helpText: string | null }[];
}

export interface AssetCatalogs {
  manufacturers: { name: string }[];
  models: AssetModelOption[];
  vendors: { id: string; name: string }[];
  currencies?: { code: string; name: string }[];
}

export function AssetDialog({
  companies,
  categories,
  locations,
  catalogs,
  people = [],
  departments = [],
  asset,
  cloneFrom,
  triggerIcon,
  open: controlledOpen,
  onOpenChange,
  hideTrigger,
}: {
  companies: Company[];
  categories: Category[];
  locations: LocationOption[];
  catalogs: AssetCatalogs;
  people?: PersonOption[];
  departments?: DepartmentOption[];
  asset?: AssetFormRecord;
  cloneFrom?: AssetFormRecord;
  triggerIcon?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideTrigger?: boolean;
}) {
  const { run, loading, fieldErrors, setFieldErrors } = useAction();
  const createHandler = useCreateHandler();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = controlledOpen ?? uncontrolledOpen;
  const setOpen = onOpenChange ?? setUncontrolledOpen;
  const [assignPersonId, setAssignPersonId] = useState("");
  const [assignDepartmentId, setAssignDepartmentId] = useState("");
  const [assignHolderKind, setAssignHolderKind] = useState<"person" | "department">("person");
  // Clone reuses the shared fields (company/category/manufacturer/model/vendor/
  // location/purchase/warranty/notes) but leaves the per-unit ones (name,
  // serial, tag, model fields) blank so each new record gets its own. Units
  // bought in a batch were bought on one invoice, so the purchase details carry
  // over with the rest.
  const base = asset ?? cloneFrom;
  const initial = () => ({
    companyId: base?.companyId ?? companies[0]?.id ?? "",
    categoryId: base?.categoryId ?? "",
    name: asset?.name ?? "",
    assetTag: asset?.assetTag ?? "",
    serialNumber: asset?.serialNumber ?? "",
    manufacturer: base?.manufacturer ?? "",
    model: base?.model ?? "",
    // A copy is a new asset, so it cannot take a location that is not offered.
    locationId: asset?.locationId ?? (locations.some((l) => l.id === cloneFrom?.locationId) ? cloneFrom!.locationId! : ""),
    vendorId: base?.vendorId ?? "",
    purchaseDate: base?.purchaseDate ?? "",
    purchasePrice: base?.purchasePrice != null ? String(base.purchasePrice) : "",
    // The company's currency is a starting point for a NEW asset only. On an
    // edit it would quietly stamp a currency onto an asset that never had one -
    // a change nobody chose, recorded in the audit trail as if they had.
    currency: asset
      ? asset.currency ?? ""
      : base?.currency ??
        companies.find((company) => company.id === (base?.companyId ?? companies[0]?.id))?.currency ??
        "",
    warrantyExpiry: base?.warrantyExpiry ?? "",
    notes: base?.notes ?? "",
    isShared: base?.isShared ?? false,
  });
  const [form, setForm] = useState(initial);
  const [customFields, setCustomFields] = useState<Record<string, string>>(asset?.customFields ?? {});
  // Every opening starts afresh. The row menu opens this from outside, so it
  // follows "open" itself.
  useEffect(() => {
    if (!open) return;
    setForm(initial());
    setCustomFields(asset?.customFields ?? {});
    setAssignPersonId("");
    setAssignDepartmentId("");
    setAssignHolderKind("person");
    setFieldErrors({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  // Any location the user covers, the asset's own company first. The others name
  // their company: "IT" exists in every property.
  const locationChoices = [...locations]
    .sort((a, b) => Number(b.companyId === form.companyId) - Number(a.companyId === form.companyId))
    .map((location) => ({
      value: location.id,
      label: location.companyId === form.companyId ? location.name : `${location.name} (${location.companyName})`,
    }));
  if (asset?.locationId && asset.locationName && !locations.some((location) => location.id === asset.locationId)) {
    locationChoices.push({ value: asset.locationId, label: asset.locationName });
  }
  const manufacturerModels = catalogs.models.filter(
    (model) => !form.manufacturer || model.manufacturer === form.manufacturer || !model.manufacturer,
  );
  const selectedModel = catalogs.models.find((model) => model.name === form.model);
  const modelFields = selectedModel?.fields ?? [];

  async function submit(addAnother = false) {
    const payload = {
      companyId: form.companyId,
      categoryId: form.categoryId,
      name: form.name,
      assetTag: form.assetTag || undefined,
      serialNumber: form.serialNumber || undefined,
      manufacturer: form.manufacturer || undefined,
      model: form.model || undefined,
      locationId: form.locationId || undefined,
      vendorId: form.vendorId,
      purchaseDate: form.purchaseDate,
      // An empty box clears the price; a typed one is a number, not a string.
      purchasePrice: form.purchasePrice === "" ? null : Number(form.purchasePrice),
      currency: form.currency,
      warrantyExpiry: form.warrantyExpiry,
      notes: form.notes || undefined,
      isShared: form.isShared,
      customFields: modelFields.length > 0 ? customFields : undefined,
    };
    if (asset) {
      await run(() => updateAssetAction(asset.id, payload), { successMessage: "Asset updated.", onSuccess: () => setOpen(false) });
      return;
    }
    const assignTo =
      assignHolderKind === "department"
        ? assignDepartmentId && { departmentId: assignDepartmentId }
        : assignPersonId && { personId: assignPersonId };
    await run(() => createAssetAction(payload), {
      successMessage: assignTo ? "Asset created and assigned." : "Asset created.",
      onSuccess: async (data) => {
        if (assignTo) {
          await assignAssetAction({ assetId: data.id, ...assignTo });
        }
        if (addAnother) {
          setAssignPersonId("");
          setAssignDepartmentId("");
          // Keep the shared fields; clear the per-unit ones for the next unit.
          setForm((current) => ({ ...current, name: "", assetTag: "", serialNumber: "" }));
          setCustomFields({});
        } else {
          setOpen(false);
        }
      },
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {hideTrigger ? null : (
        <DialogTrigger asChild>
          {asset ? (
            <Button variant="ghost" size="icon" aria-label={`Edit ${asset.name}`}>
              <Pencil className="h-4 w-4" />
            </Button>
          ) : cloneFrom ? (
            <Button variant="ghost" size="icon" aria-label={`Clone ${cloneFrom.name}`} title="Clone">
              <Copy className="h-4 w-4" />
            </Button>
          ) : triggerIcon ? (
            <Button variant="ghost" size="icon" aria-label="New asset">
              <Plus className="h-4 w-4" />
            </Button>
          ) : (
            <Button size="sm">
              <Plus className="h-4 w-4" /> New asset
            </Button>
          )}
        </DialogTrigger>
      )}
      <DialogContent
        title={asset ? `Edit asset: ${asset.name}` : cloneFrom ? `New asset (cloned from ${cloneFrom.name})` : "New asset"}
        wide
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor="asset-company" required>Company</Label>
            <Combobox
              id="asset-company" value={form.companyId} disabled={!!asset}
              options={companies.map((company) => ({ value: company.id, label: company.name }))}
              onChange={(value) => setForm({ ...form, companyId: value, categoryId: "", locationId: "" })}
            />
            {asset ? (
              <HelperText>Use Transfer on the asset page to move it to another company.</HelperText>
            ) : null}
          </div>
          <div>
            <Label htmlFor="asset-category" required>Category</Label>
            <Combobox
              id="asset-category" value={form.categoryId}
              placeholder="Select category"
              options={categories.map((category) => ({ value: category.id, label: category.name }))}
              onChange={(value) => setForm({ ...form, categoryId: value })}
              onCreate={createHandler((label) => quickCreateCategoryAction(label))}
              createNoun="category"
            />
          </div>
          <div>
            <Label htmlFor="asset-name" required>Asset name</Label>
            <Input id="asset-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder={'e.g. "Front Desk Laptop 1"'} />
            <FieldError message={fieldErrors.name} />
          </div>
          <div>
            <Label htmlFor="asset-tag">Asset tag (optional)</Label>
            <Input id="asset-tag" value={form.assetTag} onChange={(e) => setForm({ ...form, assetTag: e.target.value })} />
            <FieldError message={fieldErrors.assetTag} />
          </div>
          <div>
            <Label htmlFor="asset-manufacturer">Manufacturer</Label>
            <Combobox
              id="asset-manufacturer" value={form.manufacturer}
              placeholder="Select manufacturer" emptyLabel="None"
              options={catalogs.manufacturers.map((manufacturer) => ({ value: manufacturer.name, label: manufacturer.name }))}
              onChange={(value) => setForm({ ...form, manufacturer: value, model: "" })}
              onCreate={createHandler(quickCreateManufacturerAction)}
              createNoun="manufacturer"
            />
            <HelperText>Not listed? Type the name to add it.</HelperText>
          </div>
          <div>
            <Label htmlFor="asset-model">Model</Label>
            <Combobox
              id="asset-model" value={form.model}
              placeholder="Select model" emptyLabel="None"
              options={manufacturerModels.map((model) => ({ value: model.name, label: model.name }))}
              onChange={(value) => setForm({ ...form, model: value })}
              onCreate={createHandler(quickCreateAssetModelAction)}
              createNoun="model"
            />
            {modelFields.length > 0 ? <HelperText>This model has custom fields below.</HelperText> : null}
          </div>
          <div>
            <Label htmlFor="asset-supplier">Vendor</Label>
            <VendorPicker
              id="asset-supplier"
              value={form.vendorId}
              emptyLabel="None"
              vendors={catalogs.vendors}
              onChange={(value) => setForm((f) => ({ ...f, vendorId: value }))}
            />
          </div>
          <div>
            <Label htmlFor="asset-serial">Serial number</Label>
            <Input id="asset-serial" value={form.serialNumber} onChange={(e) => setForm({ ...form, serialNumber: e.target.value })} />
            <FieldError message={fieldErrors.serialNumber} />
          </div>
          <div>
            <Label htmlFor="asset-location">Location</Label>
            <Combobox
              id="asset-location" value={form.locationId}
              placeholder="No location" emptyLabel="No location"
              options={locationChoices}
              onChange={(value) => setForm({ ...form, locationId: value })}
              onCreate={form.companyId ? createHandler((label) => quickCreateLocationAction(form.companyId, label)) : undefined}
              createNoun="location"
            />
            <FieldError message={fieldErrors.locationId} />
          </div>
          {!asset && !cloneFrom ? (
            <div className="sm:col-span-2">
              <HolderKindToggle value={assignHolderKind} onChange={setAssignHolderKind} />
              <Label htmlFor="asset-assign">
                {assignHolderKind === "department" ? "Department (optional)" : "Assign to (optional)"}
              </Label>
              {assignHolderKind === "person" ? (
                <>
                  <PersonPicker
                    id="asset-assign"
                    value={assignPersonId}
                    companyId={form.companyId}
                    people={people}
                    placeholder="Leave unassigned"
                    onChange={setAssignPersonId}
                  />
                  <HelperText>The asset will be assigned to this employee after creation. Create a new person with the button if needed.</HelperText>
                </>
              ) : (
                <>
                  <Combobox
                    id="asset-assign"
                    value={assignDepartmentId}
                    placeholder="Leave unassigned"
                    emptyLabel="Leave unassigned"
                    options={departments.map((department) => ({
                      value: department.id,
                      label: `${department.name} · ${department.companyName}`,
                    }))}
                    onChange={setAssignDepartmentId}
                  />
                  <HelperText>For equipment the whole team uses. No individual signs for it; its department head acknowledges the handover. Departments of any company may be chosen.</HelperText>
                </>
              )}
            </div>
          ) : null}
          <div>
            <Label htmlFor="asset-purchase-date">Purchase date</Label>
            <Input
              id="asset-purchase-date"
              type="date"
              value={form.purchaseDate}
              onChange={(e) => setForm({ ...form, purchaseDate: e.target.value })}
            />
            <FieldError message={fieldErrors.purchaseDate} />
          </div>
          <div>
            <Label htmlFor="asset-warranty">Warranty expiry</Label>
            <Input id="asset-warranty" type="date" value={form.warrantyExpiry} onChange={(e) => setForm({ ...form, warrantyExpiry: e.target.value })} />
            <FieldError message={fieldErrors.warrantyExpiry} />
          </div>
          <div>
            <Label htmlFor="asset-purchase-price">Purchase price</Label>
            <Input
              id="asset-purchase-price"
              type="number"
              min={0}
              step="0.01"
              value={form.purchasePrice}
              onChange={(e) => setForm({ ...form, purchasePrice: e.target.value })}
            />
            <FieldError message={fieldErrors.purchasePrice} />
          </div>
          <div>
            <Label htmlFor="asset-currency">Currency</Label>
            <Combobox
              id="asset-currency"
              value={form.currency}
              placeholder="Select currency"
              emptyLabel="None"
              options={(catalogs.currencies ?? []).map((currency) => ({
                value: currency.code,
                label: `${currency.code} - ${currency.name}`,
              }))}
              onChange={(value) => setForm({ ...form, currency: value })}
              onCreate={createHandler(quickCreateCurrencyAction)}
              createNoun="currency"
            />
            <FieldError message={fieldErrors.currency} />
          </div>
          <div className="sm:col-span-2">
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" checked={form.isShared}
                onChange={(e) => setForm({ ...form, isShared: e.target.checked })} className="mt-0.5 h-4 w-4" />
              <span>
                Shared asset
                <span className="block text-xs text-muted-foreground">
                  Equipment used by several employees, such as a department phone. It can be
                  assigned to more than one person at a time, and each holder acknowledges their
                  own handover.
                </span>
              </span>
            </label>
          </div>
          <div className="sm:col-span-2">
            <Label htmlFor="asset-notes">Notes</Label>
            <Textarea id="asset-notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </div>
          {modelFields.length > 0 ? (
            <div className="sm:col-span-2 rounded-md border bg-muted/30 p-3">
              <p className="mb-2 label-caps text-muted-foreground">
                {selectedModel?.name} details
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {modelFields.map((field) => (
                  <div key={field.customFieldId}>
                    <Label htmlFor={`cf-${field.customFieldId}`} required={field.required}>{field.name}</Label>
                    <Input
                      id={`cf-${field.customFieldId}`}
                      value={customFields[field.customFieldId] ?? ""}
                      placeholder={CUSTOM_FIELD_PLACEHOLDERS[field.format] ?? ""}
                      onChange={(e) => setCustomFields((current) => ({ ...current, [field.customFieldId]: e.target.value }))}
                    />
                    {field.helpText ? <HelperText>{field.helpText}</HelperText> : null}
                    <FieldError message={fieldErrors[`cf_${field.customFieldId}`]} />
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          {cloneFrom ? (
            <Button
              variant="outline"
              onClick={() => submit(true)}
              loading={loading}
              disabled={!form.categoryId || !form.name.trim()}
            >
              Create &amp; add another
            </Button>
          ) : null}
          <Button onClick={() => submit(false)} loading={loading} disabled={!form.categoryId || !form.name.trim()}>
            {asset ? "Save changes" : "Create asset"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function AssetRowActions({
  asset,
  activeAssignmentId,
  activeAssignmentAcknowledged = false,
  activeMaintenanceId,
  companies,
  categories,
  locations,
  catalogs,
  people,
  departments = [],
  currentHolderIds = [],
  heldByDepartment = null,
  permissions,
}: {
  asset: AssetFormRecord;
  /** Already holding this asset: offering them again would only error. */
  currentHolderIds?: string[];
  /** Name of the department currently holding it, if any; blocks other holders. */
  heldByDepartment?: string | null;
  activeAssignmentId: string | null;
  /** An acknowledged assignment can only be returned, never cancelled. */
  activeAssignmentAcknowledged?: boolean;
  activeMaintenanceId: string | null;
  companies: Company[];
  categories: Category[];
  locations: LocationOption[];
  catalogs: AssetCatalogs;
  people: PersonOption[];
  departments?: DepartmentOption[];
  permissions: { canManage: boolean; canAssign: boolean; canMaintain: boolean; canDispose: boolean };
}) {
  const router = useRouter();
  const { run, loading } = useAction();
  const [editOpen, setEditOpen] = useState(false);
  const [cloneOpen, setCloneOpen] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [maintenanceOpen, setMaintenanceOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [personId, setPersonId] = useState("");
  const [personIds, setPersonIds] = useState<string[]>([]);
  const [departmentId, setDepartmentId] = useState("");
  const [holderKind, setHolderKind] = useState<"person" | "department">("person");
  // A department holds an asset on its own: it can only take one that is free,
  // and while it holds one, nobody else may be added - not even to shared kit.
  const departmentDisabledReason = heldByDepartment
    ? `The ${heldByDepartment} department already holds this asset.`
    : currentHolderIds.length > 0
      ? "Return this asset from its current holder before giving it to a department."
      : undefined;
  const assignToDepartment = holderKind === "department" && !departmentDisabledReason;
  const blankMaintenance = { maintenanceType: "Repair", description: "", serviceProvider: "" };
  const [maintForm, setMaintForm] = useState(blankMaintenance);
  function openAssign() {
    setPersonId("");
    setPersonIds([]);
    setDepartmentId("");
    setHolderKind("person");
    setAssignOpen(true);
  }
  function openMaintenance() {
    setMaintForm(blankMaintenance);
    setMaintenanceOpen(true);
  }
  // Shared equipment keeps accepting new holders while already assigned.
  const canAssignNow =
    asset.status === "AVAILABLE" || (asset.isShared && asset.status === "ASSIGNED");

  return (
    <>
      <ActionMenu label={`Actions for ${asset.name}`}>
        {permissions.canManage ? (
          <ActionMenuItem icon={<Pencil className="h-4 w-4" />} onClick={() => setEditOpen(true)}>Edit</ActionMenuItem>
        ) : null}
        {permissions.canManage ? (
          <ActionMenuItem icon={<Copy className="h-4 w-4" />} onClick={() => setCloneOpen(true)}>Clone</ActionMenuItem>
        ) : null}
        {permissions.canAssign && canAssignNow ? (
          <ActionMenuItem icon={<UserPlus className="h-4 w-4" />} onClick={openAssign}>Assign</ActionMenuItem>
        ) : null}
        {permissions.canAssign && activeAssignmentId ? (
          <ActionMenuItem
            icon={<Undo2 className="h-4 w-4" />}
            onClick={() => run(() => returnAssetAction(activeAssignmentId), {
              successMessage: "Asset returned.",
              confirm: { title: `Return ${asset.name}?`, message: "It is marked as handed back and becomes available again.", confirmLabel: "Return" },
            })}
          >
            Return
          </ActionMenuItem>
        ) : null}
        {/* Offered alongside Return, never instead of it: assigning is not
            handing over here, so a missing handover does not make it a mistake.
            Only the person doing it knows which of the two happened. */}
        {permissions.canAssign && activeAssignmentId && !activeAssignmentAcknowledged ? (
          <ActionMenuItem icon={<Ban className="h-4 w-4" />} onClick={() => setCancelOpen(true)}>
            Cancel assignment
          </ActionMenuItem>
        ) : null}
        {permissions.canMaintain && asset.status === "UNDER_REPAIR" && activeMaintenanceId ? (
          <ActionMenuItem
            icon={<Wrench className="h-4 w-4" />}
            onClick={() =>
              run(() => setMaintenanceStatusAction(activeMaintenanceId, "COMPLETED"), {
                successMessage: "Maintenance completed; previous status restored.",
              })
            }
          >
            Complete maintenance
          </ActionMenuItem>
        ) : null}
        {permissions.canMaintain &&
        asset.status !== "DISCARDED" &&
        asset.status !== "ASSIGNED" &&
        asset.status !== "UNDER_REPAIR" ? (
          <ActionMenuItem icon={<Wrench className="h-4 w-4" />} onClick={openMaintenance}>Schedule maintenance</ActionMenuItem>
        ) : null}
        {permissions.canManage &&
        (asset.status === "UNDER_REPAIR" || asset.status === "OUT_OF_ORDER" || asset.status === "RESERVED") ? (
          <ActionMenuItem
            icon={<Undo2 className="h-4 w-4" />}
            onClick={() => run(() => setAssetStatusAction(asset.id, "AVAILABLE"), { successMessage: "Asset marked Available." })}
          >
            Mark available
          </ActionMenuItem>
        ) : null}
        {permissions.canManage && asset.status !== "ASSIGNED" ? (
          <ActionMenuItem icon={<Trash2 className="h-4 w-4" />} tone="destructive" onClick={() => setDeleteOpen(true)}>Delete</ActionMenuItem>
        ) : null}
      </ActionMenu>

      {permissions.canManage ? (
        <>
          <AssetDialog companies={companies} categories={categories} locations={locations} catalogs={catalogs} asset={asset} open={editOpen} onOpenChange={setEditOpen} hideTrigger />
          <AssetDialog companies={companies} categories={categories} locations={locations} catalogs={catalogs} cloneFrom={asset} open={cloneOpen} onOpenChange={setCloneOpen} hideTrigger />
        </>
      ) : null}

      {permissions.canAssign && activeAssignmentId && !activeAssignmentAcknowledged ? (
        <CancelAssignmentDialog
          assignmentId={activeAssignmentId}
          assetName={asset.name}
          open={cancelOpen}
          onOpenChange={setCancelOpen}
        />
      ) : null}

      {permissions.canAssign && canAssignNow ? (
        <Dialog open={assignOpen} onOpenChange={setAssignOpen}>
          <DialogContent title={`Assign ${asset.name}`} description="Nothing is sent. Once the equipment is collected, send the handover form from the holder's profile.">
            {/* Shared equipment usually goes to a whole shift at once, so all of
                its holders are chosen in one pass rather than a dialog each. */}
            <HolderKindToggle
              value={holderKind}
              onChange={setHolderKind}
              {...(departmentDisabledReason ? { departmentDisabledReason } : {})}
            />
            <Label htmlFor={`assign-person-${asset.id}`} required>
              {assignToDepartment ? "Department" : asset.isShared ? "Employees" : "Employee"}
            </Label>
            {assignToDepartment ? (
              <>
                <Combobox
                  id={`assign-person-${asset.id}`}
                  value={departmentId}
                  placeholder="Select department…"
                  options={departments.map((department) => ({
                    value: department.id,
                    label: `${department.name} · ${department.companyName}`,
                  }))}
                  onChange={setDepartmentId}
                />
                <HelperText>
                  Only the department holds it, not a person as well. Its head acknowledges the handover. A department of another company can hold it too.
                </HelperText>
              </>
            ) : asset.isShared ? (
              <PersonMultiPicker
                id={`assign-person-${asset.id}`}
                values={personIds}
                companyId={asset.companyId}
                placeholder="Search employees…"
                people={people.filter((person) => !currentHolderIds.includes(person.id))}
                onChange={setPersonIds}
              />
            ) : (
              <PersonPicker
                id={`assign-person-${asset.id}`} value={personId}
                companyId={asset.companyId}
                placeholder="Select employee…"
                people={people}
                onChange={setPersonId}
              />
            )}
            {assignToDepartment ? null : (
              <HelperText>Not on the list yet? Add a new person with the button.</HelperText>
            )}
            {heldByDepartment ? (
              <p className="mt-2 rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
                The {heldByDepartment} department holds this asset. Return it from the department
                before assigning it to anyone else.
              </p>
            ) : null}
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setAssignOpen(false)}>Cancel</Button>
              <Button
                loading={loading}
                disabled={
                  !!heldByDepartment ||
                  (assignToDepartment ? !departmentId : asset.isShared ? personIds.length === 0 : !personId)
                }
                onClick={() =>
                  run(
                    async () => {
                      if (assignToDepartment) {
                        return assignAssetAction({ assetId: asset.id, departmentId });
                      }
                      const targets = asset.isShared ? personIds : [personId];
                      let last;
                      for (const target of targets) {
                        last = await assignAssetAction({ assetId: asset.id, personId: target });
                        if (!last.ok) return last;
                      }
                      return last!;
                    },
                    {
                      successMessage:
                        !assignToDepartment && asset.isShared && personIds.length > 1
                          ? `Asset assigned to ${personIds.length} employees.`
                          : "Asset assigned.",
                      onSuccess: () => {
                        setPersonIds([]);
                        setPersonId("");
                        setDepartmentId("");
                        setAssignOpen(false);
                      },
                    },
                  )
                }
              >
                {!assignToDepartment && asset.isShared && personIds.length > 1
                  ? "Assign to all"
                  : "Assign asset"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      ) : null}

      {permissions.canMaintain &&
      asset.status !== "DISCARDED" &&
      asset.status !== "ASSIGNED" &&
      asset.status !== "UNDER_REPAIR" ? (
        <Dialog open={maintenanceOpen} onOpenChange={setMaintenanceOpen}>
          <DialogContent title={`Maintenance for ${asset.name}`}>
            <div className="space-y-3">
              <div>
                <Label htmlFor={`maint-type-${asset.id}`} required>Maintenance type</Label>
                <Input id={`maint-type-${asset.id}`} value={maintForm.maintenanceType}
                  onChange={(e) => setMaintForm({ ...maintForm, maintenanceType: e.target.value })} />
              </div>
              <div>
                <Label htmlFor={`maint-desc-${asset.id}`} required>Description</Label>
                <Textarea id={`maint-desc-${asset.id}`} value={maintForm.description}
                  onChange={(e) => setMaintForm({ ...maintForm, description: e.target.value })} />
              </div>
              <div>
                <Label htmlFor={`maint-provider-${asset.id}`}>Service provider</Label>
                <Input id={`maint-provider-${asset.id}`} value={maintForm.serviceProvider}
                  onChange={(e) => setMaintForm({ ...maintForm, serviceProvider: e.target.value })} />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button variant="outline" onClick={() => setMaintenanceOpen(false)}>Cancel</Button>
                <Button
                  loading={loading}
                  disabled={!maintForm.description}
                  onClick={() =>
                    run(
                      async () => {
                        const created = await createMaintenanceAction({
                          assetId: asset.id,
                          maintenanceType: maintForm.maintenanceType,
                          description: maintForm.description,
                          serviceProvider: maintForm.serviceProvider || undefined,
                          startDate: todayForInput(),
                        });
                        if (created.ok) {
                          return setMaintenanceStatusAction(created.data.id, "IN_PROGRESS");
                        }
                        return created;
                      },
                      { successMessage: "Maintenance started; asset marked Under Repair.", onSuccess: () => setMaintenanceOpen(false) },
                    )
                  }
                >
                  Start maintenance
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      ) : null}

      {permissions.canManage && asset.status !== "ASSIGNED" ? (
        <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
          <DialogContent
            title={`Delete ${asset.name}`}
            description="This removes the asset record entirely. To retire an asset while keeping its history, set its status to Discarded instead."
          >
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setDeleteOpen(false)}>Cancel</Button>
              <Button
                variant="destructive"
                loading={loading}
                onClick={() =>
                  run(() => deleteAssetAction(asset.id), {
                    successMessage: "Asset record deleted.",
                    onSuccess: () => {
                      setDeleteOpen(false);
                      router.push("/assets");
                    },
                  })
                }
              >
                Delete asset
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}

export function StartClearanceDialog({
  companies,
  peopleByCompany,
}: {
  companies: Company[];
  peopleByCompany: Record<string, PersonOption[]>;
}) {
  const { run, loading } = useAction();
  const [open, setOpen] = useState(false);
  const [companyId, setCompanyId] = useState(companies[0]?.id ?? "");
  const [personId, setPersonId] = useState("");
  const [personIds, setPersonIds] = useState<string[]>([]);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // A closed dialog keeps what was typed, so every opening starts afresh.
        if (next) {
          setCompanyId(companies[0]?.id ?? "");
          setPersonId("");
          setPersonIds([]);
        }
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <ClipboardCheck className="h-4 w-4" /> Start clearance
        </Button>
      </DialogTrigger>
      <DialogContent
        title="Start asset clearance"
        description="Lists every asset assigned to the employee, to check off."
      >
        <div className="space-y-3">
          <div>
            <Label htmlFor="clr-company" required>Company</Label>
            <Combobox
              id="clr-company" value={companyId}
              options={companies.map((company) => ({ value: company.id, label: company.name }))}
              onChange={(value) => { setCompanyId(value); setPersonId(""); }}
            />
          </div>
          <div>
            <Label htmlFor="clr-person" required>Employee</Label>
            <Combobox
              id="clr-person" value={personId}
              placeholder="Select employee…"
              options={(peopleByCompany[companyId] ?? []).map((person) => ({ value: person.id, label: person.name }))}
              onChange={setPersonId}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button
              loading={loading}
              disabled={!personId}
              onClick={() =>
                run(() => startClearanceAction(personId), {
                  successMessage: "Clearance started.",
                  onSuccess: () => setOpen(false),
                })
              }
            >
              Start clearance
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export interface ClearanceItemView {
  id: string;
  kind: "ASSET" | "APPLICATION" | "LICENSE" | "SHARED_ACCOUNT";
  label: string;
  reference: string | null;
  status: string;
  comments: string | null;
}

/** The shared accounts the leaver still uses (Doc 11 Ch7). */
export interface ClearanceSharedAccounts {
  waiting: {
    id: string;
    name: string;
    email: string;
    companyId: string;
    /** Everyone else who uses it. */
    others: string[];
    licenses: string[];
    /** Closing is left to those who cover the property it belongs to. */
    canClose: boolean;
  }[];
  /** Who can be added to one. */
  people: PersonOption[];
}

/** What the leaver approves, for whoever takes it over (Doc 11 Ch7). */
export interface ClearanceApprovals {
  duties: {
    id: string;
    kind: "DEPARTMENT" | "ROLE";
    name: string;
    companyName: string;
    others: string[];
    /** Choosing needs the same rights as setting a department head or an approver. */
    canChoose: boolean;
  }[];
  /** They also approve at a company this user does not cover. */
  elsewhere: boolean;
  people: { value: string; label: string; hint: string }[];
}

export function ClearancePanel({
  clearanceId,
  personName,
  personEmail,
  items,
  sharedAccounts,
  approvals,
  canManage,
}: {
  clearanceId: string;
  personName: string;
  /** The address a kept license stays with, unless another is given. */
  personEmail: string;
  items: ClearanceItemView[];
  sharedAccounts: ClearanceSharedAccounts;
  approvals: ClearanceApprovals;
  canManage: boolean;
}) {
  const { run, loading, fieldErrors } = useAction();
  const { toast } = useToast();
  // Who takes over each thing they approve: a person, null for nobody yet.
  const [takeOver, setTakeOver] = useState<Record<string, string | null | undefined>>({});
  const { run: runCancel, loading: cancelling } = useAction();
  const [finalStatus, setFinalStatus] = useState<"RESIGNED" | "TERMINATED">("RESIGNED");
  const allVerified =
    items.every((item) => item.status !== "PENDING") &&
    sharedAccounts.waiting.length === 0 &&
    approvals.duties.every((duty) => takeOver[duty.id] !== undefined);
  const nothingHeld = items.length === 0 && sharedAccounts.waiting.length === 0;

  const groups: { kind: ClearanceItemView["kind"]; title: string }[] = [
    { kind: "ASSET", title: "Assets" },
    { kind: "APPLICATION", title: "Application access" },
    { kind: "LICENSE", title: "Licenses" },
    { kind: "SHARED_ACCOUNT", title: "Shared accounts" },
  ];

  return (
    <div className="rounded-lg border border-warning/40 bg-warning/5 p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Clearance in progress: {personName}</h3>
        {canManage ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              loading={cancelling}
              onClick={() =>
                runCancel(() => cancelClearanceAction(clearanceId), {
                  successMessage: "Clearance cancelled.",
                  confirm: {
                    title: `Cancel the clearance for ${personName}?`,
                    message: "What has been checked off so far no longer counts. A new clearance starts from the beginning.",
                    confirmLabel: "Cancel clearance",
                    cancelLabel: "Keep it",
                  },
                })
              }
            >
              Cancel clearance
            </Button>
            <Label htmlFor="clr-final" className="sr-only">Outcome</Label>
            <Select
              id="clr-final"
              value={finalStatus}
              className="h-9 w-40"
              onChange={(event) => setFinalStatus(event.target.value as "RESIGNED" | "TERMINATED")}
            >
              <option value="RESIGNED">Mark as Resigned</option>
              <option value="TERMINATED">Mark as Terminated</option>
            </Select>
            <Button
              size="sm"
              loading={loading}
              disabled={!allVerified}
              onClick={() =>
                run(
                  () =>
                    completeClearanceAction({
                      clearanceId,
                      finalStatus,
                      replacements: approvals.duties.map((duty) => ({ dutyId: duty.id, personId: takeOver[duty.id] ?? null })),
                    }),
                  {
                    onSuccess: ({ moved, stuck }) => {
                      toast(
                        "success",
                        `Clearance completed; document archived.${moved.length > 0 ? ` ${countOf(moved.length, "waiting request")} sent to the new approver.` : ""}`,
                      );
                      if (stuck.length > 0) {
                        toast("warning", `Nobody can approve ${stuck.join(", ")} yet. Open the request and transfer the approval.`);
                      }
                    },
                  },
                )
              }
            >
              Complete clearance
            </Button>
          </div>
        ) : null}
      </div>
      {approvals.duties.length > 0 || approvals.elsewhere ? (
        <div className={nothingHeld ? undefined : "mb-4"}>
          <h4 className="mb-1.5 label-caps text-muted-foreground">Approvals</h4>
          <p className="mb-2 text-sm text-muted-foreground">
            {personName} approves requests. Choose who takes over; requests already waiting on them go to that person.
          </p>
          <ul className="space-y-2">
            {approvals.duties.map((duty) => (
              <ReplacementRow
                key={duty.id}
                duty={duty}
                people={approvals.people}
                value={takeOver[duty.id]}
                onChange={(value) => setTakeOver((current) => ({ ...current, [duty.id]: value }))}
                error={fieldErrors[`replacement-${duty.id}`]}
                canManage={canManage}
              />
            ))}
          </ul>
          {approvals.elsewhere ? (
            <p className="mt-2 text-sm text-muted-foreground">
              They also approve at a company you do not cover. Someone who covers it needs to choose the replacement there.
            </p>
          ) : null}
        </div>
      ) : null}
      {nothingHeld ? (
        approvals.duties.length > 0 ? null : (
          <p className="text-sm text-muted-foreground">No open assignments. Clearance can be completed immediately.</p>
        )
      ) : (
        <div className="space-y-4">
          {groups.map((group) => {
            const groupItems = items.filter((item) => item.kind === group.kind);
            const waiting = group.kind === "SHARED_ACCOUNT" ? sharedAccounts.waiting : [];
            if (groupItems.length === 0 && waiting.length === 0) return null;
            return (
              <div key={group.kind}>
                <h4 className="mb-1.5 label-caps text-muted-foreground">{group.title}</h4>
                {waiting.length > 0 ? (
                  <p className="mb-2 text-sm text-muted-foreground">
                    {personName} knows the password of each one. Reset it before taking them off.
                  </p>
                ) : null}
                <ul className="space-y-2">
                  {waiting.map((account) => (
                    <SharedAccountLeaveRow
                      key={account.id}
                      clearanceId={clearanceId}
                      account={account}
                      people={sharedAccounts.people}
                      canManage={canManage}
                    />
                  ))}
                  {groupItems.map((item) => (
                    <ClearanceItemRow key={item.id} item={item} personEmail={personEmail} canManage={canManage} />
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Who approves in the leaver's place for one department or approval role. */
function ReplacementRow({
  duty,
  people,
  value,
  onChange,
  error,
  canManage,
}: {
  duty: ClearanceApprovals["duties"][number];
  people: ClearanceApprovals["people"];
  /** A person, null for nobody yet, undefined until answered. */
  value: string | null | undefined;
  onChange: (value: string | null | undefined) => void;
  error?: string;
  canManage: boolean;
}) {
  const fieldId = `clr-replacement-${duty.id}`;
  const what = duty.kind === "DEPARTMENT" ? "Department head" : "Approval role";
  return (
    <li className="space-y-3 rounded-md border bg-card p-2.5 text-sm">
      <div>
        <p className="font-medium">{duty.name}</p>
        <p className="break-words text-xs text-muted-foreground">
          {what} · {duty.companyName}
          {duty.others.length > 0 ? <> · also <NameList title="Also approves" items={duty.others} /></> : null}
        </p>
      </div>
      {canManage ? (
        <>
          {duty.canChoose ? (
            <div>
              <Label htmlFor={fieldId} required={value !== null}>Replacement</Label>
              <Combobox
                id={fieldId}
                value={value ?? ""}
                placeholder="Search by name or employee ID…"
                options={people}
                disabled={value === null}
                onChange={(next) => onChange(next || undefined)}
              />
              <FieldError message={error} />
            </div>
          ) : (
            <HelperText>
              {duty.kind === "DEPARTMENT"
                ? "You can't choose department heads. Someone who can sets it under Organization."
                : "You can't choose approvers. A System Administrator sets it under Organization."}
            </HelperText>
          )}
          <Tick checked={value === null} onChange={(none) => onChange(none ? null : undefined)}>
            {duty.others.length > 0 ? "No replacement needed" : "No replacement yet"}
          </Tick>
        </>
      ) : null}
    </li>
  );
}

type LeaveOutcome = "IN_USE" | "ON_HOLD" | "CLOSED";

/** Take the leaver off one shared account, and settle it when nobody else uses it. */
function SharedAccountLeaveRow({
  clearanceId,
  account,
  people,
  canManage,
}: {
  clearanceId: string;
  account: ClearanceSharedAccounts["waiting"][number];
  people: PersonOption[];
  canManage: boolean;
}) {
  const { run, loading, fieldErrors } = useAction();
  const alone = account.others.length === 0;
  const [outcome, setOutcome] = useState<LeaveOutcome>("IN_USE");
  const [newUserIds, setNewUserIds] = useState<string[]>([]);
  const [checks, setChecks] = useState<Checks>(NO_CHECKS);
  const remaining = [...account.others, ...newUserIds.map((id) => people.find((person) => person.id === id)?.name ?? "the new person")];
  const ready = outcome === "IN_USE" ? remaining.length > 0 && resetConfirmed(checks, remaining.length) : checks.signInBlocked;

  return (
    <li className="space-y-3 rounded-md border bg-card p-2.5 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0">
          <p className="font-medium">{account.name}</p>
          <p className="break-words text-xs text-muted-foreground">
            {account.email} · {alone ? "nobody else uses it" : <>also used by <NameList title="Also used by" items={account.others} /></>}
          </p>
        </div>
        <span className="ml-auto">
          <StatusBadge status="PENDING" />
        </span>
      </div>
      {canManage ? (
        <>
          {alone ? (
            <div>
              <Label htmlFor={`clr-outcome-${account.id}`}>What happens to it</Label>
              <Select
                id={`clr-outcome-${account.id}`}
                value={outcome}
                onChange={(event) => {
                  setOutcome(event.target.value as LeaveOutcome);
                  setChecks(NO_CHECKS);
                }}
              >
                <option value="IN_USE">Someone else uses it now</option>
                <option value="ON_HOLD">Keep it on hold for a replacement</option>
                {account.canClose ? <option value="CLOSED">Close it</option> : null}
              </Select>
              {outcome === "CLOSED" && account.licenses.length > 0 ? (
                <HelperText>Frees {account.licenses.join(", ")} for someone else.</HelperText>
              ) : null}
              {outcome === "ON_HOLD" && account.licenses.length > 0 ? (
                <HelperText>It keeps {account.licenses.join(", ")}.</HelperText>
              ) : null}
            </div>
          ) : null}
          {alone && outcome === "IN_USE" ? (
            <div>
              <Label htmlFor={`clr-users-${account.id}`} required>Used by</Label>
              <PersonMultiPicker
                id={`clr-users-${account.id}`}
                values={newUserIds}
                people={people}
                companyId={account.companyId}
                placeholder="Choose who uses it now"
                onChange={setNewUserIds}
              />
              <FieldError message={fieldErrors.userIds} />
            </div>
          ) : null}
          {outcome === "IN_USE" ? (
            <ResetChecks value={checks} onChange={setChecks} remaining={remaining} allowMistake={!alone} />
          ) : (
            <Tick checked={checks.signInBlocked} onChange={(signInBlocked) => setChecks({ ...NO_CHECKS, signInBlocked })}>
              Sign-in is blocked
            </Tick>
          )}
          <FieldError message={fieldErrors.checks} />
          <div className="flex justify-end">
            <Button
              size="sm"
              loading={loading}
              disabled={!ready}
              onClick={() =>
                run(
                  () =>
                    leaveSharedAccountAction({
                      clearanceId,
                      sharedAccountId: account.id,
                      outcome,
                      newUserIds: outcome === "IN_USE" ? newUserIds : [],
                      checks,
                    }),
                  { successMessage: `Taken off ${account.name}.` },
                )
              }
            >
              {outcome === "CLOSED" ? "Close account" : outcome === "ON_HOLD" ? "Put on hold" : "Take them off"}
            </Button>
          </div>
        </>
      ) : null}
    </li>
  );
}

/** Keep a license with the leaver's mailbox until a replacement gets it. */
function KeepLicenseForm({ itemId, personEmail, onClose }: { itemId: string; personEmail: string; onClose: () => void }) {
  const { run, loading, fieldErrors } = useAction();
  const [email, setEmail] = useState(personEmail);
  const [blocked, setBlocked] = useState(false);
  return (
    <div className="w-full space-y-3 border-t pt-3">
      <p className="text-muted-foreground">
        The mailbox waits under Shared accounts with this license. Give it to the replacement from there.
      </p>
      <div>
        <Label htmlFor={`clr-keep-${itemId}`} required>Mailbox</Label>
        <Input id={`clr-keep-${itemId}`} type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
        <FieldError message={fieldErrors.keptEmail} />
      </div>
      <Tick checked={blocked} onChange={setBlocked}>Sign-in is blocked</Tick>
      <FieldError message={fieldErrors.signInBlocked} />
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="outline" onClick={onClose}>Cancel</Button>
        <Button
          size="sm"
          loading={loading}
          disabled={!blocked || !email}
          onClick={() =>
            run(() => verifyClearanceItemAction({ clearanceItemId: itemId, status: "KEPT", keptEmail: email, signInBlocked: blocked }), {
              successMessage: "Kept for the replacement.",
              onSuccess: onClose,
            })
          }
        >
          Keep license
        </Button>
      </div>
    </div>
  );
}

function ClearanceItemRow({ item, personEmail, canManage }: { item: ClearanceItemView; personEmail: string; canManage: boolean }) {
  const { run: runUndo, loading: undoing } = useAction();
  const [keeping, setKeeping] = useState(false);
  const { run, loading } = useAction();
  const { run: runRemove, loading: removing } = useAction();
  const [comments, setComments] = useState(item.comments ?? "");
  // Assets can be received / missing / damaged; access & licenses are disabled.
  const statuses = item.kind === "ASSET" ? (["RECEIVED", "MISSING", "DAMAGED"] as const) : (["RECEIVED"] as const);
  const statusLabel = (status: string) =>
    item.kind !== "ASSET" && status === "RECEIVED" ? "Disabled" : status.charAt(0) + status.slice(1).toLowerCase();

  return (
    <li className="flex flex-wrap items-center gap-2 rounded-md border bg-card p-2.5 text-sm">
      <span className="min-w-32 font-medium">{item.label}</span>
      <span className="text-muted-foreground">{item.reference ?? ""}</span>
      <span className="ml-auto flex items-center gap-2">
        {item.kind === "SHARED_ACCOUNT" ? (
          <>
            <Badge variant={item.status === "KEPT" ? "info" : "success"}>{item.status === "KEPT" ? "On hold" : "Done"}</Badge>
          </>
        ) : item.kind === "LICENSE" && item.status !== "PENDING" ? (
          <>
            <Badge variant={item.status === "KEPT" ? "info" : "success"}>{item.status === "KEPT" ? "Kept" : "Disabled"}</Badge>
            {canManage ? (
              <Button
                variant="ghost"
                size="sm"
                loading={undoing}
                onClick={() => runUndo(() => undoClearanceItemAction(item.id), { successMessage: "Choose again." })}
              >
                Undo
              </Button>
            ) : null}
          </>
        ) : (
          <StatusBadge status={item.status} />
        )}
        {canManage && item.status === "PENDING" ? (
          <Button
            variant="ghost"
            size="icon"
            loading={removing}
            aria-label="Remove from clearance"
            title="Remove from clearance (handled separately)"
            onClick={() =>
              runRemove(() => removeClearanceItemAction(item.id), { successMessage: "Removed from clearance." })
            }
          >
            <Trash2 className="h-4 w-4 text-muted-foreground" />
          </Button>
        ) : null}
        {canManage && item.status === "PENDING" && item.kind === "LICENSE" && !keeping ? (
          <Button variant="outline" size="sm" onClick={() => setKeeping(true)}>Keep for replacement</Button>
        ) : null}
        {canManage && item.status === "PENDING" ? (
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <Button variant="outline" size="sm" loading={loading}>
                Verify…
              </Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content align="end" className="z-50 w-72 rounded-lg border bg-popover p-3 shadow-pop">
                <Label htmlFor={`clr-comments-${item.id}`}>Comments (required if missing/damaged)</Label>
                <Textarea
                  id={`clr-comments-${item.id}`}
                  value={comments}
                  onChange={(event) => setComments(event.target.value)}
                  className="mb-2"
                />
                <div className="flex justify-end gap-1.5">
                  {statuses.map((status) => (
                    <Button
                      key={status}
                      size="sm"
                      variant={status === "RECEIVED" ? "primary" : status === "MISSING" ? "destructive" : "outline"}
                      onClick={() =>
                        run(
                          () =>
                            verifyClearanceItemAction({
                              clearanceItemId: item.id,
                              status,
                              comments: comments || undefined,
                            }),
                          { successMessage: `Marked ${statusLabel(status).toLowerCase()}.` },
                        )
                      }
                    >
                      {statusLabel(status)}
                    </Button>
                  ))}
                </div>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        ) : null}
      </span>
      {item.comments && (item.status === "KEPT" || item.kind === "SHARED_ACCOUNT") ? (
        <p className="w-full text-xs text-muted-foreground">{item.comments}</p>
      ) : null}
      {keeping && item.status === "PENDING" ? (
        <KeepLicenseForm itemId={item.id} personEmail={personEmail} onClose={() => setKeeping(false)} />
      ) : null}
    </li>
  );
}
