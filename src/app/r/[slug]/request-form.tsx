"use client";

import { useLeaveGuard } from "@/shared/ui/leave-guard";
import { useChangeTracker } from "@/shared/ui/unsaved";
import { unexpectedErrorMessage } from "@/shared/ui/use-action";
import { focusFirstError } from "@/shared/ui/field-error";
import Link from "next/link";

import { useMemo, useState, useEffect } from "react";
import { Plus, Trash2, CheckCircle2 } from "lucide-react";
import { submitPublicRequestAction } from "@/modules/requests/actions";
import { isFieldVisible } from "@/modules/forms/visibility";
import type { VisibilityRule } from "@/modules/forms/validators";
import { Button } from "@/shared/ui/button";
import { Input, Textarea, Select, Label, FieldError, HelperText } from "@/shared/ui/input";
import { Combobox } from "@/shared/ui/combobox";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/shared/ui/card";
import { useToast } from "@/shared/ui/toast";
import { isUsableAt, type OwnedRecord } from "@/shared/auth/sharing";

/**
 * Public single-page request form (SDS Doc 22): inline validation, conditional
 * visibility, multiple request items each processed independently.
 */

export interface PublicField {
  fieldKey: string;
  label: string;
  fieldType: string;
  placeholder: string | null;
  helpText: string | null;
  isRequired: boolean;
  defaultValue: string | null;
  options: string[];
  visibilityRules: VisibilityRule | null;
}

interface PublicApplication extends OwnedRecord {
  id: string;
  name: string;
  roles: { id: string; name: string; description?: string | null }[];
}

interface ItemDraft {
  key: number;
  /** Only set on an all-in-one form, where each row picks its own kind. */
  rowType?: "APPLICATION" | "ASSET";
  applicationId?: string;
  applicationRoleId?: string;
  assetCategoryId?: string;
  description?: string;
  /** Answers to the request fields defined on the chosen application/category. */
  fieldValues: Record<string, string | string[]>;
}

/** One application the requester already holds, for the role-change form. */
interface AccessEntry {
  assignmentId: string;
  applicationId: string;
  applicationName: string;
  currentRoleId: string | null;
  currentRoleName: string | null;
  roles: { id: string; name: string }[];
  fields: {
    fieldKey: string;
    label: string;
    fieldType: string;
    isRequired: boolean;
    options: string[];
  }[];
  currentValues: Record<string, string | string[]>;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface ParticipantDraft {
  name: string;
  email: string;
  employeeId: string;
  departmentId: string;
  /** Free text: the position may not exist in the catalogue yet. */
  positionTitle: string;
}

const EMPTY_PARTICIPANT: ParticipantDraft = {
  name: "",
  email: "",
  employeeId: "",
  departmentId: "",
  positionTitle: "",
};

/** Where the search for what an employee holds stands. */
type Lookup = "waiting" | "looking" | "found" | "none" | "failed";
const LOOKUP_TEXT: Partial<Record<Lookup, string>> = {
  looking: "Looking this up…",
  failed: "This could not be looked up just now. Check your connection, then change the employee ID to try again.",
};

export function PublicRequestForm({
  slug,
  requestTypeKind,
  fields,
  applications,
  assetCategories,
  departments,
  positions,
  companies,
  allowsThirdParty = false,
  formCompanyId,
  servedCompanyIds,
  requestFieldsByTarget,
  allowsMixedItems,
  fixedApplicationId,
  fixedAssetCategoryId,
  signedIn = null,
  onCompanyChange,
}: {
  slug: string;
  requestTypeKind: string;
  fields: PublicField[];
  applications: PublicApplication[];
  assetCategories: { id: string; name: string }[];
  departments: { id: string; name: string; companyId: string }[];
  positions: { id: string; name: string; companyId: string }[];
  companies: { id: string; name: string }[];
  /** Form accepts contractors/tenants who are not employees. */
  allowsThirdParty?: boolean;
  formCompanyId: string | null;
  /** The companies a shared form serves; null when that is every company. */
  servedCompanyIds: string[] | null;
  /** Extra questions keyed by application id or asset category id (Doc 08/11). */
  requestFieldsByTarget: Record<string, PublicField[]>;
  /** All-in-one form: each row chooses its own kind. */
  allowsMixedItems: boolean;
  /** Dedicated form: the target is fixed and never shown as a choice. */
  fixedApplicationId: string | null;
  fixedAssetCategoryId: string | null;
  /** The signed-in person's own details, filled in as the requester (still editable). */
  signedIn?: (ParticipantDraft & { companyId: string }) | null;
  /** Told whose company the request is for, now and whenever that changes. */
  onCompanyChange?: (companyId: string) => void;
}) {
  const { toast } = useToast();
  // A company-bound form keeps its company; the person's department only fits
  // when it belongs to that company.
  const startsInOwnCompany = !!signedIn && (!formCompanyId || formCompanyId === signedIn.companyId);
  const [requester, setRequester] = useState<ParticipantDraft>(() =>
    signedIn
      ? {
          name: signedIn.name,
          email: signedIn.email,
          employeeId: signedIn.employeeId,
          departmentId: startsInOwnCompany ? signedIn.departmentId : "",
          positionTitle: signedIn.positionTitle,
        }
      : EMPTY_PARTICIPANT,
  );
  const [requestedFor, setRequestedFor] = useState<ParticipantDraft>(EMPTY_PARTICIPANT);
  const [requesterCompanyId, setRequesterCompanyId] = useState(
    formCompanyId ?? (signedIn ? signedIn.companyId : ""),
  );
  const [requestedForCompanyId, setRequestedForCompanyId] = useState(
    formCompanyId ?? (servedCompanyIds?.length === 1 ? servedCompanyIds[0]! : ""),
  );
  // A form shared with chosen companies is only for their people.
  const servedCompanies = servedCompanyIds ? companies.filter((company) => servedCompanyIds.includes(company.id)) : companies;

  // A shared form carries the applications of every company it serves; which of
  // them may be requested depends on who the request is for, so the list narrows
  // as soon as their company is chosen. Until then only those used everywhere show.
  const availableApplications = applications.filter((application) =>
    isUsableAt(application, formCompanyId ?? requestedForCompanyId),
  );

  // Each participant names their own company, since a form may be shared across
  // companies; their department and position lists follow that choice.
  const requesterDepartments = departments.filter((entry) => entry.companyId === requesterCompanyId);
  const requesterPositions = positions.filter((entry) => entry.companyId === requesterCompanyId);
  const requestedForDepartments = departments.filter((entry) => entry.companyId === requestedForCompanyId);
  const requestedForPositions = positions.filter((entry) => entry.companyId === requestedForCompanyId);
  const isCheckout = requestTypeKind === "ASSET_CHECKOUT";
  const isRoleChange = requestTypeKind === "ROLE_CHANGE";
  // Checkout is self-service: the requester is the person the request is about,
  // so there is no separate "requested for". A role change is raised for
  // somebody else (segregation of duties), so it keeps both participants and
  // loads the access of the requested-for employee.
  const isSelfService = isCheckout;
  const subjectCompanyId = isSelfService ? requesterCompanyId : requestedForCompanyId;
  useEffect(() => onCompanyChange?.(subjectCompanyId), [onCompanyChange, subjectCompanyId]);
  const [myAssets, setMyAssets] = useState<
    {
      id: string;
      name: string;
      category: string | null;
      categoryId: string | null;
      model: string | null;
      serialNumber: string | null;
      assetTag: string | null;
    }[]
  >([]);
  const [checkout, setCheckout] = useState({ assetId: "", leaveType: "", start: "", end: "" });
  const [assetLookup, setAssetLookup] = useState<Lookup>("waiting");
  const selectedAsset = myAssets.find((asset) => asset.id === checkout.assetId);
  const [myAccess, setMyAccess] = useState<AccessEntry[]>([]);
  const [accessLookup, setAccessLookup] = useState<Lookup>("waiting");
  const [roleChange, setRoleChange] = useState({
    assignmentId: "",
    roleId: "",
    fieldValues: {} as Record<string, string | string[]>,
  });
  const selectedAccess = myAccess.find((entry) => entry.assignmentId === roleChange.assignmentId);

  // Look up what this employee holds as soon as they have named themselves.
  // Debounced, because the employee ID is typed a character at a time. Both the
  // ID and the work email are sent so the server can fall back to email when the
  // stored employee ID has a stray character that the natural ID does not.
  useEffect(() => {
    const employeeId = requester.employeeId.trim();
    const email = requester.email.trim();
    if (!isCheckout || !requesterCompanyId || (!employeeId && !email)) {
      setMyAssets([]);
      setAssetLookup("waiting");
      return;
    }
    setAssetLookup("looking");
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const query = new URLSearchParams({ companyId: requesterCompanyId });
      if (employeeId) query.set("employeeId", employeeId);
      if (email) query.set("email", email);
      fetch(`/api/public/my-assets?${query.toString()}`, { signal: controller.signal })
        .then(async (response) => {
          if (!response.ok) throw new Error(`Lookup answered ${response.status}`);
          const found = (await response.json()).assets ?? [];
          setMyAssets(found);
          setAssetLookup(found.length > 0 ? "found" : "none");
        })
        .catch(() => {
          // Typing on starts a new lookup and stops this one; that is no failure.
          if (controller.signal.aborted) return;
          setMyAssets([]);
          setAssetLookup("failed");
        });
    }, 400);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [isCheckout, requesterCompanyId, requester.employeeId, requester.email]);

  // The same lookup for the role-change form, but keyed to the requested-for
  // employee: a role change is raised for somebody else, so it is their
  // existing access the requester picks from, not the requester's own.
  useEffect(() => {
    const employeeId = requestedFor.employeeId.trim();
    const email = requestedFor.email.trim();
    if (!isRoleChange || !requestedForCompanyId || (!employeeId && !email)) {
      setMyAccess([]);
      setAccessLookup("waiting");
      return;
    }
    setAccessLookup("looking");
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const query = new URLSearchParams({ companyId: requestedForCompanyId });
      if (employeeId) query.set("employeeId", employeeId);
      if (email) query.set("email", email);
      fetch(`/api/public/my-access?${query.toString()}`, { signal: controller.signal })
        .then(async (response) => {
          if (!response.ok) throw new Error(`Lookup answered ${response.status}`);
          const found = (await response.json()).access ?? [];
          setMyAccess(found);
          setAccessLookup(found.length > 0 ? "found" : "none");
        })
        .catch(() => {
          // Typing on starts a new lookup and stops this one; that is no failure.
          if (controller.signal.aborted) return;
          setMyAccess([]);
          setAccessLookup("failed");
        });
    }, 400);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [isRoleChange, requestedForCompanyId, requestedFor.employeeId, requestedFor.email]);

  const [values, setValues] = useState<Record<string, string | string[]>>(() => {
    const initial: Record<string, string | string[]> = {};
    for (const field of fields) {
      if (field.defaultValue) initial[field.fieldKey] = field.defaultValue;
    }
    return initial;
  });
  const [items, setItems] = useState<ItemDraft[]>([
    {
      key: 1,
      fieldValues: {},
      ...(allowsMixedItems ? { rowType: "APPLICATION" as const } : {}),
      ...(fixedApplicationId ? { applicationId: fixedApplicationId } : {}),
      ...(fixedAssetCategoryId ? { assetCategoryId: fixedAssetCategoryId } : {}),
    },
  ]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [attested, setAttested] = useState(false);
  // A third party has no department here; they name their own employer instead.
  const [isThirdParty, setIsThirdParty] = useState(false);
  const [externalCompany, setExternalCompany] = useState("");
  const [loading, setLoading] = useState(false);
  const tracker = useChangeTracker<HTMLFormElement>();
  // The form is gone once it is sent, and with it anything to lose.
  useLeaveGuard(tracker.changed);
  const [done, setDone] = useState<{ id: string; requestNumber: string; message: string | null } | null>(null);

  const itemMode = useMemo(() => {
    if (requestTypeKind === "APPLICATION_ACCESS") return "APPLICATION" as const;
    if (requestTypeKind === "ASSET_REQUEST") return "ASSET" as const;
    if (requestTypeKind === "ASSET_CHECKOUT") return "CHECKOUT" as const;
    if (requestTypeKind === "ROLE_CHANGE") return "ROLE_CHANGE" as const;
    return "GENERAL" as const;
  }, [requestTypeKind]);

  const visibleFields = fields.filter((field) => isFieldVisible(field.visibilityRules, values));

  function setFieldValue(key: string, value: string | string[]) {
    setValues((current) => ({ ...current, [key]: value }));
    setErrors((current) => {
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  /** Once the messages are on the page: the first field with one (Doc 03 Ch5). */
  function goToFirstError() {
    setTimeout(() => focusFirstError(tracker.ref.current ?? document), 60);
  }

  function validateClient(): boolean {
    const nextErrors: Record<string, string> = {};
    if (isCheckout) {
      if (!checkout.assetId) nextErrors.item_0_checkout_asset_id = "Select the asset you are taking.";
      if (!checkout.leaveType) nextErrors.item_0_checkout_leave_type = "Select the type of leave.";
      if (!checkout.start) nextErrors.item_0_checkout_start_date = "Enter the date you are leaving.";
      if (!checkout.end) nextErrors.item_0_checkout_end_date = "Enter the date you are back.";
      if (checkout.start && checkout.end && checkout.end < checkout.start) {
        nextErrors.item_0_checkout_end_date = "The return date cannot be before the start date.";
      }
    }
    if (isRoleChange) {
      if (!roleChange.assignmentId) {
        nextErrors.item_0_role_change_access = "Select the access you want to change.";
      } else if (selectedAccess) {
        // Something must actually change: a new role, or a changed field value.
        const roleChanged =
          selectedAccess.roles.length > 0 &&
          roleChange.roleId !== "" &&
          roleChange.roleId !== (selectedAccess.currentRoleId ?? "");
        const fieldsChanged =
          JSON.stringify(roleChange.fieldValues) !== JSON.stringify(selectedAccess.currentValues);
        if (!roleChanged && !fieldsChanged) {
          nextErrors.item_0_role_change_access =
            "Change the role or one of the fields before submitting.";
        }
        for (const field of selectedAccess.fields) {
          const value = roleChange.fieldValues[field.fieldKey];
          const empty =
            value === undefined || value === "" || (Array.isArray(value) && value.length === 0);
          if (field.isRequired && empty) {
            nextErrors[`item_0_${field.fieldKey}`] = `${field.label} is required.`;
          }
        }
      }
    }
    const effectiveRequestedFor = isSelfService ? requester : requestedFor;
    const checkParticipant = (prefix: string, participant: ParticipantDraft, skipDepartment = false) => {
      if (!participant.name.trim()) nextErrors[`${prefix}Name`] = "Name is required.";
      if (!EMAIL_PATTERN.test(participant.email)) nextErrors[`${prefix}Email`] = "Enter a valid email address.";
      if (!participant.employeeId.trim()) nextErrors[`${prefix}EmployeeId`] = "An ID is required.";
      if (!skipDepartment && !participant.departmentId) {
        nextErrors[`${prefix}DepartmentId`] = "Select a department.";
      }
      if (!participant.positionTitle.trim()) nextErrors[`${prefix}PositionTitle`] = "Enter a position.";
    };
    checkParticipant("requester", requester);
    // A third party has no department here; they give their own employer instead.
    checkParticipant("requestedFor", effectiveRequestedFor, isThirdParty);
    if (isThirdParty && !externalCompany.trim()) {
      nextErrors.requestedForExternalCompany = "Enter the company this person works for.";
    }
    for (const field of visibleFields) {
      const value = values[field.fieldKey];
      const empty = value === undefined || value === "" || (Array.isArray(value) && value.length === 0);
      if (field.isRequired && empty) {
        nextErrors[field.fieldKey] = `${field.label} is required.`;
      }
      if (field.fieldType === "EMAIL" && !empty && !EMAIL_PATTERN.test(String(value))) {
        nextErrors[field.fieldKey] = "Enter a valid email address.";
      }
      if (field.fieldType === "NUMBER" && !empty && !Number.isFinite(Number(value))) {
        nextErrors[field.fieldKey] = `${field.label} must be a number.`;
      }
    }
    // Checkout and role change carry their own dedicated fields, validated
    // above; the generic item rows below do not apply to them.
    if (!isCheckout && !isRoleChange) items.forEach((item, index) => {
      const rowMode = allowsMixedItems ? (item.rowType ?? "APPLICATION") : itemMode;
      if (rowMode === "APPLICATION" && !item.applicationId) {
        nextErrors[`item-${index}`] = "Select an application.";
      }
      // A role is required whenever the chosen application defines any.
      if (rowMode === "APPLICATION" && item.applicationId && !item.applicationRoleId) {
        const roles = availableApplications.find((application) => application.id === item.applicationId)?.roles ?? [];
        if (roles.length > 0) nextErrors[`item-${index}`] = "Select an access role.";
      }
      if (rowMode === "ASSET" && !item.assetCategoryId) {
        nextErrors[`item-${index}`] = "Select an asset category.";
      }
      // Required questions from the chosen application or category.
      const targetId = item.applicationId || item.assetCategoryId;
      for (const field of targetId ? requestFieldsByTarget[targetId] ?? [] : []) {
        const value = item.fieldValues[field.fieldKey];
        const empty = value === undefined || value === "" || (Array.isArray(value) && value.length === 0);
        if (field.isRequired && empty) {
          nextErrors[`item_${index}_${field.fieldKey}`] = `${field.label} is required.`;
        }
      }
      if ((itemMode === "ROLE_CHANGE" || itemMode === "GENERAL") && !item.description?.trim()) {
        nextErrors[`item-${index}`] = "Please describe the request.";
      }
    });
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      goToFirstError();
      return false;
    }
    return true;
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!validateClient()) return;
    setLoading(true);
    const effectiveRequestedFor = isSelfService ? requester : requestedFor;
    try {
      const result = await submitPublicRequestAction({
        slug,
        requesterName: requester.name.trim(),
        requesterEmail: requester.email.trim(),
        requesterEmployeeId: requester.employeeId.trim(),
        requesterDepartmentId: requester.departmentId,
        requesterPositionTitle: requester.positionTitle.trim(),
        requestedForName: effectiveRequestedFor.name.trim(),
        requestedForEmail: effectiveRequestedFor.email.trim(),
        requestedForEmployeeId: effectiveRequestedFor.employeeId.trim(),
        requesterCompanyId,
        requestedForCompanyId: subjectCompanyId,
        isThirdParty,
        requestedForExternalCompany: isThirdParty ? externalCompany.trim() : undefined,
        requestedForDepartmentId: isThirdParty ? undefined : effectiveRequestedFor.departmentId,
        requestedForPositionTitle: effectiveRequestedFor.positionTitle.trim(),
        fieldValues: values,
        website: "",
        items: isCheckout
          ? [
              {
                itemType: "ASSET" as const,
                applicationId: undefined,
                applicationRoleId: undefined,
                assetCategoryId: selectedAsset?.categoryId ?? undefined,
                description: selectedAsset
                  ? `${selectedAsset.name}${selectedAsset.assetTag ? ` (${selectedAsset.assetTag})` : ""}`
                  : undefined,
                fieldValues: {
                  checkout_asset_id: checkout.assetId,
                  checkout_leave_type: checkout.leaveType,
                  checkout_start_date: checkout.start,
                  checkout_end_date: checkout.end,
                },
              },
            ]
          : isRoleChange
          ? [
              {
                itemType: "ROLE_CHANGE" as const,
                applicationId: selectedAccess?.applicationId,
                // The new role. Blank means "keep the current role" (a
                // fields-only change), so it is only sent when actually chosen.
                applicationRoleId: roleChange.roleId || undefined,
                assetCategoryId: undefined,
                description: undefined,
                fieldValues: roleChange.fieldValues,
              },
            ]
          : items.map((item) => ({
          itemType: allowsMixedItems ? (item.rowType ?? "APPLICATION") : itemMode,
          applicationId: item.applicationId || undefined,
          applicationRoleId: item.applicationRoleId || undefined,
          assetCategoryId: item.assetCategoryId || undefined,
          description: item.description || undefined,
          fieldValues: item.fieldValues,
        })),
      });
      if (result.ok) {
        setDone({ id: result.data.requestId, requestNumber: result.data.requestNumber, message: result.data.confirmationMessage });
      } else {
        setErrors(result.fieldErrors ?? {});
        toast("error", result.error);
        if (result.fieldErrors) goToFirstError();
      }
    } catch {
      toast("error", unexpectedErrorMessage());
    } finally {
      setLoading(false);
    }
  }

  if (done) {
    return (
      <Card>
        <CardContent className="p-8 text-center">
          <CheckCircle2 className="mx-auto h-12 w-12 text-success" aria-hidden />
          <h2 className="mt-4 text-2xl font-semibold">Request submitted</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            {done.message ?? "Your request has been received and routed for approval."}
          </p>
          <p className="mt-4 inline-block rounded-md bg-muted px-4 py-2 font-mono text-sm font-semibold">
            {done.requestNumber}
          </p>
          <p className="mt-4 text-xs text-muted-foreground">
            We will email you when the request is approved or rejected. You can also follow it under My requests.
          </p>
          <p className="mt-5 flex flex-wrap justify-center gap-2">
            <Link
              href={`/me/requests/${done.id}`}
              className="inline-flex h-9 items-center rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
            >
              See your request
            </Link>
            <Link
              href="/r"
              className="inline-flex h-9 items-center rounded-full border border-input bg-card px-4 text-sm font-medium transition-colors hover:border-primary/40 hover:bg-accent hover:text-accent-foreground"
            >
              Back to forms
            </Link>
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <form ref={tracker.ref} {...tracker.handlers} onSubmit={handleSubmit} noValidate className="space-y-5">
      {/* Honeypot (Doc 05 Ch7): hidden from humans, filled only by bots. */}
      <div className="absolute -left-[9999px] top-auto" aria-hidden>
        <label htmlFor="website">Website</label>
        <input id="website" name="website" type="text" tabIndex={-1} autoComplete="off" />
      </div>

      <ParticipantCard
        title={isSelfService ? "Your details" : "Requested by"}
        prefix="requester"
        participant={requester}
        onChange={setRequester}
        departments={requesterDepartments}
        positions={requesterPositions}
        errors={errors}
        companySelect={
          <div>
            <Label htmlFor="requester-company" required>Company</Label>
            <Combobox
              id="requester-company"
              value={requesterCompanyId}
              options={(isSelfService ? servedCompanies : companies).map((company) => ({ value: company.id, label: company.name }))}
              onChange={(value) => {
                setRequesterCompanyId(value);
                // Department and position belong to the company; reset them.
                setRequester((current) => ({ ...current, departmentId: "" }));
              }}
            />
            <FieldError message={errors.requesterCompanyId} />
          </div>
        }
      />

      {isSelfService ? null : (
      <Card>
        <CardHeader>
          <CardTitle>Requested for</CardTitle>
          <CardDescription>
            The person who will receive this access or equipment. This cannot be the same as the
            requester.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
            <div>
              <Label htmlFor="requestedFor-company" required>
                {isThirdParty ? "Business Unit" : "Company"}
              </Label>
              <Combobox
              id="requestedFor-company"
              value={requestedForCompanyId}
              options={servedCompanies.map((company) => ({ value: company.id, label: company.name }))}
              onChange={(value) => {
                setRequestedForCompanyId(value);
                // Department and position belong to the company; reset them.
                setRequestedFor((current) => ({ ...current, departmentId: "" }));
              }}
            />
              <FieldError message={errors.requestedForCompanyId} />
            </div>
            {allowsThirdParty ? (
              <label className="flex items-start gap-2 rounded-md border bg-muted/30 p-3 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4"
                  checked={isThirdParty}
                  onChange={(event) => setIsThirdParty(event.target.checked)}
                />
                <span>
                  This request is for a third party
                  <span className="block text-xs text-muted-foreground">
                    Tick this for a contractor or tenant who is not an employee. They belong to no
                    department here, so name the company they work for instead.
                  </span>
                </span>
              </label>
            ) : null}
            {isThirdParty ? (
              <div>
                <Label htmlFor="requestedFor-external-company" required>Company or organisation</Label>
                <Input
                  id="requestedFor-external-company"
                  value={externalCompany}
                  onChange={(event) => setExternalCompany(event.target.value)}
                  placeholder="The company this person actually works for"
                />
                <FieldError message={errors.requestedForExternalCompany} />
                <HelperText>
                  The business unit above is where they work; this is their own employer.
                </HelperText>
              </div>
            ) : null}
            <ParticipantFields
              prefix="requestedFor"
              participant={requestedFor}
              onChange={setRequestedFor}
              departments={requestedForDepartments}
              positions={requestedForPositions}
              errors={errors}
              hideDepartment={isThirdParty}
            />
        </CardContent>
      </Card>
      )}

      {isCheckout ? (
        <Card>
          <CardHeader>
            <CardTitle>Equipment and dates</CardTitle>
            <CardDescription>
              Only equipment already assigned to you can be taken off site. Model and serial number
              are filled in from our records.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Label htmlFor="checkout-asset" required>Asset</Label>
              {myAssets.length === 0 ? (
                <p role="status" className="rounded-md border border-dashed border-input px-3 py-2 text-sm text-muted-foreground">
                  {assetLookup === "none"
                    ? "No equipment found for this employee. Check the company and ID above."
                    : LOOKUP_TEXT[assetLookup] ??
                      "Enter your company and employee ID above and your assigned equipment will appear here."}
                </p>
              ) : (
                <Combobox
                  id="checkout-asset"
                  value={checkout.assetId}
                  onChange={(value) => setCheckout((current) => ({ ...current, assetId: value }))}
                  options={myAssets.map((asset) => ({
                    value: asset.id,
                    label: [asset.category, asset.name, asset.assetTag].filter(Boolean).join(" · "),
                  }))}
                  placeholder="Select the asset you are taking"
                />
              )}
              <FieldError message={errors.item_0_checkout_asset_id} />
            </div>

            {selectedAsset ? (
              <div className="grid grid-cols-1 gap-2 rounded-md border bg-muted/30 p-3 text-sm sm:col-span-2 sm:grid-cols-3">
                <div>
                  <p className="label-caps text-muted-foreground">Category</p>
                  <p>{selectedAsset.category ?? "None"}</p>
                </div>
                <div>
                  <p className="label-caps text-muted-foreground">Model</p>
                  <p>{selectedAsset.model ?? "None"}</p>
                </div>
                <div>
                  <p className="label-caps text-muted-foreground">Serial number</p>
                  <p className="font-register">{selectedAsset.serialNumber ?? "None"}</p>
                </div>
              </div>
            ) : null}

            <div>
              <Label htmlFor="checkout-leave" required>Leave type</Label>
              <Select
                id="checkout-leave"
                value={checkout.leaveType}
                onChange={(event) =>
                  setCheckout((current) => ({ ...current, leaveType: event.target.value }))
                }
              >
                <option value="">Select…</option>
                <option value="ANNUAL">Annual leave</option>
                <option value="BUSINESS">Business travel</option>
                <option value="SICK">Sick leave</option>
                <option value="OTHER">Other</option>
              </Select>
              <FieldError message={errors.item_0_checkout_leave_type} />
            </div>
            <div />
            <div>
              <Label htmlFor="checkout-start" required>Taking it from</Label>
              <Input
                id="checkout-start"
                type="date"
                value={checkout.start}
                onChange={(event) =>
                  setCheckout((current) => ({ ...current, start: event.target.value }))
                }
              />
              <FieldError message={errors.item_0_checkout_start_date} />
            </div>
            <div>
              <Label htmlFor="checkout-end" required>Returning on</Label>
              <Input
                id="checkout-end"
                type="date"
                value={checkout.end}
                onChange={(event) =>
                  setCheckout((current) => ({ ...current, end: event.target.value }))
                }
              />
              <FieldError message={errors.item_0_checkout_end_date} />
            </div>
          </CardContent>
        </Card>
      ) : isRoleChange ? (
        <Card>
          <CardHeader>
            <CardTitle>Access to change</CardTitle>
            <CardDescription>
              Pick the application access the employee already holds, then set the new role or
              change the request fields. Only access on record for that employee can be changed
              here.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <Label htmlFor="role-change-access" required>Application access</Label>
              {myAccess.length === 0 ? (
                <p role="status" className="rounded-md border border-dashed border-input px-3 py-2 text-sm text-muted-foreground">
                  {accessLookup === "none"
                    ? "No access found for this employee. Check the company and ID above."
                    : LOOKUP_TEXT[accessLookup] ??
                      "Enter the employee's company and ID above and the access they hold will appear here."}
                </p>
              ) : (
                <Combobox
                  id="role-change-access"
                  value={roleChange.assignmentId}
                  onChange={(value) => {
                    const entry = myAccess.find((a) => a.assignmentId === value);
                    setRoleChange({
                      assignmentId: value,
                      roleId: entry?.currentRoleId ?? "",
                      fieldValues: entry ? { ...entry.currentValues } : {},
                    });
                    setErrors((current) => {
                      const next = { ...current };
                      delete next.item_0_role_change_access;
                      return next;
                    });
                  }}
                  options={myAccess.map((entry) => ({
                    value: entry.assignmentId,
                    label: entry.currentRoleName
                      ? `${entry.applicationName} · ${entry.currentRoleName}`
                      : entry.applicationName,
                  }))}
                  placeholder="Select the access to change"
                />
              )}
              <FieldError message={errors.item_0_role_change_access} />
            </div>

            {selectedAccess ? (
              <div className="space-y-4 rounded-md border bg-muted/30 p-3">
                {selectedAccess.roles.length > 0 ? (
                  <div>
                    <Label htmlFor="role-change-role">New role</Label>
                    <Combobox
                      id="role-change-role"
                      value={roleChange.roleId}
                      onChange={(value) =>
                        setRoleChange((current) => ({ ...current, roleId: value }))
                      }
                      options={selectedAccess.roles.map((role) => ({
                        value: role.id,
                        label: role.name,
                      }))}
                      placeholder="Select a role"
                    />
                    <HelperText>Currently {selectedAccess.currentRoleName ?? "no role"}.</HelperText>
                  </div>
                ) : null}

                {selectedAccess.fields.map((field) => {
                  const value = roleChange.fieldValues[field.fieldKey];
                  const isMulti =
                    field.fieldType === "MULTI_SELECT" || field.fieldType === "CHECKBOX";
                  const setValue = (next: string | string[]) =>
                    setRoleChange((current) => ({
                      ...current,
                      fieldValues: { ...current.fieldValues, [field.fieldKey]: next },
                    }));
                  return (
                    <div key={field.fieldKey}>
                      <Label htmlFor={`role-change-${field.fieldKey}`} required={field.isRequired}>
                        {field.label}
                      </Label>
                      {isMulti ? (
                        <div className="mt-1 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                          {field.options.map((option) => {
                            const selected = Array.isArray(value) ? value : [];
                            return (
                              <label key={option} className="flex items-center gap-2 text-sm">
                                <input
                                  type="checkbox"
                                  className="h-4 w-4 rounded border-input"
                                  checked={selected.includes(option)}
                                  onChange={(event) => {
                                    const list = Array.isArray(value) ? value : [];
                                    setValue(
                                      event.target.checked
                                        ? [...list, option]
                                        : list.filter((entry) => entry !== option),
                                    );
                                  }}
                                />
                                {option}
                              </label>
                            );
                          })}
                        </div>
                      ) : field.options.length > 0 ? (
                        <Combobox
                          id={`role-change-${field.fieldKey}`}
                          value={(value as string) ?? ""}
                          onChange={(next) => setValue(next)}
                          options={field.options.map((option) => ({ value: option, label: option }))}
                        />
                      ) : (
                        <Input
                          id={`role-change-${field.fieldKey}`}
                          value={Array.isArray(value) ? value.join(", ") : ((value as string) ?? "")}
                          onChange={(event) => setValue(event.target.value)}
                        />
                      )}
                      <FieldError message={errors[`item_0_${field.fieldKey}`]} />
                    </div>
                  );
                })}
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : (
      <Card>
        <CardHeader>
          <CardTitle>
            {itemMode === "APPLICATION"
              ? "Applications requested"
              : itemMode === "ASSET"
                ? "Assets requested"
                : allowsMixedItems
                  ? "What do you need?"
                  : "Request items"}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {items.map((item, index) => (
            <div key={item.key} className="rounded-md border p-3">
              <div className="flex items-start gap-3">
                <div className="grid grid-cols-1 flex-1 gap-3 sm:grid-cols-2">
                  {/* An all-in-one row picks its own kind first. */}
                  {allowsMixedItems ? (
                    <div className="sm:col-span-2">
                      <Label htmlFor={`field-item-kind-${index}`} required>What do you need?</Label>
                      <Select
                        id={`field-item-kind-${index}`}
                        value={item.rowType ?? "APPLICATION"}
                        onChange={(event) =>
                          setItems((current) =>
                            current.map((entry, i) =>
                              i === index
                                ? {
                                    ...entry,
                                    rowType: event.target.value as "APPLICATION" | "ASSET",
                                    applicationId: undefined,
                                    applicationRoleId: undefined,
                                    assetCategoryId: undefined,
                                    fieldValues: {},
                                  }
                                : entry,
                            ),
                          )
                        }
                      >
                        <option value="APPLICATION">Application access</option>
                        <option value="ASSET">Asset</option>
                      </Select>
                    </div>
                  ) : null}
                  {(allowsMixedItems ? (item.rowType ?? "APPLICATION") === "APPLICATION" : itemMode === "APPLICATION") ? (
                    <>
                      <div>
                        <Label htmlFor={`field-item-${index}`} required>Application</Label>
                        <Combobox
                          id={`field-item-${index}`}
                          value={item.applicationId ?? ""}
                          placeholder="Select an application…"
                          // A form for one application keeps it; the all-in-one form is where it changes.
                          disabled={!!fixedApplicationId}
                          options={availableApplications.map((application) => ({
                            value: application.id,
                            label: application.name,
                          }))}
                          onChange={(value) =>
                            setItems((current) =>
                              current.map((entry, i) =>
                                i === index
                                  ? { ...entry, applicationId: value, applicationRoleId: undefined, fieldValues: {} }
                                  : entry,
                              ),
                            )
                          }
                        />
                      </div>
                      <div>
                        <Label
                          htmlFor={`field-item-role-${index}`}
                          required={
                            (availableApplications.find((application) => application.id === item.applicationId)?.roles ?? [])
                              .length > 0
                          }
                        >
                          Access role
                        </Label>
<Combobox
                          id={`field-item-role-${index}`}
                          value={item.applicationRoleId ?? ""}
                          placeholder="Select a role…"
                          disabled={!item.applicationId}
                          options={(
                            availableApplications.find((application) => application.id === item.applicationId)?.roles ?? []
                          ).map((role) => ({ value: role.id, label: role.name }))}
                          onChange={(value) =>
                            setItems((current) =>
                              current.map((entry, i) =>
                                i === index ? { ...entry, applicationRoleId: value || undefined } : entry,
                              ),
                            )
                          }
                        />
                        {(() => {
                          const description = availableApplications
                            .find((application) => application.id === item.applicationId)
                            ?.roles.find((role) => role.id === item.applicationRoleId)?.description;
                          return description ? <HelperText>{description}</HelperText> : null;
                        })()}
                      </div>
                    </>
                  ) : (allowsMixedItems ? item.rowType === "ASSET" : itemMode === "ASSET") ? (
                    <div className="sm:col-span-2">
                      <Label htmlFor={`field-item-${index}`} required>Asset category</Label>
                      <Combobox
                        id={`field-item-${index}`}
                        value={item.assetCategoryId ?? ""}
                        placeholder="Select a category…"
                        disabled={!!fixedAssetCategoryId}
                        options={assetCategories.map((category) => ({
                          value: category.id,
                          label: category.name,
                        }))}
                        onChange={(value) =>
                          setItems((current) =>
                            current.map((entry, i) =>
                              i === index ? { ...entry, assetCategoryId: value, fieldValues: {} } : entry,
                            ),
                          )
                        }
                      />
                    </div>
                  ) : (
                    <div className="sm:col-span-2">
                      <Label htmlFor={`field-item-${index}`} required>Description</Label>
                      <Textarea
                        id={`field-item-${index}`}
                        value={item.description ?? ""}
                        onChange={(event) =>
                          setItems((current) =>
                            current.map((entry, i) =>
                              i === index ? { ...entry, description: event.target.value } : entry,
                            ),
                          )
                        }
                        placeholder="Describe what is required…"
                      />
                    </div>
                  )}
                  {itemMode !== "ROLE_CHANGE" && itemMode !== "GENERAL" ? (
                    <div className="sm:col-span-2">
                      <Label htmlFor={`field-item-notes-${index}`}>Notes (optional)</Label>
                      <Input
                        id={`field-item-notes-${index}`}
                        value={item.description ?? ""}
                        onChange={(event) =>
                          setItems((current) =>
                            current.map((entry, i) =>
                              i === index ? { ...entry, description: event.target.value } : entry,
                            ),
                          )
                        }
                        placeholder="Additional context for this item"
                      />
                    </div>
                  ) : null}
                </div>
                {items.length > 1 ? (
                  <button
                    type="button"
                    onClick={() => setItems((current) => current.filter((_, i) => i !== index))}
                    className="tap-target mt-6 rounded-full text-muted-foreground hover:text-danger"
                    aria-label={`Remove item ${index + 1}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                ) : null}
              </div>
              {/* Questions defined on the chosen application or category, so an
                  all-in-one form asks exactly what that target needs. */}
              {(() => {
                const targetId = item.applicationId || item.assetCategoryId;
                const targetFields = targetId ? requestFieldsByTarget[targetId] ?? [] : [];
                if (targetFields.length === 0) return null;
                return (
                  <div className="mt-3 grid grid-cols-1 gap-4 border-t pt-3 sm:grid-cols-2">
                    {targetFields.map((field) => (
                      <DynamicField
                        key={field.fieldKey}
                        field={field}
                        idPrefix={`item-${index}`}
                        value={item.fieldValues[field.fieldKey]}
                        error={errors[`item_${index}_${field.fieldKey}`]}
                        onChange={(value) =>
                          setItems((current) =>
                            current.map((entry, i) =>
                              i === index
                                ? { ...entry, fieldValues: { ...entry.fieldValues, [field.fieldKey]: value } }
                                : entry,
                            ),
                          )
                        }
                      />
                    ))}
                  </div>
                );
              })()}
              <FieldError
                message={errors[`item-${index}`]}
                controlId={
                  item.applicationId && !item.applicationRoleId ? `field-item-role-${index}` : `field-item-${index}`
                }
              />
            </div>
          ))}
          {fixedApplicationId || fixedAssetCategoryId ? null : (
            <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setItems((current) => [
              ...current,
              {
                fieldValues: {},
                key: Date.now(),
                ...(allowsMixedItems ? { rowType: "APPLICATION" as const } : {}),
                ...(fixedApplicationId ? { applicationId: fixedApplicationId } : {}),
                ...(fixedAssetCategoryId ? { assetCategoryId: fixedAssetCategoryId } : {}),
              },
            ])}
          >
            <Plus className="h-4 w-4" /> Add another item
          </Button>
          )}
        </CardContent>
      </Card>
      )}

      {visibleFields.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Request details</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {visibleFields.map((field) => (
              <DynamicField
                key={field.fieldKey}
                field={field}
                value={values[field.fieldKey]}
                error={errors[field.fieldKey]}
                onChange={(value) => setFieldValue(field.fieldKey, value)}
              />
            ))}
          </CardContent>
        </Card>
      ) : null}

      <label className="flex items-start gap-2 text-sm text-muted-foreground">
        <input
          type="checkbox"
          checked={attested}
          onChange={(event) => setAttested(event.target.checked)}
          className="mt-0.5 h-4 w-4 accent-[hsl(var(--primary))]"
        />
        <span>
          I confirm that the information provided above is accurate and complete. Submitting this
          form serves as my electronic signature for this request.
        </span>
      </label>

      <Button type="submit" size="lg" className="w-full" disabled={!attested} loading={loading}>
        Submit request
      </Button>
    </form>
  );
}

function ParticipantCard({
  title,
  prefix,
  participant,
  onChange,
  departments,
  positions,
  errors,
  companySelect,
}: {
  title: string;
  prefix: string;
  participant: ParticipantDraft;
  onChange: (participant: ParticipantDraft) => void;
  departments: { id: string; name: string }[];
  positions: { id: string; name: string }[];
  errors: Record<string, string>;
  /** Company picker rendered above the participant's other fields. */
  companySelect?: React.ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {companySelect}
        <ParticipantFields
          prefix={prefix}
          participant={participant}
          onChange={onChange}
          departments={departments}
          positions={positions}
          errors={errors}
        />
      </CardContent>
    </Card>
  );
}

function ParticipantFields({
  prefix,
  participant,
  onChange,
  departments,
  positions,
  errors,
  hideDepartment = false,
}: {
  prefix: string;
  participant: ParticipantDraft;
  onChange: (participant: ParticipantDraft) => void;
  departments: { id: string; name: string }[];
  positions: { id: string; name: string }[];
  errors: Record<string, string>;
  /** A third party sits in no department of ours, so the picker is dropped. */
  hideDepartment?: boolean;
}) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <div>
        <Label htmlFor={`field-${prefix}Name`} required>Employee name</Label>
        <Input
          id={`field-${prefix}Name`}
          value={participant.name}
          onChange={(event) => onChange({ ...participant, name: event.target.value })}
          aria-invalid={!!errors[`${prefix}Name`]}
        />
        <FieldError message={errors[`${prefix}Name`]} />
      </div>
      <div>
        <Label htmlFor={`field-${prefix}EmployeeId`} required>
          Employee ID
        </Label>
        <Input
          id={`field-${prefix}EmployeeId`}
          value={participant.employeeId}
          onChange={(event) => onChange({ ...participant, employeeId: event.target.value })}
          aria-invalid={!!errors[`${prefix}EmployeeId`]}
        />
        <FieldError message={errors[`${prefix}EmployeeId`]} />
      </div>
      <div>
        <Label htmlFor={`field-${prefix}Email`} required>Primary email</Label>
        <Input
          id={`field-${prefix}Email`}
          type="email"
          value={participant.email}
          onChange={(event) => onChange({ ...participant, email: event.target.value })}
          aria-invalid={!!errors[`${prefix}Email`]}
        />
        <FieldError message={errors[`${prefix}Email`]} />
      </div>
      {hideDepartment ? null : (
        <div>
          <Label htmlFor={`field-${prefix}DepartmentId`} required>Department</Label>
          <Combobox
            id={`field-${prefix}DepartmentId`}
            value={participant.departmentId}
            placeholder="Select…"
            aria-invalid={!!errors[`${prefix}DepartmentId`]}
            options={departments.map((department) => ({ value: department.id, label: department.name }))}
            onChange={(value) => onChange({ ...participant, departmentId: value })}
          />
          <FieldError message={errors[`${prefix}DepartmentId`]} />
        </div>
      )}
      <div>
        <Label htmlFor={`field-${prefix}PositionTitle`} required>Position</Label>
        {/* Free text with suggestions: a new joiner may need a position that is
            not in the catalogue yet, which IT confirms before creating them. */}
        <Input
          id={`field-${prefix}PositionTitle`}
          list={`positions-${prefix}`}
          value={participant.positionTitle}
          placeholder="e.g. Front Office Agent"
          onChange={(event) => onChange({ ...participant, positionTitle: event.target.value })}
          aria-invalid={!!errors[`${prefix}PositionTitle`]}
        />
        <datalist id={`positions-${prefix}`}>
          {positions.map((position) => (
            <option key={position.id} value={position.name} />
          ))}
        </datalist>
        <FieldError message={errors[`${prefix}PositionTitle`]} />
      </div>
    </div>
  );
}

function DynamicField({
  field,
  value,
  error,
  onChange,
  idPrefix = "field",
}: {
  field: PublicField;
  value: string | string[] | undefined;
  error?: string;
  onChange: (value: string | string[]) => void;
  /** Set when the same field renders once per request item. */
  idPrefix?: string;
}) {
  const id = `${idPrefix}-${field.fieldKey}`;
  const wide = ["PARAGRAPH", "MULTI_SELECT", "CHECKBOX"].includes(field.fieldType);
  /** Several boxes to tick share one question, which names the whole group. */
  const isGroup = ["RADIO", "MULTI_SELECT", "CHECKBOX"].includes(field.fieldType);

  return (
    <div className={wide ? "sm:col-span-2" : undefined}>
      <Label id={`${id}-label`} htmlFor={isGroup ? undefined : id} required={field.isRequired}>
        {field.label}
      </Label>
      {field.fieldType === "PARAGRAPH" ? (
        <Textarea
          id={id}
          value={(value as string) ?? ""}
          placeholder={field.placeholder ?? undefined}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={!!error}
        />
      ) : field.fieldType === "DROPDOWN" ? (
        <Select id={id} value={(value as string) ?? ""} onChange={(event) => onChange(event.target.value)} aria-invalid={!!error}>
          <option value="">Select…</option>
          {field.options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </Select>
      ) : field.fieldType === "RADIO" ? (
        <div role="radiogroup" aria-labelledby={`${id}-label`} className="mt-1 space-y-1.5">
          {field.options.map((option) => (
            <label key={option} className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name={id}
                value={option}
                checked={value === option}
                onChange={() => onChange(option)}
                className="h-4 w-4 accent-[hsl(var(--primary))]"
              />
              {option}
            </label>
          ))}
        </div>
      ) : field.fieldType === "MULTI_SELECT" || field.fieldType === "CHECKBOX" ? (
        <div role="group" aria-labelledby={`${id}-label`} className="mt-1 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {field.options.map((option) => {
            const selected = Array.isArray(value) ? value : [];
            return (
              <label key={option} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={selected.includes(option)}
                  onChange={(event) =>
                    onChange(
                      event.target.checked
                        ? [...selected, option]
                        : selected.filter((entry) => entry !== option),
                    )
                  }
                  className="h-4 w-4 accent-[hsl(var(--primary))]"
                />
                {option}
              </label>
            );
          })}
        </div>
      ) : field.fieldType === "YES_NO" ? (
        <Select id={id} value={(value as string) ?? ""} onChange={(event) => onChange(event.target.value)} aria-invalid={!!error}>
          <option value="">Select…</option>
          <option value="yes">Yes</option>
          <option value="no">No</option>
        </Select>
      ) : (
        <Input
          id={id}
          type={
            field.fieldType === "EMAIL"
              ? "email"
              : field.fieldType === "NUMBER"
                ? "number"
                : field.fieldType === "PHONE"
                  ? "tel"
                  : field.fieldType === "DATE"
                    ? "date"
                    : field.fieldType === "TIME"
                      ? "time"
                      : field.fieldType === "DATETIME"
                        ? "datetime-local"
                        : "text"
          }
          value={(value as string) ?? ""}
          placeholder={field.placeholder ?? undefined}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={!!error}
        />
      )}
      <HelperText>{field.helpText}</HelperText>
      <FieldError message={error} />
    </div>
  );
}
