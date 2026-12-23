"use client";

import { useState } from "react";
import { MultiSelect } from "@/shared/ui/multi-select";
import { NewPersonDialog, type PersonOption } from "@/shared/ui/person-picker";

/**
 * Searchable picker for several people at once, with the same inline
 * "new person" mini-dialog as PersonPicker. Used where one action covers a
 * group - handing a shared asset to every member of a shift, for instance -
 * so they are chosen in one pass rather than one dialog each.
 */
export function PersonMultiPicker({
  id,
  values,
  onChange,
  people,
  companyId,
  placeholder = "Search employees...",
}: {
  id?: string;
  values: string[];
  onChange: (values: string[]) => void;
  people: PersonOption[];
  companyId: string;
  placeholder?: string;
}) {
  const [extra, setExtra] = useState<PersonOption[]>([]);
  const all = [...people, ...extra.filter((person) => !people.some((entry) => entry.id === person.id))];

  return (
    <div className="flex items-start gap-2">
      <div className="min-w-0 flex-1">
        <MultiSelect
          id={id}
          values={values}
          onChange={onChange}
          placeholder={placeholder}
          searchPlaceholder="Search by name..."
          emptyMessage="No matching employees."
          options={all.map((person) => ({
            value: person.id,
            label: person.name,
            ...(person.hint ? { hint: person.hint } : {}),
          }))}
        />
      </div>
      <NewPersonDialog
        companyId={companyId}
        onCreated={(person) => {
          setExtra((current) => [...current, person]);
          onChange([...values, person.id]);
        }}
      />
    </div>
  );
}
