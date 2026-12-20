import { describe, it, expect } from "vitest";
import { safeNextPath, landingPath } from "@/modules/auth/landing";
import { formatDuration } from "@/modules/tickets/labels";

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
