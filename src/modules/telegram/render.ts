import type { TicketStatus } from "@prisma/client";
import { formatDuration, PRIORITY_LABELS, type TicketPriorityValue } from "@/modules/tickets/labels";
import type { InlineKeyboard } from "@/modules/telegram/api";

/**
 * What the bot writes (Doc 26). Pure functions, so the wording is tested
 * without Telegram. Messages use Telegram's HTML mode: only &, < and > need
 * escaping in text.
 */

export function esc(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escAttr(value: string): string {
  return esc(value).replace(/"/g, "&quot;");
}

/** The first `limit` characters, cut at a word where possible. */
export function shorten(text: string, limit: number): string {
  const clean = text.trim();
  if (clean.length <= limit) return clean;
  const cut = clean.slice(0, limit);
  const space = cut.lastIndexOf(" ");
  return `${(space > limit * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

export interface TicketView {
  id: string;
  number: string;
  title: string;
  description: string;
  status: TicketStatus;
  priority: TicketPriorityValue;
  companyName: string;
  categoryName: string;
  categoryKind: "STANDARD" | "APPLICATIONS" | "OTHER";
  applicationName: string | null;
  topic: string | null;
  locationName: string | null;
  requesterName: string;
  requestedForName: string | null;
  assigneeName: string | null;
  createdAt: Date;
  completedAt: Date | null;
  /** The latest reopening, if any: when, and the reason given. */
  reopenedAt: Date | null;
  reopenNote: string | null;
  url: string;
}

/** A link to the server itself (localhost) is no use on a phone, so it is left out. */
export function linkable(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host !== "localhost" && !host.startsWith("127.") && host !== "[::1]";
  } catch {
    return false;
  }
}

function categoryText(ticket: TicketView): string {
  const detail = ticket.categoryKind === "APPLICATIONS" ? ticket.applicationName ?? ticket.topic : ticket.categoryKind === "OTHER" ? ticket.topic : null;
  return detail ? `${ticket.categoryName}: ${detail}` : ticket.categoryName;
}

/**
 * Raised to completed, in calendar time. After a reopen it counts from the
 * reopening, so the days a ticket sat completed are not added on.
 */
export function timeTaken(ticket: Pick<TicketView, "createdAt" | "completedAt" | "reopenedAt">): string | null {
  if (!ticket.completedAt) return null;
  const from = ticket.reopenedAt ?? ticket.createdAt;
  return formatDuration((ticket.completedAt.getTime() - from.getTime()) / 1000);
}

function completedText(ticket: TicketView): string {
  const taken = timeTaken(ticket);
  const who = esc(ticket.assigneeName ?? "IT");
  if (ticket.reopenedAt) return `completed again by ${who}${taken ? ` in ${taken} after reopening` : ""}`;
  return `completed by ${who}${taken ? ` in ${taken}` : ""}`;
}

export function statusLine(ticket: TicketView, superseded = false): string {
  if (superseded) return "Back in the queue. See the newer post below.";
  const who = ticket.assigneeName ? esc(ticket.assigneeName) : "IT";
  switch (ticket.status) {
    case "NEW":
      return "Waiting for IT";
    case "ACKNOWLEDGED":
      return `Acknowledged by ${who}`;
    case "IN_PROGRESS":
      return `In progress with ${who}`;
    case "ON_HOLD":
      return `On hold with ${who}`;
    case "COMPLETED": {
      const text = completedText(ticket);
      return text.charAt(0).toUpperCase() + text.slice(1);
    }
    case "CANCELLED":
      return "Cancelled";
  }
}

function details(ticket: TicketView): string[] {
  const lines = [`<b>${esc(ticket.number)}</b> · ${esc(ticket.companyName)}`, `<b>${esc(ticket.title)}</b>`, ""];
  if (ticket.reopenedAt) lines.push(`<b>Reopened:</b> ${esc(shorten(ticket.reopenNote ?? "", 300))}`, "");
  lines.push(`Category: ${esc(categoryText(ticket))}`);
  if (ticket.locationName) lines.push(`Location: ${esc(ticket.locationName)}`);
  lines.push(`From: ${esc(ticket.requesterName)}${ticket.requestedForName ? ` (for ${esc(ticket.requestedForName)})` : ""}`);
  if (ticket.priority !== "NORMAL") lines.push(`Priority: ${PRIORITY_LABELS[ticket.priority]}`);
  lines.push("", esc(shorten(ticket.description, 300)));
  if (linkable(ticket.url)) lines.push("", `<a href="${escAttr(ticket.url)}">Open in Axivo</a>`);
  return lines;
}

/** The ticket's post in the group or channel. */
export function groupPost(ticket: TicketView, superseded = false): { text: string; keyboard: InlineKeyboard } {
  const text = [...details(ticket), "", `<b>Status:</b> ${statusLine(ticket, superseded)}`].join("\n");
  const keyboard: InlineKeyboard = ticket.status === "NEW" && !superseded ? [[{ text: "Acknowledge", callback_data: `a:${ticket.id}` }]] : [];
  return { text, keyboard };
}

/** The one line posted under the group post when a ticket is completed. */
export function completedReply(ticket: TicketView): string {
  return `${esc(ticket.number)} ${completedText(ticket)}.`;
}

/** Buttons for one IT person, depending on the ticket's state and who has it. */
export function cardKeyboard(ticket: Pick<TicketView, "id" | "status">, isAssignee: boolean): InlineKeyboard {
  if (ticket.status === "NEW") return [[{ text: "Acknowledge", callback_data: `a:${ticket.id}` }]];
  if (!isAssignee) return [];
  if (ticket.status === "ACKNOWLEDGED" || ticket.status === "IN_PROGRESS") {
    return [[{ text: "On hold", callback_data: `h:${ticket.id}` }, { text: "Complete", callback_data: `c:${ticket.id}` }]];
  }
  if (ticket.status === "ON_HOLD") {
    return [[{ text: "Resume", callback_data: `r:${ticket.id}` }, { text: "Complete", callback_data: `c:${ticket.id}` }]];
  }
  return [];
}

/** The ticket in someone's private chat with the bot. */
export function privateCard(ticket: TicketView, isAssignee: boolean, heading?: string): { text: string; keyboard: InlineKeyboard } {
  const lines = [...(heading ? [heading, ""] : []), ...details(ticket), "", `<b>Status:</b> ${statusLine(ticket)}`];
  const open = ticket.status !== "COMPLETED" && ticket.status !== "CANCELLED";
  if (open) lines.push("", "<i>Reply to this message to answer the requester.</i>");
  return { text: lines.join("\n"), keyboard: cardKeyboard(ticket, isAssignee) };
}

/** A comment from the requester, sent to the assignee. */
export function requesterComment(ticket: Pick<TicketView, "number" | "title">, authorName: string, note: string | null, pictures: number): string {
  const lines = [`<b>${esc(authorName)}</b> commented on <b>${esc(ticket.number)}</b> (${esc(shorten(ticket.title, 60))}):`, ""];
  if (note) lines.push(esc(shorten(note, 3000)));
  if (pictures > 0) lines.push(`<i>Added ${pictures} picture${pictures === 1 ? "" : "s"}. Open the ticket in Axivo to see ${pictures === 1 ? "it" : "them"}.</i>`);
  lines.push("", "<i>Reply to this message to answer.</i>");
  return lines.join("\n");
}

export function ticketListLine(ticket: Pick<TicketView, "number" | "title" | "companyName"> & { statusLabel: string }): string {
  return `<b>${esc(ticket.number)}</b> · ${esc(ticket.statusLabel)} · ${esc(shorten(ticket.title, 50))} · ${esc(ticket.companyName)}`;
}

export const HELP_TEXT = [
  "<b>Axivo tickets</b>",
  "",
  "Tickets you acknowledge come here with their buttons.",
  "Reply to a ticket message to answer the requester. Your reply is emailed to them.",
  "",
  "/mine: your open tickets",
  "/open: open tickets for your properties",
  "/ticket TKT-2026-000123: one ticket",
  "/cancel: stop a note you started",
].join("\n");
