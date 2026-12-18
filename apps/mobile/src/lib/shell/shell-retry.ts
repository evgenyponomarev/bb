import { retryDelayMs } from "../retry-delay";

export const SHELL_STALL_MS = 12_000;
const SHELL_STALL_STEP_MS = 8_000;
const SHELL_STALL_MAX_MS = 30_000;

export type ShellRetryPhase = "loading" | "failed" | "waiting" | "live";

export interface ShellRetry {
  setPhase(phase: ShellRetryPhase): void;
  noteProgress(): void;
  resume(): void;
  dispose(): void;
}

export function createShellRetry(deps: {
  onRetry: (reason: "failed" | "stalled") => void;
}): ShellRetry {
  let phase: ShellRetryPhase = "waiting";
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  function clearTimer(): void {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  }

  function armStallTimer(): void {
    clearTimer();
    timer = setTimeout(
      () => {
        failures += 1;
        armStallTimer();
        deps.onRetry("stalled");
      },
      Math.min(
        SHELL_STALL_MS + failures * SHELL_STALL_STEP_MS,
        SHELL_STALL_MAX_MS,
      ),
    );
  }

  return {
    setPhase(next) {
      if (phase === next) return;
      phase = next;
      clearTimer();
      switch (next) {
        case "loading":
          armStallTimer();
          return;
        case "failed":
          failures += 1;
          timer = setTimeout(() => {
            timer = null;
            deps.onRetry("failed");
          }, retryDelayMs(failures));
          return;
        case "live":
          failures = 0;
          return;
        case "waiting":
          return;
      }
    },
    noteProgress() {
      if (phase === "loading") armStallTimer();
    },
    resume() {
      failures = 0;
      if (phase !== "failed") return;
      clearTimer();
      deps.onRetry("failed");
    },
    dispose: clearTimer,
  };
}
