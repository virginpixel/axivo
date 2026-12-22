import { describe, it, expect } from "vitest";
import { csvCell } from "@/shared/csv";
import { safeNextPath } from "@/modules/auth/landing";
import { pictureExtension, pictureResponse } from "@/shared/images";
import { html, emailButton } from "@/shared/email/template";
import { cleanQuery } from "@/shared/query-guard";
import { withinRate } from "@/shared/rate-limit";
import { verifyNothing } from "@/shared/crypto/password";
import { emailSchema, parseInput, requiredText, positiveInt } from "@/shared/validation/common";

describe("exports", () => {
  it("never hands a spreadsheet a formula somebody typed", () => {
    expect(csvCell('=HYPERLINK("http://evil.test","Click")')).toBe(`"'=HYPERLINK(""http://evil.test"",""Click"")"`);
    for (const text of ["+cmd|' /C calc'!A0", "-2+3+cmd|' /C calc'!A0", "@SUM(1)", "\t=1+1"]) expect(csvCell(text).replace(/^"/, "")[0]).toBe("'");
    // Ordinary values stay as they are.
    for (const text of ["-12.50", "+960 777 1234", "Front Office", "a-b", "", "2026-12-22"]) expect(csvCell(text)).toBe(text);
    expect(csvCell("a\rb")).toBe('"a\rb"');
    expect(csvCell(null)).toBe("");
  });
});

describe("where sign-in may lead", () => {
  it("only to a page of this site", () => {
    expect(safeNextPath("/me/tickets?view=closed&page=2")).toBe("/me/tickets?view=closed&page=2");
    for (const next of ["//evil.test", "/\\evil.test", "/\t/evil.test", "/\n/evil.test", "\t//evil.test", "https://evil.test", "javascript:alert(1)", "/login?next=/x", "/api/backup/export", "/x/..//evil.test", "", null]) {
      const path = safeNextPath(next);
      if (path !== null) expect(new URL(path, "https://axivo.test").origin).toBe("https://axivo.test");
      if (next !== "/x/..//evil.test") expect(path, String(next)).toBeNull();
    }
  });
});

describe("uploaded pictures", () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
  const svg = Buffer.from('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  it("goes by what the file is, not by its name", () => {
    expect(pictureExtension(png)).toBe("png");
    expect(pictureExtension(Buffer.from("<html><script>alert(1)</script></html>"), { svg: true })).toBeNull();
    expect(pictureExtension(svg)).toBeNull();
    expect(pictureExtension(svg, { svg: true })).toBe("svg");
  });
  it("is served so that nothing inside it can run", () => {
    const response = pictureResponse(svg, "branding/2026/12/x.svg", "public");
    expect(response.headers.get("content-security-policy")).toMatch(/default-src 'none'.*sandbox/);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  });
});

describe("email bodies", () => {
  it("escapes everything that was typed and keeps Axivo's own markup", () => {
    const name = `Eve <a href="https://evil.test">Approve</a>`;
    const body = html`Dear ${name},${emailButton("https://axivo.test/a?b=1&c=2", "Review request")}${[html`<li>${"<b>x</b>"}</li>`]}`.html;
    expect(body).toContain("Dear Eve &lt;a href=");
    expect(body).not.toContain('<a href="https://evil.test"');
    expect(body).toContain("<li>&lt;b&gt;x&lt;/b&gt;</li>");
    expect(body).toContain("Review request");
  });
});

describe("small guards", () => {
  it("counts per account within a window", () => {
    const key = `t${Math.random()}`;
    expect([1, 2, 3].map(() => withinRate(key, 2, 1000, 5000))).toEqual([true, true, false]);
    expect(withinRate(key, 2, 1000, 6001)).toBe(true);
    expect(withinRate(`${key}-other`, 2, 1000, 5000)).toBe(true);
  });
  it("never accepts a password for an account that is not there", async () => {
    expect(await verifyNothing("anything")).toBe(false);
  });
  it("keeps the messages people see", () => {
    const message = (run: () => unknown) => {
      try {
        run();
      } catch (error) {
        return Object.values((error as { fieldErrors: Record<string, string> }).fieldErrors)[0];
      }
    };
    expect(message(() => parseInput(requiredText("Name"), undefined))).toBe("Name is required.");
    expect(message(() => parseInput(requiredText("Name"), "  "))).toBe("Name is required.");
    expect(message(() => parseInput(emailSchema, "nope"))).toBe("Please enter a valid email address.");
    expect(message(() => parseInput(positiveInt("Quantity"), "abc"))).toBe("Quantity must be a number.");
    expect(parseInput(emailSchema, " A.B@Test.Local ")).toBe("a.b@test.local");
  });
});

describe("addresses with unusable filters", () => {
  const clean = (path: string, query: string) => cleanQuery(path, new URLSearchParams(query))?.toString() ?? null;
  const id = "27b43aad-63bc-432e-b6d0-99320731fda0";
  it("drops only what the database would refuse", () => {
    expect(clean("/requests", `company=${id}&q=%27+OR+1%3D1&page=2`)).toBeNull();
    expect(clean("/requests", `company=zzz&q=x&page=2`)).toBe("q=x&page=2");
    expect(clean("/requests", "company=&page=99999999999999999999")).toBe("company=");
    expect(clean("/audit", "from=2026-99-99&to=2026-12-31")).toBe("to=2026-12-31");
    expect(clean("/people", "q=a%00b")).toBe("");
    // The same name can mean something else on another page.
    expect(clean("/contracts", "category=Cloud+Services")).toBeNull();
    expect(clean("/assets", "category=Laptop")).toBe("");
  });
});
