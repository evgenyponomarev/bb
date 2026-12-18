import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createShellRetry, SHELL_STALL_MS } from "./shell-retry";

describe("createShellRetry", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("retries failed loads with a growing delay that a live page resets", async () => {
    const onRetry = vi.fn();
    const retry = createShellRetry({ onRetry });

    retry.setPhase("failed");
    await vi.advanceTimersByTimeAsync(1_999);
    expect(onRetry).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(onRetry).toHaveBeenLastCalledWith("failed");

    retry.setPhase("loading");
    retry.setPhase("failed");
    await vi.advanceTimersByTimeAsync(3_999);
    expect(onRetry).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(onRetry).toHaveBeenCalledTimes(2);

    retry.setPhase("live");
    retry.setPhase("failed");
    await vi.advanceTimersByTimeAsync(2_000);
    expect(onRetry).toHaveBeenCalledTimes(3);
  });

  it("restarts a load that stops making progress, but not a slow one", async () => {
    const onRetry = vi.fn();
    const retry = createShellRetry({ onRetry });

    retry.setPhase("loading");
    for (let step = 0; step < 10; step += 1) {
      await vi.advanceTimersByTimeAsync(SHELL_STALL_MS - 1);
      retry.noteProgress();
    }
    expect(onRetry).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(SHELL_STALL_MS);
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onRetry).toHaveBeenLastCalledWith("stalled");

    await vi.advanceTimersByTimeAsync(SHELL_STALL_MS);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("retries at once on resume and stays quiet while something else is pending", async () => {
    const onRetry = vi.fn();
    const retry = createShellRetry({ onRetry });

    retry.setPhase("waiting");
    retry.resume();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(onRetry).not.toHaveBeenCalled();

    retry.setPhase("failed");
    retry.resume();
    expect(onRetry).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
