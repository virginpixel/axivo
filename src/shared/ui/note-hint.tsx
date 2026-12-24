"use client";

import { useRef, useState } from "react";
import * as Tooltip from "@radix-ui/react-tooltip";
import { StickyNote } from "lucide-react";
import { cn } from "@/shared/utils";

/**
 * A note icon in a row's actions: pointing at it (or focusing it) shows the
 * record's note, or says there is none, and clicking puts it away. A finger
 * cannot point, so on a touch screen one tap shows the note and the next tap
 * hides it. Rendered above the page, so a table's
 * scrolling edge never cuts it off.
 */
export function NoteHint({ note, label }: { note: string | null | undefined; label?: string }) {
  const text = note?.trim();
  const [open, setOpen] = useState(false);
  /** Set while a tap is under way: whether the note was showing when it began. */
  const tap = useRef<{ wasOpen: boolean } | null>(null);
  return (
    <Tooltip.Provider delayDuration={0}>
      <Tooltip.Root open={open} onOpenChange={setOpen}>
        <Tooltip.Trigger asChild>
          <button
            type="button"
            onPointerDown={(event) => {
              tap.current = event.pointerType === "mouse" ? null : { wasOpen: open };
            }}
            onClick={(event) => {
              if (!tap.current) return;
              // The tooltip would close itself on every click.
              event.preventDefault();
              setOpen(!tap.current.wasOpen);
              tap.current = null;
            }}
            aria-label={text ? `Note${label ? ` for ${label}` : ""}: ${text}` : "No notes added"}
            className={cn(
              "inline-flex h-9 w-9 items-center justify-center rounded-full transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              text ? "text-foreground" : "text-muted-foreground/70",
            )}
          >
            <StickyNote className="h-4 w-4" />
          </button>
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content
            side="left"
            sideOffset={6}
            className="z-50 max-w-80 whitespace-pre-wrap rounded-lg border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md"
          >
            {text ?? <span className="text-muted-foreground">No notes added</span>}
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
}
