import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/shared/auth/session";
import { db } from "@/shared/db";
import { getSetting, SETTING_KEYS } from "@/shared/settings/settings";
import { ToastProvider } from "@/shared/ui/toast";
import { NavigationMemory } from "@/shared/ui/navigation-memory";
import { MobileNav, Sidebar } from "./sidebar";
import { Header } from "./header";
import { NavigationPendingProvider, PendingArea } from "./navigation-pending";

/**
 * Authenticated portal shell (SDS Doc 03 Ch3/7): persistent left sidebar on
 * desktop, drawer on mobile, top header, scrollable content area. Only IT
 * portal users may enter (Doc 00 §5).
 */
export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  // Staff have no IT console; their page is /me (Doc 26).
  if (user.systemRoleKey === "STAFF") redirect("/me");

  const maintenance = await getSetting<{ enabled: boolean; message: string }>(
    SETTING_KEYS.MAINTENANCE_MODE,
  );
  if (maintenance.enabled && user.systemRoleKey !== "SYSTEM_ADMINISTRATOR") {
    redirect("/login");
  }

  const [unreadNotifications, recentNotifications] = await Promise.all([
    db.inAppNotification.count({
      where: { systemUserId: user.userId, readAt: null },
    }),
    db.inAppNotification.findMany({
      where: { systemUserId: user.userId },
      orderBy: { createdAt: "desc" },
      take: 8,
      select: { id: true, title: true, body: true, link: true, readAt: true, createdAt: true },
    }),
  ]);

  const branding = await getSetting<{ systemName?: string }>(SETTING_KEYS.BRANDING);

  return (
    <ToastProvider>
      <NavigationPendingProvider>
      {/* The visible height (dvh), not the full one: on a phone the browser's own
          bars would otherwise leave the whole page scrollable, top bar included. */}
      <div className="flex h-dvh overflow-hidden">
        <Sidebar
          permissions={Array.from(user.permissions)}
          systemName={branding.systemName || "Axivo"}
          version={process.env.AXIVO_VERSION || "dev"}
        />
        <div className="flex min-w-0 flex-1 flex-col">
          <Header
            menu={<MobileNav permissions={Array.from(user.permissions)} systemName={branding.systemName || "Axivo"} />}
            displayName={user.displayName}
            username={user.username}
            roleName={user.systemRoleName}
            unreadCount={unreadNotifications}
            recentNotifications={recentNotifications.map((notification) => ({
              id: notification.id,
              title: notification.title,
              body: notification.body,
              link: notification.link,
              read: notification.readAt !== null,
              createdAt: notification.createdAt.toISOString(),
            }))}
            maintenanceEnabled={maintenance.enabled}
          />
          {/* scroll-pt matches the padding, so a new page opens at its very top. */}
          <main className="relative flex-1 scroll-pt-14 overflow-y-auto px-5 py-6 [--page-pad-top:-1.5rem] md:px-11 md:py-9 md:[--page-pad-top:-2.25rem]">
            <PendingArea>{children}</PendingArea>
            <Suspense>
              <NavigationMemory scrolls="main" />
            </Suspense>
          </main>
        </div>
      </div>
      </NavigationPendingProvider>
    </ToastProvider>
  );
}
