"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ChevronsUpDown, Search, X } from "lucide-react";
import { cn } from "@/shared/utils";
import { useIsMobile, useKeepOptionInView } from "./picker";

/**
 * Searchable multi-select: the counterpart to Combobox for fields that take
 * several values (department heads, and any future list that outgrows a column
 * of checkboxes). Type to filter, up/down to move; clicking a row or pressing
 * Enter adds it as a chip and closes the list, and a chosen value is removed
 * through its chip.
 *
 * Mirrors Combobox on phones, where an anchored popover would sit under the
 * on-screen keyboard: there it opens as a full-screen sheet instead.
 */

export interface MultiSelectOption {
  value: string;
  label: string;
  /** Secondary text shown under the label, e.g. the person's company. */
  hint?: string;
}

export function MultiSelect({
  options,
  values,
  onChange,
  id,
  placeholder = "Select…",
  searchPlaceholder = "Type to search…",
  emptyMessage = "No matches.",
  disabled,
  className,
}: {
  options: MultiSelectOption[];
  values: string[];
  onChange: (values: string[]) => void;
  id?: string;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyMessage?: string;
  disabled?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  /** The pointer moved the highlight, so the list must not scroll under it. */
  const byPointer = useRef(false);
  const listId = useId();
  const isMobile = useIsMobile();

  const selected = useMemo(
    () =>
      values
        .map((value) => options.find((option) => option.value === value))
        .filter((option): option is MultiSelectOption => !!option),
    [values, options],
  );

  // The list only ever adds: a chosen option leaves it and is removed via its
  // chip instead, so a click always means "add this one".
  const selectable = useMemo(
    () => options.filter((option) => !values.includes(option.value)),
    [options, values],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return selectable;
    return selectable.filter(
      (option) => option.label.toLowerCase().includes(q) || option.hint?.toLowerCase().includes(q),
    );
  }, [selectable, query]);

  useEffect(() => {
    if (!open) return;
    byPointer.current = false;
    setQuery("");
    setActive(0);
  }, [open]);

  const optionId = (index: number) => `${listId}-${index}`;
  useKeepOptionInView(open, optionId(active), byPointer);

  /** Add a value and close, so each pick lands as a chip without a second click. */
  function add(value: string) {
    if (!values.includes(value)) onChange([...values, value]);
    setOpen(false);
  }

  function remove(value: string) {
    onChange(values.filter((entry) => entry !== value));
  }

  const trigger = (
    <button
      type="button"
      id={id}
      disabled={disabled}
      aria-haspopup="listbox"
      className={cn(
        "flex min-h-9 w-full items-center justify-between gap-2 rounded-full border border-input bg-card px-4 py-1 text-left text-sm shadow-sm",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        "disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
    >
      <span className="truncate text-muted-foreground">{placeholder}</span>
      <ChevronsUpDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
    </button>
  );

  const searchInput = (
    <input
      ref={inputRef}
      value={query}
      onChange={(event) => {
        setQuery(event.target.value);
        byPointer.current = false;
        setActive(0);
      }}
      onKeyDown={(event) => {
        byPointer.current = false;
        if (event.key === "ArrowDown") {
          event.preventDefault();
          setActive((current) => Math.min(current + 1, Math.max(filtered.length - 1, 0)));
        } else if (event.key === "ArrowUp") {
          event.preventDefault();
          setActive((current) => Math.max(current - 1, 0));
        } else if (event.key === "Enter") {
          event.preventDefault();
          const option = filtered[active];
          if (option) add(option.value);
        }
      }}
      placeholder={searchPlaceholder}
      className={cn("w-full bg-transparent text-sm outline-none", isMobile ? "h-11" : "h-9")}
      role="combobox"
      aria-label={searchPlaceholder}
      aria-expanded={open}
      aria-controls={listId}
      aria-autocomplete="list"
      aria-activedescendant={filtered.length > 0 ? optionId(active) : undefined}
    />
  );

  const list = (
    <ul
      id={listId}
      role="listbox"
      aria-multiselectable
      aria-label={placeholder}
      className={cn("overflow-y-auto p-1 scrollbar-thin", isMobile ? "min-h-0 flex-1" : "max-h-60")}
    >
      {filtered.length === 0 ? (
        <li role="presentation" className="px-3 py-2 text-sm text-muted-foreground">{emptyMessage}</li>
      ) : (
        filtered.map((option, index) => (
          <li
            key={option.value}
            id={optionId(index)}
            role="option"
            aria-selected={false}
            onMouseMove={() => {
              byPointer.current = true;
              setActive(index);
            }}
            onClick={() => add(option.value)}
            className={cn(
              "cursor-pointer truncate rounded px-3 text-left text-sm",
              isMobile ? "py-3" : "py-2",
              index === active ? "bg-accent text-accent-foreground" : "",
            )}
          >
            {option.label}
            {option.hint ? <span className="text-muted-foreground"> · {option.hint}</span> : null}
          </li>
        ))
      )}
    </ul>
  );

  const focusSearch = (event: Event) => {
    event.preventDefault();
    inputRef.current?.focus();
  };

  return (
    <div className="space-y-2">
      {isMobile ? (
        <DialogPrimitive.Root open={open} onOpenChange={(next) => !disabled && setOpen(next)}>
          <DialogPrimitive.Trigger asChild>{trigger}</DialogPrimitive.Trigger>
          <DialogPrimitive.Portal>
            <DialogPrimitive.Overlay className="fixed inset-0 z-[200] bg-black/40" />
            <DialogPrimitive.Content
              onOpenAutoFocus={focusSearch}
              aria-label={placeholder}
              className="fixed inset-0 z-[200] flex h-[100dvh] flex-col bg-popover pt-[env(safe-area-inset-top)]"
            >
              <DialogPrimitive.Title className="sr-only">{placeholder}</DialogPrimitive.Title>
              <div className="flex items-center gap-2 border-b px-3">
                <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                {searchInput}
                <DialogPrimitive.Close className="shrink-0 rounded px-2 py-1 text-sm font-medium text-link">
                  Done
                </DialogPrimitive.Close>
              </div>
              {list}
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
      ) : (
        <PopoverPrimitive.Root open={open} onOpenChange={(next) => !disabled && setOpen(next)} modal>
          <PopoverPrimitive.Trigger asChild>{trigger}</PopoverPrimitive.Trigger>
          <PopoverPrimitive.Portal>
            <PopoverPrimitive.Content
              align="start"
              sideOffset={4}
              collisionPadding={8}
              onOpenAutoFocus={focusSearch}
              className="z-[200] w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-lg border bg-popover shadow-pop"
            >
              <div className="flex items-center gap-2 border-b px-3">
                <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                {searchInput}
              </div>
              {list}
            </PopoverPrimitive.Content>
          </PopoverPrimitive.Portal>
        </PopoverPrimitive.Root>
      )}

      {selected.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5">
          {selected.map((option) => (
            <li key={option.value}>
              <span data-chip className="inline-flex items-center gap-1 rounded-full bg-accent px-2.5 py-1 text-xs text-accent-foreground">
                {option.label}
                {option.hint ? <span className="text-muted-foreground"> · {option.hint}</span> : null}
                <button
                  type="button"
                  onClick={() => remove(option.value)}
                  aria-label={`Remove ${option.label}`}
                  className="tap-target rounded-full hover:text-danger"
                >
                  <X className="h-3 w-3" aria-hidden />
                </button>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
