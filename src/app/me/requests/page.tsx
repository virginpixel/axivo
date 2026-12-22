import Link from "next/link";
import { Plus } from "lucide-react";
import { listMyRequests } from "@/modules/requests/mine";
import { cn } from "@/shared/utils";
import { BackLink } from "@/shared/ui/navigation-memory";
import { Pagination } from "@/shared/ui/page";
import { staffPageUser } from "../staff-page";
import { MyRequestList } from "./my-request-list";

export const dynamic = "force-dynamic";
export const metadata = { title: "My requests" };

export default async function MyRequestsPage({ searchParams }: { searchParams: Promise<{ view?: string; page?: string }> }) {
  const { view, page: asked } = await searchParams;
  const closed = view === "closed";
  const hrefFor = (page: number) => {
    const query = [closed ? "view=closed" : "", page > 1 ? `page=${page}` : ""].filter(Boolean).join("&");
    return query ? `/me/requests?${query}` : "/me/requests";
  };
  const user = await staffPageUser(hrefFor(Number(asked) || 1));
  const { rows, page, pageCount, total } = await listMyRequests(user, closed, Number(asked) || 1);

  const tab = (active: boolean) =>
    cn(
      "rounded-full px-4 py-1.5 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
      active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
    );

  return (
    <div className="space-y-5">
      <BackLink href="/me" label="Home" />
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
      <MyRequestList requests={rows} empty={closed ? "No closed requests yet." : "You have no open requests."} />
      {pageCount > 1 ? <Pagination page={page} pageCount={pageCount} total={total} buildHref={hrefFor} /> : null}
    </div>
  );
}
