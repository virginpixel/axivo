import { Queue } from "bullmq";
import IORedis from "ioredis";
import { env } from "@/shared/env";

/**
 * Background job queues (SDS Doc 02 Ch7). Jobs carry an id, type, payload,
 * company and retry policy; recoverable failures retry with exponential
 * backoff. Workers live in src/workers and are independently scalable.
 */

export const QUEUE_NAMES = {
  EMAIL: "axivo-email",
  MAINTENANCE: "axivo-maintenance",
  /** Configuration backups: one run at a time, so two never log in at once. */
  CONFIG_BACKUP: "axivo-config-backup",
  /** Ticket updates sent to Telegram, one at a time so they arrive in order. */
  TELEGRAM: "axivo-telegram",
} as const;

export interface ConfigBackupJobPayload {
  trigger: "SCHEDULED" | "MANUAL";
  /** Only these devices; every included device when absent. */
  deviceIds?: string[];
  /** Read the ARP table for these subnets only, instead of backing up. */
  arpSubnetIds?: string[];
  actorUserId?: string | null;
  actorLabel?: string;
}

export interface EmailJobPayload {
  notificationId: string;
}

export type MaintenanceJobName =
  | "expire-credential-secrets"
  | "cleanup-expired-tokens"
  | "contract-reminders"
  | "license-reminders"
  | "pending-approval-reminders"
  | "cleanup-sessions";

let connection: IORedis | null = null;

export function redisConnection(): IORedis {
  if (!connection) {
    connection = new IORedis(env().REDIS_URL, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
    });
  }
  return connection;
}

let emailQueue: Queue | null = null;
let maintenanceQueue: Queue | null = null;

export function getEmailQueue(): Queue {
  if (!emailQueue) {
    emailQueue = new Queue(QUEUE_NAMES.EMAIL, {
      connection: redisConnection(),
      defaultJobOptions: {
        attempts: 5,
        backoff: { type: "exponential", delay: 30_000 },
        removeOnComplete: { age: 7 * 24 * 3600, count: 5000 },
        removeOnFail: { age: 30 * 24 * 3600 },
      },
    });
  }
  return emailQueue;
}

export function getMaintenanceQueue(): Queue {
  if (!maintenanceQueue) {
    maintenanceQueue = new Queue(QUEUE_NAMES.MAINTENANCE, {
      connection: redisConnection(),
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: "exponential", delay: 60_000 },
        removeOnComplete: { age: 24 * 3600, count: 1000 },
        removeOnFail: { age: 7 * 24 * 3600 },
      },
    });
  }
  return maintenanceQueue;
}

/**
 * Enqueue an email delivery job. Failure to enqueue must not break the
 * business transaction (Doc 13 Ch5: failed notifications do not stop
 * workflow execution) - the pending notification row remains and the
 * maintenance sweep re-enqueues it.
 */
export async function enqueueEmail(notificationId: string): Promise<void> {
  try {
    await getEmailQueue().add("send", { notificationId } satisfies EmailJobPayload, {
      jobId: `notification-${notificationId}`,
    });
  } catch (error) {
    console.error("[axivo] Failed to enqueue email job (will be retried by sweep):", error);
  }
}

let configBackupQueue: Queue | null = null;

export function getConfigBackupQueue(): Queue {
  if (!configBackupQueue) {
    configBackupQueue = new Queue(QUEUE_NAMES.CONFIG_BACKUP, {
      connection: redisConnection(),
      defaultJobOptions: {
        // A failed device is recorded on the device; a retry of the whole run
        // would only log in to every switch a second time.
        attempts: 1,
        removeOnComplete: { age: 7 * 24 * 3600, count: 500 },
        removeOnFail: { age: 7 * 24 * 3600 },
      },
    });
  }
  return configBackupQueue;
}

export async function enqueueConfigBackup(payload: ConfigBackupJobPayload): Promise<void> {
  await getConfigBackupQueue().add(payload.trigger === "SCHEDULED" ? "scheduled" : "manual", payload);
}

let telegramQueue: Queue | null = null;

export function getTelegramQueue(): Queue {
  if (!telegramQueue) {
    telegramQueue = new Queue(QUEUE_NAMES.TELEGRAM, {
      connection: redisConnection(),
      defaultJobOptions: {
        // A job that fails before anything reached Telegram is retried; one
        // that fails half way logs and stops, so nothing is posted twice.
        attempts: 4,
        backoff: { type: "exponential", delay: 15_000 },
        removeOnComplete: { age: 24 * 3600, count: 2000 },
        removeOnFail: { age: 7 * 24 * 3600 },
      },
    });
  }
  return telegramQueue;
}
