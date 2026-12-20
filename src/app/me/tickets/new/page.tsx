import { ticketFormData, getTicketForRequester } from "@/modules/tickets/service";
import { TicketForm } from "../../../_tickets/ticket-form";
import { ticketPeopleOptions } from "../../../_tickets/people-options";
import { staffPageUser } from "../../staff-page";

export const dynamic = "force-dynamic";
export const metadata = { title: "Report a problem" };

export default async function NewTicketPage({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
  const { from } = await searchParams;
  const user = await staffPageUser(from ? `/me/tickets/new?from=${from}` : "/me/tickets/new");
  const [options, people, related] = await Promise.all([
    ticketFormData(user.personId),
    ticketPeopleOptions(false),
    from && /^[0-9a-f-]{36}$/i.test(from) ? getTicketForRequester(user.personId, from) : Promise.resolve(null),
  ]);
  const defaultCompanyId = options.companies.some((company) => company.id === user.companyId)
    ? user.companyId
    : (options.companies[0]?.id ?? "");

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Report a problem</h1>
        <p className="mt-1 text-sm text-muted-foreground">IT will email you when someone picks it up.</p>
      </div>
      <div className="rounded-2xl border bg-card p-5 sm:p-6">
        <TicketForm
          mode="staff"
          options={{ ...options, people }}
          defaultCompanyId={defaultCompanyId}
          selfPersonId={user.personId}
          related={
            related
              ? {
                  id: related.id,
                  number: related.number,
                  title: related.title,
                  companyId: related.companyId,
                  categoryId: related.categoryId,
                  applicationId: related.applicationId,
                  topic: related.topic,
                }
              : undefined
          }
        />
      </div>
    </div>
  );
}
