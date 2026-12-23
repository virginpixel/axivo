import Link from "next/link";
import { companyWhere } from "@/shared/auth/scope";
import type { AuthenticatedUser } from "@/shared/auth/session";
import { db } from "@/shared/db";
import { HOLD_REVIEW_DAYS, overdueHoldWhere } from "@/modules/licenses/shared-accounts";
import { cn } from "@/shared/utils";

/** The two halves of Licenses: the licenses, and the shared accounts that hold them. */
export async function LicenseTabs({ active, user }: { active: "licenses" | "shared-accounts"; user: AuthenticatedUser }) {
  // An account forgotten on hold costs a license every month, so it is counted
  // where IT looks anyway.
  const overdue = await db.sharedAccount.count({ where: { ...overdueHoldWhere(), ...companyWhere(user) } });
  return (
    <nav aria-label="License sections" className="mb-5 flex w-fit rounded-full border bg-card p-0.5 shadow-sm">
      {(
        [
          ["licenses", "/licenses", "Licenses"],
          ["shared-accounts", "/licenses/shared-accounts", "Shared accounts"],
        ] as const
      ).map(([key, href, label]) => (
        <Link
          key={key}
          href={href}
          aria-current={active === key ? "page" : undefined}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-medium transition-colors",
            active === key ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {label}
          {key === "shared-accounts" && overdue > 0 ? (
            <span
              title={`${overdue} on hold for ${HOLD_REVIEW_DAYS} days or more`}
              className={cn(
                "rounded-full px-1.5 text-xs font-semibold leading-5",
                active === key ? "bg-primary-foreground/20 text-primary-foreground" : "bg-warning/20 text-warning",
              )}
            >
              {overdue}
              <span className="sr-only"> on hold for {HOLD_REVIEW_DAYS} days or more</span>
            </span>
          ) : null}
        </Link>
      ))}
    </nav>
  );
}
