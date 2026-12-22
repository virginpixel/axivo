import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { StatusBadge } from "@/shared/ui/badge";
import { formatDateTime } from "@/shared/utils";
import { STAFF_STATUS_LABELS } from "@/modules/requests/labels";
import type { MyRequestRow } from "@/modules/requests/mine";

/** The person's requests as tappable rows, like their tickets. */
export function MyRequestList({ requests, empty }: { requests: MyRequestRow[]; empty: string }) {
  if (requests.length === 0) {
    return <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">{empty}</p>;
  }
  return (
    <ul className="divide-y overflow-hidden rounded-xl border bg-card">
      {requests.map((request) => {
        const who = request.forMe
          ? request.raised
            ? null
            : `Raised by ${request.requesterName}`
          : `For ${request.requestedForName}`;
        const items = request.items.filter((item) => item !== request.formName).join(", ");
        return (
          <li key={request.id}>
            <Link
              href={`/me/requests/${request.id}`}
              className="flex items-center gap-3 px-4 py-3 hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="min-w-0 truncate font-medium">{request.formName}</span>
                  <StatusBadge status={request.status} label={STAFF_STATUS_LABELS[request.status]} />
                </div>
                <p className="mt-0.5 truncate text-sm">
                  {[who, items].filter(Boolean).join(" · ")}
                </p>
                <p className="mt-0.5 truncate text-xs text-muted-foreground">
                  {request.number} · {formatDateTime(request.submittedAt)}
                  {request.waitingFor.length > 0 ? ` · Waiting for ${request.waitingFor.join(", ")}` : ""}
                </p>
              </div>
              <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
