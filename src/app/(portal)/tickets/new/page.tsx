import { requirePermission } from "@/shared/auth/guard";
import { ticketCompanyIds, ticketFormData } from "@/modules/tickets/service";
import { PageHeader } from "@/shared/ui/page";
import { Card, CardContent } from "@/shared/ui/card";
import { TicketForm } from "../../../_tickets/ticket-form";
import { ticketPeopleOptions } from "../../../_tickets/people-options";

export const metadata = { title: "Log a ticket" };
export const dynamic = "force-dynamic";

/** IT logs a ticket for someone who phoned, walked in or emailed (Doc 26). */
export default async function LogTicketPage() {
  const { user } = await requirePermission("tickets.work");
  const [options, people, scope] = await Promise.all([
    ticketFormData(null),
    ticketPeopleOptions(true),
    ticketCompanyIds(user),
  ]);
  const companies = options.companies.filter((company) => scope.includes(company.id));
  const defaultCompanyId = companies.some((company) => company.id === user.companyId) ? user.companyId : (companies[0]?.id ?? "");

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="Log a ticket"
        description="For someone who phoned, walked in or emailed. They get the same emails as if they raised it."
        backHref="/tickets"
        backLabel="Tickets"
      />
      <Card>
        <CardContent className="pt-6">
          <TicketForm
            mode="it"
            options={{ ...options, companies, people }}
            defaultCompanyId={defaultCompanyId}
            selfPersonId={user.personId}
          />
        </CardContent>
      </Card>
    </div>
  );
}
