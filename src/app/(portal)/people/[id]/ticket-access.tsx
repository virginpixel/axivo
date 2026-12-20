"use client";

import { useState } from "react";
import { setTicketCompaniesAction, turnOnStaffAccessAction } from "@/modules/tickets/actions";
import { useAction } from "@/shared/ui/use-action";
import { useToast } from "@/shared/ui/toast";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent } from "@/shared/ui/dialog";

/** Give one person a Staff account: no password, they sign in with an email code. */
export function TurnOnTicketAccessButton({ personId }: { personId: string }) {
  const { run, loading } = useAction();
  const { toast } = useToast();
  return (
    <Button
      type="button"
      variant="outline"
      loading={loading}
      onClick={() =>
        run(() => turnOnStaffAccessAction({ personIds: [personId] }), {
          onSuccess: (result) => {
            if (result.turnedOn > 0) toast("success", "Ticket access is on. They sign in with a code sent to their email.");
            else toast("error", `Not turned on: ${result.skipped.join(", ")}`);
          },
        })
      }
    >
      Turn on ticket access
    </Button>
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
