"use client";

import { LogOut } from "lucide-react";
import { logoutAction } from "@/modules/auth/actions";

export function SignOutButton() {
  return (
    <button
      type="button"
      onClick={() => logoutAction()}
      className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <LogOut className="h-4 w-4" aria-hidden />
      Sign out
    </button>
  );
}
