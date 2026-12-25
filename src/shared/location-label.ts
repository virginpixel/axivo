/** Naming locations. "IT" exists in every property, so one of another company says whose it is. */

export interface LocationOption {
  id: string;
  name: string;
  companyId: string;
  companyName: string;
}

/** "IT", or "IT (Hard Rock Hotel)" when the location is not the record's own company's. */
export function locationLabel(location: Omit<LocationOption, "id">, ownCompanyId: string): string {
  return location.companyId === ownCompanyId ? location.name : `${location.name} (${location.companyName})`;
}

/**
 * What a location picker offers: every location the user covers, the record's
 * own company first. `current` keeps the one it already has on the list when
 * it is disabled or belongs to a company the user does not cover.
 */
export function locationChoices(
  locations: LocationOption[],
  ownCompanyId: string,
  current?: { id: string | null; label: string | null } | null,
): { value: string; label: string }[] {
  const choices = [...locations]
    .sort((a, b) => Number(b.companyId === ownCompanyId) - Number(a.companyId === ownCompanyId))
    .map((location) => ({ value: location.id, label: locationLabel(location, ownCompanyId) }));
  if (current?.id && current.label && !locations.some((location) => location.id === current.id)) {
    choices.push({ value: current.id, label: current.label });
  }
  return choices;
}
