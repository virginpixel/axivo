import { Suspense } from "react";
import Link from "next/link";
import { getCurrentUser } from "@/shared/auth/session";
import { getSetting, SETTING_KEYS } from "@/shared/settings/settings";
import { ToastProvider } from "@/shared/ui/toast";
import { NavigationMemory } from "@/shared/ui/navigation-memory";
import { AccountMenu } from "./account-menu";

/**
 * The staff page (Doc 26): a plain, phone-first shell for raising and
 * following tickets. IT accounts can open it too, and get a link back to the
 * IT console. Each page signs the visitor in itself, so it can come back to
 * the exact page afterwards.
 */
export default async function StaffLayout({ children }: { children: React.ReactNode }) {
  const [user, branding] = await Promise.all([
    getCurrentUser(),
    getSetting<{ systemName?: string; logoStorageKey?: string }>(SETTING_KEYS.BRANDING),
  ]);
  const systemName = branding.systemName || "Axivo";

  return (
    <ToastProvider>
      <div className="min-h-screen bg-background">
        <header className="sticky top-0 z-30 border-b bg-card/95 backdrop-blur">
          <div className="mx-auto flex h-14 w-full max-w-3xl items-center justify-between gap-3 px-4">
            <Link href="/me" className="flex min-w-0 items-center gap-2 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {branding.logoStorageKey ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src="/api/branding/logo" alt={systemName} className="max-h-8 w-auto max-w-[140px] object-contain dark:brightness-0 dark:invert" />
              ) : (
                <span className="truncate text-base font-semibold tracking-tight">{systemName}</span>
              )}
              <span className="hidden text-sm text-muted-foreground sm:inline">IT help</span>
            </Link>
            {user ? (
              <div className="flex items-center gap-1">
                {user.systemRoleKey !== "STAFF" ? (
                  <Link
                    href="/tickets"
                    className="rounded-full px-3 py-1.5 text-sm text-link hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    IT console
                  </Link>
                ) : null}
                <AccountMenu displayName={user.displayName} />
              </div>
            ) : null}
          </div>
        </header>
        <main className="mx-auto w-full max-w-3xl px-4 py-6 sm:py-8">{children}</main>
        <Suspense>
          <NavigationMemory scrolls="window" />
        </Suspense>
      </div>
    </ToastProvider>
  );
}
