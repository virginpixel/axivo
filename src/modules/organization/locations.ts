import { db } from "@/shared/db";
import { ValidationError } from "@/shared/errors";

/**
 * An asset, a device or a subnet may sit at a location of any company: what
 * one property owns is often used at another. `covers` says whether the user
 * works at the company of a newly picked location; leave it out where the
 * action has checked that already. The location a record already has may stay,
 * even when it is disabled or not the user's.
 */
export async function assertUsableLocation(
  locationId: string | null | undefined,
  currentId: string | null = null,
  covers?: (companyId: string) => boolean,
): Promise<void> {
  if (!locationId || locationId === currentId) return;
  const location = await db.location.findFirst({ where: { id: locationId, deletedAt: null } });
  if (!location || (covers && !covers(location.companyId))) {
    throw new ValidationError(undefined, { locationId: "Location not found." });
  }
  if (!location.isActive) throw new ValidationError(undefined, { locationId: "This location is disabled. Pick another one." });
}
