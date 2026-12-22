/**
 * How often one account may do something, counted in this process. For steps
 * that are not worth a table: sign-in and requests keep their own counts.
 */
const seen = new Map<string, number[]>();

export function withinRate(key: string, limit: number, windowMs: number, now = Date.now()): boolean {
  const recent = (seen.get(key) ?? []).filter((at) => now - at < windowMs);
  const allowed = recent.length < limit;
  if (allowed) recent.push(now);
  seen.set(key, recent);
  if (seen.size > 5000) for (const [other, times] of seen) if (now - times[times.length - 1]! >= windowMs) seen.delete(other);
  return allowed;
}
