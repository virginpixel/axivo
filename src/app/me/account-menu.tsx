"use client";

import { LogOut } from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { logoutAction } from "@/modules/auth/actions";
import { ThemeToggle } from "@/shared/ui/theme-toggle";

/** The staff page's account menu: who is signed in, appearance, and sign out. */
export function AccountMenu({ displayName }: { displayName: string }) {
  const initials = displayName
    .split(" ")
    .map((part) => part.charAt(0))
    .slice(0, 2)
    .join("")
    .toUpperCase();

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          className="flex items-center gap-2 rounded-full py-1 pl-1 pr-1 text-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:pr-3"
          aria-label="Account menu"
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-xs font-semibold tracking-wide text-primary-foreground">
            {initials}
          </span>
          <span className="hidden max-w-40 truncate font-medium sm:inline">{displayName}</span>
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={6}
          className="z-50 min-w-52 rounded-lg border bg-popover p-1 shadow-pop"
        >
          <div className="px-3 py-2 text-xs text-muted-foreground">
            Signed in as <span className="font-medium text-foreground">{displayName}</span>
          </div>
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          <div className="px-2 py-1.5">
            <div className="mb-1.5 px-1 text-micro font-semibold uppercase tracking-wide text-muted-foreground">
              Appearance
            </div>
            <ThemeToggle />
          </div>
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          <DropdownMenu.Item asChild>
            <button
              type="button"
              onClick={() => logoutAction()}
              className="flex w-full cursor-pointer items-center gap-2 rounded px-3 py-2 text-sm font-medium text-danger outline-none transition-colors hover:bg-destructive/10 focus-visible:bg-destructive/10"
            >
              <LogOut className="h-4 w-4" /> Sign out
            </button>
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
