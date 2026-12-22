/**
 * How a request's progress reads to the staff who raised it or whom it is for
 * (Doc 09 Ch9). IT keeps the workflow's own wording. Client-safe.
 */
export const STAFF_STATUS_LABELS: Record<string, string> = {
  SUBMITTED: "Waiting for approval",
  PENDING_APPROVAL: "Waiting for approval",
  CORRECTION_REQUESTED: "Needs correction",
  APPROVED: "With IT",
  IMPLEMENTATION_PENDING: "With IT",
  IMPLEMENTED: "Waiting for confirmation",
  PENDING_ACKNOWLEDGEMENT: "Waiting for confirmation",
  COMPLETED: "Completed",
  REJECTED: "Rejected",
  CANCELLED: "Cancelled",
};
