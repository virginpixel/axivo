import { getSetting, SETTING_KEYS } from "@/shared/settings/settings";
import { getTelegramQueue } from "@/shared/queue/queue";

/**
 * Ticket changes that Telegram hears about (Doc 26). The ticket service calls
 * this after a change is saved; the worker does the sending, so a slow or
 * unreachable Telegram never holds up a ticket.
 */
export type TicketTelegramEvent =
  | "created"
  | "acknowledged"
  | "assigned"
  | "started"
  | "held"
  | "resumed"
  | "completed"
  | "cancelled"
  | "released"
  | "reopened"
  | "priority"
  | "requester_comment";

export interface TelegramJobPayload {
  ticketId: string;
  event: TicketTelegramEvent;
  /** The Axivo account that made the change, if any. */
  actorUserId?: string | null;
  /** Who had the ticket before, for reassignments and releases. */
  previousAssigneeUserId?: string | null;
  /** The comment, for requester_comment. */
  commentEventId?: string;
}

export async function telegramTicketEvent(payload: TelegramJobPayload): Promise<void> {
  try {
    const config = await getSetting<{ enabled?: boolean; tokenCiphertext?: string }>(SETTING_KEYS.TELEGRAM);
    if (!config?.enabled || !config.tokenCiphertext) return;
    await getTelegramQueue().add(payload.event, payload);
  } catch (error) {
    // Telegram is a convenience: the ticket change stands either way.
    console.error("[axivo] Could not queue the Telegram update:", error instanceof Error ? error.message : error);
  }
}
