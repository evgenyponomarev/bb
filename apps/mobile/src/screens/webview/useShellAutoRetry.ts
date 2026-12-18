import { useEffect, useEffectEvent, useRef } from "react";
import { AppState } from "react-native";
import { useRealtimeConnectionState } from "@/app-shell";
import {
  createShellRetry,
  type ShellRetry,
  type ShellRetryPhase,
} from "@/lib/shell";

export function useShellAutoRetry({
  phase,
  onRetry,
}: {
  phase: ShellRetryPhase;
  onRetry: (reason: "failed" | "stalled") => void;
}): React.RefObject<ShellRetry | null> {
  const retryRef = useRef<ShellRetry | null>(null);
  const retry = useEffectEvent(onRetry);

  useEffect(() => {
    const controller = createShellRetry({ onRetry: (reason) => retry(reason) });
    retryRef.current = controller;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") controller.resume();
    });
    return () => {
      retryRef.current = null;
      subscription.remove();
      controller.dispose();
    };
  }, []);

  useEffect(() => retryRef.current?.setPhase(phase), [phase]);

  const serverAnswers = useRealtimeConnectionState() === "connected";
  useEffect(() => {
    if (serverAnswers) retryRef.current?.resume();
  }, [serverAnswers]);

  return retryRef;
}
