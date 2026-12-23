import Link from "next/link";
import { cn } from "@/shared/utils";

/** The two halves of Licenses: the licenses, and the shared accounts that hold them. */
export function LicenseTabs({ active }: { active: "licenses" | "shared-accounts" }) {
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
            "rounded-full px-4 py-1.5 text-sm font-medium transition-colors",
            active === key ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
