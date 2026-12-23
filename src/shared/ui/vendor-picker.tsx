"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { quickAddVendorAction, quickCreateVendorIdAction } from "@/modules/catalogs/actions";
import type { VendorContact } from "@/shared/vendor-contact";
import { useAction } from "@/shared/ui/use-action";
import { useToast } from "@/shared/ui/toast";
import { Button } from "@/shared/ui/button";
import { Combobox } from "@/shared/ui/combobox";
import { Input, Label, FieldError } from "@/shared/ui/input";
import { Dialog, DialogContent, DialogTrigger } from "@/shared/ui/dialog";

export type VendorOption = { id: string; name: string } & Partial<VendorContact>;

/**
 * Searchable vendor picker with a small "new vendor" window beside it, so a
 * vendor missing from Settings can be added with its contact on the way.
 */
export function VendorPicker({
  id,
  value,
  onChange,
  vendors,
  placeholder = "Select vendor",
  emptyLabel,
  canAdd = true,
}: {
  id: string;
  value: string;
  /** Also gives the vendors known here, the ones just added included. */
  onChange: (value: string, vendors: VendorOption[]) => void;
  vendors: VendorOption[];
  placeholder?: string;
  emptyLabel?: string;
  /** Adding a vendor needs a right of its own; the server checks it too. */
  canAdd?: boolean;
}) {
  const { toast } = useToast();
  const [added, setAdded] = useState<VendorOption[]>([]);
  // The refreshed list carries an added vendor too, so it is not shown twice.
  const all = [...vendors, ...added.filter((entry) => !vendors.some((vendor) => vendor.id === entry.id))];

  const field = (
    <Combobox
      id={id}
      value={value}
      placeholder={placeholder}
      emptyLabel={emptyLabel}
      options={all.map((vendor) => ({ value: vendor.id, label: vendor.name }))}
      onChange={(next) => onChange(next, all)}
      onCreate={
        canAdd
          ? async (name) => {
              const result = await quickCreateVendorIdAction(name);
              if (!result.ok) {
                toast("error", result.error);
                return null;
              }
              return result.data;
            }
          : undefined
      }
      createNoun="vendor"
    />
  );
  if (!canAdd) return field;
  return (
    <div className="flex items-center gap-2">
      <div className="min-w-0 flex-1">{field}</div>
      <NewVendorDialog
        onCreated={(vendor) => {
          setAdded((current) => [...current, vendor]);
          onChange(vendor.id, [...all, vendor]);
        }}
      />
    </div>
  );
}

function NewVendorDialog({ onCreated }: { onCreated: (vendor: VendorOption) => void }) {
  const { run, loading, fieldErrors, setFieldErrors } = useAction();
  const [open, setOpen] = useState(false);
  const blank = { name: "", contactName: "", contactPhone: "", contactEmail: "" };
  const [form, setForm] = useState(blank);

  function submit() {
    run(() => quickAddVendorAction(form), {
      successMessage: "Vendor added.",
      onSuccess: (vendor) => {
        onCreated(vendor);
        setOpen(false);
      },
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setForm(blank);
          setFieldErrors({});
        }
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="icon" aria-label="Add new vendor" title="Add new vendor">
          <Plus className="h-4 w-4" />
        </Button>
      </DialogTrigger>
      <DialogContent title="New vendor">
        <div className="space-y-3">
          <div>
            <Label htmlFor="qv-name" required>Vendor name</Label>
            <Input id="qv-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <FieldError message={fieldErrors.name} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="qv-contact">Contact name</Label>
              <Input id="qv-contact" value={form.contactName} onChange={(e) => setForm({ ...form, contactName: e.target.value })} />
              <FieldError message={fieldErrors.contactName} />
            </div>
            <div>
              <Label htmlFor="qv-phone">Phone</Label>
              <Input id="qv-phone" value={form.contactPhone} onChange={(e) => setForm({ ...form, contactPhone: e.target.value })} />
              <FieldError message={fieldErrors.contactPhone} />
            </div>
          </div>
          <div>
            <Label htmlFor="qv-email">Email</Label>
            <Input id="qv-email" type="email" value={form.contactEmail} onChange={(e) => setForm({ ...form, contactEmail: e.target.value })} />
            <FieldError message={fieldErrors.contactEmail} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button loading={loading} onClick={submit} disabled={!form.name.trim()}>Add vendor</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
