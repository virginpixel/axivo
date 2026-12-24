"use client";

import { useState } from "react";
import { turnOnStaffAccessAction } from "@/modules/tickets/actions";
import { setPropertyAccessAction, setSystemUserEnabledAction } from "@/modules/people/actions";
import { useAction } from "@/shared/ui/use-action";
import { useToast } from "@/shared/ui/toast";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent } from "@/shared/ui/dialog";

/**
 * Ticket access in one switch (Doc 26). On gives the person a Staff account
 * (no password, they sign in with an email code) or turns their disabled one
 * back on. Off disables the Staff account and signs them out.
 */
export function TicketAccessSwitch({
  personId,
  staffAccount,
}: {
  personId: string;
  /** Their Staff account, if they have one. */
  staffAccount: { id: string; isEnabled: boolean } | null;
}) {
  const { run, loading } = useAction();
  const { toast } = useToast();
  const on = !!staffAccount?.isEnabled;

  function toggle() {
    if (!staffAccount) {
      run(() => turnOnStaffAccessAction({ personIds: [personId] }), {
        onSuccess: (result) => {
          if (result.turnedOn > 0) toast("success", "Ticket access is on. They sign in with a code sent to their email.");
          else toast("error", `Not turned on: ${result.skipped.join(", ")}`);
        },
      });
      return;
    }
    run(() => setSystemUserEnabledAction(staffAccount.id, !on), {
      successMessage: on ? "Ticket access is off." : "Ticket access is on.",
    });
  }

  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label="Ticket access"
      disabled={loading}
      onClick={toggle}
      className="group inline-flex items-center gap-2.5 rounded-full coarse:min-h-11 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
    >
      <span
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors ${
          on ? "border-primary bg-primary" : "border-input bg-muted"
        }`}
      >
        <span
          className={`inline-block rounded-full bg-card shadow-sm transition-transform ${
            on ? "translate-x-[1.35rem]" : "translate-x-[0.2rem]"
          }`}
          style={{ height: "1.125rem", width: "1.125rem" }}
        />
      </span>
      {on ? "On" : "Off"}
    </button>
  );
}

/**
 * The properties an account covers (Doc 00 §7): its own company always, plus
 * any picked here, or every property. Only properties the signed-in user
 * covers are offered.
 */
export function PropertyAccessDialog({
  systemUserId,
  homeCompany,
  companies,
  selected,
  all,
  canGiveAll,
}: {
  systemUserId: string;
  homeCompany: { id: string; name: string };
  companies: { id: string; name: string }[];
  selected: string[];
  all: boolean;
  canGiveAll: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<string[]>(selected);
  const [every, setEvery] = useState(all);
  const { run, loading } = useAction();
  const others = companies.filter((company) => company.id !== homeCompany.id);
  // A closed dialog keeps what was picked, so every opening starts afresh.
  function openDialog() {
    setChosen(selected);
    setEvery(all);
    setOpen(true);
  }
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button type="button" variant="link" size="sm" className="h-auto px-0" onClick={openDialog}>
        Change
      </Button>
      <DialogContent
        title="Property access"
        description="The properties whose records, budgets and tickets this account sees and works on. Their role still decides what they can do."
      >
        <form
          className="space-y-4"
          onSubmit={async (event) => {
            event.preventDefault();
            const done = await run(() => setPropertyAccessAction({ systemUserId, all: every, companyIds: every ? [] : chosen }), {
              successMessage: "Property access saved.",
            });
            if (done) setOpen(false);
          }}
        >
          <fieldset className="space-y-2">
            <legend className="sr-only">Properties</legend>
            {canGiveAll ? (
              <label className="flex items-center gap-2 border-b pb-2 text-sm font-medium">
                <input type="checkbox" className="h-4 w-4 rounded border-input" checked={every} onChange={(event) => setEvery(event.target.checked)} />
                All properties, including ones added later
              </label>
            ) : null}
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              <input type="checkbox" className="h-4 w-4 rounded border-input" checked disabled />
              {homeCompany.name} (their own company)
            </label>
            {others.map((company) => (
              <label key={company.id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-input"
                  disabled={every}
                  checked={every || chosen.includes(company.id)}
                  onChange={(event) =>
                    setChosen((current) =>
                      event.target.checked ? [...current, company.id] : current.filter((id) => id !== company.id),
                    )
                  }
                />
                {company.name}
              </label>
            ))}
          </fieldset>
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
