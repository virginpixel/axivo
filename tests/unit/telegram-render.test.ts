import { describe, expect, it } from "vitest";
import { linkable, cardKeyboard, completedReply, esc, groupPost, privateCard, requesterComment, shorten, statusLine, timeTaken, type TicketView } from "@/modules/telegram/render";

const ticket = (overrides: Partial<TicketView> = {}): TicketView => ({
  id: "11111111-1111-1111-1111-111111111111",
  number: "TKT-2026-000123",
  title: "Printer <jammed> & offline",
  description: "It stopped after lunch.",
  status: "NEW",
  priority: "NORMAL",
  companyName: "Crossroads",
  categoryName: "Printer",
  categoryKind: "STANDARD",
  applicationName: null,
  topic: null,
  locationName: "Front office",
  requesterName: "Aisha Ahmed",
  requestedForName: null,
  assigneeName: null,
  createdAt: new Date("2026-12-21T08:00:00Z"),
  completedAt: null,
  reopenedAt: null,
  reopenNote: null,
  url: "https://axivo.example/tickets/1",
  ...overrides,
});

describe("Telegram messages", () => {
  it("escapes what people typed", () => {
    expect(esc("a < b & c > d")).toBe("a &lt; b &amp; c &gt; d");
    expect(groupPost(ticket()).text).toContain("Printer &lt;jammed&gt; &amp; offline");
  });

  it("cuts long descriptions at a word", () => {
    const text = "word ".repeat(100);
    const cut = shorten(text, 300);
    expect(cut.length).toBeLessThanOrEqual(301);
    expect(cut.endsWith("…")).toBe(true);
    expect(shorten("short", 300)).toBe("short");
  });

  it("puts Acknowledge only on a new ticket's group post", () => {
    expect(groupPost(ticket()).keyboard).toEqual([[{ text: "Acknowledge", callback_data: "a:11111111-1111-1111-1111-111111111111" }]]);
    expect(groupPost(ticket({ status: "ACKNOWLEDGED", assigneeName: "Imran" })).keyboard).toEqual([]);
    expect(groupPost(ticket(), true).keyboard).toEqual([]);
  });

  it("says who has it and how long it took", () => {
    expect(statusLine(ticket({ status: "ACKNOWLEDGED", assigneeName: "Imran Ali" }))).toBe("Acknowledged by Imran Ali");
    const done = ticket({ status: "COMPLETED", assigneeName: "Imran Ali", completedAt: new Date("2026-12-21T10:15:00Z") });
    expect(timeTaken(done)).toBe("2 h 15 m");
    expect(statusLine(done)).toBe("Completed by Imran Ali in 2 h 15 m");
    expect(completedReply(done)).toBe("TKT-2026-000123 completed by Imran Ali in 2 h 15 m.");
  });

  it("gives the assignee hold and complete, with no Start button", () => {
    const flat = (status: TicketView["status"], assignee: boolean) =>
      cardKeyboard({ id: "x", status }, assignee).flat().map((button) => button.text);
    expect(flat("ACKNOWLEDGED", true)).toEqual(["On hold", "Complete"]);
    expect(flat("IN_PROGRESS", true)).toEqual(["On hold", "Complete"]);
    expect(flat("ON_HOLD", true)).toEqual(["Resume", "Complete"]);
    expect(flat("ACKNOWLEDGED", false)).toEqual([]);
    expect(flat("NEW", false)).toEqual(["Acknowledge"]);
    expect(flat("COMPLETED", true)).toEqual([]);
  });

  it("invites a reply only while the ticket is open", () => {
    expect(privateCard(ticket({ status: "ACKNOWLEDGED" }), true).text).toContain("Reply to this message");
    expect(privateCard(ticket({ status: "COMPLETED" }), true).text).not.toContain("Reply to this message");
  });

  it("shows the application or typed topic with the category", () => {
    expect(groupPost(ticket({ categoryName: "Applications", categoryKind: "APPLICATIONS", applicationName: "Opera" })).text).toContain("Category: Applications: Opera");
    expect(groupPost(ticket({ categoryName: "Other", categoryKind: "OTHER", topic: "Door lock" })).text).toContain("Category: Other: Door lock");
  });

  it("mentions pictures in a requester comment without sending them", () => {
    const text = requesterComment(ticket(), "Aisha Ahmed", "Still broken", 2);
    expect(text).toContain("Still broken");
    expect(text).toContain("Added 2 pictures");
  });

  it("leaves out localhost links, which are no use on a phone", () => {
    expect(linkable("https://axivo.example/tickets/1")).toBe(true);
    expect(linkable("http://10.0.0.5:8080/tickets/1")).toBe(true);
    expect(linkable("http://localhost:3000/tickets/1")).toBe(false);
    expect(linkable("http://127.0.0.1:8080/tickets/1")).toBe(false);
    expect(groupPost(ticket({ url: "http://localhost:3000/tickets/1" })).text).not.toContain("Open in Axivo");
  });

  it("counts a reopened ticket's time from the reopening and shows the reason", () => {
    const again = ticket({
      status: "COMPLETED",
      assigneeName: "Imran Ali",
      createdAt: new Date("2026-12-01T08:00:00Z"),
      reopenedAt: new Date("2026-12-21T09:00:00Z"),
      reopenNote: "Still jamming",
      completedAt: new Date("2026-12-21T09:25:00Z"),
    });
    expect(timeTaken(again)).toBe("25 m");
    expect(statusLine(again)).toBe("Completed again by Imran Ali in 25 m after reopening");
    expect(completedReply(again)).toBe("TKT-2026-000123 completed again by Imran Ali in 25 m after reopening.");
    const post = groupPost(ticket({ reopenedAt: new Date(), reopenNote: "Still jamming" }));
    expect(post.text).toContain("<b>Reopened:</b> Still jamming");
    expect(post.keyboard).toHaveLength(1);
  });
});
