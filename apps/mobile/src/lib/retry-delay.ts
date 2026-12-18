const RETRY_DELAYS_MS = [2_000, 4_000, 8_000, 15_000] as const;

export function retryDelayMs(failedAttempts: number): number {
  const index = Math.min(
    Math.max(failedAttempts - 1, 0),
    RETRY_DELAYS_MS.length - 1,
  );
  return RETRY_DELAYS_MS[index] ?? RETRY_DELAYS_MS[0];
}
