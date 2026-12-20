/**
 * Ticket labels and status rules (Doc 26). Client-safe: no server imports, so
 * pages and client components share one wording.
 */

export const TICKET_STATUSES = ["NEW", "ACKNOWLEDGED", "IN_PROGRESS", "ON_HOLD", "COMPLETED", "CANCELLED"] as const;
export type TicketStatusValue = (typeof TICKET_STATUSES)[number];

export const OPEN_STATUSES: TicketStatusValue[] = ["NEW", "ACKNOWLEDGED", "IN_PROGRESS", "ON_HOLD"];

export const STATUS_LABELS: Record<TicketStatusValue, string> = {
  NEW: "New",
  ACKNOWLEDGED: "Acknowledged",
  IN_PROGRESS: "In progress",
  ON_HOLD: "On hold",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
};

/** Badge variant per status, using the shared Badge variants. */
export const STATUS_VARIANTS: Record<TicketStatusValue, "default" | "primary" | "success" | "warning" | "destructive" | "info" | "outline"> = {
  NEW: "info",
  ACKNOWLEDGED: "primary",
  IN_PROGRESS: "primary",
  ON_HOLD: "warning",
  COMPLETED: "success",
  CANCELLED: "default",
};

export const PRIORITY_VARIANTS: Record<string, "default" | "warning" | "destructive" | "outline"> = {
  LOW: "default",
  NORMAL: "outline",
  HIGH: "warning",
  URGENT: "destructive",
};

export const TICKET_PRIORITIES = ["LOW", "NORMAL", "HIGH", "URGENT"] as const;
export type TicketPriorityValue = (typeof TICKET_PRIORITIES)[number];

export const PRIORITY_LABELS: Record<TicketPriorityValue, string> = {
  LOW: "Low",
  NORMAL: "Normal",
  HIGH: "High",
  URGENT: "Urgent",
};

export const TICKET_CHANNELS = ["PORTAL", "PHONE", "WALK_IN", "EMAIL"] as const;
export type TicketChannelValue = (typeof TICKET_CHANNELS)[number];

export const CHANNEL_LABELS: Record<TicketChannelValue, string> = {
  PORTAL: "Raised by the person",
  PHONE: "Phone call",
  WALK_IN: "Walk-in",
  EMAIL: "Email",
};

export const EVENT_LABELS: Record<string, string> = {
  CREATED: "Raised the ticket",
  ACKNOWLEDGED: "Acknowledged",
  STARTED: "Started work",
  ON_HOLD: "Put on hold",
  RESUMED: "Resumed work",
  COMPLETED: "Completed",
  REOPENED: "Reopened",
  CANCELLED: "Cancelled",
  ASSIGNED: "Assigned",
  RELEASED: "Put back in the queue",
  PRIORITY_CHANGED: "Changed the priority",
  COMMENT: "Commented",
  INTERNAL_NOTE: "Added an internal note",
};

export const TICKET_PHOTO_LIMIT = 5;
export const TICKET_PHOTO_MAX_MB = 10;
/** Server actions accept 25 MB in all, so the pictures share a little less. */
export const TICKET_PHOTOS_TOTAL_MB = 24;
export const TICKET_PHOTO_EXTENSIONS = ["jpg", "jpeg", "png", "webp", "gif"];

/** Whole minutes as "3 d 4 h", "2 h 15 m" or "12 m". */
export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null) return "-";
  const minutes = Math.max(0, Math.round(seconds / 60));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  if (days > 0) return `${days} d ${hours} h`;
  if (hours > 0) return `${hours} h ${rest} m`;
  return `${rest} m`;
}
