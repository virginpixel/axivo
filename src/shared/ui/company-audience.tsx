"use client";

import { Label, FieldError, HelperText } from "@/shared/ui/input";
import { Combobox } from "@/shared/ui/combobox";
import { MultiSelect } from "@/shared/ui/multi-select";

/**
 * Who a record is for: one company, several picked by name, or every company
 * (SDS Doc 00 §7). Picking several with none chosen is sent as an empty list,
 * which the server refuses: it never turns into "every company" by accident.
 */

const SELECTED = "__selected__";
const ALL = "__all__";

export interface Audience {
  /** A company id, or one of the two shared choices. */
  choice: string;
  companyIds: string[];
}

export const EVERY_COMPANY: Audience = { choice: ALL, companyIds: [] };

export function ownAudience(companyId: string): Audience {
  return { choice: companyId, companyIds: [] };
}

/** The saved audience of a record with `companyId` null when it is shared. */
export function savedAudience(companyId: string | null, companyIds: string[]): Audience {
  if (companyId) return ownAudience(companyId);
  return companyIds.length > 0 ? { choice: SELECTED, companyIds } : EVERY_COMPANY;
}

/** The company it belongs to, or null when it is shared. */
export function audienceCompany(audience: Audience): string | null {
  return isShared(audience) ? null : audience.choice || null;
}

/** The companies picked, or null when that is every company (or just one's own). */
export function audienceCompanyIds(audience: Audience): string[] | null {
  return audience.choice === SELECTED ? audience.companyIds : null;
}

export function isShared(audience: Audience): boolean {
  return audience.choice === SELECTED || audience.choice === ALL;
}

export function CompanyAudienceField({
  id,
  label = "Company",
  single,
  companies,
  canShareWithAll,
  value,
  onChange,
  disabled,
  placeholder = "Select company",
  helper,
  errors = {},
}: {
  id: string;
  label?: string;
  /** The companies it can belong to on its own. */
  single: { id: string; name: string }[];
  /** The companies that can be picked together. */
  companies: { id: string; name: string }[];
  /** Offering it to every company takes covering every company. */
  canShareWithAll: boolean;
  value: Audience;
  onChange: (value: Audience) => void;
  disabled?: boolean;
  placeholder?: string;
  helper?: string;
  errors?: { choice?: string; companyIds?: string };
}) {
  const canPick = companies.length > 1 || value.choice === SELECTED;
  // Going from one company to several starts with that one picked.
  const startingIds = companies.some((company) => company.id === value.choice) ? [value.choice] : value.companyIds;
  return (
    <div className="space-y-3">
      <div>
        <Label htmlFor={id} required>{label}</Label>
        <Combobox
          id={id}
          value={value.choice}
          disabled={disabled}
          placeholder={placeholder}
          options={[
            ...single.map((company) => ({ value: company.id, label: company.name })),
            ...(canPick ? [{ value: SELECTED, label: "Selected companies" }] : []),
            ...(canShareWithAll || value.choice === ALL ? [{ value: ALL, label: "All companies" }] : []),
          ]}
          onChange={(choice) => onChange({ choice, companyIds: choice === SELECTED ? startingIds : [] })}
        />
        <FieldError message={errors.choice} />
      </div>
      {value.choice === SELECTED ? (
        <div>
          <Label htmlFor={`${id}-picked`} required>Which companies</Label>
          <MultiSelect
            id={`${id}-picked`}
            values={value.companyIds}
            disabled={disabled}
            placeholder="Add a company"
            options={companies.map((company) => ({ value: company.id, label: company.name }))}
            onChange={(companyIds) => onChange({ choice: SELECTED, companyIds })}
          />
          <FieldError message={errors.companyIds} />
        </div>
      ) : null}
      {helper ? <HelperText>{helper}</HelperText> : null}
    </div>
  );
}
