/**
 * Small local liveness check for the OCR acquisition lock, matching
 * `isProcessAlive` in the main repo's `services/web/daemon-registry.ts`
 * without pulling the web daemon registry into this package.
 */
export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}
