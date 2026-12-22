import Link from "next/link";
import { ArrowLeft, Plus } from "lucide-react";
import { listMyRequests } from "@/modules/requests/mine";
import { cn } from "@/shared/utils";
import { staffPageUser } from "../staff-page";
import { MyRequestList } from "./my-request-list";

export const dynamic = "force-dynamic";
export const metadata = { title: "My requests" };

export default async function MyRequestsPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const { view } = await searchParams;
  const closed = view === "closed";
  const user = await staffPageUser(closed ? "/me/requests?view=closed" : "/me/requests");
  const requests = await listMyRequests(user, closed);

  const tab = (active: boolean) =>
    cn(
      "rounded-full px-4 py-1.5 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
      active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
    );

  return (
    <div className="space-y-5">
      <Link href="/me" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" aria-hidden /> Home
      </Link>
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">My requests</h1>
        <Link
          href="/r"
          className="inline-flex h-9 items-center gap-1.5 rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Plus className="h-4 w-4" aria-hidden /> New request
        </Link>
      </div>
      <nav aria-label="Request views" className="flex gap-1">
        <Link href="/me/requests" className={tab(!closed)} aria-current={!closed ? "page" : undefined}>
          Open
        </Link>
        <Link href="/me/requests?view=closed" className={tab(closed)} aria-current={closed ? "page" : undefined}>
          Closed
        </Link>
      </nav>
      <MyRequestList requests={requests} empty={closed ? "No closed requests yet." : "You have no open requests."} />
    </div>
  );
}
