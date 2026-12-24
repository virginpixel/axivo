import { countOf } from "@/shared/utils";
import { isGlobal } from "@/shared/auth/scope";
import { servesCompany, sharedWithLabel, usableAt } from "@/shared/auth/sharing";
import { db, type DbClient } from "@/shared/db";
import { recordAudit, type AuditContext } from "@/shared/audit/audit";
import { signatureHash } from "@/shared/audit/signature";
import { BusinessRuleError, NotFoundError, RateLimitedError, ValidationError } from "@/shared/errors";
import { nextRequestNumber } from "@/shared/counters";
import { consumeToken, revokeTokensForTarget } from "@/shared/tokens/secure-tokens";
import { getSetting, SETTING_KEYS } from "@/shared/settings/settings";
import { matchPersonByEmail } from "@/modules/people/service";
import { getPublicForm } from "@/modules/forms/service";
import { validateSubmissionValues } from "@/modules/forms/submission-validation";
import { listActiveRequestFieldsFor } from "@/modules/request-fields/service";
import { validateCheckoutValues, createCheckoutForRequestItem } from "@/modules/assets/checkouts";
import * as engine from "@/modules/workflow/engine";
import * as applications from "@/modules/applications/service";
import * as licenses from "@/modules/licenses/service";
import * as assets from "@/modules/assets/service";
import * as credentials from "@/modules/credentials/service";
import { queueNotification } from "@/modules/notifications/service";
import { html } from "@/shared/email/template";
import type { AuthenticatedUser } from "@/shared/auth/session";
import type { Person, Prisma, Request } from "@prisma/client";
import type { PublicSubmissionInput, CorrectionSubmissionInput, ImplementationInput } from "./validators";

/**
 * Requests module business logic (SDS Doc 09).
 * Public single-page submission → one request with independent items, each
 * running its own workflow instance. Corrections affect only selected items;
 * implementation is completed by IT after final approval; timelines are
 * immutable and derived from audit events.
 */

const MODULE = "requests";

// ---------------------------------------------------------------------------
// Public submission (Doc 09 Ch3-5)
// ---------------------------------------------------------------------------

/**
 * The questions a form can ask today. The builder once offered a file question
 * that never sent its file; a form saved with one goes on without it.
 */
function answerable<T extends { fieldType: string }>(fields: T[]): T[] {
  return fields.filter((field) => field.fieldType !== "FILE_UPLOAD");
}

export async function submitPublicRequest(
  context: AuditContext,
  input: PublicSubmissionInput,
): Promise<{ requestId: string; requestNumber: string; confirmationMessage: string | null }> {
  // Rate limiting per signed-in person (Doc 05 Ch7). Not per address: everyone
  // on the resort network can share one.
  if (context.actorUserId) {
    const limit = await getSetting<number>(SETTING_KEYS.PUBLIC_FORM_RATE_PER_HOUR);
    const recent = await db.auditEvent.count({
      where: {
        actorUserId: context.actorUserId,
        module: MODULE,
        eventType: "request.submitted",
        occurredAt: { gte: new Date(Date.now() - 3_600_000) },
      },
    });
    if (recent >= limit) {
      await recordAudit(context, {
        module: "security",
        eventType: "public_form.rate_limited",
        action: "Public request submission rate limited",
        outcome: "DENIED",
      });
      throw new RateLimitedError(`You have sent ${limit} requests in the last hour. Please try again later.`);
    }
  }

  const form = await getPublicForm(input.slug);
  if (!form || !form.currentVersion || !form.currentVersion.publishedAt) {
    throw new NotFoundError("This request form is not available.");
  }

  // Server-side validation of dynamic fields (Doc 22).
  const { values, fieldErrors } = validateSubmissionValues(
    answerable(form.currentVersion.fields),
    input.fieldValues as Record<string, string | string[]>,
    {},
  );
  if (Object.keys(fieldErrors).length > 0) {
    throw new ValidationError(undefined, fieldErrors);
  }

  // Both participants name their own company (forms may be shared), so each
  // one's department and position are validated against their own company.
  const [requesterCompany, requestedForCompany] = await Promise.all([
    db.company.findFirst({ where: { id: input.requesterCompanyId, deletedAt: null, isActive: true } }),
    db.company.findFirst({ where: { id: input.requestedForCompanyId, deletedAt: null, isActive: true } }),
  ]);
  if (!requesterCompany) {
    throw new ValidationError(undefined, { requesterCompanyId: "Please select a valid company." });
  }
  if (!requestedForCompany) {
    throw new ValidationError(undefined, { requestedForCompanyId: "Please select a valid company." });
  }

  // Departments and positions are stored as immutable name snapshots; the
  // Requested For department drives Department Head routing (Doc 06 Ch3).
  // A third party belongs to no department here - that is precisely why the
  // Department Head step cannot resolve for them - so only the requester's
  // department is looked up and the form's third-party chain is used instead.
  const isThirdParty = input.isThirdParty && form.allowsThirdParty;
  if (input.isThirdParty && !form.allowsThirdParty) {
    throw new BusinessRuleError("This form does not accept third-party requests.");
  }
  if (isThirdParty && !form.thirdPartyWorkflowId) {
    throw new BusinessRuleError(
      "This form accepts third-party requests but has no third-party approval chain configured. Contact IT.",
    );
  }
  const [requesterDepartment, requestedForDepartment] = await Promise.all([
    db.department.findFirst({
      where: { id: input.requesterDepartmentId, companyId: requesterCompany.id, deletedAt: null },
    }),
    isThirdParty
      ? Promise.resolve(null)
      : db.department.findFirst({
          where: { id: input.requestedForDepartmentId, companyId: requestedForCompany.id, deletedAt: null },
        }),
  ]);
  if (!requesterDepartment || (!isThirdParty && !requestedForDepartment)) {
    throw new ValidationError(undefined, {
      requestedForDepartmentId: "Please select a valid department.",
    });
  }

  /*
   * Segregation of duties (Doc 00 §6): nobody may raise a request for
   * themselves, so an approval trail always involves at least two people. The
   * toggle that used to fill this in automatically has been removed, and this
   * check is what actually enforces it - a requester can still type their own
   * details into both halves of the form.
   *
   * Asset checkout is the one exemption, and deliberately so. It grants nothing
   * new: the employee already holds the asset, and is asking permission to take
   * it off site for a period of leave. The control that matters there is the
   * approval step, not who typed the request, and requiring a second person to
   * raise it would make the form unusable for its actual purpose.
   */
  const isSelfServiceKind = form.requestType.kind === "ASSET_CHECKOUT";
  const sameEmployee =
    requesterCompany.id === requestedForCompany.id &&
    input.requesterEmployeeId.trim().toLowerCase() ===
      input.requestedForEmployeeId.trim().toLowerCase();
  const sameEmail =
    input.requesterEmail.trim().toLowerCase() === input.requestedForEmail.trim().toLowerCase();
  if (!isSelfServiceKind && (sameEmployee || sameEmail)) {
    throw new ValidationError(
      "A request must be raised by somebody other than the person it is for.",
      {
        requestedForEmployeeId: sameEmployee
          ? "This is your own employee ID. Ask a colleague or your manager to raise this request."
          : "",
        requestedForEmail: sameEmail
          ? "This is your own email address. Ask a colleague or your manager to raise this request."
          : "",
      },
    );
  }

  // A form shared with chosen companies takes requests for their people only.
  if (!servesCompany(form, requestedForCompany.id) && !form.companyId) {
    throw new ValidationError(undefined, {
      [form.requestType.kind === "ASSET_CHECKOUT" ? "requesterCompanyId" : "requestedForCompanyId"]:
        `This form is for ${sharedWithLabel(form.companies.map((row) => row.company.name))} only.`,
    });
  }

  // A shared form has no catalogue of its own: what may be requested is
  // decided by the company of the person it is for, so one form serves every
  // company without listing another company's applications.
  const catalogueCompanyId = form.companyId ?? requestedForCompany.id;

  // Validate items against the form's company catalogue, then validate each
  // item's answers against the request fields defined on the application or
  // asset category it targets (Doc 08/11). Errors are keyed per item so the
  // form can show them against the right row.
  const itemPayloads: {
    itemData: Record<string, unknown> | null;
    workflowId: string;
    targetName: string | null;
    roleName: string | null;
    fieldLabels: Record<string, string> | null;
  }[] = [];
  const itemFieldErrors: Record<string, string> = {};

  for (const [index, item] of input.items.entries()) {
    let workflowId = form.workflowId;
    // Captured now so the request still reads correctly if the application,
    // category or its fields are later renamed or removed.
    let targetName: string | null = null;
    let roleName: string | null = null;
    let targetFields: Awaited<ReturnType<typeof listActiveRequestFieldsFor>> = [];

    if (item.itemType === "APPLICATION") {
      const application = await db.application.findFirst({
        where: {
          id: item.applicationId,
          isActive: true,
          requestable: true,
          deletedAt: null,
          ...usableAt([catalogueCompanyId]),
        },
      });
      if (!application) throw new BusinessRuleError("A selected application is not available.");
      targetName = application.name;
      if (item.applicationRoleId) {
        const role = await db.applicationRole.findFirst({
          where: { id: item.applicationRoleId, applicationId: item.applicationId, isActive: true, deletedAt: null },
        });
        if (!role) throw new BusinessRuleError("A selected application role is not available.");
        roleName = role.name;
      } else {
        // Only applications with no roles defined may be requested without one.
        const roleCount = await db.applicationRole.count({
          where: { applicationId: application.id, isActive: true, deletedAt: null },
        });
        if (roleCount > 0) {
          throw new BusinessRuleError(`Select an access role for "${application.name}".`);
        }
      }
      // The application's own approval chain wins over the form's, so a mixed
      // request routes each item to the people who actually own it.
      if (application.workflowId) workflowId = application.workflowId;
      targetFields = await listActiveRequestFieldsFor([application.id], []);
    }

    if (item.itemType === "ASSET") {
      const category = await db.assetCategory.findFirst({
        where: { id: item.assetCategoryId, isActive: true, deletedAt: null },
      });
      if (!category) throw new BusinessRuleError("A selected asset category is not available.");
      targetName = category.name;
      if (category.workflowId) workflowId = category.workflowId;
      targetFields = await listActiveRequestFieldsFor([], [category.id]);
    }

    if (item.itemType === "ROLE_CHANGE") {
      // A role change targets an application the person already holds. It is
      // captured just like an application request so the approver sees which
      // role and which request-field values are being asked for, and the new
      // values are validated and stored for implementation to apply.
      const application = await db.application.findFirst({
        where: {
          id: item.applicationId,
          isActive: true,
          requestable: true,
          deletedAt: null,
          ...usableAt([catalogueCompanyId]),
        },
      });
      if (!application) throw new BusinessRuleError("A selected application is not available.");
      targetName = application.name;
      if (item.applicationRoleId) {
        const role = await db.applicationRole.findFirst({
          where: { id: item.applicationRoleId, applicationId: item.applicationId, isActive: true, deletedAt: null },
        });
        if (!role) throw new BusinessRuleError("A selected application role is not available.");
        roleName = role.name;
      }
      if (application.workflowId) workflowId = application.workflowId;
      targetFields = await listActiveRequestFieldsFor([application.id], []);
    }

    let itemData: Record<string, unknown> | null = null;
    if (targetFields.length > 0) {
      const result = validateSubmissionValues(
        targetFields,
        (item.fieldValues ?? {}) as Record<string, string | string[]>,
        {},
      );
      for (const [key, message] of Object.entries(result.fieldErrors)) {
        itemFieldErrors[`item_${index}_${key}`] = message;
      }
      itemData = result.values;
    }
    const fieldLabels = targetFields.length
      ? Object.fromEntries(targetFields.map((field) => [field.fieldKey, field.label]))
      : null;
    // A third-party request overrides even the application's or category's own
    // chain: those route to a Department Head, which cannot resolve for someone
    // who has no department here.
    if (isThirdParty && form.thirdPartyWorkflowId) workflowId = form.thirdPartyWorkflowId;
    itemPayloads.push({ itemData, workflowId, targetName, roleName, fieldLabels });
  }
  if (Object.keys(itemFieldErrors).length > 0) {
    throw new ValidationError(undefined, itemFieldErrors);
  }



  // Match participants to People (Doc 00 §6): company + employee ID first,
  // then email as a fallback. This is what implementation later assigns to.
  const [requesterMatch, requestedForMatchExisting, senderId] = await Promise.all([
    matchParticipant(requesterCompany.id, input.requesterEmployeeId, input.requesterEmail),
    matchParticipant(requestedForCompany.id, input.requestedForEmployeeId, input.requestedForEmail),
    engine.senderPersonId(db, context.actorUserId),
  ]);

  /*
   * Segregation of duties, the other half: nobody approves a request they made
   * or that is for them. Typing a colleague's name as the requester does not
   * get round it, because whoever is signed in counts too. If any of them is an
   * approver on any item's workflow, the request is refused here, so it never
   * waits on its own party. The engine also drops them from approvers later,
   * in case roles change.
   */
  await assertNoPartyApproves({
    workflowIds: itemPayloads.map((payload) => payload.workflowId),
    companyId: catalogueCompanyId,
    requestedForDepartmentId: requestedForDepartment?.id ?? null,
    senderId,
    requesterId: requesterMatch?.id ?? null,
    requesterName: input.requesterName,
    requestedForId: requestedForMatchExisting?.id ?? null,
    requestedForName: input.requestedForName,
  });

  /*
   * A third party is created here rather than left as a name on the request, so
   * they can hold the access being asked for and sign their own handovers like
   * anybody else. They sit in the property they work for - company scoping runs
   * on that - and their real employer, which is no company of ours, is text.
   */
  let requestedForMatch = requestedForMatchExisting;
  if (isThirdParty && !requestedForMatch) {
    requestedForMatch = await createThirdPartyPerson(db, context, {
      companyId: requestedForCompany.id,
      name: input.requestedForName,
      email: input.requestedForEmail,
      employeeId: input.requestedForEmployeeId,
      externalCompany: input.requestedForExternalCompany ?? null,
    });
  }

  // Asset checkout carries built-in answers rather than admin-defined request
  // fields: which of the employee's own assets is going off site, why, and for
  // how long. Validated here against what they actually hold.
  let checkoutDraft: Awaited<ReturnType<typeof validateCheckoutValues>>["draft"];
  if (form.requestType.kind === "ASSET_CHECKOUT") {
    const answers = (input.items[0]?.fieldValues ?? {}) as Record<string, unknown>;
    const outcome = await validateCheckoutValues(answers, requestedForMatch?.id ?? null);
    if (Object.keys(outcome.fieldErrors).length > 0) {
      throw new ValidationError(
        undefined,
        Object.fromEntries(
          Object.entries(outcome.fieldErrors).map(([key, message]) => [`item_0_${key}`, message]),
        ),
      );
    }
    checkoutDraft = outcome.draft;
  }

  // Hash the exact submitted content so the submission signature relates to
  // unchanged data (tamper-evidence for the requester's electronic submission).
  const submissionHash = signatureHash({
    formId: form.id,
    requester: { name: input.requesterName, email: input.requesterEmail, employeeId: input.requesterEmployeeId ?? null },
    requestedFor: { name: input.requestedForName, email: input.requestedForEmail, employeeId: input.requestedForEmployeeId ?? null },
    items: input.items,
    fieldData: values,
  });

  const { requestId, requestNumber, instanceIds } = await db.$transaction(async (tx) => {
    const number = await nextRequestNumber(tx);
    const request = await tx.request.create({
      data: {
        requestNumber: number,
        companyId: catalogueCompanyId,
        formId: form.id,
        formVersionId: form.currentVersion!.id,
        status: "PENDING_APPROVAL",
        requesterPersonId: requesterMatch?.id ?? null,
        requesterName: input.requesterName,
        requesterEmail: input.requesterEmail,
        requesterEmployeeId: input.requesterEmployeeId,
        requesterDepartment: requesterDepartment.name,
        requesterPosition: input.requesterPositionTitle,
        requesterCompanyId: requesterCompany.id,
        requestedForPersonId: requestedForMatch?.id ?? null,
        requestedForName: input.requestedForName,
        requestedForEmail: input.requestedForEmail,
        requestedForEmployeeId: input.requestedForEmployeeId,
        requestedForDepartment: requestedForDepartment?.name ?? null,
        requestedForPosition: input.requestedForPositionTitle,
        requestedForDepartmentId: requestedForDepartment?.id ?? null,
        requestedForCompanyId: requestedForCompany.id,
        isThirdParty,
        requestedForExternalCompany: isThirdParty ? input.requestedForExternalCompany ?? null : null,
        fieldData: values as Prisma.InputJsonValue,
        sourceIp: context.ipAddress,
        sourceUserAgent: context.userAgent,
        submissionHash,
        submittedById: context.actorUserId ?? null,
      },
    });

    const createdInstanceIds: string[] = [];
    for (const [index, item] of input.items.entries()) {
      const payload = itemPayloads[index]!;
      const requestItem = await tx.requestItem.create({
        data: {
          requestId: request.id,
          itemType: item.itemType,
          applicationId: item.applicationId ?? null,
          applicationRoleId: item.applicationRoleId ?? null,
          assetCategoryId: item.assetCategoryId ?? null,
          description: item.description ?? null,
          itemData: (payload.itemData ?? undefined) as Prisma.InputJsonValue | undefined,
          formNameSnapshot: form.name,
          targetNameSnapshot: payload.targetName,
          roleNameSnapshot: payload.roleName,
          fieldLabelsSnapshot: (payload.fieldLabels ?? undefined) as Prisma.InputJsonValue | undefined,
          status: "PENDING_APPROVAL",
        },
      });
      // Every item runs its own workflow instance (Doc 00 §4), taken from the
      // application or category when it names one and the form's otherwise.
      if (checkoutDraft && index === 0 && requestedForMatch) {
        await createCheckoutForRequestItem(tx, {
          companyId: catalogueCompanyId,
          personId: requestedForMatch.id,
          requestItemId: requestItem.id,
          draft: checkoutDraft,
          createdById: context.actorUserId ?? null,
        });
      }
      const instanceId = await engine.createInstanceForItem(tx, requestItem.id, payload.workflowId);
      createdInstanceIds.push(instanceId);
    }

    await recordAudit(
      { ...context, companyId: catalogueCompanyId },
      {
        module: MODULE,
        eventType: "request.submitted",
        action: `Request ${number} submitted via form "${form.name}" (${countOf(input.items.length, "item")})`,
        targetType: "request",
        targetId: request.id,
        targetLabel: number,
      },
      tx,
    );
    return { requestId: request.id, requestNumber: number, instanceIds: createdInstanceIds };
  });

  // Activate first steps after commit (sends approval emails).
  for (const instanceId of instanceIds) {
    try {
      await engine.activateStep(context, instanceId, 1);
    } catch (error) {
      console.error(`[axivo] Failed to activate workflow instance ${instanceId}:`, error);
    }
  }

  // Submission confirmation to the requester.
  await queueNotification({
    companyId: catalogueCompanyId,
    eventType: "REQUEST_SUBMITTED",
    templateKey: "request_submitted",
    variables: {
      requesterName: input.requesterName,
      requestNumber,
      requestedForName: input.requestedForName,
    },
    subject: `Request ${requestNumber} received`,
    body: html`Dear ${input.requesterName},<br/><br/>Your request <strong>${requestNumber}</strong> has been received and routed for approval. You will be notified of progress by email.`,
    recipients: [{ email: input.requesterEmail, name: input.requesterName }],
    entityType: "request",
    entityId: requestId,
    dedupeKey: `request-submitted:${requestId}`,
  });

  return { requestId, requestNumber, confirmationMessage: form.confirmationMessage };
}

/** A person as named on a form (Doc 00 §6): employee ID first, then email. */
async function matchParticipant(
  companyId: string,
  employeeId: string | null | undefined,
  email: string,
): Promise<Person | null> {
  const byId = employeeId?.trim()
    ? await db.person.findFirst({
        where: { companyId, employeeId: { equals: employeeId.trim(), mode: "insensitive" }, deletedAt: null },
      })
    : null;
  return byId ?? (await matchPersonByEmail(companyId, email));
}

async function createThirdPartyPerson(
  client: DbClient,
  context: AuditContext,
  details: { companyId: string; name: string; email: string; employeeId: string; externalCompany: string | null },
): Promise<Person> {
  const [firstName, ...restName] = details.name.trim().split(/\s+/);
  const person = await client.person.create({
    data: {
      companyId: details.companyId,
      employeeId: details.employeeId.trim(),
      firstName: firstName ?? details.name.trim(),
      lastName: restName.join(" ") || "-",
      email: details.email.trim(),
      isThirdParty: true,
      externalCompanyName: details.externalCompany,
      departmentId: null,
    },
  });
  await recordAudit(
    { ...context, companyId: details.companyId },
    {
      module: "people",
      eventType: "person.created",
      action: `Created third-party contact "${details.name}" (${details.externalCompany ?? "external"}) from a request submission`,
      targetType: "person",
      targetId: person.id,
      targetLabel: details.name,
    },
    client,
  );
  return person;
}

/** Refuse a request that would wait on somebody who made it or whom it is for. */
async function assertNoPartyApproves(params: {
  workflowIds: string[];
  companyId: string;
  requestedForDepartmentId: string | null;
  /** The person whose account sent it, when it was sent signed in. */
  senderId: string | null;
  requesterId: string | null;
  requesterName: string;
  requestedForId: string | null;
  requestedForName: string;
}): Promise<void> {
  const personIds = [params.senderId, params.requesterId, params.requestedForId].filter((id): id is string => !!id);
  // Without a signed-in sender, "you" is whoever the form says is asking.
  const you = params.senderId ?? params.requesterId;
  for (const workflowId of new Set(params.workflowIds)) {
    const conflict = await engine.findPartyApprover(db, {
      workflowId,
      companyId: params.companyId,
      requestedForDepartmentId: params.requestedForDepartmentId,
      personIds,
    });
    if (!conflict) continue;
    if (conflict.personId === you) {
      throw new BusinessRuleError(
        `You approve this request at the "${conflict.stepName}" step, so you can't raise it. Ask someone else to raise it, or ask IT to change the approver.`,
      );
    }
    throw new BusinessRuleError(
      conflict.personId === params.requestedForId
        ? `${params.requestedForName} approves this request at the "${conflict.stepName}" step, so it can't be raised for them. Ask IT to change the approver.`
        : `${params.requesterName} approves this request at the "${conflict.stepName}" step, so it can't be raised in their name. Ask IT to change the approver.`,
    );
  }
}

// ---------------------------------------------------------------------------
// Corrections (Doc 09 Ch4/6)
// ---------------------------------------------------------------------------

const sameText = (a: string | null | undefined, b: string | null | undefined) =>
  (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();

/** A department of that company by name, or a field error. */
async function pickDepartment(companyId: string, name: string | null | undefined, field: string) {
  const found = name?.trim()
    ? await db.department.findFirst({
        where: { companyId, name: { equals: name.trim(), mode: "insensitive" }, isActive: true, deletedAt: null },
      })
    : null;
  if (!found) throw new ValidationError(undefined, { [field]: "Please select a valid department." });
  return found;
}

/**
 * Whether corrected details still mean the same person. Fixing the ID or the
 * email leaves the link alone; it moves when they belong to somebody else.
 */
async function relink(
  companyId: string,
  before: { personId: string | null; employeeId: string | null; email: string },
  after: { employeeId: string | null | undefined; email: string },
) {
  const sameId = sameText(before.employeeId, after.employeeId);
  const sameEmail = sameText(before.email, after.email);
  if (sameId && sameEmail) return { personId: before.personId, edited: false, someoneElse: false };
  const match = await matchParticipant(companyId, after.employeeId, after.email);
  const someoneElse =
    match && before.personId ? match.id !== before.personId : !(sameEmail || (sameId && !!before.employeeId));
  return { personId: match?.id ?? (someoneElse ? null : before.personId), edited: true, someoneElse };
}

/**
 * Who a corrected request is really from and for. The details are typed, so
 * changing them has to move the linked People records, and the department that
 * picks the approver, as well. Otherwise approvals, access and handover would
 * still go to the first person. Held to the same rules as a new request.
 */
async function resolveCorrectedParties(
  request: Request,
  requestItemId: string,
  participant: NonNullable<CorrectionSubmissionInput["participant"]>,
) {
  const requesterCompanyId = request.requesterCompanyId ?? request.companyId;
  const requestedForCompanyId = request.requestedForCompanyId ?? request.companyId;
  const [requester, requestedFor] = await Promise.all([
    relink(
      requesterCompanyId,
      { personId: request.requesterPersonId, employeeId: request.requesterEmployeeId, email: request.requesterEmail },
      { employeeId: participant.requesterEmployeeId, email: participant.requesterEmail },
    ),
    relink(
      requestedForCompanyId,
      {
        personId: request.requestedForPersonId,
        employeeId: request.requestedForEmployeeId,
        email: request.requestedForEmail,
      },
      { employeeId: participant.requestedForEmployeeId, email: participant.requestedForEmail },
    ),
  ]);

  const requesterDepartment = sameText(request.requesterDepartment, participant.requesterDepartment)
    ? null
    : await pickDepartment(requesterCompanyId, participant.requesterDepartment, "requesterDepartment");
  // A third party belongs to no department here.
  const requestedForDepartment =
    request.isThirdParty || sameText(request.requestedForDepartment, participant.requestedForDepartment)
      ? null
      : await pickDepartment(requestedForCompanyId, participant.requestedForDepartment, "requestedForDepartment");
  const departmentId = requestedForDepartment?.id ?? request.requestedForDepartmentId;
  const departmentChanged = departmentId !== request.requestedForDepartmentId;

  const items = await db.requestItem.findMany({
    where: { requestId: request.id },
    include: {
      assetCheckouts: { select: { id: true } },
      workflowInstances: {
        orderBy: { startedAt: "desc" },
        take: 1,
        select: { workflowVersion: { select: { workflowId: true } } },
      },
    },
  });

  // Taking your own equipment on leave is the one thing people ask for
  // themselves, and it is about what that person holds.
  const isCheckout = items.some((item) => item.assetCheckouts.length > 0);
  if (isCheckout && requestedFor.someoneElse) {
    throw new BusinessRuleError(
      `This request is for equipment ${request.requestedForName} holds, so it can't be moved to someone else. Raise a new request for them.`,
    );
  }
  if (!isCheckout && (requester.edited || requestedFor.edited)) {
    const sameEmail = sameText(participant.requesterEmail, participant.requestedForEmail);
    const sameEmployee =
      requesterCompanyId === requestedForCompanyId &&
      !!participant.requesterEmployeeId?.trim() &&
      sameText(participant.requesterEmployeeId, participant.requestedForEmployeeId);
    if (sameEmail || sameEmployee || (!!requester.personId && requester.personId === requestedFor.personId)) {
      throw new ValidationError("A request must be raised by somebody other than the person it is for.", {
        [sameEmail ? "requestedForEmail" : "requestedForEmployeeId"]: "This is the same person as the requester.",
      });
    }
  }

  // Everything on a request is for one person in one department. Moving it
  // while another item is going ahead would hand over something the approvers
  // agreed to for somebody else.
  if (requestedFor.someoneElse || departmentChanged) {
    const underWay = items.some(
      (item) => item.id !== requestItemId && !["CORRECTION_REQUESTED", "REJECTED", "CANCELLED"].includes(item.status),
    );
    if (underWay) {
      const what = requestedFor.someoneElse ? "it can't be moved to someone else" : "the department can't be changed";
      throw new BusinessRuleError(
        `Other items on this request are already going ahead for ${request.requestedForName}, so ${what}. Ask IT to cancel it, then raise a new request.`,
      );
    }
  }

  if (requester.edited || requestedFor.edited || departmentChanged) {
    await assertNoPartyApproves({
      workflowIds: items
        .filter((item) => !["COMPLETED", "REJECTED", "CANCELLED"].includes(item.status))
        .flatMap((item) => item.workflowInstances.map((instance) => instance.workflowVersion.workflowId)),
      companyId: request.companyId,
      requestedForDepartmentId: departmentId,
      senderId: await engine.senderPersonId(db, request.submittedById),
      requesterId: requester.personId,
      requesterName: participant.requesterName,
      requestedForId: requestedFor.personId,
      requestedForName: participant.requestedForName,
    });
  }

  // A third party gets a record of their own, as when first named.
  const newThirdParty = request.isThirdParty && requestedFor.someoneElse && !requestedFor.personId;
  if (newThirdParty && !participant.requestedForEmployeeId?.trim()) {
    throw new ValidationError(undefined, { requestedForEmployeeId: "Enter their ID." });
  }
  return {
    /** Whoever was asked before may not be the right approver any more. */
    reroute: requester.someoneElse || requestedFor.someoneElse || departmentChanged,
    movedToSomeoneElse: requestedFor.someoneElse,
    newThirdParty,
    data: {
      requesterPersonId: requester.personId,
      requesterDepartment: requesterDepartment?.name ?? request.requesterDepartment,
      requestedForPersonId: requestedFor.personId,
      requestedForDepartment: requestedForDepartment?.name ?? request.requestedForDepartment,
      requestedForDepartmentId: departmentId,
    },
  };
}

export async function submitCorrection(
  context: AuditContext,
  requestItemId: string,
  input: CorrectionSubmissionInput,
  /** The link it came through, spent together with the correction. */
  tokenId?: string,
): Promise<void> {
  const item = await db.requestItem.findFirst({
    where: { id: requestItemId, request: { deletedAt: null } },
    include: { request: { include: { formVersion: { include: { fields: true } } } } },
  });
  if (!item) throw new NotFoundError("Request item not found.");
  if (item.status !== "CORRECTION_REQUESTED") {
    throw new BusinessRuleError("This item is not awaiting correction.");
  }
  const correction = await db.requestCorrection.findFirst({
    where: { requestItemId, submittedAt: null },
    orderBy: { requestedAt: "desc" },
  });
  if (!correction) throw new BusinessRuleError("No open correction round for this item.");

  // Validate corrected shared field values if provided.
  let cleanedValues: Record<string, unknown> | undefined;
  if (input.fieldValues && Object.keys(input.fieldValues).length > 0) {
    const { values, fieldErrors } = validateSubmissionValues(
      answerable(item.request.formVersion.fields),
      input.fieldValues as Record<string, string | string[]>,
      {},
    );
    if (Object.keys(fieldErrors).length > 0) {
      throw new ValidationError(undefined, fieldErrors);
    }
    cleanedValues = values;
  }

  // Validate the item's own request fields against the live definitions of
  // whatever it targets, so a correction is held to the same rules as the
  // original submission. Errors are prefixed to keep them distinct from the
  // form-level fields, which may legitimately share a key.
  let cleanedItemValues: Record<string, unknown> | undefined;
  if (input.itemFieldValues && Object.keys(input.itemFieldValues).length > 0) {
    const targetFields = await listActiveRequestFieldsFor(
      item.applicationId ? [item.applicationId] : [],
      item.assetCategoryId ? [item.assetCategoryId] : [],
    );
    if (targetFields.length > 0) {
      const { values, fieldErrors } = validateSubmissionValues(
        targetFields,
        input.itemFieldValues as Record<string, string | string[]>,
        {},
      );
      if (Object.keys(fieldErrors).length > 0) {
        throw new ValidationError(
          undefined,
          Object.fromEntries(
            Object.entries(fieldErrors).map(([key, message]) => [`item_${key}`, message]),
          ),
        );
      }
      cleanedItemValues = values;
    }
  }

  const { request } = item;
  const { participant } = input;
  const parties = participant ? await resolveCorrectedParties(request, requestItemId, participant) : null;

  await db.$transaction(async (tx) => {
    // Spent first, so sending the same link twice at once corrects it once.
    if (tokenId) await consumeToken(tokenId, tx);
    // Any other link to this item has nothing left to correct.
    await revokeTokensForTarget("request_item", requestItemId, tx);
    if (parties?.newThirdParty && participant) {
      const person = await createThirdPartyPerson(tx, context, {
        companyId: request.requestedForCompanyId ?? request.companyId,
        name: participant.requestedForName,
        email: participant.requestedForEmail,
        employeeId: participant.requestedForEmployeeId ?? "",
        externalCompany: request.requestedForExternalCompany,
      });
      parties.data.requestedForPersonId = person.id;
    }
    if (parties?.reroute) {
      // The approvers are looked up again for every item that was sent back.
      await tx.approvalAssignment.deleteMany({
        where: {
          stepInstance: {
            workflowInstance: { requestItem: { requestId: item.requestId, status: "CORRECTION_REQUESTED" } },
          },
        },
      });
    }
    await tx.requestCorrection.update({
      where: { id: correction.id },
      data: {
        submittedAt: new Date(),
        correctedData: {
          fieldValues: cleanedValues ?? null,
          itemFieldValues: cleanedItemValues ?? null,
          itemDescription: input.itemDescription ?? null,
          comments: input.comments ?? null,
        } as Prisma.InputJsonValue,
      },
    });
    if (input.itemDescription || cleanedItemValues) {
      await tx.requestItem.update({
        where: { id: requestItemId },
        data: {
          ...(input.itemDescription ? { description: input.itemDescription } : {}),
          ...(cleanedItemValues ? { itemData: cleanedItemValues as Prisma.InputJsonValue } : {}),
        },
      });
    }
    if (cleanedValues || input.participant) {
      // Corrections update the request's field data and participant details;
      // the original snapshot is preserved in the correction record (Doc 09 Ch4).
      await tx.request.update({
        where: { id: item.requestId },
        data: {
          ...(cleanedValues ? { fieldData: cleanedValues as Prisma.InputJsonValue } : {}),
          ...(input.participant
            ? {
                requesterName: input.participant.requesterName,
                requesterEmail: input.participant.requesterEmail,
                requesterEmployeeId: input.participant.requesterEmployeeId ?? null,
                requesterPosition: input.participant.requesterPosition ?? null,
                requestedForName: input.participant.requestedForName,
                requestedForEmail: input.participant.requestedForEmail,
                requestedForEmployeeId: input.participant.requestedForEmployeeId ?? null,
                requestedForPosition: input.participant.requestedForPosition ?? null,
                ...parties?.data,
              }
            : {}),
        },
      });
    }
    await recordAudit(
      { ...context, companyId: item.request.companyId },
      {
        module: MODULE,
        eventType: "request.correction_submitted",
        action:
          parties?.movedToSomeoneElse && participant
            ? `Correction submitted for item on ${request.requestNumber}, now for ${participant.requestedForName} instead of ${request.requestedForName}`
            : `Correction submitted for item on ${request.requestNumber}`,
        targetType: "request_item",
        targetId: requestItemId,
        targetLabel: item.request.requestNumber,
      },
      tx,
    );
  });

  // A correction may edit the whole form (names, department, item), so restart
  // approvals from step 1 rather than resuming at the objecting step.
  await engine.restartAfterCorrection(context, requestItemId);
  await engine.rollupRequestStatus(context, item.requestId);
}

// ---------------------------------------------------------------------------
// Implementation stage (Doc 09 Ch8)
// ---------------------------------------------------------------------------

async function assertUserMayImplement(user: AuthenticatedUser, requestItemId: string): Promise<void> {
  if (isGlobal(user)) return;
  const item = await db.requestItem.findFirst({
    where: { id: requestItemId },
    include: { request: true },
  });
  if (!item) throw new NotFoundError("Request item not found.");
  const instance = await db.workflowInstance.findFirst({
    where: { requestItemId, status: "APPROVED" },
    orderBy: { startedAt: "desc" },
    include: { stepInstances: { where: { stepType: "IT_IMPLEMENTATION", status: "ACTIVE" } } },
  });
  const step = instance?.stepInstances[0];
  if (!step) throw new BusinessRuleError("This item is not awaiting implementation.");
  const implementers = await engine.resolveApprovers(db, {
    companyId: item.request.companyId,
    approvalRoleId: step.approvalRoleId,
    requestedForDepartmentId: item.request.requestedForDepartmentId,
    allowDelegation: true,
  });
  // Only assigned IT Implementation users may complete implementation (Doc 09 Ch8).
  if (!implementers.some((implementer) => implementer.person.id === user.personId)) {
    throw new BusinessRuleError("Only assigned IT Implementation users may complete this implementation.");
  }
}

/**
 * Pick the license a seat is taken from when implementing an application item
 * (Doc 10 Ch7). The application's own linked licenses are the only candidates,
 * so unrelated licenses can never be consumed by mistake. Only an application
 * with several linked licenses the employee's company can use needs a choice.
 */
async function resolveLicenseForApplication(
  tx: DbClient,
  applicationId: string | null,
  personId: string,
  chosenLicenseId: string | undefined,
): Promise<string> {
  const person = await tx.person.findFirst({ where: { id: personId }, select: { companyId: true } });
  if (!person) throw new NotFoundError("Employee not found.");
  const candidates = await tx.license.findMany({
    where: {
      applicationId,
      ...usableAt([person.companyId]),
      status: "ACTIVE",
      isActive: true,
      deletedAt: null,
    },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });

  if (candidates.length === 0) {
    throw new BusinessRuleError(
      "This application requires a license but has none linked that the employee's company can use. Link a license to the application first.",
    );
  }
  if (chosenLicenseId) {
    if (!candidates.some((candidate: { id: string }) => candidate.id === chosenLicenseId)) {
      throw new ValidationError(undefined, {
        licenseId: "Choose one of the licenses linked to this application.",
      });
    }
    return chosenLicenseId;
  }
  if (candidates.length > 1) {
    throw new ValidationError(undefined, {
      licenseId: `This application has ${candidates.length} linked licenses. Select which one to assign.`,
    });
  }
  const only = candidates[0];
  if (!only) throw new BusinessRuleError("No license is linked to this application.");
  return only.id;
}

/**
 * Complete IT implementation for an approved request item: create the
 * application/license/asset assignments, prepare credential delivery, close
 * the workflow instance and progress the item (Doc 09 Ch8, Doc 10 Ch7,
 * Doc 11 Ch12).
 */
export async function completeImplementation(
  context: AuditContext,
  user: AuthenticatedUser,
  input: ImplementationInput,
): Promise<void> {
  const item = await db.requestItem.findFirst({
    where: { id: input.requestItemId },
    include: {
      request: true,
      application: { include: { credentialFields: true } },
      assetCategory: true,
    },
  });
  if (!item) throw new NotFoundError("Request item not found.");
  if (item.status !== "IMPLEMENTATION_PENDING") {
    throw new BusinessRuleError("This item is not awaiting implementation.");
  }
  await assertUserMayImplement(user, input.requestItemId);

  const requestedForPersonId = item.request.requestedForPersonId;
  let deliveryId: string | null = null;
  const handoverAssignmentIds: string[] = [];
  let requiresCredentialAck = false;
  let requiresHandoverAck = false;

  await db.$transaction(async (tx) => {
    if (item.itemType === "APPLICATION") {
      if (!item.applicationId) throw new BusinessRuleError("This item has no application.");
      if (!requestedForPersonId) {
        throw new BusinessRuleError(
          "The Requested For employee has no People record yet. Create the employee record first, then complete implementation.",
        );
      }
      if (!input.username) {
        throw new ValidationError(undefined, { username: "Username is required for application implementation." });
      }
      const assignment = await applications.createAssignment(
        context,
        {
          personId: requestedForPersonId,
          applicationId: item.applicationId,
          applicationRoleId: item.applicationRoleId ?? undefined,
          username: input.username,
          notes: input.notes,
        },
        {
          requestItemId: item.id,
          status: "ACTIVE",
          implementedById: user.userId,
          // Carry the answers through from the request, so the person's page
          // shows which outlets (and so on) they were actually granted.
          fieldData: (item.itemData as Record<string, unknown> | null) ?? null,
        },
        tx,
      );
      // License consumption (Doc 10 Ch7): assigned during implementation only.
      // The application already names its licenses, so a seat is taken from the
      // linked license automatically rather than making the implementer pick
      // one out of every license in the company.
      if (item.application?.requiresLicense) {
        const licenseId = await resolveLicenseForApplication(
          tx,
          item.applicationId,
          requestedForPersonId,
          input.licenseId,
        );
        await licenses.assignLicense(
          context,
          { licenseId, personId: requestedForPersonId, notes: null },
          { requestItemId: item.id },
          tx,
        );
      }
      // Credential delivery preparation (Doc 08 Ch6).
      if (input.temporaryPassword) {
        deliveryId = await credentials.prepareDelivery(context, tx, {
          personId: requestedForPersonId,
          applicationId: item.applicationId,
          applicationAssignmentId: assignment.id,
          requestItemId: item.id,
          username: input.username,
          temporarySecret: input.temporaryPassword,
          customFields: input.credentialFields,
        });
        requiresCredentialAck = true;
      }
    } else if (item.itemType === "ROLE_CHANGE") {
      // An approved role change edits the access the person already holds
      // rather than granting new access. The approved request item is itself
      // the authorisation, so no separate proof document is required here.
      if (!requestedForPersonId) {
        throw new BusinessRuleError(
          "The Requested For employee has no People record yet. Create the employee record first, then complete implementation.",
        );
      }
      if (!item.applicationId) throw new BusinessRuleError("This item has no application.");
      const existing = await tx.applicationAssignment.findFirst({
        where: {
          personId: requestedForPersonId,
          applicationId: item.applicationId,
          status: { in: ["PENDING", "ACTIVE", "SUSPENDED"] },
          deletedAt: null,
        },
      });
      if (!existing) {
        throw new BusinessRuleError(
          "This employee has no active assignment for that application, so there is nothing to change. Grant access instead.",
        );
      }
      await applications.changeAssignmentAccess(
        context,
        existing.id,
        {
          applicationRoleId: item.applicationRoleId ?? undefined,
          fieldData: (item.itemData as Record<string, unknown> | null) ?? undefined,
          reason: input.notes ?? `Approved on ${item.request.requestNumber}`,
          requestItemId: item.id,
        },
        tx,
      );
    } else if (item.itemType === "ASSET") {
      if (!requestedForPersonId) {
        throw new BusinessRuleError(
          "The Requested For employee has no People record yet. Create the employee record first, then complete implementation.",
        );
      }
      if (input.assetIds.length === 0) {
        throw new ValidationError(undefined, { assetIds: "Select at least one asset to assign." });
      }
      for (const assetId of input.assetIds) {
        const result = await assets.assignAsset(
          context,
          { assetId, personId: requestedForPersonId, notes: input.notes },
          { requestItemId: item.id, skipHandover: true },
          tx,
        );
        if (result.requiresHandover) {
          requiresHandoverAck = true;
          handoverAssignmentIds.push(result.assignment.id);
        }
      }
    }
    // ROLE_CHANGE / GENERAL items are completed with notes only.

    await engine.completeImplementationStep(context, tx, item.id);
    await tx.requestItem.update({
      where: { id: item.id },
      data: {
        status: requiresCredentialAck || requiresHandoverAck ? "IMPLEMENTED" : "COMPLETED",
        implementedAt: new Date(),
        implementedById: user.userId,
        implementedByLabel: context.actorName ?? context.actorLabel,
        implementationNotes: input.notes ?? null,
      },
    });
    await recordAudit(
      { ...context, companyId: item.request.companyId },
      {
        module: MODULE,
        eventType: "request.implementation_completed",
        action: `Implementation completed for item on ${item.request.requestNumber}`,
        targetType: "request_item",
        targetId: item.id,
        targetLabel: item.request.requestNumber,
      },
      tx,
    );
  });

  // Post-commit side effects: emails and PDFs.
  if (deliveryId) {
    await credentials.sendDeliveryEmail(context, deliveryId);
  }
  if (handoverAssignmentIds.length > 0 && requestedForPersonId) {
    await assets.createHandoverForAssignments(context, requestedForPersonId, handoverAssignmentIds);
  }
  await engine.rollupRequestStatus(context, item.requestId);
}

/**
 * Called when a required acknowledgement completes (credential or handover) to
 * progress IMPLEMENTED items to COMPLETED (Doc 09 Ch4 completion rules).
 */
export async function maybeCompleteItem(context: AuditContext, requestItemId: string): Promise<void> {
  const item = await db.requestItem.findFirst({
    where: { id: requestItemId },
    include: {
      credentialDeliveries: true,
      assetAssignments: { include: { asset: { include: { category: true } } } },
    },
  });
  if (!item || item.status !== "IMPLEMENTED") return;

  const credentialsPending = item.credentialDeliveries.some(
    (delivery) => delivery.status === "PENDING" || delivery.status === "DELIVERED",
  );
  const handoverPending = item.assetAssignments.some(
    (assignment) =>
      assignment.status === "ASSIGNED" &&
      assignment.asset.category.requireHandoverAcceptance &&
      !assignment.acknowledgedAt,
  );
  if (credentialsPending || handoverPending) return;

  await db.requestItem.update({ where: { id: requestItemId }, data: { status: "COMPLETED" } });
  await engine.rollupRequestStatus(context, item.requestId);
}

// ---------------------------------------------------------------------------
// Administration (Doc 09 Ch10)
// ---------------------------------------------------------------------------

export async function cancelRequest(context: AuditContext, requestId: string, reason: string): Promise<void> {
  const request = await db.request.findFirst({
    where: { id: requestId },
    include: { items: true },
  });
  if (!request) throw new NotFoundError("Request not found.");
  if (["COMPLETED", "CANCELLED"].includes(request.status)) {
    throw new BusinessRuleError("Completed or cancelled requests cannot be cancelled.");
  }
  await db.$transaction(async (tx) => {
    for (const item of request.items) {
      if (!["COMPLETED", "REJECTED", "CANCELLED"].includes(item.status)) {
        await engine.cancelItemWorkflow(context, tx, item.id);
        await tx.requestItem.update({ where: { id: item.id }, data: { status: "CANCELLED" } });
      }
    }
    await tx.request.update({
      where: { id: requestId },
      data: { status: "CANCELLED", cancelledAt: new Date(), cancelledById: context.actorUserId ?? null },
    });
    await recordAudit(
      { ...context, companyId: request.companyId },
      {
        module: MODULE,
        eventType: "request.cancelled",
        action: `Cancelled request ${request.requestNumber}`,
        targetType: "request",
        targetId: requestId,
        targetLabel: request.requestNumber,
        details: { reason },
      },
      tx,
    );
  });
}

/** Request timeline derived from immutable audit events (Doc 09 Ch9). */
export async function getRequestTimeline(requestId: string) {
  const request = await db.request.findUnique({
    where: { id: requestId },
    include: { items: { select: { id: true } } },
  });
  if (!request) throw new NotFoundError("Request not found.");
  const itemIds = request.items.map((item) => item.id);
  const stepInstances = await db.workflowStepInstance.findMany({
    where: { workflowInstance: { requestItemId: { in: itemIds } } },
    select: { id: true },
  });
  const targetIds = [requestId, ...itemIds, ...stepInstances.map((step) => step.id)];
  return db.auditEvent.findMany({
    where: { targetId: { in: targetIds } },
    orderBy: { occurredAt: "asc" },
    include: { fieldChanges: true },
  });
}

/** Soft-delete a request: hidden from lists but retained (with its audit trail). */
export async function deleteRequest(context: AuditContext, id: string) {
  const request = await db.request.findFirst({ where: { id, deletedAt: null } });
  if (!request) throw new NotFoundError("Request not found.");
  return db.$transaction(async (tx) => {
    await tx.request.update({
      where: { id },
      data: { deletedAt: new Date(), deletedById: context.actorUserId ?? null },
    });
    await recordAudit(
      { ...context, companyId: request.companyId },
      {
        module: MODULE,
        eventType: "request.deleted",
        action: `Deleted request ${request.requestNumber}`,
        targetType: "request",
        targetId: id,
        targetLabel: request.requestNumber,
      },
      tx,
    );
  });
}
