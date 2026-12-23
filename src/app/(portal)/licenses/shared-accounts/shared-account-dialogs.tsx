"use client";

import { useState } from "react";
import { Pencil, Plus } from "lucide-react";
import { createSharedAccountAction, updateSharedAccountAction } from "@/modules/licenses/actions";
import { useAction } from "@/shared/ui/use-action";
import { Button } from "@/shared/ui/button";
import { Combobox } from "@/shared/ui/combobox";
import { PersonPicker, type PersonOption } from "@/shared/ui/person-picker";
import { Input, Select, Label, FieldError, HelperText } from "@/shared/ui/input";
import { Dialog, DialogContent, DialogTrigger } from "@/shared/ui/dialog";

export interface SharedAccountRecord {
  id: string;
  companyId: string;
  departmentId: string | null;
  responsibleId: string;
  name: string;
  email: string;
  isActive: boolean;
}

/** Add or change a shared account (SDS Doc 10 Ch4). */
export function SharedAccountDialog({
  companies,
  departments,
  people,
  account,
}: {
  companies: { id: string; name: string }[];
  departments: { id: string; name: string; companyId: string }[];
  people: PersonOption[];
  account?: SharedAccountRecord;
}) {
  const { run, loading, fieldErrors, setFieldErrors } = useAction();
  const [open, setOpen] = useState(false);
  const initial = () => ({
    companyId: account?.companyId ?? companies[0]?.id ?? "",
    departmentId: account?.departmentId ?? "",
    responsibleId: account?.responsibleId ?? "",
    name: account?.name ?? "",
    email: account?.email ?? "",
    isActive: account?.isActive ?? true,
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
        {account ? (
          <Button variant="ghost" size="icon" aria-label={`Edit ${account.name}`} title="Edit shared account">
            <Pencil className="h-4 w-4" />
          </Button>
        ) : (
          <Button>
            <Plus className="h-4 w-4" /> New shared account
          </Button>
        )}
      </DialogTrigger>
      <DialogContent title={account ? "Edit shared account" : "New shared account"} wide>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor="sa-name" required>Name</Label>
            <Input id="sa-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <FieldError message={fieldErrors.name} />
          </div>
          <div>
            <Label htmlFor="sa-email" required>Email</Label>
            <Input id="sa-email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            <FieldError message={fieldErrors.email} />
          </div>
          <div>
            <Label htmlFor="sa-company" required>Company</Label>
            <Combobox
              id="sa-company"
              value={form.companyId}
              placeholder="Select company"
              options={companies.map((company) => ({ value: company.id, label: company.name }))}
              onChange={(companyId) => setForm((f) => ({ ...f, companyId, departmentId: companyId === f.companyId ? f.departmentId : "" }))}
            />
            <FieldError message={fieldErrors.companyId} />
          </div>
          <div>
            <Label htmlFor="sa-department">Department</Label>
            <Combobox
              id="sa-department"
              value={form.departmentId}
              placeholder="No department"
              emptyLabel="No department"
              options={departments
                .filter((department) => department.companyId === form.companyId)
                .map((department) => ({ value: department.id, label: department.name }))}
              onChange={(departmentId) => setForm((f) => ({ ...f, departmentId }))}
            />
            <FieldError message={fieldErrors.departmentId} />
          </div>
          <div className={account ? "" : "sm:col-span-2"}>
            <Label htmlFor="sa-responsible" required>Responsible person</Label>
            <PersonPicker
              id="sa-responsible"
              value={form.responsibleId}
              people={people}
              companyId={form.companyId}
              onChange={(responsibleId) => setForm((f) => ({ ...f, responsibleId }))}
            />
            <FieldError message={fieldErrors.responsibleId} />
            <HelperText>If they leave, their clearance asks who takes the account over.</HelperText>
          </div>
          {account ? (
            <div>
              <Label htmlFor="sa-status" required>Status</Label>
              <Select
                id="sa-status"
                value={form.isActive ? "1" : "0"}
                onChange={(e) => setForm({ ...form, isActive: e.target.value === "1" })}
              >
                <option value="1">Active</option>
                <option value="0">Inactive</option>
              </Select>
              {form.isActive ? null : <HelperText>It keeps the licenses it holds, but gets no new ones.</HelperText>}
            </div>
          ) : null}
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button
            loading={loading}
            onClick={() => {
              const payload = { ...form, departmentId: form.departmentId || null };
              run(() => (account ? updateSharedAccountAction(account.id, payload) : createSharedAccountAction(payload)), {
                successMessage: account ? "Shared account updated." : "Shared account added.",
                onSuccess: () => setOpen(false),
              });
            }}
          >
            {account ? "Save changes" : "Add shared account"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
