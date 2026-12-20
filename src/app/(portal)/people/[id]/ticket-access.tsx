"use client";

import { useState } from "react";
import { setTicketCompaniesAction, turnOnStaffAccessAction } from "@/modules/tickets/actions";
import { setSystemUserEnabledAction } from "@/modules/people/actions";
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
      className="group inline-flex items-center gap-2.5 rounded-full text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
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

/** Which properties' tickets an IT account sees and works (Doc 26). */
export function TicketPropertiesDialog({
  systemUserId,
  companies,
  selected,
}: {
  systemUserId: string;
  companies: { id: string; name: string }[];
  selected: string[];
}) {
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<string[]>(selected);
  const { run, loading } = useAction();
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        setOpen(value);
        if (value) setChosen(selected);
      }}
    >
      <Button type="button" variant="link" size="sm" className="h-auto px-0" onClick={() => setOpen(true)}>
        Change
      </Button>
      <DialogContent title="Ticket properties" description="This account sees and works tickets for these properties.">
        <form
          className="space-y-4"
          onSubmit={async (event) => {
            event.preventDefault();
            const done = await run(() => setTicketCompaniesAction({ systemUserId, companyIds: chosen }), {
              successMessage: "Ticket properties saved.",
            });
            if (done) setOpen(false);
          }}
        >
          <fieldset className="space-y-2">
            <legend className="sr-only">Properties</legend>
            {companies.map((company) => (
              <label key={company.id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-input"
                  checked={chosen.includes(company.id)}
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
            <Button type="submit" loading={loading} disabled={chosen.length === 0}>
              Save
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
