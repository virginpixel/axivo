"use client";

import { Fragment, useRef, useState } from "react";
import Link from "next/link";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { Badge } from "@/shared/ui/badge";
import { cn } from "@/shared/utils";
import { Breakable } from "@/shared/ui/breakable";

export interface NameItem {
  id: string;
  name: string;
  /** Where the name leads, when the reader may open it. */
  href?: string;
  /** A word shown after the name, such as "Dept". */
  tag?: string;
  /** The tag is something to act on, not only a label. */
  tagWarns?: boolean;
}

/** Names shown before the rest goes behind "+N". The same everywhere. */
const SHOWN = 2;

function Name({ item, className }: { item: NameItem; className?: string }) {
  const content = (
    <>
      <Breakable text={item.name} />
      {item.tag ? (
        <Badge variant={item.tagWarns ? "warning" : "default"} className="ml-1.5">{item.tag}</Badge>
      ) : null}
    </>
  );
  return item.href ? (
    <Link href={item.href} className={cn("hover:underline", className)}>{content}</Link>
  ) : (
    <span className={className}>{content}</span>
  );
}

/**
 * Several names on one line: the first two, then a "+N" chip that shows the
 * rest. Listing them all would stretch a table row out of shape. In a table
 * too narrow for that the line may wrap ("name-list" in globals.css).
 *
 * The chip opens when pointed at, and on a tap or key press where there is no
 * pointer.
 */
export function NameList({
  items,
  title,
  empty = "None",
  className,
}: {
  items: (NameItem | string)[];
  /** Heading of the card with the rest, e.g. "Also used by". */
  title: string;
  empty?: React.ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const hovering = useRef(false);
  // Closing is delayed so the pointer can travel from chip to card without the
  // card vanishing on the way.
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  if (items.length === 0) return <span className="text-muted-foreground">{empty}</span>;

  const all = items.map((item, index) => (typeof item === "string" ? { id: `${index}`, name: item } : item));
  const rest = all.slice(SHOWN);

  // A tap also sends "enter", which would open the card just before the tap
  // itself closes it again, so only a mouse counts as pointing.
  const hover = {
    onPointerEnter: (event: React.PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      if (closeTimer.current) clearTimeout(closeTimer.current);
      hovering.current = true;
      setOpen(true);
    },
    onPointerLeave: (event: React.PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      if (closeTimer.current) clearTimeout(closeTimer.current);
      closeTimer.current = setTimeout(() => {
        hovering.current = false;
        setOpen(false);
      }, 120);
    },
  };

  return (
    <span className={cn("name-list inline-flex max-w-full items-center gap-1.5 whitespace-nowrap align-middle", className)}>
      <span className="truncate">
        {all.slice(0, SHOWN).map((item, index) => (
          <Fragment key={item.id}>
            {index > 0 ? ", " : null}
            <Name item={item} />
          </Fragment>
        ))}
      </span>
      {rest.length > 0 ? (
        <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
          <PopoverPrimitive.Trigger asChild>
            <button
              type="button"
              {...hover}
              // Clicking what the pointer already opened must not close it.
              onClick={(event) => {
                if (hovering.current) event.preventDefault();
              }}
              aria-label={`Show ${rest.length} more`}
              className="tap-target shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              +{rest.length}
            </button>
          </PopoverPrimitive.Trigger>
          <PopoverPrimitive.Portal>
            <PopoverPrimitive.Content
              align="start"
              sideOffset={6}
              collisionPadding={8}
              {...hover}
              // Opened by pointing, the card must neither take focus nor hand it
              // back to the chip, which would leave the chip ringed.
              onOpenAutoFocus={(event) => {
                if (hovering.current) event.preventDefault();
              }}
              onCloseAutoFocus={(event) => {
                if (hovering.current) event.preventDefault();
              }}
              className="z-[200] min-w-40 max-w-80 rounded-lg border bg-popover p-3 text-sm text-popover-foreground shadow-pop focus:outline-none"
            >
              <p className="label-caps mb-1.5 text-muted-foreground">{title}</p>
              <ul className="max-h-60 space-y-1 overflow-y-auto scrollbar-thin">
                {rest.map((item) => (
                  <li key={item.id} className="break-words"><Name item={item} /></li>
                ))}
              </ul>
            </PopoverPrimitive.Content>
          </PopoverPrimitive.Portal>
        </PopoverPrimitive.Root>
      ) : null}
    </span>
  );
}
