import { describe, it, expect } from "vitest";
import { createPersonSchema, personSchema } from "@/modules/people/validators";

const base = {
  companyId: "11111111-1111-4111-8111-111111111111",
  employeeId: "E-1",
  firstName: "Aisha",
  lastName: "Ali",
  email: "aisha@example.com",
};
const departmentId = "22222222-2222-4222-8222-222222222222";
const positionId = "33333333-3333-4333-8333-333333333333";

describe("creating a person", () => {
  it("needs a department and a position for an employee", () => {
    const result = createPersonSchema.safeParse(base);
    expect(result.success).toBe(false);
    const paths = result.success ? [] : result.error.issues.map((issue) => issue.path[0]);
    expect(paths).toEqual(expect.arrayContaining(["departmentId", "positionId"]));
    expect(createPersonSchema.safeParse({ ...base, departmentId, positionId }).success).toBe(true);
  });

  it("does not ask a third party for them", () => {
    const result = createPersonSchema.safeParse({
      ...base,
      employeeId: undefined,
      isThirdParty: true,
      externalCompanyName: "Tenant Outlet",
    });
    expect(result.success).toBe(true);
  });

  it("does not force them when editing someone recorded without them", () => {
    expect(personSchema.safeParse(base).success).toBe(true);
  });
});
