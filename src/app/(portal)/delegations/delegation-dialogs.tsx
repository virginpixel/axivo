"use client";

import { useState } from "react";
import { Plus, Power } from "lucide-react";
import { createDelegationAction, setDelegationActiveAction } from "@/modules/workflow/actions";
import { useAction } from "@/shared/ui/use-action";
import { Button } from "@/shared/ui/button";
import { Combobox, type ComboboxOption } from "@/shared/ui/combobox";
import { Input, Label, FieldError } from "@/shared/ui/input";
import { Dialog, DialogContent, DialogTrigger } from "@/shared/ui/dialog";

const BLANK = { fromPersonId: "", toPersonId: "", startDate: "", endDate: "" };

export function DelegationDialog({ people }: { people: ComboboxOption[] }) {
  const { run, loading, fieldErrors, setFieldErrors } = useAction();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(BLANK);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // A closed dialog keeps what was typed, so every opening starts afresh.
        if (next) {
          setForm(BLANK);
          setFieldErrors({});
        }
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm">
          <Plus className="h-4 w-4" /> New delegation
        </Button>
      </DialogTrigger>
      <DialogContent title="New delegation" description="The delegate approves for the approver from the start date to the end date, both days included. Both names are recorded.">
        <div className="space-y-3">
          <div>
            <Label htmlFor="del-from" required>Delegating approver</Label>
            <Combobox
              id="del-from"
              value={form.fromPersonId}
              placeholder="Search by name or employee ID…"
              options={people.filter((person) => person.value !== form.toPersonId)}
              onChange={(fromPersonId) => setForm((current) => ({ ...current, fromPersonId }))}
            />
            <FieldError message={fieldErrors.fromPersonId} />
          </div>
          <div>
            <Label htmlFor="del-to" required>Delegate</Label>
            <Combobox
              id="del-to"
              value={form.toPersonId}
              placeholder="Search by name or employee ID…"
              options={people.filter((person) => person.value !== form.fromPersonId)}
              onChange={(toPersonId) => setForm((current) => ({ ...current, toPersonId }))}
            />
            <FieldError message={fieldErrors.toPersonId} />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="del-start" required>Start date</Label>
              <Input id="del-start" type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} />
              <FieldError message={fieldErrors.startDate} />
            </div>
            <div>
              <Label htmlFor="del-end" required>End date</Label>
              <Input id="del-end" type="date" min={form.startDate || undefined} value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} />
              <FieldError message={fieldErrors.endDate} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button
              loading={loading}
              disabled={Object.values(form).some((value) => !value)}
              onClick={() =>
                run(() => createDelegationAction(form), {
                  successMessage: "Delegation created.",
                  onSuccess: () => setOpen(false),
                })
              }
            >
              Create delegation
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function DelegationToggleButton({ id, isActive }: { id: string; isActive: boolean }) {
  const { run, loading } = useAction();
  const label = isActive ? "Deactivate delegation" : "Activate delegation";
  return (
    <Button
      variant="ghost"
      size="icon"
      loading={loading}
      aria-label={label}
      title={label}
      onClick={() =>
        run(() => setDelegationActiveAction(id, !isActive), {
          successMessage: isActive ? "Delegation deactivated." : "Delegation activated.",
        })
      }
    >
      <Power className={`h-4 w-4 ${isActive ? "text-success" : "text-muted-foreground"}`} />
    </Button>
  );
}
