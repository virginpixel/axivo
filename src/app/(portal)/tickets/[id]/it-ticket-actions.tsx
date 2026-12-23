"use client";

import { useState } from "react";
import {
  assignTicketAction,
  changeTicketStatusAction,
  reopenTicketAction,
  setTicketPriorityAction,
} from "@/modules/tickets/actions";
import { useAction } from "@/shared/ui/use-action";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent } from "@/shared/ui/dialog";
import { Label, Select } from "@/shared/ui/input";
import { PRIORITY_LABELS, TICKET_PRIORITIES, type TicketPriorityValue, type TicketStatusValue } from "@/modules/tickets/labels";
import { NoteActionButton } from "../../../_tickets/ticket-actions";

type Action = "acknowledge" | "start" | "hold" | "resume" | "complete" | "cancel" | "release";

/** The buttons IT sees on a ticket, by its status and who has it (Doc 26). */
export function ItTicketActions({
  ticketId,
  status,
  isAssignee,
  hasAssignee,
  selfUserId,
  canReopen,
  workers,
}: {
  ticketId: string;
  status: TicketStatusValue;
  isAssignee: boolean;
  hasAssignee: boolean;
  selfUserId: string;
  canReopen: boolean;
  workers: { id: string; name: string }[];
}) {
  const { run, loading } = useAction();
  const open = status !== "COMPLETED" && status !== "CANCELLED";

  const quick = (action: Action, label: string, message: string, variant: "primary" | "outline" = "outline") => (
    <Button
      type="button"
      variant={variant}
      disabled={loading}
      onClick={() => run(() => changeTicketStatusAction({ ticketId, action }), { successMessage: message })}
    >
      {label}
    </Button>
  );

  const withNote = (
    action: Action,
    props: { label: string; title: string; noteLabel: string; confirm: string; message: string; variant?: "primary" | "outline" | "ghost"; optional?: boolean },
  ) => (
    <NoteActionButton
      label={props.label}
      title={props.title}
      noteLabel={props.noteLabel}
      required={!props.optional}
      confirmLabel={props.confirm}
      variant={props.variant ?? "outline"}
      successMessage={props.message}
      onSubmit={(note) => changeTicketStatusAction({ ticketId, action, note })}
    />
  );

  return (
    <div className="flex flex-wrap gap-2">
      {status === "NEW" ? quick("acknowledge", "Acknowledge", "Acknowledged. It is yours now.", "primary") : null}
      {open && status !== "NEW" && !isAssignee ? (
        <Button
          type="button"
          variant={hasAssignee ? "outline" : "primary"}
          disabled={loading}
          onClick={() => run(() => assignTicketAction({ ticketId, assigneeUserId: selfUserId }), { successMessage: "Assigned to you." })}
        >
          Take it
        </Button>
      ) : null}
      {isAssignee && status === "ACKNOWLEDGED" ? quick("start", "Start work", "Marked in progress.", "primary") : null}
      {isAssignee && status === "ON_HOLD" ? quick("resume", "Resume", "Back in progress.", "primary") : null}
      {isAssignee && open && status !== "NEW"
        ? withNote("complete", {
            label: "Complete",
            title: "Complete this ticket",
            noteLabel: "What was done? The requester sees this.",
            confirm: "Complete",
            optional: true,
            message: "Ticket completed.",
            variant: status === "IN_PROGRESS" ? "primary" : "outline",
          })
        : null}
      {isAssignee && (status === "ACKNOWLEDGED" || status === "IN_PROGRESS")
        ? withNote("hold", {
            label: "Put on hold",
            title: "Put this ticket on hold",
            noteLabel: "What is it waiting for? The requester sees this.",
            confirm: "Put on hold",
            message: "Ticket on hold.",
          })
        : null}
      {open ? <AssignDialog ticketId={ticketId} workers={workers} /> : null}
      {open && status !== "NEW" ? quick("release", "Put back in queue", "Back in the queue.") : null}
      {open
        ? withNote("cancel", {
            label: "Cancel ticket",
            title: "Cancel this ticket",
            noteLabel: "Why? The requester sees this.",
            confirm: "Cancel ticket",
            message: "Ticket cancelled.",
            variant: "ghost",
          })
        : null}
      {canReopen ? (
        <NoteActionButton
          label="Reopen"
          title="Reopen this ticket"
          noteLabel="Why does it need another look?"
          required
          confirmLabel="Reopen"
          successMessage="Ticket reopened."
          onSubmit={(note) => reopenTicketAction({ ticketId, note })}
        />
      ) : null}
    </div>
  );
}

function AssignDialog({ ticketId, workers }: { ticketId: string; workers: { id: string; name: string }[] }) {
  const [open, setOpen] = useState(false);
  const [assignee, setAssignee] = useState("");
  const { run, loading } = useAction();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button
        type="button"
        variant="outline"
        onClick={() => {
          setAssignee("");
          setOpen(true);
        }}
      >
        Assign to…
      </Button>
      <DialogContent title="Assign this ticket" description="Only people who work tickets for this property are listed.">
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            const done = await run(() => assignTicketAction({ ticketId, assigneeUserId: assignee }), { successMessage: "Ticket assigned." });
            if (done) setOpen(false);
          }}
          className="space-y-4"
        >
          <div>
            <Label htmlFor="assignee" required>
              Assign to
            </Label>
            <Select id="assignee" value={assignee} onChange={(event) => setAssignee(event.target.value)}>
              <option value="">Pick a person</option>
              {workers.map((worker) => (
                <option key={worker.id} value={worker.id}>
                  {worker.name}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Back
            </Button>
            <Button type="submit" loading={loading} disabled={!assignee}>
              Assign
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function PrioritySelect({ ticketId, value, disabled }: { ticketId: string; value: TicketPriorityValue; disabled: boolean }) {
  const { run, loading } = useAction();
  return (
    <Select
      aria-label="Priority"
      value={value}
      disabled={disabled || loading}
      className="h-8 w-32 text-sm"
      onChange={(event) =>
        run(() => setTicketPriorityAction({ ticketId, priority: event.target.value as TicketPriorityValue }), {
          successMessage: "Priority changed.",
        })
      }
    >
      {TICKET_PRIORITIES.map((priority) => (
        <option key={priority} value={priority}>
          {PRIORITY_LABELS[priority]}
        </option>
      ))}
    </Select>
  );
}
