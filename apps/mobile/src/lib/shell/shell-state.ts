import type { SessionState } from "../session/session-scheduler";
import type { ShellRetryPhase } from "./shell-retry";

export type ShellLoadPhase =
  | { kind: "loading" }
  | { kind: "loaded" }
  | { kind: "ready" }
  | { kind: "failed"; detail: string }
  | { kind: "http-error"; status: number };

export type ShellScreenState =
  | { kind: "loading"; message: string }
  | { kind: "no-profile" }
  | { kind: "webview"; serverErrorStatus: number | null }
  | {
      kind: "error";
      title: string;
      detail: string;
      action: "retry" | "re-pair";
    };

interface ShellScreenInput {
  storeReady: boolean;
  hasAnyProfile: boolean;
  hasProfile: boolean;
  requiresSession: boolean;
  session: SessionState;
  load: ShellLoadPhase;
}

export function resolveShellScreenState(
  input: ShellScreenInput,
): ShellScreenState {
  if (!input.storeReady) {
    return { kind: "loading", message: "Opening server" };
  }
  if (!input.hasAnyProfile) {
    return { kind: "no-profile" };
  }
  if (!input.hasProfile) {
    return { kind: "loading", message: "Opening server" };
  }
  switch (input.session.status) {
    case "auth-required":
      return {
        kind: "error",
        title: "Could not sign in",
        detail: input.requiresSession
          ? "bb connect could not renew this phone’s sign-in. Pair again to reconnect."
          : input.session.detail,
        action: "re-pair",
      };
    case "error":
      return {
        kind: "error",
        title: "Cannot reach this server",
        detail: input.session.detail,
        action: "retry",
      };
    case "authenticating":
      return { kind: "loading", message: "Signing in" };
    case "idle":
      if (input.requiresSession) {
        return { kind: "loading", message: "Signing in" };
      }
      break;
    case "authenticated":
      break;
  }
  switch (input.load.kind) {
    case "failed":
      return {
        kind: "error",
        title: "The page did not load",
        detail: input.load.detail,
        action: "retry",
      };
    case "http-error":
      return { kind: "webview", serverErrorStatus: input.load.status };
    case "loading":
    case "loaded":
    case "ready":
      return { kind: "webview", serverErrorStatus: null };
  }
}

export type StartupState =
  | { kind: "hidden" }
  | { kind: "connecting" }
  | { kind: "offline"; title: string; detail: string };

function isGatewayFailure(status: number): boolean {
  return status >= 500;
}

export function resolveStartupState(input: {
  screen: ShellScreenState;
  load: ShellLoadPhase;
  requiresSession: boolean;
  hasSavedThreads: boolean;
}): StartupState {
  const { screen } = input;
  switch (screen.kind) {
    case "no-profile":
      return { kind: "hidden" };
    case "loading":
      return { kind: "connecting" };
    case "error":
      return screen.action === "re-pair"
        ? { kind: "hidden" }
        : { kind: "offline", title: screen.title, detail: screen.detail };
    case "webview":
      break;
  }
  const status = screen.serverErrorStatus;
  if (status === null) {
    return { kind: input.load.kind === "ready" ? "hidden" : "connecting" };
  }
  if (input.requiresSession && (status === 401 || status === 403)) {
    return { kind: "connecting" };
  }
  return isGatewayFailure(status) && input.hasSavedThreads
    ? {
        kind: "offline",
        title: "Cannot reach this server",
        detail: `The server answered with HTTP ${status}.`,
      }
    : { kind: "hidden" };
}

export function revealsShellFailure(
  screen: ShellScreenState,
  requiresSession: boolean,
): boolean {
  if (screen.kind === "error") return true;
  if (screen.kind !== "webview" || screen.serverErrorStatus === null) {
    return false;
  }
  return !(
    requiresSession &&
    (screen.serverErrorStatus === 401 || screen.serverErrorStatus === 403)
  );
}

export function resolveShellLoadPath(input: {
  openPath: string | null;
  visitedPath: string | null;
}): string {
  return input.openPath ?? input.visitedPath ?? "/";
}

export function resolveShellOpen(input: {
  switchingProfile: boolean;
  load: ShellLoadPhase;
  pageNavigates: boolean;
}): "navigate" | "load" {
  return !input.switchingProfile &&
    input.load.kind === "ready" &&
    input.pageNavigates
    ? "navigate"
    : "load";
}

export function shouldReloadForSession(
  previous: SessionState,
  next: SessionState,
  now: number,
  load: ShellLoadPhase,
): boolean {
  return (
    previous.status === "authenticated" &&
    next.status === "authenticated" &&
    previous !== next &&
    ((load.kind === "http-error" &&
      (load.status === 401 || load.status === 403)) ||
      (previous.expiresAt !== next.expiresAt && previous.expiresAt <= now))
  );
}

export function resolveRetryPhase(input: {
  screen: ShellScreenState;
  load: ShellLoadPhase;
  startup: StartupState;
}): ShellRetryPhase {
  const { screen, load, startup } = input;
  const showsPage = screen.kind === "webview";
  if (startup.kind === "hidden") {
    return showsPage && load.kind === "ready" ? "live" : "waiting";
  }
  if (load.kind === "failed") return "failed";
  if (!showsPage) return "waiting";
  if (load.kind === "http-error") return "failed";
  return load.kind === "loading" ? "loading" : "waiting";
}
