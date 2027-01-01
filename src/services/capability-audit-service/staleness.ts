const STALENESS_MS = 86_400_000; // 24 hours

export function isStale(auditedAtIso: string, nowMs: number): boolean {
  const t = Date.parse(auditedAtIso);
  if (Number.isNaN(t)) return true;
  return nowMs - t > STALENESS_MS;
}
