import { enumLabel } from "@/shared/utils";

/** An event code in words: REQUEST_SUBMITTED and ticket.on_hold read as prose. */
export function eventLabel(eventType: string): string {
  return enumLabel(eventType.replace(/\./g, "_"));
}

/** The codes a typed event may stand for: "ticket completed" is ticket.completed. */
export function eventCodesFor(typed: string): string[] {
  const words = typed.trim().split(/\s+/);
  return [...new Set([typed.trim(), words.join("_"), [words[0], words.slice(1).join("_")].filter(Boolean).join(".")])];
}

const PROBLEMS: [RegExp, string][] = [
  [/recipients? (were|was) rejected|mailbox unavailable|user unknown|5\.1\.\d/i, "The mail server refused the recipient's address."],
  [/ENOTFOUND|EAI_AGAIN|EDNS/i, "The mail server could not be found. Check its address in Settings."],
  [/EAUTH|invalid login|authentication|\b535\b/i, "The mail server refused the sign-in. Check the username and password in Settings."],
  [/STARTTLS|certificate|SSL|TLS/i, "A secure connection to the mail server could not be made."],
  [/ECONNREFUSED|ECONNRESET|ETIMEDOUT|ESOCKET|EHOSTUNREACH|timeout|timed out/i, "The mail server did not answer."],
  [/too large|message size|\b552\b/i, "The email was too large for the mail server."],
];

/** Why an email was not delivered, in words. The server's own text stays available beside it. */
export function deliveryProblem(error: string): string {
  return PROBLEMS.find(([pattern]) => pattern.test(error))?.[1] ?? "The email could not be sent.";
}
