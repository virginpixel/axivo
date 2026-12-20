"use client";

import { useState } from "react";
import { turnOnStaffAccessAction } from "@/modules/tickets/actions";
import { useAction } from "@/shared/ui/use-action";
import { useToast } from "@/shared/ui/toast";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent } from "@/shared/ui/dialog";
import { HelperText, Label, Select } from "@/shared/ui/input";
import { MultiSelect } from "@/shared/ui/multi-select";

/**
 * Turn ticket access on for several people at once (Doc 26). Only people with
 * no account yet are offered; a whole department can be added in one go.
 */
export function TicketAccessBulkDialog({
  people,
  departments,
}: {
  people: { id: string; name: string; hint: string; departmentId: string | null }[];
  departments: { id: string; name: string }[];
}) {
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [department, setDepartment] = useState("");
  const { run, loading } = useAction();
  const { toast } = useToast();

  function addDepartment() {
    const ids = people.filter((person) => person.departmentId === department).map((person) => person.id);
    setChosen((current) => Array.from(new Set([...current, ...ids])));
  }

  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
    >
      <Button
        type="button"
        variant="outline"
        onClick={() => {
          setChosen([]);
          setDepartment("");
          setOpen(true);
        }}
      >
        Turn on ticket access
      </Button>
      <DialogContent
        title="Turn on ticket access"
        description="They can then raise tickets and sign in with a code sent to their email. Only people with no account are listed."
      >
        <form
          className="space-y-4"
          onSubmit={async (event) => {
            event.preventDefault();
            await run(() => turnOnStaffAccessAction({ personIds: chosen }), {
              onSuccess: (result) => {
                const skipped = result.skipped.length > 0 ? ` Skipped: ${result.skipped.join(", ")}.` : "";
                toast(result.turnedOn > 0 ? "success" : "error", `Turned on for ${result.turnedOn}.${skipped}`);
                setOpen(false);
              },
            });
          }}
        >
          <div>
            <Label htmlFor="bulk-people">People</Label>
            <MultiSelect
              id="bulk-people"
              values={chosen}
              onChange={setChosen}
              options={people.map((person) => ({ value: person.id, label: person.name, hint: person.hint }))}
              placeholder="Search people..."
            />
            <HelperText>{chosen.length} picked</HelperText>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-0 flex-1">
              <Label htmlFor="bulk-department">Or add a whole department</Label>
              <Select id="bulk-department" value={department} onChange={(event) => setDepartment(event.target.value)}>
                <option value="">Pick a department</option>
                {departments.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </Select>
            </div>
            <Button type="button" variant="outline" disabled={!department} onClick={addDepartment}>
              Add everyone
            </Button>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={loading} disabled={chosen.length === 0}>
              Turn on for {chosen.length}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
