import { describe, it, expect } from "vitest";
import { safeNextPath, landingPath } from "@/modules/auth/landing";
import { formatDuration } from "@/modules/tickets/labels";
import { ticketSchema } from "@/modules/tickets/validators";
import { personNameMatch } from "@/shared/utils";

describe("sign-in redirects", () => {
  it("only follows same-site paths", () => {
    expect(safeNextPath("/me/tickets/abc")).toBe("/me/tickets/abc");
    expect(safeNextPath("//evil.example")).toBeNull();
    expect(safeNextPath("/\\evil.example")).toBeNull();
    expect(safeNextPath("https://evil.example")).toBeNull();
    expect(safeNextPath("/login?next=/x")).toBeNull();
    expect(safeNextPath("/api/backup")).toBeNull();
    expect(safeNextPath(undefined)).toBeNull();
  });

  it("sends Staff to their own page and IT to the console", () => {
    expect(landingPath("STAFF")).toBe("/me");
    expect(landingPath("IT_SUPPORT")).toBe("/dashboard");
  });
});

describe("ticket durations", () => {
  it("reads as days, hours or minutes", () => {
    expect(formatDuration(null)).toBe("-");
    expect(formatDuration(59)).toBe("1 m");
    expect(formatDuration(2 * 3600 + 15 * 60)).toBe("2 h 15 m");
    expect(formatDuration(3 * 86400 + 4 * 3600)).toBe("3 d 4 h");
  });
});

describe("raising a ticket for someone else", () => {
  const base = {
    companyId: "11111111-1111-4111-8111-111111111111",
    categoryId: "22222222-2222-4222-8222-222222222222",
    applicationId: null,
    topic: null,
    locationId: null,
    assetId: null,
    title: "Printer",
    description: "Not printing",
    requestedForPersonId: null,
    relatedTicketId: null,
  };

  it("needs the person once the box is ticked", () => {
    const result = ticketSchema.safeParse({ ...base, forSomeoneElse: true });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["requestedForPersonId"]);
    expect(ticketSchema.safeParse({ ...base, forSomeoneElse: true, requestedForPersonId: "33333333-3333-4333-8333-333333333333" }).success).toBe(true);
    expect(ticketSchema.safeParse({ ...base, forSomeoneElse: false }).success).toBe(true);
    expect(ticketSchema.safeParse(base).success).toBe(true);
  });
});

describe("searching by name", () => {
  it("matches a full name across first and last name", () => {
    expect(personNameMatch("Aisha")).toHaveLength(2);
    const full = personNameMatch("Aisha Abdul Rahman");
    expect(full[2]).toEqual({
      AND: [
        { firstName: { contains: "Aisha", mode: "insensitive" } },
        { lastName: { contains: "Abdul Rahman", mode: "insensitive" } },
      ],
    });
  });
});
