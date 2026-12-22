import { db } from "@/shared/db";
import { issueToken } from "@/shared/tokens/secure-tokens";
import { BusinessRuleError, NotFoundError } from "@/shared/errors";
import { pageOf, STAFF_PAGE_SIZE } from "@/shared/paging";
import type { AuthenticatedUser } from "@/shared/auth/session";
import { requestPartyIds, resolveApprovers } from "@/modules/workflow/engine";
import type { Prisma, RequestStatus } from "@prisma/client";

/**
 * What staff see of their own requests (SDS Doc 09 Ch9): the ones they raised
 * and the ones raised for them. Everything here is limited to the signed-in
 * person by the query itself, and only what they may know is returned: no
 * addresses, no audit trail, no IT notes and no credentials.
 */

type Viewer = Pick<AuthenticatedUser, "userId" | "personId" | "email">;

const CLOSED: RequestStatus[] = ["COMPLETED", "REJECTED", "CANCELLED"];

/**
 * Sent from their account, or naming them as the requester. The email only
 * counts while the request is not linked to anybody's record.
 */
function raisedBy(viewer: Viewer): Prisma.RequestWhereInput[] {
  return [
    { submittedById: viewer.userId },
    { requesterPersonId: viewer.personId },
    { requesterPersonId: null, requesterEmail: { equals: viewer.email, mode: "insensitive" } },
  ];
}

function raisedFor(viewer: Viewer): Prisma.RequestWhereInput[] {
  return [
    { requestedForPersonId: viewer.personId },
    { requestedForPersonId: null, requestedForEmail: { equals: viewer.email, mode: "insensitive" } },
  ];
}

interface Parties {
  submittedById: string | null;
  requesterPersonId: string | null;
  requesterEmail: string;
  requestedForPersonId: string | null;
  requestedForEmail: string;
}

/** The same two rules as above, for a request already loaded. */
function viewerSide(viewer: Viewer, request: Parties) {
  const sameEmail = (email: string) => email.trim().toLowerCase() === viewer.email.trim().toLowerCase();
  return {
    raised:
      request.submittedById === viewer.userId ||
      (request.requesterPersonId ? request.requesterPersonId === viewer.personId : sameEmail(request.requesterEmail)),
    forMe: request.requestedForPersonId
      ? request.requestedForPersonId === viewer.personId
      : sameEmail(request.requestedForEmail),
  };
}

const ITEM_NAMES = {
  application: { select: { name: true } },
  applicationRole: { select: { name: true } },
  assetCategory: { select: { name: true } },
} as const;

function itemLabel(item: {
  application: { name: string } | null;
  assetCategory: { name: string } | null;
  targetNameSnapshot: string | null;
  description: string | null;
  formNameSnapshot: string | null;
}): string {
  // The name it was asked for under wins over a later rename.
  return (
    item.targetNameSnapshot ??
    item.application?.name ??
    item.assetCategory?.name ??
    item.description ??
    item.formNameSnapshot ??
    "Request"
  );
}

export async function listMyRequests(viewer: Viewer, closed: boolean, asked = 1) {
  const all = await db.request.findMany({
    where: {
      deletedAt: null,
      OR: [...raisedBy(viewer), ...raisedFor(viewer)],
      status: closed ? { in: CLOSED } : { notIn: CLOSED },
    },
    orderBy: [{ submittedAt: "desc" }, { id: "asc" }],
    select: {
      id: true,
      status: true,
      submittedById: true,
      requesterPersonId: true,
      requesterEmail: true,
      requestedForPersonId: true,
      requestedForEmail: true,
    },
  });
  // What is waiting for them comes first, then the newest.
  const needsThem = (row: (typeof all)[number]) => {
    const side = viewerSide(viewer, row);
    return (
      (side.raised && row.status === "CORRECTION_REQUESTED") || (side.forMe && row.status === "PENDING_ACKNOWLEDGEMENT")
    );
  };
  const ordered = [...all.filter(needsThem), ...all.filter((row) => !needsThem(row))].map((row) => row.id);
  const { skip, ...paging } = pageOf(ordered.length, asked, STAFF_PAGE_SIZE);
  const ids = ordered.slice(skip, skip + STAFF_PAGE_SIZE);
  const found = await db.request.findMany({
    where: { id: { in: ids } },
    include: {
      form: { select: { name: true } },
      items: {
        orderBy: { createdAt: "asc" },
        include: {
          ...ITEM_NAMES,
          workflowInstances: {
            orderBy: { startedAt: "desc" },
            take: 1,
            include: { stepInstances: { where: { status: "ACTIVE" }, select: { stepName: true, stepType: true } } },
          },
        },
      },
    },
  });
  found.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
  const rows = found.map((row) => {
    const waitingFor = row.items
      .filter((item) => item.status === "PENDING_APPROVAL")
      .flatMap((item) => item.workflowInstances[0]?.stepInstances ?? [])
      .filter((step) => step.stepType !== "IT_IMPLEMENTATION")
      .map((step) => step.stepName);
    return {
      id: row.id,
      number: row.requestNumber,
      formName: row.items[0]?.formNameSnapshot ?? row.form.name,
      status: row.status,
      submittedAt: row.submittedAt,
      items: [...new Set(row.items.map(itemLabel))],
      requesterName: row.requesterName,
      requestedForName: row.requestedForName,
      waitingFor: [...new Set(waitingFor)],
      ...viewerSide(viewer, row),
    };
  });
  return { rows, ...paging };
}

export type MyRequestRow = Awaited<ReturnType<typeof listMyRequests>>["rows"][number];

function answerText(value: unknown): string {
  if (Array.isArray(value)) return value.join(", ");
  // Yes/No questions are stored in lower case.
  if (value === true || value === "yes") return "Yes";
  if (value === false || value === "no") return "No";
  return String(value ?? "").trim();
}

function answers(data: unknown, labels: Record<string, string>): { label: string; value: string }[] {
  return Object.entries((data as Record<string, unknown> | null) ?? {})
    .map(([key, value]) => ({ label: labels[key] ?? key.replace(/_/g, " "), value: answerText(value) }))
    .filter((answer) => answer.value !== "");
}

/** One request, or null when it is not theirs. */
export async function getMyRequest(viewer: Viewer, id: string) {
  const request = await db.request.findFirst({
    where: { id, deletedAt: null, OR: [...raisedBy(viewer), ...raisedFor(viewer)] },
    include: {
      form: { select: { name: true } },
      company: { select: { name: true } },
      formVersion: { select: { fields: { select: { fieldKey: true, label: true } } } },
      items: {
        orderBy: { createdAt: "asc" },
        include: {
          ...ITEM_NAMES,
          corrections: { orderBy: { requestedAt: "asc" } },
          assetCheckouts: { include: { asset: { select: { assetTag: true, model: true } } } },
          workflowInstances: {
            orderBy: { startedAt: "desc" },
            take: 1,
            include: {
              stepInstances: {
                orderBy: { stepOrder: "asc" },
                include: {
                  assignments: { include: { person: { select: { firstName: true, lastName: true, isActive: true } } } },
                  actions: {
                    orderBy: { createdAt: "asc" },
                    include: { person: { select: { firstName: true, lastName: true } } },
                  },
                },
              },
            },
          },
        },
      },
    },
  });
  if (!request) return null;
  const side = viewerSide(viewer, request);

  const parties = await requestPartyIds(db, request);
  const items = [];
  for (const item of request.items) {
    const finished = CLOSED.includes(item.status as RequestStatus);
    const steps = [];
    let rejection: string | null = null;
    for (const step of item.workflowInstances[0]?.stepInstances ?? []) {
      // Steps a rejected or cancelled item never reached say nothing useful.
      if (finished && ["PENDING", "ACTIVE", "CANCELLED"].includes(step.status)) continue;
      const isIt = step.stepType === "IT_IMPLEMENTATION";
      let waitingOn: string[] = [];
      if (step.status === "ACTIVE" && !isIt) {
        // Whoever was asked and has not answered, which is also right after IT
        // moves the step to somebody else. With nobody asked yet, whoever
        // could approve it now.
        const asked = step.assignments
          .filter((row) => !row.actedAt && row.person.isActive && !parties.includes(row.personId))
          .map((row) => row.person);
        const people =
          asked.length > 0
            ? asked
            : (
                await resolveApprovers(db, {
                  companyId: request.companyId,
                  approvalRoleId: step.approvalRoleId,
                  requestedForDepartmentId: request.requestedForDepartmentId,
                  allowDelegation: true,
                  excludePersonIds: parties,
                })
              ).map((approver) => approver.person);
        waitingOn = people.map((person) => `${person.firstName} ${person.lastName}`.trim());
      }
      const rejected = step.actions.find((action) => action.action === "REJECTED");
      if (rejected?.comments) rejection = rejected.comments;
      steps.push({
        id: step.id,
        name: step.stepName,
        isIt,
        status: step.status,
        /** For an "any of them" step one is enough; for "all" each must approve. */
        needsAll: step.approvalRule === "ALL",
        waitingOn,
        completedAt: step.completedAt,
        history: [
          ...step.actions.map((action) => ({
            id: action.id,
            name: `${action.person.firstName} ${action.person.lastName}`.trim() as string | null,
            action: action.action as string,
            at: action.createdAt,
          })),
          // Approval starts again from the first step after a correction.
          ...(step.stepOrder === 1 ? item.corrections : [])
            .filter((correction) => correction.submittedAt)
            .map((correction) => ({ id: correction.id, name: null, action: "CORRECTED", at: correction.submittedAt! })),
        ].sort((a, b) => a.at.getTime() - b.at.getTime()),
      });
    }
    const checkout = item.assetCheckouts[0];
    const openCorrection = item.corrections.findLast((correction) => !correction.submittedAt);
    items.push({
      id: item.id,
      label: itemLabel(item),
      roleName: item.roleNameSnapshot ?? item.applicationRole?.name ?? null,
      status: item.status,
      description: item.description,
      answers: answers(item.itemData, (item.fieldLabelsSnapshot as Record<string, string> | null) ?? {}),
      checkout: checkout
        ? {
            asset: [checkout.asset.assetTag, checkout.asset.model].filter(Boolean).join(" · "),
            startDate: checkout.startDate,
            endDate: checkout.endDate,
          }
        : null,
      steps,
      // Approvers write these to whoever raised the request, who also gets
      // them by email. The person it is for is only told the outcome.
      rejectionReason: side.raised && item.status === "REJECTED" ? rejection : null,
      correctionNote:
        side.raised && item.status === "CORRECTION_REQUESTED" ? (openCorrection?.requestComments ?? null) : null,
      canCorrect: side.raised && item.status === "CORRECTION_REQUESTED" && !!openCorrection,
    });
  }

  return {
    id: request.id,
    number: request.requestNumber,
    formName: request.items[0]?.formNameSnapshot ?? request.form.name,
    companyName: request.company.name,
    status: request.status,
    submittedAt: request.submittedAt,
    completedAt: request.completedAt,
    requesterName: request.requesterName,
    requestedForName: request.requestedForName,
    answers: answers(
      request.fieldData,
      Object.fromEntries(request.formVersion.fields.map((field) => [field.fieldKey, field.label])),
    ),
    items,
    ...side,
  };
}

export type MyRequest = NonNullable<Awaited<ReturnType<typeof getMyRequest>>>;

/**
 * The correction page for an item an approver sent back, opened from the
 * requester's own login instead of the emailed link. It is the same page, so a
 * correction follows one set of rules however it was reached.
 */
export async function openMyCorrection(viewer: Viewer, requestItemId: string): Promise<string> {
  const item = await db.requestItem.findFirst({
    where: { id: requestItemId, request: { deletedAt: null, OR: raisedBy(viewer) } },
    select: { status: true },
  });
  if (!item) throw new NotFoundError("Request not found.");
  if (item.status !== "CORRECTION_REQUESTED") {
    throw new BusinessRuleError("This item is no longer waiting for a correction.");
  }
  const { token } = await issueToken({
    purpose: "CORRECTION_EDIT",
    email: viewer.email,
    personId: viewer.personId,
    targetType: "request_item",
    targetId: requestItemId,
    expiresInHours: 24,
  });
  return `/action/correction?token=${encodeURIComponent(token)}`;
}
