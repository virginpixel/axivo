"use client";

import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "@/shared/utils";
import { Button } from "./button";
import { useChangeTracker } from "./unsaved";

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

/**
 * A window. When something in it was typed or picked, a click outside, Escape
 * and the X ask before it is thrown away. Cancel and saving close it at once.
 */
export function DialogContent({
  className,
  children,
  title,
  description,
  wide,
  ...props
}: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
  title: string;
  description?: string;
  wide?: boolean;
}) {
  const { ref, changed, handlers } = useChangeTracker<HTMLDivElement>();
  const closeRef = React.useRef<HTMLButtonElement>(null);
  const discarding = React.useRef(false);
  const opener = React.useRef<HTMLElement | null>(null);
  const [asking, setAsking] = React.useState(false);

  /** Stops the close and asks instead, if there is anything to lose. */
  function guard(event: { preventDefault: () => void }) {
    if (discarding.current || !changed()) return;
    event.preventDefault();
    setAsking(true);
  }

  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-rail/55 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=open]:fade-in-0" />
      <DialogPrimitive.Content
        ref={ref}
        {...handlers}
        onEscapeKeyDown={guard}
        onPointerDownOutside={(event) => {
          // Reading or closing a message is not a click outside the window.
          if ((event.target as Element | null)?.closest?.("[data-toasts]")) event.preventDefault();
          else guard(event);
        }}
        onOpenAutoFocus={() => {
          opener.current = document.activeElement as HTMLElement | null;
        }}
        onCloseAutoFocus={(event) => {
          // Back to the button that opened it, also when that was not a trigger.
          if (!opener.current?.isConnected || opener.current === document.body) return;
          event.preventDefault();
          opener.current.focus();
        }}
        className={cn(
          "fixed left-1/2 top-1/2 z-50 w-full -translate-x-1/2 -translate-y-1/2 rounded-3xl border bg-card p-6 shadow-pop focus:outline-none",
          "max-h-[85vh] overflow-y-auto scrollbar-thin",
          wide ? "max-w-3xl" : "max-w-lg",
          className,
        )}
        {...props}
      >
        <div className="mb-5 pr-6">
          <DialogPrimitive.Title className="text-lg font-semibold tracking-tight">
            {title}
          </DialogPrimitive.Title>
          {description ? (
            <DialogPrimitive.Description className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
              {description}
            </DialogPrimitive.Description>
          ) : null}
        </div>
        {children}
        <DialogPrimitive.Close
          ref={closeRef}
          onClick={guard}
          className="tap-target absolute right-4 top-4 rounded-full p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
          aria-label="Close"
        >
          <X className="h-4 w-4" />
        </DialogPrimitive.Close>
        {asking ? (
          <ConfirmDialog
            open
            onOpenChange={setAsking}
            title="Discard changes?"
            message="What you entered in this window will be lost."
            confirmLabel="Discard"
            cancelLabel="Keep editing"
            onConfirm={() => {
              setAsking(false);
              discarding.current = true;
              closeRef.current?.click();
              // Still here if the window decided to stay open.
              discarding.current = false;
            }}
          />
        ) : null}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

/** Confirmation dialog for destructive actions (SDS Doc 03 Ch8). */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  message,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  destructive = true,
  loading,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  loading?: boolean;
  onConfirm: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={title}>
        <p className="text-sm text-muted-foreground">{message}</p>
        <div className="mt-6 flex justify-end gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {cancelLabel}
          </Button>
          <Button variant={destructive ? "destructive" : "primary"} loading={loading} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
