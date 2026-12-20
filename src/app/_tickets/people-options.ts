import "server-only";
import { db } from "@/shared/db";
import { fullName } from "@/shared/utils";

/** Active people for the "for someone else" and "who is it from" pickers. */
export async function ticketPeopleOptions(withEmployeeId: boolean) {
  const people = await db.person.findMany({
    where: { isActive: true, deletedAt: null },
    orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
    select: {
      id: true,
      firstName: true,
      lastName: true,
      employeeId: true,
      company: { select: { name: true } },
      department: { select: { name: true } },
    },
  });
  return people.map((person) => ({
    value: person.id,
    label: fullName(person),
    hint: [withEmployeeId ? person.employeeId : null, person.department?.name, person.company.name].filter(Boolean).join(" · "),
  }));
}
