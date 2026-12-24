"use client";

import { enumLabel } from "@/shared/utils";
import { useState } from "react";
import { Pencil, Plus, KeyRound, UserPlus } from "lucide-react";
import {
  createPersonAction,
  updatePersonAction,
  setEmploymentStatusAction,
  transferCompanyAction,
  createSystemUserAction,
  resetSystemUserPasswordAction,
  changeSystemUserRoleAction,
  setSystemUserEnabledAction,
} from "@/modules/people/actions";
import { useAction } from "@/shared/ui/use-action";
import { ArrowLeftRight } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { quickCreateDepartmentAction, quickCreatePositionAction, quickCreateLocationAction } from "@/modules/catalogs/actions";
import { useToast } from "@/shared/ui/toast";
import { Input, Select, Label, FieldError, HelperText } from "@/shared/ui/input";
import { Combobox } from "@/shared/ui/combobox";
import { SharedEmailWarning, useSharedEmailWarning } from "@/shared/ui/shared-email-warning";
import type { ActionResult } from "@/shared/errors";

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
import { Dialog, DialogContent, DialogTrigger } from "@/shared/ui/dialog";

export interface OrgData {
  companies: { id: string; name: string }[];
  departments: { id: string; name: string; companyId: string }[];
  positions: { id: string; name: string; companyId: string }[];
  locations: { id: string; name: string; companyId: string }[];
  /** Accounts waiting for a replacement in a position (Doc 10 Ch4). */
  onHold?: { id: string; name: string; email: string; companyId: string; departmentId: string | null; positionId: string }[];
}

/**
 * Move an employee to another company. Shared applications move with them; the
 * server blocks the transfer if they still hold company-specific application
 * access the target company cannot offer. Department/position/location reset.
 */
export function TransferCompanyDialog({
  personId,
  currentCompanyId,
  org,
}: {
  personId: string;
  currentCompanyId: string;
  org: OrgData;
}) {
  const { run, loading } = useAction();
  const [open, setOpen] = useState(false);
  const [companyId, setCompanyId] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [positionId, setPositionId] = useState("");

  const targets = org.companies.filter((company) => company.id !== currentCompanyId);
  const departments = org.departments.filter((department) => department.companyId === companyId);
  const positions = org.positions.filter((position) => position.companyId === companyId);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // A closed dialog keeps what was typed, so every opening starts afresh.
        if (next) {
          setCompanyId("");
          setDepartmentId("");
          setPositionId("");
        }
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <ArrowLeftRight className="h-4 w-4" /> Transfer
        </Button>
      </DialogTrigger>
      <DialogContent
        title="Transfer to another company"
        description="Shared applications move with the employee. Company-specific application access the target company cannot offer must be changed or disabled first."
      >
        <div className="space-y-3">
          <div>
            <Label htmlFor="tc-company" required>New company</Label>
            <Combobox
              id="tc-company"
              value={companyId}
              placeholder="Select a company"
              options={targets.map((company) => ({ value: company.id, label: company.name }))}
              onChange={(value) => {
                setCompanyId(value);
                setDepartmentId("");
                setPositionId("");
              }}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="tc-dept">Department</Label>
              <Combobox
                id="tc-dept"
                value={departmentId}
                placeholder="None"
                emptyLabel="None"
                disabled={!companyId}
                options={departments.map((department) => ({ value: department.id, label: department.name }))}
                onChange={setDepartmentId}
              />
            </div>
            <div>
              <Label htmlFor="tc-pos">Position</Label>
              <Combobox
                id="tc-pos"
                value={positionId}
                placeholder="None"
                emptyLabel="None"
                disabled={!companyId}
                options={positions.map((position) => ({ value: position.id, label: position.name }))}
                onChange={setPositionId}
              />
            </div>
          </div>
          <HelperText>Department, position and location reset on transfer; set the new ones here or later.</HelperText>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button
              loading={loading}
              disabled={!companyId}
              onClick={() =>
                run(
                  () =>
                    transferCompanyAction({
                      personId,
                      newCompanyId: companyId,
                      newDepartmentId: departmentId || undefined,
                      newPositionId: positionId || undefined,
                    }),
                  { successMessage: "Employee transferred.", onSuccess: () => setOpen(false) },
                )
              }
            >
              Transfer
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export interface PersonRecord {
  id: string;
  companyId: string;
  departmentId: string | null;
  positionId: string | null;
  locationId: string | null;
  employeeId: string;
  firstName: string;
  lastName: string;
  email: string;
  personalEmail: string | null;
  phone: string | null;
  extension: string | null;
  employmentStatus: string;
  isThirdParty: boolean;
  externalCompanyName: string | null;
}

/**
 * Employee or third party. A tenant's or contractor's staff are not on our
 * payroll and we never learn of their hiring or leaving, so they are recorded
 * against the property they work at with their own employer as text - enough to
 * hold equipment and sign for it, without pretending they are staff.
 */
function PersonKindToggle({
  value,
  onChange,
  disabled,
}: {
  value: boolean;
  onChange: (isThirdParty: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="mb-1 inline-flex rounded-full border bg-muted/40 p-0.5 text-sm">
      {([false, true] as const).map((kind) => (
        <button
          key={String(kind)}
          type="button"
          disabled={disabled}
          onClick={() => onChange(kind)}
          aria-pressed={value === kind}
          className={
            "rounded-full px-3 py-1 transition-colors disabled:cursor-not-allowed disabled:opacity-50 " +
            (value === kind ? "bg-card font-medium shadow-sm" : "text-muted-foreground hover:text-foreground")
          }
        >
          {kind ? "Third party" : "Employee"}
        </button>
      ))}
    </div>
  );
}

export function PersonDialog({ orgData, person }: { orgData: OrgData; person?: PersonRecord }) {
  const { run, loading, fieldErrors, setFieldErrors } = useAction();
  const createHandler = useCreateHandler();
  const [open, setOpen] = useState(false);
  const initial = () => ({
    companyId: person?.companyId ?? orgData.companies[0]?.id ?? "",
    departmentId: person?.departmentId ?? "",
    positionId: person?.positionId ?? "",
    locationId: person?.locationId ?? "",
    employeeId: person?.employeeId ?? "",
    isThirdParty: person?.isThirdParty ?? false,
    externalCompanyName: person?.externalCompanyName ?? "",
    firstName: person?.firstName ?? "",
    lastName: person?.lastName ?? "",
    email: person?.email ?? "",
    personalEmail: person?.personalEmail ?? "",
    phone: person?.phone ?? "",
    extension: person?.extension ?? "",
    employmentStatus: person?.employmentStatus ?? "ACTIVE",
  });
  const [form, setForm] = useState(initial);
  const shared = useSharedEmailWarning(fieldErrors.sharedEmail, form.email);

  const departments = orgData.departments.filter((d) => d.companyId === form.companyId);
  const positions = orgData.positions.filter((p) => p.companyId === form.companyId);
  const locations = orgData.locations.filter((l) => l.companyId === form.companyId);

  // A reminder while adding someone, so they are not given a new license by mistake.
  const waiting =
    person || form.isThirdParty || !form.positionId
      ? []
      : (orgData.onHold ?? []).filter(
          (account) =>
            account.companyId === form.companyId &&
            account.positionId === form.positionId &&
            (!account.departmentId || account.departmentId === form.departmentId),
        );

  async function submit() {
    const payload = {
      companyId: form.companyId,
      isThirdParty: form.isThirdParty,
      externalCompanyName: form.externalCompanyName,
      // A third party belongs to no department or position of ours.
      departmentId: form.isThirdParty ? "" : form.departmentId,
      positionId: form.isThirdParty ? "" : form.positionId,
      locationId: form.locationId,
      employeeId: form.employeeId,
      firstName: form.firstName,
      lastName: form.lastName,
      email: form.email,
      personalEmail: form.personalEmail || undefined,
      phone: form.phone || undefined,
      extension: form.extension || undefined,
      employmentStatus: form.employmentStatus,
      sharedEmailOk: shared.confirmed,
    };
    shared.submitted();
    await run(
      () => (person ? updatePersonAction(person.id, payload) : createPersonAction(payload)),
      {
        successMessage: form.isThirdParty
          ? person ? "Contact updated." : "Third-party contact created."
          : person ? "Employee updated." : "Employee created.",
        onSuccess: () => setOpen(false),
      },
    );
  }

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
        {person ? (
          <Button variant="outline" size="sm">
            <Pencil className="h-4 w-4" /> Edit profile
          </Button>
        ) : (
          <Button size="sm">
            <Plus className="h-4 w-4" /> New person
          </Button>
        )}
      </DialogTrigger>
      <DialogContent
        title={
          form.isThirdParty
            ? person ? "Edit third-party contact" : "New third-party contact"
            : person ? "Edit employee" : "New employee"
        }
        description={
          form.isThirdParty
            ? "Somebody from outside the company - a tenant or a contractor - who holds our equipment and signs for it. Recorded against the property they work at; their own employer is kept as text."
            : undefined
        }
        wide
      >
        <div className="mb-3">
          <PersonKindToggle
            value={form.isThirdParty}
            onChange={(isThirdParty) => setForm({ ...form, isThirdParty })}
          />
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor="p-company" required>Company</Label>
            <Combobox
              id="p-company"
              value={form.companyId}
              disabled={!!person}
              options={orgData.companies.map((company) => ({ value: company.id, label: company.name }))}
              onChange={(value) => setForm({ ...form, companyId: value, departmentId: "", positionId: "", locationId: "" })}
            />
            {person ? <HelperText>Use the company transfer function on the profile page.</HelperText> : null}
          </div>
          <div>
            <Label htmlFor="p-employee-id" required={!form.isThirdParty}>
              Employee ID
            </Label>
            <Input id="p-employee-id" value={form.employeeId} onChange={(e) => setForm({ ...form, employeeId: e.target.value })} />
            <FieldError message={fieldErrors.employeeId} />
            {form.isThirdParty && !person ? (
              <HelperText>Leave blank to issue one automatically.</HelperText>
            ) : null}
          </div>
          {form.isThirdParty ? (
            <div className="sm:col-span-2">
              <Label htmlFor="p-external-company" required>Company (their employer)</Label>
              <Input
                id="p-external-company"
                value={form.externalCompanyName}
                placeholder="e.g. the tenant outlet or contractor"
                onChange={(e) => setForm({ ...form, externalCompanyName: e.target.value })}
              />
              <FieldError message={fieldErrors.externalCompanyName} />
              <HelperText>Shown wherever they appear, and named on their handover form.</HelperText>
            </div>
          ) : null}
          <div>
            <Label htmlFor="p-first" required>First name</Label>
            <Input id="p-first" value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} />
            <FieldError message={fieldErrors.firstName} />
          </div>
          <div>
            <Label htmlFor="p-last" required>Last name</Label>
            <Input id="p-last" value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} />
            <FieldError message={fieldErrors.lastName} />
          </div>
          <div>
            <Label htmlFor="p-email" required>Primary email</Label>
            <Input id="p-email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            <FieldError message={fieldErrors.email} />
          </div>
          <div>
            <Label htmlFor="p-personal-email">Secondary email</Label>
            <Input id="p-personal-email" type="email" value={form.personalEmail} onChange={(e) => setForm({ ...form, personalEmail: e.target.value })} />
          </div>
          <div className={form.isThirdParty ? "hidden" : undefined}>
            <Label htmlFor="p-department" required={!person}>Department</Label>
            <Combobox
              id="p-department" value={form.departmentId}
              placeholder={person ? "No department" : "Pick a department"}
              emptyLabel={person ? "No department" : undefined}
              options={departments.map((department) => ({ value: department.id, label: department.name }))}
              onChange={(value) => setForm({ ...form, departmentId: value })}
              onCreate={form.companyId ? createHandler((label) => quickCreateDepartmentAction(form.companyId, label)) : undefined}
              createNoun="department"
            />
            <FieldError message={fieldErrors.departmentId} />
          </div>
          <div className={form.isThirdParty ? "hidden" : undefined}>
            <Label htmlFor="p-position" required={!person}>Position</Label>
            <Combobox
              id="p-position" value={form.positionId}
              placeholder={person ? "No position" : "Pick a position"}
              emptyLabel={person ? "No position" : undefined}
              options={positions.map((position) => ({ value: position.id, label: position.name }))}
              onChange={(value) => setForm({ ...form, positionId: value })}
              onCreate={form.companyId ? createHandler((label) => quickCreatePositionAction(form.companyId, label)) : undefined}
              createNoun="position"
            />
            <FieldError message={fieldErrors.positionId} />
          </div>
          {waiting.length > 0 ? (
            <div className="rounded-md border border-info/40 bg-info/5 px-3 py-2 text-sm sm:col-span-2">
              <p className="font-medium">On hold for this position</p>
              <ul className="mt-0.5 text-muted-foreground">
                {waiting.map((account) => (
                  <li key={account.id} className="break-words">{account.name} · {account.email}</li>
                ))}
              </ul>
              <p className="mt-1 text-muted-foreground">You can give it to them from their profile once they are added.</p>
            </div>
          ) : null}
          <div>
            <Label htmlFor="p-location">{form.isThirdParty ? "Location (their outlet)" : "Location"}</Label>
            <Combobox
              id="p-location" value={form.locationId}
              placeholder="No location" emptyLabel="No location"
              options={locations.map((location) => ({ value: location.id, label: location.name }))}
              onChange={(value) => setForm({ ...form, locationId: value })}
              onCreate={form.companyId ? createHandler((label) => quickCreateLocationAction(form.companyId, label)) : undefined}
              createNoun="location"
            />
          </div>
          <div>
            <Label htmlFor="p-phone">Phone</Label>
            <Input id="p-phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          </div>
          <div>
            <Label htmlFor="p-extension">Extension</Label>
            <Input
              id="p-extension"
              value={form.extension}
              onChange={(e) => setForm({ ...form, extension: e.target.value })}
              placeholder="Desk extension"
            />
          </div>
          <div className={form.isThirdParty ? "hidden" : undefined}>
            <Label htmlFor="p-status" required>Employment status</Label>
            <Select id="p-status" value={form.employmentStatus} onChange={(e) => setForm({ ...form, employmentStatus: e.target.value })}>
              {/* Resigned and Terminated are set by completing a clearance. */}
              {SELECTABLE_STATUSES.map((status) => (
                <option key={status} value={status}>{enumLabel(status)}</option>
              ))}
            </Select>
          </div>
        </div>
        <SharedEmailWarning message={shared.message} className="mt-4" />
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={submit} loading={loading}>
            {shared.message ? "Save anyway" : person ? "Save changes" : form.isThirdParty ? "Create contact" : "Create employee"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Clearance completion sets Resigned/Terminated, so they are not hand-picked. */
const SELECTABLE_STATUSES = ["ACTIVE", "ON_LEAVE", "SUSPENDED"];

export function EmploymentStatusSelect({ personId, current }: { personId: string; current: string }) {
  const { run, loading } = useAction();
  return (
    <Select
      value={current}
      disabled={loading}
      aria-label="Change employment status"
      className="w-44"
      onChange={(event) =>
        run(() => setEmploymentStatusAction(personId, event.target.value), {
          successMessage: "Employment status updated.",
          confirm: {
            title: "Change employment status?",
            message: `The status changes from ${enumLabel(current)} to ${enumLabel(event.target.value)}.`,
            confirmLabel: "Change status",
            destructive: false,
          },
        })
      }
    >
      {/* The current value may be Resigned/Terminated from a clearance; keep it
          listed so the control shows it, but do not offer it as a new choice. */}
      {(SELECTABLE_STATUSES.includes(current) ? SELECTABLE_STATUSES : [current, ...SELECTABLE_STATUSES]).map((status) => (
        <option key={status} value={status}>{enumLabel(status)}</option>
      ))}
    </Select>
  );
}

export function CreateAccountDialog({
  personId,
  roles,
}: {
  personId: string;
  roles: { id: string; name: string }[];
}) {
  const { run, loading, fieldErrors, setFieldErrors } = useAction();
  const [open, setOpen] = useState(false);
  const initial = () => ({ username: "", systemRoleId: roles[0]?.id ?? "", password: "" });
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
        <Button variant="outline" size="sm">
          <UserPlus className="h-4 w-4" /> Create portal account
        </Button>
      </DialogTrigger>
      <DialogContent title="Create portal account" description="Only IT portal users can sign into Axivo.">
        <div className="space-y-3">
          <div>
            <Label htmlFor="acc-username" required>Username</Label>
            <Input id="acc-username" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} autoComplete="off" />
            <FieldError message={fieldErrors.username} />
          </div>
          <div>
            <Label htmlFor="acc-role" required>System role</Label>
            <Select id="acc-role" value={form.systemRoleId} onChange={(e) => setForm({ ...form, systemRoleId: e.target.value })}>
              {roles.map((role) => (
                <option key={role.id} value={role.id}>{role.name}</option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="acc-password" required>Initial password</Label>
            <Input id="acc-password" type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="new-password" />
            <HelperText>Minimum 12 characters with uppercase, lowercase, number and special character.</HelperText>
            <FieldError message={fieldErrors.password} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button
              loading={loading}
              onClick={() =>
                run(() => createSystemUserAction({ personId, ...form }), {
                  successMessage: "Portal account created.",
                  onSuccess: () => setOpen(false),
                })
              }
            >
              Create account
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function AccountControls({
  systemUserId,
  isEnabled,
  currentRoleId,
  roles,
  usesPassword = true,
  showEnableButton = true,
}: {
  systemUserId: string;
  isEnabled: boolean;
  currentRoleId: string;
  roles: { id: string; name: string }[];
  /** Staff accounts sign in with an email code, so there is no password to reset. */
  usesPassword?: boolean;
  /** Staff accounts are turned on and off with the ticket access switch instead. */
  showEnableButton?: boolean;
}) {
  const { run, loading, fieldErrors, setFieldErrors } = useAction();
  const [resetOpen, setResetOpen] = useState(false);
  const [newPassword, setNewPassword] = useState("");

  return (
    <div className="flex w-full shrink-0 flex-col items-stretch gap-2 sm:w-52">
      {/* Only the chosen role is centred; the list keeps reading from the left.
          Equal padding on both sides keeps the name centred past the arrow. */}
      <Select
        value={currentRoleId}
        disabled={loading}
        aria-label="Change system role"
        className="w-full px-9 text-center [text-align-last:center] [&_option]:text-left [&_option]:[text-align-last:left]"
        onChange={(event) => {
          const roleName = (id: string) => roles.find((role) => role.id === id)?.name ?? "another role";
          const next = event.target.value;
          run(() => changeSystemUserRoleAction({ systemUserId, systemRoleId: next }), {
            successMessage: "System role updated.",
            confirm: {
              title: `Make this account ${roleName(next)}?`,
              message: `The role changes from ${roleName(currentRoleId)} to ${roleName(next)}, and what this person can see and do changes with it.`,
              confirmLabel: "Change role",
              destructive: false,
            },
          });
        }}
      >
        {roles.map((role) => (
          <option key={role.id} value={role.id}>{role.name}</option>
        ))}
      </Select>
      {showEnableButton ? (
        <Button
          variant="outline"
          size="sm"
          className="w-full justify-center"
          loading={loading}
          onClick={() =>
            run(() => setSystemUserEnabledAction(systemUserId, !isEnabled), {
              successMessage: isEnabled ? "Account disabled." : "Account enabled.",
              confirm: isEnabled
                ? {
                    title: "Disable this account?",
                    message: "This person is signed out and cannot sign in until the account is enabled again.",
                    confirmLabel: "Disable account",
                  }
                : undefined,
            })
          }
        >
          {isEnabled ? "Disable account" : "Enable account"}
        </Button>
      ) : null}
      {usesPassword ? (
        <Dialog
          open={resetOpen}
          onOpenChange={(next) => {
            if (next) {
              setNewPassword("");
              setFieldErrors({});
            }
            setResetOpen(next);
          }}
        >
          <DialogTrigger asChild>
            <Button variant="outline" size="sm" className="w-full justify-center">
              <KeyRound className="h-4 w-4" /> Reset password
            </Button>
          </DialogTrigger>
          <DialogContent title="Reset password" description="Existing sessions will be signed out.">
            <Label htmlFor="reset-password" required>New password</Label>
            <Input
              id="reset-password"
              type="password"
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              autoComplete="new-password"
            />
            <FieldError message={fieldErrors.newPassword} />
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setResetOpen(false)}>Cancel</Button>
              <Button
                loading={loading}
                onClick={() =>
                  run(() => resetSystemUserPasswordAction({ systemUserId, newPassword }), {
                    successMessage: "Password reset.",
                    onSuccess: () => {
                      setResetOpen(false);
                      setNewPassword("");
                    },
                  })
                }
              >
                Reset password
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}
