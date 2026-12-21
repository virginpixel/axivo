import { db } from "@/shared/db";
import { recordAudit } from "@/shared/audit/audit";
import { AuthorizationError, NotFoundError, ValidationError } from "@/shared/errors";
import type { RegisterScope } from "./register";
import { flipDirection, type IntegrationDirection, type IntegrationInput } from "./validators";

/**
 * Application integrations (SDS Doc 08 Chapter 15): what an application talks
 * to and how, e.g. Simphony POS to Opera over FIAS, or payroll to a bank's
 * SFTP server. One record per integration, shown on both applications.
 */

const MODULE = "applications";

/** The application whose page it is on: its owner (or a System Administrator) changes its integrations. */
async function loadOwnApplication(scope: RegisterScope, id: string) {
  const application = await db.application.findFirst({
    where: { id, deletedAt: null },
    select: { id: true, name: true, companyId: true, isShared: true },
  });
  if (!application) throw new NotFoundError("Application not found.");
  if (!scope.isGlobalAdmin && !scope.companyIds.includes(application.companyId)) {
    throw new AuthorizationError("You do not have permission to change another company's application.");
  }
  return application;
}

interface Resolved {
  source: { id: string; name: string; companyId: string };
  target: { id: string; name: string; companyId: string } | null;
  targetName: string | null;
  type: { id: string; name: string };
}

async function resolve(scope: RegisterScope, input: IntegrationInput, exceptId?: string): Promise<Resolved> {
  const source = await loadOwnApplication(scope, input.applicationId);
  const [target, type] = await Promise.all([
    input.targetApplicationId
      ? db.application.findFirst({
          where: { id: input.targetApplicationId, deletedAt: null },
          select: { id: true, name: true, companyId: true, isShared: true },
        })
      : null,
    db.catalogItem.findFirst({ where: { id: input.typeId, kind: "INTEGRATION_TYPE", deletedAt: null }, select: { id: true, name: true } }),
  ]);
  if (input.targetApplicationId && !target) throw new ValidationError(undefined, { targetApplicationId: "Pick an application from the list." });
  // The same property's systems, or one of them shared: never another property's own system.
  if (target && !source.isShared && !target.isShared && target.companyId !== source.companyId) {
    throw new ValidationError(undefined, { targetApplicationId: "Pick an application of the same property, or a shared one." });
  }
  if (!type) throw new ValidationError(undefined, { typeId: "Pick the kind of integration." });

  // One record per pair and kind, whichever side it was added from.
  const duplicate = await db.applicationIntegration.findFirst({
    where: {
      typeId: type.id,
      ...(exceptId ? { id: { not: exceptId } } : {}),
      OR: target
        ? [
            { applicationId: source.id, targetApplicationId: target.id },
            { applicationId: target.id, targetApplicationId: source.id },
          ]
        : [{ applicationId: source.id, targetName: { equals: input.targetName!, mode: "insensitive" } }],
    },
  });
  if (duplicate) {
    throw new ValidationError(undefined, {
      typeId: `A ${type.name} integration with ${target?.name ?? input.targetName} is already recorded.`,
    });
  }
  return { source, target, targetName: target ? null : input.targetName, type };
}

/** "Simphony POS sends to Opera PMS (FIAS)" for the history. */
function describe(r: { sourceName: string; otherName: string; typeName: string; direction: IntegrationDirection }) {
  const link = r.direction === "SENDS" ? "sends to" : r.direction === "RECEIVES" ? "receives from" : "and";
  return `${r.sourceName} ${link} ${r.otherName}${r.direction === "BOTH" ? ", both ways" : ""} (${r.typeName})`;
}

async function auditBoth(
  tx: Parameters<Parameters<typeof db.$transaction>[0]>[0],
  scope: RegisterScope,
  apps: { id: string; name: string; companyId: string }[],
  entry: { eventType: string; action: string; integrationId: string },
) {
  for (const app of apps) {
    await recordAudit(
      { ...scope.audit, companyId: app.companyId },
      {
        module: MODULE,
        eventType: entry.eventType,
        action: entry.action,
        targetType: "application",
        targetId: app.id,
        targetLabel: app.name,
        details: { integrationId: entry.integrationId },
      },
      tx,
    );
  }
}

export async function createIntegration(scope: RegisterScope, input: IntegrationInput) {
  const r = await resolve(scope, input);
  const otherName = r.target?.name ?? r.targetName!;
  return db.$transaction(async (tx) => {
    const integration = await tx.applicationIntegration.create({
      data: {
        applicationId: r.source.id,
        targetApplicationId: r.target?.id ?? null,
        targetName: r.targetName,
        typeId: r.type.id,
        direction: input.direction,
        description: input.description,
        createdById: scope.audit.actorUserId ?? null,
        updatedById: scope.audit.actorUserId ?? null,
      },
    });
    await auditBoth(tx, scope, r.target ? [r.source, r.target] : [r.source], {
      eventType: "application.integration_added",
      action: `Added integration: ${describe({ sourceName: r.source.name, otherName, typeName: r.type.name, direction: input.direction })}`,
      integrationId: integration.id,
    });
    return integration;
  });
}

/** Load an integration that involves the given application, on either side. */
async function loadIntegration(applicationId: string, id: string) {
  const integration = await db.applicationIntegration.findFirst({
    where: { id, OR: [{ applicationId }, { targetApplicationId: applicationId }] },
    include: {
      application: { select: { id: true, name: true, companyId: true } },
      target: { select: { id: true, name: true, companyId: true } },
      type: { select: { name: true } },
    },
  });
  if (!integration) throw new NotFoundError("Integration not found.");
  return integration;
}

/**
 * Edited from either application's page. It is stored again from that
 * application's point of view, so the dialog and the record always agree.
 */
export async function updateIntegration(scope: RegisterScope, id: string, input: IntegrationInput) {
  const existing = await loadIntegration(input.applicationId, id);
  const r = await resolve(scope, input, id);
  const otherName = r.target?.name ?? r.targetName!;
  return db.$transaction(async (tx) => {
    const integration = await tx.applicationIntegration.update({
      where: { id },
      data: {
        applicationId: r.source.id,
        targetApplicationId: r.target?.id ?? null,
        targetName: r.targetName,
        typeId: r.type.id,
        direction: input.direction,
        description: input.description,
        updatedById: scope.audit.actorUserId ?? null,
      },
    });
    const involved = new Map<string, { id: string; name: string; companyId: string }>();
    for (const app of [existing.application, existing.target, r.source, r.target]) if (app) involved.set(app.id, app);
    await auditBoth(tx, scope, [...involved.values()], {
      eventType: "application.integration_updated",
      action: `Updated integration: ${describe({ sourceName: r.source.name, otherName, typeName: r.type.name, direction: input.direction })}`,
      integrationId: id,
    });
    return integration;
  });
}

export async function deleteIntegration(scope: RegisterScope, applicationId: string, id: string) {
  await loadOwnApplication(scope, applicationId);
  const existing = await loadIntegration(applicationId, id);
  const otherName = existing.target?.name ?? existing.targetName ?? "?";
  await db.$transaction(async (tx) => {
    await tx.applicationIntegration.delete({ where: { id } });
    await auditBoth(tx, scope, existing.target ? [existing.application, existing.target] : [existing.application], {
      eventType: "application.integration_removed",
      action: `Removed integration: ${describe({
        sourceName: existing.application.name,
        otherName,
        typeName: existing.type.name,
        direction: existing.direction,
      })}`,
      integrationId: id,
    });
  });
}

export interface IntegrationView {
  id: string;
  /** The other side, seen from this application. */
  other: { id: string | null; name: string };
  typeId: string;
  typeName: string;
  /** Turned round when this application is the stored target. */
  direction: IntegrationDirection;
  description: string | null;
}

/** Every integration an application takes part in, from its own point of view. */
export async function listIntegrations(applicationId: string): Promise<IntegrationView[]> {
  const rows = await db.applicationIntegration.findMany({
    where: {
      OR: [
        { applicationId, OR: [{ targetApplicationId: null }, { target: { deletedAt: null } }] },
        { targetApplicationId: applicationId, application: { deletedAt: null } },
      ],
    },
    include: {
      application: { select: { id: true, name: true } },
      target: { select: { id: true, name: true } },
      type: { select: { id: true, name: true } },
    },
  });
  return rows
    .map((row) => {
      const mine = row.applicationId === applicationId;
      const other = mine
        ? row.target
          ? { id: row.target.id, name: row.target.name }
          : { id: null, name: row.targetName ?? "?" }
        : { id: row.application.id, name: row.application.name };
      return {
        id: row.id,
        other,
        typeId: row.type.id,
        typeName: row.type.name,
        direction: mine ? row.direction : flipDirection(row.direction),
        description: row.description,
      };
    })
    .sort((a, b) => a.other.name.localeCompare(b.other.name) || a.typeName.localeCompare(b.typeName));
}

