"use client";

import { useState } from "react";
import Link from "next/link";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Users,
  AppWindow,
  KeyRound,
  Monitor,
  FileSignature,
  FormInput,
  GitBranch,
  UserCheck,
  Inbox,
  LifeBuoy,
  FolderOpen,
  BarChart3,
  Building2,
  Settings,
  Bell,
  ScrollText,
  Menu,
  X,
  Server,
  Wallet,
} from "lucide-react";
import { cn } from "@/shared/utils";
import { LinkPendingReporter } from "./navigation-pending";

/** Permission-filtered primary navigation (SDS Doc 03 Ch7). */

interface NavItem {
  href: string;
  /** The path that makes the item active, when it differs from href. */
  match?: string;
  label: string;
  icon: React.ReactNode;
  permission: string;
}

/**
 * Section boundaries for the rail. Fifteen undifferentiated links are hard to
 * scan, so the list is banded by what the operator is doing: working the queue,
 * keeping the records, configuring how requests flow, looking things up, and
 * administering the system. The order of the items themselves is unchanged;
 * a section only labels where one band starts.
 */
const NAV_SECTIONS: { startsAt: string; label: string | null }[] = [
  { startsAt: "/dashboard", label: null },
  { startsAt: "/people", label: "Records" },
  { startsAt: "/forms", label: "Process" },
  { startsAt: "/documents", label: "Evidence" },
  { startsAt: "/organization", label: "Administration" },
];

const NAV_ITEMS: NavItem[] = [
  { href: "/dashboard", label: "Dashboard", icon: <LayoutDashboard className="h-4 w-4" />, permission: "reports.view" },
  { href: "/requests", label: "Requests", icon: <Inbox className="h-4 w-4" />, permission: "requests.view" },
  { href: "/tickets", label: "Tickets", icon: <LifeBuoy className="h-4 w-4" />, permission: "tickets.view" },
  { href: "/people", label: "People", icon: <Users className="h-4 w-4" />, permission: "people.view" },
  { href: "/applications", label: "Applications", icon: <AppWindow className="h-4 w-4" />, permission: "applications.view" },
  { href: "/licenses", label: "Licenses", icon: <KeyRound className="h-4 w-4" />, permission: "licenses.view" },
  { href: "/assets", label: "Assets", icon: <Monitor className="h-4 w-4" />, permission: "assets.view" },
  { href: "/contracts", label: "Contracts", icon: <FileSignature className="h-4 w-4" />, permission: "contracts.view" },
  // Straight to the first tab: /infrastructure only redirects there, and a
  // redirect cuts the link's loading skeleton short.
  { href: "/infrastructure/network", match: "/infrastructure", label: "Infrastructure", icon: <Server className="h-4 w-4" />, permission: "infrastructure.view" },
  { href: "/budgets", label: "Budgets", icon: <Wallet className="h-4 w-4" />, permission: "budgets.view" },
  { href: "/forms", label: "Forms", icon: <FormInput className="h-4 w-4" />, permission: "forms.view" },
  { href: "/workflows", label: "Workflows", icon: <GitBranch className="h-4 w-4" />, permission: "workflows.view" },
  { href: "/delegations", label: "Delegations", icon: <UserCheck className="h-4 w-4" />, permission: "workflows.view" },
  { href: "/documents", label: "Documents", icon: <FolderOpen className="h-4 w-4" />, permission: "documents.view" },
  { href: "/reports", label: "Reports", icon: <BarChart3 className="h-4 w-4" />, permission: "reports.view" },
  { href: "/notifications", label: "Notifications", icon: <Bell className="h-4 w-4" />, permission: "notifications.view" },
  { href: "/audit", label: "Audit Logs", icon: <ScrollText className="h-4 w-4" />, permission: "audit.view" },
  { href: "/organization", label: "Organization", icon: <Building2 className="h-4 w-4" />, permission: "organization.view" },
  { href: "/settings", label: "Settings", icon: <Settings className="h-4 w-4" />, permission: "settings.view" },
];

function NavList({ permissions, onNavigate }: { permissions: string[]; onNavigate?: () => void }) {
  const pathname = usePathname();
  const permitted = new Set(permissions);
  // Only modules the user can access are displayed (Doc 03 Ch7).
  const items = NAV_ITEMS.filter((item) => permitted.has(item.permission));

  const sectionFor = new Map(NAV_SECTIONS.map((section) => [section.startsAt, section.label]));

  return (
    <nav aria-label="Primary" className="flex-1 space-y-0.5 overflow-y-auto px-3 py-4 scrollbar-thin">
      {items.map((item) => {
        const base = item.match ?? item.href;
        const active = pathname === base || pathname.startsWith(`${base}/`);
        const heading = sectionFor.get(item.href);
        return (
          <div key={item.href}>
            {heading ? (
              <p className="px-2.5 pb-1 pt-4 text-micro font-semibold uppercase tracking-[0.11em] text-rail-muted">
                {heading}
              </p>
            ) : null}
            <Link
              href={item.href}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex items-center gap-3 rounded-full px-3.5 py-2 text-sm transition-colors",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rail-foreground/80",
                // The active item is a solid accent pill; everything else is a
                // quiet shift in surface and ink.
                active
                  ? "bg-primary font-medium text-primary-foreground"
                  : "font-normal text-rail-muted hover:bg-white/10 hover:text-rail-foreground",
              )}
            >
              <span className={cn("shrink-0 transition-opacity", active ? "opacity-100" : "opacity-70")}>
                {item.icon}
              </span>
              {item.label}
              <LinkPendingReporter />
            </Link>
          </div>
        );
      })}
    </nav>
  );
}

/**
 * Phone and zoomed-in navigation. Its button is part of the top bar rather
 * than fixed to the screen, so the two can never come apart. A dialog, so
 * focus moves into it, stays inside while it is open, Escape closes it, and
 * focus returns to the menu button.
 */
export function MobileNav({ permissions, systemName }: { permissions: string[]; systemName: string }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  return (
    <DialogPrimitive.Root open={mobileOpen} onOpenChange={setMobileOpen}>
      <DialogPrimitive.Trigger asChild>
        <button
          type="button"
          className="-ml-2 mr-auto inline-flex h-10 w-10 items-center justify-center rounded-full border border-input bg-card shadow-pop focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:hidden"
          aria-label="Open navigation"
        >
          <Menu className="h-5 w-5" />
        </button>
      </DialogPrimitive.Trigger>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-rail/70 backdrop-blur-[2px] md:hidden" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="fixed inset-y-0 left-0 z-50 flex w-64 flex-col bg-rail text-rail-foreground focus:outline-none md:hidden"
        >
          <DialogPrimitive.Title className="sr-only">Navigation</DialogPrimitive.Title>
          <div className="flex items-center justify-between border-b border-rail-border px-4 py-3.5">
            <Wordmark systemName={systemName} />
            <DialogPrimitive.Close
              className="rounded-md p-1 text-rail-muted transition-colors hover:bg-rail-active hover:text-rail-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rail-foreground/80"
              aria-label="Close navigation"
            >
              <X className="h-5 w-5" />
            </DialogPrimitive.Close>
          </div>
          <NavList permissions={permissions} onNavigate={() => setMobileOpen(false)} />
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** The desktop sidebar. */
export function Sidebar({
  permissions,
  systemName,
  version,
}: {
  permissions: string[];
  systemName: string;
  version: string;
}) {
  return (
    <aside className="hidden w-64 shrink-0 flex-col border-r border-rail-border bg-rail text-rail-foreground md:flex">
      <div className="flex h-16 items-center px-5">
        <Link href="/dashboard" className="rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
          <Wordmark systemName={systemName} />
        </Link>
      </div>
      <NavList permissions={permissions} />
      <div className="px-5 py-3.5">
        <span className="text-micro uppercase tracking-[0.11em] text-rail-muted">
          {systemName} {version}
        </span>
      </div>
    </aside>
  );
}

/**
 * The wordmark. A single accent tick before the name gives the rail a fixed
 * point without turning the product name into a logo lockup it does not have.
 */
function Wordmark({ systemName }: { systemName: string }) {
  return (
    <span className="flex items-center gap-2">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/axivo-icon.png" alt="" className="h-7 w-auto shrink-0" />
      <span className="font-display text-2xl leading-none tracking-tight text-rail-foreground">
        {systemName}
      </span>
    </span>
  );
}
