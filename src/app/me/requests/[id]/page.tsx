import { notFound } from "next/navigation";
import { BackLink } from "@/shared/ui/navigation-memory";
import { Check, Clock, Minus, Undo2, X } from "lucide-react";
import { getMyRequest, type MyRequest } from "@/modules/requests/mine";
import { STAFF_STATUS_LABELS } from "@/modules/requests/labels";
import { StatusBadge } from "@/shared/ui/badge";
import { cn, formatDate, formatDateTime } from "@/shared/utils";
import { staffPageUser } from "../../staff-page";
import { CorrectButton } from "./correct-button";

export const dynamic = "force-dynamic";
export const metadata = { title: "Request" };

type Item = MyRequest["items"][number];
type Step = Item["steps"][number];

/** A request as the people in it see it: what was asked, and where it is now. */
export default async function MyRequestPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await staffPageUser(`/me/requests/${id}`);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const request = await getMyRequest(user, id);
  if (!request) notFound();

  const several = request.items.length > 1;
  return (
    <div className="space-y-6">
      <BackLink href="/me/requests" label="My requests" from={[{ href: "/me", label: "Home" }]} />

      <div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">{request.number}</span>
          <StatusBadge status={request.status} label={STAFF_STATUS_LABELS[request.status]} />
        </div>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">{request.formName}</h1>
      </div>

      {request.items.map((item) => (
        <section key={item.id} className="space-y-4 rounded-2xl border bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="min-w-0 break-words text-lg font-semibold">
              {item.label}
              {item.roleName ? <span className="font-normal text-muted-foreground"> · {item.roleName}</span> : null}
            </h2>
            {several ? <StatusBadge status={item.status} label={STAFF_STATUS_LABELS[item.status]} /> : null}
          </div>

          <ItemNote item={item} request={request} />

          {item.steps.length > 0 ? (
            <ol className="space-y-2">
              {item.steps.map((step) => (
                <StepRow key={step.id} step={step} />
              ))}
            </ol>
          ) : null}

          <ItemAnswers item={item} />
        </section>
      ))}

      <section className="space-y-3 rounded-2xl border bg-card p-5">
        <h2 className="text-lg font-semibold">Details</h2>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
          <Fact label="Requested for" value={request.requestedForName} />
          <Fact label="Requested by" value={request.requesterName} />
          <Fact label="Company" value={request.companyName} />
          <Fact label="Sent" value={formatDateTime(request.submittedAt)} />
          {request.completedAt && request.status !== "CANCELLED" ? (
            <Fact
              label={request.status === "REJECTED" ? "Rejected" : "Completed"}
              value={formatDateTime(request.completedAt)}
            />
          ) : null}
          {request.answers.map((answer, index) => (
            <Fact key={index} label={answer.label} value={answer.value} />
          ))}
        </dl>
      </section>
    </div>
  );
}

/** What the person needs to know or do about this item right now. */
function ItemNote({ item, request }: { item: Item; request: MyRequest }) {
  if (item.status === "CORRECTION_REQUESTED") {
    return (
      <div className="space-y-3 rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm">
        <p className="font-medium">
          {item.canCorrect
            ? "An approver sent this back for a correction."
            : `An approver sent this back. ${request.requesterName} has to correct it.`}
        </p>
        {item.correctionNote ? <p className="whitespace-pre-wrap break-words">{item.correctionNote}</p> : null}
        {item.canCorrect ? <CorrectButton requestItemId={item.id} /> : null}
      </div>
    );
  }
  if (item.status === "REJECTED") {
    return (
      <div className="space-y-1 rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm">
        <p className="font-medium">This was rejected.</p>
        {item.rejectionReason ? (
          <p className="whitespace-pre-wrap break-words">{item.rejectionReason}</p>
        ) : request.raised ? null : (
          <p>Ask {request.requesterName} for the reason.</p>
        )}
      </div>
    );
  }
  if (item.status === "IMPLEMENTED") {
    return (
      <p className="rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm">
        {request.forMe
          ? "IT has finished this. Open the link in the email from IT to confirm you received it."
          : `IT has finished this. ${request.requestedForName} has to confirm it from the email they got.`}
      </p>
    );
  }
  if (item.status === "CANCELLED") {
    return <p className="text-sm text-muted-foreground">This was cancelled. Contact IT if you still need it.</p>;
  }
  return null;
}

const VERBS: Record<string, string> = {
  APPROVED: "Approved by",
  REJECTED: "Rejected by",
  CORRECTION_REQUESTED: "Sent back by",
  CORRECTED: "Corrected and sent again",
};

function StepRow({ step }: { step: Step }) {
  const icon = {
    APPROVED: { Icon: Check, tone: "bg-success/20 text-success" },
    REJECTED: { Icon: X, tone: "bg-destructive/15 text-danger" },
    CORRECTION_REQUESTED: { Icon: Undo2, tone: "bg-warning/20 text-warning" },
    ACTIVE: { Icon: Clock, tone: "bg-warning/20 text-warning" },
  }[step.status as string] ?? { Icon: Minus, tone: "bg-muted text-muted-foreground" };

  const waiting = step.isIt
    ? "IT is working on this."
    : step.waitingOn.length === 0
      ? "Waiting for approval."
      : `Waiting for ${joinNames(step.waitingOn, step.needsAll)}.`;

  return (
    <li className="flex items-start gap-3 rounded-xl border p-3">
      <span className={cn("mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full", icon.tone)}>
        <icon.Icon className="h-3.5 w-3.5" aria-hidden />
      </span>
      <div className="min-w-0 flex-1 text-sm">
        <p className="break-words font-medium">{step.name}</p>
        {step.history.map((event) => (
          <Event key={event.id} text={[VERBS[event.action] ?? event.action, event.name].filter(Boolean).join(" ")} at={event.at} />
        ))}
        {step.status === "ACTIVE" ? <Event text={waiting} at={null} /> : null}
        {step.status === "PENDING" ? <Event text="Not started yet." at={null} /> : null}
        {step.isIt && step.status === "APPROVED" ? (
          <Event text="Done" at={step.completedAt} />
        ) : null}
      </div>
    </li>
  );
}

/** What happened, with when on a line of its own. */
function Event({ text, at }: { text: string; at: Date | null }) {
  return (
    <div className="mt-1">
      <p className="break-words">{text}</p>
      {at ? <p className="text-xs text-muted-foreground">{formatDateTime(at)}</p> : null}
    </div>
  );
}

/** "A or B" when one of them is enough, "A and B" when each has to approve. */
function joinNames(names: string[], needsAll: boolean): string {
  if (names.length === 1) return names[0]!;
  return `${names.slice(0, -1).join(", ")} ${needsAll ? "and" : "or"} ${names[names.length - 1]}`;
}

function ItemAnswers({ item }: { item: Item }) {
  const facts = [
    ...(item.checkout
      ? [
          { label: "Asset", value: item.checkout.asset },
          { label: "From", value: formatDate(item.checkout.startDate) },
          { label: "Until", value: formatDate(item.checkout.endDate) },
        ]
      : []),
    ...item.answers,
    ...(item.description && item.description !== item.label ? [{ label: "Notes", value: item.description }] : []),
  ];
  if (facts.length === 0) return null;
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 border-t pt-4 text-sm sm:grid-cols-2">
      {facts.map((fact, index) => (
        <Fact key={index} label={fact.label} value={fact.value} />
      ))}
    </dl>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 whitespace-pre-wrap break-words font-medium">{value}</dd>
    </div>
  );
}
