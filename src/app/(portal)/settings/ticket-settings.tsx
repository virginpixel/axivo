"use client";

import { useState } from "react";
import { ArrowDown, ArrowUp, Pencil, Plus } from "lucide-react";
import {
  deleteTicketCategoryAction,
  moveTicketCategoryAction,
  saveTicketCategoryAction,
  saveTicketSettingsAction,
} from "@/modules/tickets/actions";
import { useAction } from "@/shared/ui/use-action";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent } from "@/shared/ui/dialog";
import { FieldError, HelperText, Input, Label } from "@/shared/ui/input";
import { DeleteButton } from "@/shared/ui/delete-button";

export function TicketCategoryDialog({ category }: { category?: { id: string; name: string; isActive: boolean } }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(category?.name ?? "");
  const [isActive, setIsActive] = useState(category?.isActive ?? true);
  const { run, loading, fieldErrors, setFieldErrors } = useAction();
  // A closed dialog keeps what was typed, so every opening starts afresh.
  function openDialog() {
    setName(category?.name ?? "");
    setIsActive(category?.isActive ?? true);
    setFieldErrors({});
    setOpen(true);
  }
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {category ? (
        <Button type="button" variant="ghost" size="icon" aria-label={`Edit ${category.name}`} onClick={openDialog}>
          <Pencil className="h-4 w-4" />
        </Button>
      ) : (
        <Button type="button" onClick={openDialog}>
          <Plus className="h-4 w-4" aria-hidden /> Add category
        </Button>
      )}
      <DialogContent title={category ? "Edit category" : "Add category"}>
        <form
          noValidate
          className="space-y-4"
          onSubmit={async (event) => {
            event.preventDefault();
            const done = await run(() => saveTicketCategoryAction({ id: category?.id, name, isActive }), {
              successMessage: "Category saved.",
            });
            if (done) setOpen(false);
          }}
        >
          <div>
            <Label htmlFor="ticket-category-name" required>
              Name
            </Label>
            <Input id="ticket-category-name" value={name} maxLength={60} onChange={(event) => setName(event.target.value)} autoFocus />
            <FieldError message={fieldErrors.name} />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={isActive} onChange={(event) => setIsActive(event.target.checked)} className="h-4 w-4 rounded border-input" />
            Shown on the New ticket form
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={loading}>
              Save
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function TicketCategoryRowActions({
  category,
  first,
  last,
  used,
}: {
  category: { id: string; name: string; isActive: boolean };
  first: boolean;
  last: boolean;
  used: boolean;
}) {
  const { run, loading } = useAction();
  return (
    <div className="flex items-center justify-end gap-1">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={`Move ${category.name} up`}
        disabled={first || loading}
        onClick={() => run(() => moveTicketCategoryAction({ id: category.id, direction: "up" }))}
      >
        <ArrowUp className="h-4 w-4" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={`Move ${category.name} down`}
        disabled={last || loading}
        onClick={() => run(() => moveTicketCategoryAction({ id: category.id, direction: "down" }))}
      >
        <ArrowDown className="h-4 w-4" />
      </Button>
      <TicketCategoryDialog category={category} />
      {!used ? (
        <DeleteButton
          entityLabel={`the ${category.name} category`}
          action={deleteTicketCategoryAction}
          id={category.id}
          successMessage="Category deleted."
        />
      ) : null}
    </div>
  );
}

export function TicketSettingsForm({ reopenDays, canManage }: { reopenDays: number; canManage: boolean }) {
  const [days, setDays] = useState(String(reopenDays));
  const { run, loading, fieldErrors } = useAction();
  return (
    <form
      noValidate
      className="flex flex-wrap items-end gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void run(() => saveTicketSettingsAction({ reopenDays: days }), { successMessage: "Saved." });
      }}
    >
      <div>
        <Label htmlFor="reopen-days">Days a completed ticket can be reopened</Label>
        <Input
          id="reopen-days"
          type="number"
          min={0}
          max={90}
          value={days}
          disabled={!canManage}
          onChange={(event) => setDays(event.target.value)}
          className="w-28"
        />
        <HelperText>After this, the requester raises a new ticket linked to the old one.</HelperText>
        <FieldError message={fieldErrors.reopenDays} />
      </div>
      {canManage ? (
        <Button type="submit" variant="outline" loading={loading} className="mb-6">
          Save
        </Button>
      ) : null}
    </form>
  );
}
