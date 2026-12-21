"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  addTicketCommentAction,
  cancelOwnTicketAction,
  reopenTicketAction,
} from "@/modules/tickets/actions";
import { useAction } from "@/shared/ui/use-action";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent } from "@/shared/ui/dialog";
import { FieldError, Label, Textarea } from "@/shared/ui/input";
import { PhotoInput, ticketFormData } from "./photo-input";

/**
 * Comment box under the timeline. IT can mark a note as internal. On a
 * completed ticket IT can only add internal notes (internalOnly).
 */
export function CommentBox({ ticketId, allowInternal, internalOnly = false }: { ticketId: string; allowInternal: boolean; internalOnly?: boolean }) {
  const { run, loading, fieldErrors } = useAction();
  const [note, setNote] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [internal, setInternal] = useState(internalOnly);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const sent = await run(() => addTicketCommentAction(ticketFormData({ ticketId, note, internal }, files)), {
      successMessage: internal ? "Internal note added." : "Comment added.",
    });
    if (sent) {
      setNote("");
      setFiles([]);
      setInternal(internalOnly);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-3">
      <Label htmlFor="comment">{internalOnly ? "Internal note" : allowInternal ? "Comment or note" : "Add a comment"}</Label>
      <Textarea
        id="comment"
        rows={3}
        value={note}
        maxLength={4000}
        onChange={(event) => setNote(event.target.value)}
        placeholder={
          internalOnly
            ? "This ticket is completed, so only IT sees notes added now."
            : allowInternal
              ? "The requester sees comments. Tick internal to keep it to IT."
              : "Anything IT should know?"
        }
        aria-invalid={!!fieldErrors.note}
        className={internal ? "border-warning/60 bg-warning/5" : undefined}
      />
      <FieldError message={fieldErrors.note} />
      <PhotoInput id="comment-photos" files={files} onChange={setFiles} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        {allowInternal && !internalOnly ? (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={internal}
              onChange={(event) => setInternal(event.target.checked)}
              className="h-4 w-4 rounded border-input"
            />
            Internal note (IT only)
          </label>
        ) : (
          <span />
        )}
        <Button type="submit" loading={loading} disabled={!note.trim() && files.length === 0}>
          {internal ? "Add note" : "Send"}
        </Button>
      </div>
    </form>
  );
}

/** A button that asks for a note in a dialog before running. */
export function NoteActionButton({
  label,
  title,
  description,
  noteLabel,
  required,
  confirmLabel,
  variant = "outline",
  onSubmit,
  successMessage,
}: {
  label: string;
  title: string;
  description?: string;
  noteLabel: string;
  required: boolean;
  confirmLabel: string;
  variant?: "primary" | "outline" | "destructive" | "ghost";
  onSubmit: (note: string) => Promise<import("@/shared/errors").ActionResult<undefined>>;
  successMessage: string;
}) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const { run, loading, fieldErrors } = useAction();

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const done = await run(() => onSubmit(note), { successMessage });
    if (done) {
      setOpen(false);
      setNote("");
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button type="button" variant={variant} onClick={() => setOpen(true)}>
        {label}
      </Button>
      <DialogContent title={title} description={description}>
        <form onSubmit={submit} noValidate className="space-y-4">
          <div>
            <Label htmlFor="action-note" required={required}>
              {noteLabel}
            </Label>
            <Textarea
              id="action-note"
              rows={4}
              value={note}
              maxLength={2000}
              onChange={(event) => setNote(event.target.value)}
              autoFocus
              aria-invalid={!!fieldErrors.note}
            />
            <FieldError message={fieldErrors.note} />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Back
            </Button>
            <Button type="submit" loading={loading} disabled={required && !note.trim()} variant={variant === "destructive" ? "destructive" : "primary"}>
              {confirmLabel}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** What the requester can do on their own ticket. */
export function RequesterActions({
  ticketId,
  canReopen,
  canCancel,
  newFromHref,
}: {
  ticketId: string;
  canReopen: boolean;
  canCancel: boolean;
  newFromHref: string | null;
}) {
  const router = useRouter();
  return (
    <div className="flex flex-wrap gap-2">
      {canReopen ? (
        <NoteActionButton
          label="Still not working? Reopen"
          title="Reopen this ticket"
          description="It goes back to the IT person who worked on it."
          noteLabel="What is still wrong?"
          required
          confirmLabel="Reopen"
          variant="primary"
          successMessage="Ticket reopened."
          onSubmit={(note) => reopenTicketAction({ ticketId, note })}
        />
      ) : null}
      {newFromHref ? (
        <Button type="button" variant="outline" onClick={() => router.push(newFromHref)}>
          Raise a new ticket from this
        </Button>
      ) : null}
      {canCancel ? (
        <NoteActionButton
          label="Cancel ticket"
          title="Cancel this ticket"
          description="Use this if the problem is gone or you raised it by mistake."
          noteLabel="Reason (optional)"
          required={false}
          confirmLabel="Cancel ticket"
          variant="ghost"
          successMessage="Ticket cancelled."
          onSubmit={(note) => cancelOwnTicketAction({ ticketId, note: note || null })}
        />
      ) : null}
    </div>
  );
}
