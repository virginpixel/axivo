import { describe, expect, it } from "vitest";
import { deliveryProblem, eventCodesFor, eventLabel } from "@/modules/notifications/wording";
import { countOf } from "@/shared/utils";

describe("wording", () => {
  it("counts with the right noun", () => {
    expect(countOf(0, "record")).toBe("0 records");
    expect(countOf(1, "record")).toBe("1 record");
    expect(countOf(2, "record")).toBe("2 records");
    expect(countOf(3, "switch", "switches")).toBe("3 switches");
  });

  it("turns event codes into words", () => {
    expect(eventLabel("REQUEST_SUBMITTED")).toBe("Request submitted");
    expect(eventLabel("ticket.on_hold")).toBe("Ticket on hold");
  });

  it("finds the codes behind what is typed", () => {
    expect(eventCodesFor("request submitted")).toContain("request_submitted");
    expect(eventCodesFor("ticket on hold")).toContain("ticket.on_hold");
    expect(eventCodesFor("ticket")).toEqual(["ticket"]);
  });

  it("explains why an email was not delivered", () => {
    expect(deliveryProblem("getaddrinfo ENOTFOUND smtp.example.com")).toMatch(/could not be found/);
    expect(deliveryProblem("Can't send mail - all recipients were rejected: 501 5.1.5 Recipient address reserved")).toMatch(/recipient/);
    expect(deliveryProblem("Error upgrading connection with STARTTLS: 503 Bad sequence of commands")).toMatch(/secure connection/);
    expect(deliveryProblem("Invalid login: 535 5.7.3 Authentication unsuccessful")).toMatch(/sign-in/);
    expect(deliveryProblem("something nobody has seen")).toBe("The email could not be sent.");
  });
});
