"use client";

import { useLeaveGuard } from "@/shared/ui/leave-guard";
import { useChangeTracker } from "@/shared/ui/unsaved";
import { useCallback, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Plus, Trash2, X } from "lucide-react";
import { createFormAction, updateFormAction } from "@/modules/forms/actions";
import type { VisibilityRule } from "@/modules/forms/validators";
import { useAction } from "@/shared/ui/use-action";
import { Button, buttonVariants } from "@/shared/ui/button";
import { Input, Textarea, Select, Label, FieldError, HelperText } from "@/shared/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/ui/card";
import { Combobox } from "@/shared/ui/combobox";
import {
  audienceCompany, audienceCompanyIds, CompanyAudienceField, ownAudience, savedAudience, type Audience,
} from "@/shared/ui/company-audience";
import { isUsableAt, type OwnedRecord } from "@/shared/auth/sharing";

/** Client-side form builder (SDS Doc 22): fields, properties, conditional visibility. */

const FIELD_TYPES = [
  ["TEXT", "Text"],
  ["PARAGRAPH", "Paragraph"],
  ["NUMBER", "Number"],
  ["EMAIL", "Email"],
  ["PHONE", "Phone"],
  ["DATE", "Date"],
  ["TIME", "Time"],
  ["DATETIME", "Date & Time"],
  ["DROPDOWN", "Dropdown"],
  ["MULTI_SELECT", "Multi-select"],
  ["RADIO", "Radio"],
  ["CHECKBOX", "Checkbox"],
  ["YES_NO", "Yes / No"],
] as const;

const OPTION_TYPES = new Set(["DROPDOWN", "MULTI_SELECT", "RADIO", "CHECKBOX"]);

interface FieldDraft {
  fieldKey: string;
  label: string;
  fieldType: string;
  placeholder: string;
  helpText: string;
  isRequired: boolean;
  defaultValue: string;
  options: string[];
  visibilityRules: VisibilityRule | null;
}

export interface ExistingForm {
  id: string;
  companyId: string | null;
  /** The companies a shared form serves; none means every company. */
  companyIds: string[];
  requestTypeId: string;
  workflowId: string;
  name: string;
  description: string | null;
  confirmationMessage: string | null;
  allowedAssetCategoryIds: string[];
  applicationId: string | null;
  assetCategoryId: string | null;
  allowsMixedItems: boolean;
  allowsThirdParty: boolean;
  thirdPartyWorkflowId: string | null;
  status: string;
  fields: FieldDraft[];
}

export function FormBuilder({
  companies,
  canShareWithAll,
  requestTypes,
  workflows,
  assetCategories,
  applications,
  existing,
}: {
  companies: { id: string; name: string }[];
  /** Offering a form to every company takes covering every company. */
  canShareWithAll: boolean;
  requestTypes: { id: string; name: string; kind: string; companyId: string }[];
  workflows: { id: string; name: string; companyId: string }[];
  assetCategories: { id: string; name: string }[];
  applications: (OwnedRecord & { id: string; name: string })[];
  existing: ExistingForm | null;
}) {
  const router = useRouter();
  const { run, loading, fieldErrors } = useAction();
  const tracker = useChangeTracker<HTMLDivElement>();
  const saved = useRef(false);
  /** Fields can be moved and removed without any of them being typed in. */
  const [rearranged, setRearranged] = useState(false);
  const unsaved = useCallback(() => !saved.current && (rearranged || tracker.changed()), [rearranged, tracker.changed]);
  useLeaveGuard(unsaved);
  // A shared form resolves what it offers from the requested-for employee
  // rather than fixing it here.
  const [audience, setAudience] = useState<Audience>(
    existing ? savedAudience(existing.companyId, existing.companyIds) : ownAudience(companies[0]?.id ?? ""),
  );
  const companyId = audienceCompany(audience);
  // The companies the form serves; null when that is every company.
  const servedIds = companyId ? [companyId] : audienceCompanyIds(audience);
  const serves = (id: string) => !servedIds || servedIds.includes(id);
  const [requestTypeId, setRequestTypeId] = useState(existing?.requestTypeId ?? "");
  const [workflowId, setWorkflowId] = useState(existing?.workflowId ?? "");
  const [name, setName] = useState(existing?.name ?? "");
  const [description, setDescription] = useState(existing?.description ?? "");
  const [confirmationMessage, setConfirmationMessage] = useState(existing?.confirmationMessage ?? "");
  const [applicationId, setApplicationId] = useState(existing?.applicationId ?? "");
  const [assetCategoryId, setAssetCategoryId] = useState(existing?.assetCategoryId ?? "");
  const [allowsMixedItems, setAllowsMixedItems] = useState(existing?.allowsMixedItems ?? false);
  const [allowsThirdParty, setAllowsThirdParty] = useState(existing?.allowsThirdParty ?? false);
  const [thirdPartyWorkflowId, setThirdPartyWorkflowId] = useState(existing?.thirdPartyWorkflowId ?? "");
  const [allowedCategoryIds, setAllowedCategoryIds] = useState<string[]>(
    existing?.allowedAssetCategoryIds ?? [],
  );
  const [fields, setFields] = useState<FieldDraft[]>(existing?.fields ?? []);

  const servedRequestTypes = requestTypes.filter((entry) => serves(entry.companyId));
  // Request types are provisioned per company, so a shared form would otherwise
  // list one duplicate per company. Only the kind matters there, so collapse to
  // one option per kind, keeping the one already chosen.
  const companyRequestTypes = companyId
    ? servedRequestTypes
    : servedRequestTypes.filter(
        (entry, index) =>
          entry.id === requestTypeId ||
          (!servedRequestTypes.some((other) => other.id === requestTypeId && other.kind === entry.kind) &&
            servedRequestTypes.findIndex((other) => other.kind === entry.kind) === index),
      );
  const companyWorkflows = workflows.filter((entry) => serves(entry.companyId));

  /** Keep what still fits the companies chosen, and clear what does not. */
  function changeAudience(next: Audience) {
    const nextCompany = audienceCompany(next);
    const nextIds = nextCompany ? [nextCompany] : audienceCompanyIds(next);
    // Nothing picked yet: wait for a company before clearing anything.
    if (nextIds?.length === 0) return setAudience(next);
    const fits = (id: string) => !nextIds || nextIds.includes(id);
    const current = requestTypes.find((entry) => entry.id === requestTypeId);
    if (current && !fits(current.companyId)) {
      setRequestTypeId(requestTypes.find((entry) => entry.kind === current.kind && fits(entry.companyId))?.id ?? "");
    }
    const keepWorkflow = (id: string) => {
      const workflow = workflows.find((entry) => entry.id === id);
      return workflow && fits(workflow.companyId) ? id : "";
    };
    setWorkflowId(keepWorkflow);
    setThirdPartyWorkflowId(keepWorkflow);
    setApplicationId((id) => {
      const application = applications.find((entry) => entry.id === id);
      return application && (!nextIds || nextIds.some((companyId) => isUsableAt(application, companyId))) ? id : "";
    });
    setAudience(next);
  }
  const selectedKind = companyRequestTypes.find((requestType) => requestType.id === requestTypeId)?.kind;

  function updateField(index: number, patch: Partial<FieldDraft>) {
    setFields((current) => current.map((field, i) => (i === index ? { ...field, ...patch } : field)));
  }

  function moveField(index: number, direction: -1 | 1) {
    setRearranged(true);
    setFields((current) => {
      const target = index + direction;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      const item = next[index]!;
      next[index] = next[target]!;
      next[target] = item;
      return next;
    });
  }

  function addField() {
    const base = `field_${fields.length + 1}`;
    let key = base;
    let suffix = 1;
    while (fields.some((field) => field.fieldKey === key)) {
      key = `${base}_${suffix}`;
      suffix += 1;
    }
    setFields((current) => [
      ...current,
      {
        fieldKey: key,
        label: "",
        fieldType: "TEXT",
        placeholder: "",
        helpText: "",
        isRequired: false,
        defaultValue: "",
        options: [],
        visibilityRules: null,
      },
    ]);
  }

  async function save() {
    const payload = {
      companyId: companyId ?? undefined,
      companyIds: audienceCompanyIds(audience),
      requestTypeId,
      workflowId,
      name,
      description: description || undefined,
      confirmationMessage: confirmationMessage || undefined,
      allowedAssetCategoryIds:
        allowsMixedItems || (selectedKind === "ASSET_REQUEST" && !assetCategoryId) ? allowedCategoryIds : [],
      applicationId: allowsMixedItems || selectedKind !== "APPLICATION_ACCESS" ? undefined : applicationId || undefined,
      assetCategoryId: allowsMixedItems || selectedKind !== "ASSET_REQUEST" ? undefined : assetCategoryId || undefined,
      allowsMixedItems,
      allowsThirdParty,
      thirdPartyWorkflowId: allowsThirdParty ? thirdPartyWorkflowId || null : null,
      fields: fields.map((field) => ({
        fieldKey: field.fieldKey,
        label: field.label,
        fieldType: field.fieldType,
        placeholder: field.placeholder || undefined,
        helpText: field.helpText || undefined,
        isRequired: field.isRequired,
        defaultValue: field.defaultValue || undefined,
        options: OPTION_TYPES.has(field.fieldType) ? field.options.filter((option) => option.trim() !== "") : undefined,
        visibilityRules:
          field.visibilityRules && field.visibilityRules.conditions.length > 0
            ? field.visibilityRules
            : undefined,
      })),
    };
    await run(
      () => (existing ? updateFormAction(existing.id, payload) : createFormAction(payload)),
      {
        successMessage: existing ? "Form saved." : "Form created as draft.",
        onSuccess: () => {
          saved.current = true;
          router.push("/forms");
        },
      },
    );
  }

  return (
    <div ref={tracker.ref} {...tracker.handlers} className="space-y-5">
      <Card>
        <CardHeader><CardTitle>Form settings</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            {/* A saved form can be opened to more companies, but it never
                becomes another company's own form. */}
            <CompanyAudienceField
              id="fb-company"
              single={existing ? companies.filter((company) => company.id === existing.companyId) : companies}
              companies={companies}
              canShareWithAll={canShareWithAll}
              value={audience}
              onChange={changeAudience}
              errors={{ choice: fieldErrors.companyId, companyIds: fieldErrors.companyIds }}
              helper={
                companyId
                  ? "Only this company's applications and asset categories can be requested."
                  : "One form for all of them. The applications on offer follow the employee the request is for."
              }
            />
          </div>
          <div>
            <Label htmlFor="fb-name" required>Form name</Label>
            <Input id="fb-name" value={name} onChange={(e) => setName(e.target.value)} />
            <FieldError message={fieldErrors.name} />
          </div>
          <div>
            <Label htmlFor="fb-request-type" required>Request type</Label>
            <Select id="fb-request-type" value={requestTypeId} onChange={(e) => setRequestTypeId(e.target.value)}>
              <option value="">Select…</option>
              {companyRequestTypes.map((requestType) => (
                <option key={requestType.id} value={requestType.id}>
                  {requestType.name}
                </option>
              ))}
            </Select>
            <HelperText>Determines which items (applications, assets, …) the form collects.</HelperText>
          </div>
          <div>
            <Label htmlFor="fb-workflow" required>Workflow</Label>
            <Select id="fb-workflow" value={workflowId} onChange={(e) => setWorkflowId(e.target.value)}>
              <option value="">Select…</option>
              {companyWorkflows.map((workflow) => (
                <option key={workflow.id} value={workflow.id}>{workflow.name}</option>
              ))}
            </Select>
            <HelperText>Every published form has exactly one workflow.</HelperText>
          </div>
          <div className="sm:col-span-2">
            <Label htmlFor="fb-description">Description (shown on the public form)</Label>
            <Textarea id="fb-description" value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <div className="sm:col-span-2">
            <Label htmlFor="fb-confirmation">Custom confirmation message</Label>
            <Textarea
              id="fb-confirmation"
              value={confirmationMessage}
              onChange={(e) => setConfirmationMessage(e.target.value)}
              placeholder="Shown to the requester after submission."
            />
          </div>
          {/* An all-in-one form lets each row choose its own kind, so it cannot
              also be pinned to a single application or category. */}
          <div className="sm:col-span-2">
            <label className="flex items-start gap-2 rounded-md border bg-muted/30 p-3 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4"
                checked={allowsMixedItems}
                onChange={(event) => setAllowsMixedItems(event.target.checked)}
              />
              <span>
                All-in-one form
                <span className="block text-xs text-muted-foreground">
                  Each item row picks an application or an asset, so a new joiner can ask for
                  everything in one request. Approvals still route per item.
                </span>
              </span>
            </label>
          </div>

          {/* A third party has no department here, so a Department Head step can
              never resolve for them: those requests need a chain of their own. */}
          <div className="sm:col-span-2">
            <label className="flex items-start gap-2 rounded-md border bg-muted/30 p-3 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4"
                checked={allowsThirdParty}
                onChange={(event) => setAllowsThirdParty(event.target.checked)}
              />
              <span>
                Allow third-party requests
                <span className="block text-xs text-muted-foreground">
                  For contractors and tenants. They name their company instead of a department, and their requests follow the chain below.
                </span>
              </span>
            </label>
          </div>
          {allowsThirdParty ? (
            <div className="sm:col-span-2">
              <Label htmlFor="fb-tp-workflow" required>Third-party approval chain</Label>
              <Select
                id="fb-tp-workflow"
                value={thirdPartyWorkflowId}
                onChange={(e) => setThirdPartyWorkflowId(e.target.value)}
              >
                <option value="">Select a chain…</option>
                {companyWorkflows.map((workflow) => (
                  <option key={workflow.id} value={workflow.id}>{workflow.name}</option>
                ))}
              </Select>
              <HelperText>
                Used for third-party requests instead of any other chain. It must not have a Department Head step. Use a company-wide role such as Tenant Manager.
              </HelperText>
            </div>
          ) : null}

          {!allowsMixedItems && selectedKind === "APPLICATION_ACCESS" ? (
            <div className="sm:col-span-2">
              <Label htmlFor="fb-application">Dedicated application</Label>
              <Select
                id="fb-application"
                value={applicationId}
                onChange={(event) => setApplicationId(event.target.value)}
              >
                <option value="">Any application the requester chooses</option>
                {applications
                  .filter((application) => !servedIds || servedIds.some((id) => isUsableAt(application, id)))
                  .map((application) => (
                    <option key={application.id} value={application.id}>{application.name}</option>
                  ))}
              </Select>
              <HelperText>
                Pick one to make this a form for that application only. The requester then sees just
                its roles and its request fields.
              </HelperText>
            </div>
          ) : null}

          {!allowsMixedItems && selectedKind === "ASSET_REQUEST" ? (
            <div className="sm:col-span-2">
              <Label htmlFor="fb-asset-category">Dedicated asset category</Label>
              <Select
                id="fb-asset-category"
                value={assetCategoryId}
                onChange={(event) => setAssetCategoryId(event.target.value)}
              >
                <option value="">Any category the requester chooses</option>
                {assetCategories.map((category) => (
                  <option key={category.id} value={category.id}>{category.name}</option>
                ))}
              </Select>
              <HelperText>
                Pick one to make this a form for that kind of asset only.
              </HelperText>
            </div>
          ) : null}

          {allowsMixedItems || (selectedKind === "ASSET_REQUEST" && !assetCategoryId) ? (
            <div className="sm:col-span-2">
              <Label>Requestable asset categories</Label>
              {assetCategories.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No asset categories exist yet. Create them in Settings, Asset categories.
                </p>
              ) : (
                <>
                  {/* Searchable so it scales; each pick becomes a removable tag. */}
                  <Combobox
                    id="fb-allowed-categories"
                    value=""
                    placeholder="Search categories to allow…"
                    options={assetCategories
                      .filter((category) => !allowedCategoryIds.includes(category.id))
                      .map((category) => ({ value: category.id, label: category.name }))}
                    onChange={(value) => {
                      if (value) setAllowedCategoryIds((current) => [...current, value]);
                    }}
                  />
                  {allowedCategoryIds.length > 0 ? (
                    <ul className="mt-2 flex flex-wrap gap-1">
                      {allowedCategoryIds.map((categoryId) => {
                        const category = assetCategories.find((entry) => entry.id === categoryId);
                        return (
                          <li
                            key={categoryId}
                            className="flex items-center gap-1 rounded-full border bg-muted/40 py-1 pl-3 pr-1 text-xs"
                          >
                            {category?.name ?? categoryId}
                            <button
                              type="button"
                              aria-label={`Remove ${category?.name ?? "category"}`}
                              className="tap-target rounded-full p-0.5 hover:bg-accent"
                              onClick={() =>
                                setAllowedCategoryIds((current) => current.filter((id) => id !== categoryId))
                              }
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                </>
              )}
              <HelperText>
                Leave empty to allow all categories; add specific ones to restrict what this form can
                request.
              </HelperText>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle>Custom fields</CardTitle>
            <Button variant="outline" size="sm" onClick={addField}>
              <Plus className="h-4 w-4" /> Add field
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {fields.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No custom fields yet. Requester and Requested For details plus item selection are always included.
            </p>
          ) : null}
          {fields.map((field, index) => (
            <div key={index} className="rounded-md border p-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <Label htmlFor={`f-label-${index}`} required>Label</Label>
                  <Input id={`f-label-${index}`} value={field.label} onChange={(e) => updateField(index, { label: e.target.value })} />
                </div>
                <div>
                  <Label htmlFor={`f-key-${index}`} required>Field key</Label>
                  <Input
                    id={`f-key-${index}`}
                    value={field.fieldKey}
                    onChange={(e) => updateField(index, { fieldKey: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_") })}
                  />
                </div>
                <div>
                  <Label htmlFor={`f-type-${index}`} required>Type</Label>
                  <Select id={`f-type-${index}`} value={field.fieldType} onChange={(e) => updateField(index, { fieldType: e.target.value })}>
                    {FIELD_TYPES.map(([value, label]) => (
                      <option key={value} value={value}>{label}</option>
                    ))}
                    {/* Saved before file questions were taken out; pick another type. */}
                    {field.fieldType === "FILE_UPLOAD" ? <option value="FILE_UPLOAD">File upload (not shown on the form)</option> : null}
                  </Select>
                </div>
                <div>
                  <Label htmlFor={`f-placeholder-${index}`}>Placeholder</Label>
                  <Input id={`f-placeholder-${index}`} value={field.placeholder} onChange={(e) => updateField(index, { placeholder: e.target.value })} />
                </div>
                <div className="sm:col-span-2">
                  <Label htmlFor={`f-help-${index}`}>Help text</Label>
                  <Input id={`f-help-${index}`} value={field.helpText} onChange={(e) => updateField(index, { helpText: e.target.value })} />
                </div>
                <div>
                  <Label htmlFor={`f-default-${index}`}>Default value</Label>
                  <Input id={`f-default-${index}`} value={field.defaultValue} onChange={(e) => updateField(index, { defaultValue: e.target.value })} />
                </div>
                {OPTION_TYPES.has(field.fieldType) ? (
                  <div>
                    <Label htmlFor={`f-options-${index}`} required>Options (one per line)</Label>
                    <Textarea
                      id={`f-options-${index}`}
                      value={field.options.join("\n")}
                      onChange={(e) => updateField(index, { options: e.target.value.split("\n") })}
                    />
                  </div>
                ) : null}
              </div>

              <VisibilityRuleEditor
                index={index}
                field={field}
                allFields={fields}
                onChange={(rules) => updateField(index, { visibilityRules: rules })}
              />

              <div className="mt-3 flex items-center justify-between">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={field.isRequired}
                    onChange={(e) => updateField(index, { isRequired: e.target.checked })}
                    className="h-4 w-4"
                  />
                  Required field
                </label>
                <div className="flex gap-1">
                  <Button variant="ghost" size="icon" aria-label="Move field up" onClick={() => moveField(index, -1)}>
                    <ArrowUp className="h-4 w-4" />
                  </Button>
                  <Button variant="ghost" size="icon" aria-label="Move field down" onClick={() => moveField(index, 1)}>
                    <ArrowDown className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Remove field"
                    onClick={() => setFields((current) => current.filter((_, i) => i !== index))}
                  >
                    <Trash2 className="h-4 w-4 text-danger" />
                  </Button>
                </div>
              </div>
            </div>
          ))}
          <FieldError message={fieldErrors.fields} />
        </CardContent>
      </Card>

      <div className="flex justify-end gap-2">
        <Link href="/forms" className={buttonVariants({ variant: "outline" })}>Cancel</Link>
        <Button onClick={save} loading={loading} disabled={!name || !requestTypeId || !workflowId}>
          {existing ? "Save form" : "Create draft form"}
        </Button>
      </div>
    </div>
  );
}

function VisibilityRuleEditor({
  index,
  field,
  allFields,
  onChange,
}: {
  index: number;
  field: FieldDraft;
  allFields: FieldDraft[];
  onChange: (rules: VisibilityRule | null) => void;
}) {
  const rules = field.visibilityRules;
  const otherFields = allFields.filter((other) => other.fieldKey !== field.fieldKey);

  if (!rules) {
    return (
      <button
        type="button"
        className="mt-3 text-xs text-link underline decoration-link/40 underline-offset-4 hover:decoration-link"
        onClick={() =>
          onChange({
            logic: "AND",
            conditions: [{ fieldKey: otherFields[0]?.fieldKey ?? "", operator: "EQUALS", value: "" }],
          })
        }
        disabled={otherFields.length === 0}
      >
        + Add conditional visibility
      </button>
    );
  }

  return (
    <div className="mt-3 rounded-md border border-dashed p-3">
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-2 text-xs font-medium">
          Show this field when
          <Select
            value={rules.logic}
            className="h-7 w-20 text-xs"
            aria-label="Condition logic"
            onChange={(e) => onChange({ ...rules, logic: e.target.value as "AND" | "OR" })}
          >
            <option value="AND">All</option>
            <option value="OR">Any</option>
          </Select>
          of the conditions match:
        </div>
        <button type="button" className="text-xs text-danger hover:underline" onClick={() => onChange(null)}>
          Remove rules
        </button>
      </div>
      <div className="space-y-2">
        {rules.conditions.map((condition, conditionIndex) => (
          <div key={conditionIndex} className="flex flex-wrap items-center gap-2">
            <Select
              value={condition.fieldKey}
              className="h-8 w-40 text-xs"
              aria-label="Condition field"
              onChange={(e) =>
                onChange({
                  ...rules,
                  conditions: rules.conditions.map((entry, i) =>
                    i === conditionIndex ? { ...entry, fieldKey: e.target.value } : entry,
                  ),
                })
              }
            >
              {otherFields.map((other) => (
                <option key={other.fieldKey} value={other.fieldKey}>
                  {other.label || other.fieldKey}
                </option>
              ))}
            </Select>
            <Select
              value={condition.operator}
              className="h-8 w-36 text-xs"
              aria-label="Condition operator"
              onChange={(e) =>
                onChange({
                  ...rules,
                  conditions: rules.conditions.map((entry, i) =>
                    i === conditionIndex ? { ...entry, operator: e.target.value as never } : entry,
                  ),
                })
              }
            >
              <option value="EQUALS">Equals</option>
              <option value="NOT_EQUALS">Not equals</option>
              <option value="CONTAINS">Contains</option>
              <option value="GREATER_THAN">Greater than</option>
              <option value="LESS_THAN">Less than</option>
            </Select>
            <Input
              value={condition.value}
              className="h-8 w-40 text-xs"
              aria-label="Condition value"
              onChange={(e) =>
                onChange({
                  ...rules,
                  conditions: rules.conditions.map((entry, i) =>
                    i === conditionIndex ? { ...entry, value: e.target.value } : entry,
                  ),
                })
              }
            />
            <button
              type="button"
              aria-label="Remove condition"
              className="text-muted-foreground hover:text-danger"
              onClick={() =>
                onChange(
                  rules.conditions.length === 1
                    ? null
                    : { ...rules, conditions: rules.conditions.filter((_, i) => i !== conditionIndex) },
                )
              }
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
        <button
          type="button"
          className="text-xs text-link underline decoration-link/40 underline-offset-4 hover:decoration-link"
          onClick={() =>
            onChange({
              ...rules,
              conditions: [
                ...rules.conditions,
                { fieldKey: otherFields[0]?.fieldKey ?? "", operator: "EQUALS", value: "" },
              ],
            })
          }
        >
          + Add condition
        </button>
      </div>
    </div>
  );
}
