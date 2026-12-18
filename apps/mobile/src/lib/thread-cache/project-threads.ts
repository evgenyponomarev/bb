import {
  buildChronologicalThreadList,
  isProjectlessProjectId,
  isThreadRead,
  type ProjectThreadItem,
} from "@bb/client-core";
import type { ThreadListEntry } from "@bb/domain";
import type {
  SidebarBootstrapResponse,
  TimelineRow,
} from "@bb/server-contract";
import { sliceUtf16Head } from "@bb/text-utils";
import {
  buildTimelineRowTitle,
  buildTimelineViewRows,
  type ThreadTimelineViewRow,
} from "@bb/thread-view";
import type {
  CachedThread,
  CachedThreadEntry,
  CachedThreadList,
  CachedThreadSummary,
} from "./cached-thread";

export const CACHED_THREAD_LIST_LIMIT = 200;
export const CACHED_ENTRY_LIMIT = 80;
export const CACHED_ENTRY_TEXT_LIMIT = 12_000;

function compareRecentThreads(
  left: ThreadListEntry,
  right: ThreadListEntry,
): number {
  return (
    right.latestAttentionAt - left.latestAttentionAt ||
    right.createdAt - left.createdAt ||
    left.id.localeCompare(right.id)
  );
}

function threadTitle(thread: ThreadListEntry): string {
  return (
    thread.title?.trim() ||
    thread.titleFallback?.trim() ||
    `Thread ${thread.id.slice(0, 8)}`
  );
}

function threadMarker(thread: ThreadListEntry): CachedThreadSummary["marker"] {
  if (thread.hasPendingInteraction) return "needs-input";
  if (isThreadRead(thread)) return "none";
  return thread.status === "error" ? "error" : "unread";
}

function threadStamp(thread: ThreadListEntry): string {
  return [thread.updatedAt, thread.latestAttentionAt, thread.status].join(":");
}

export function projectThreadList(
  bootstrap: SidebarBootstrapResponse,
  savedAt: number,
): CachedThreadList {
  const projects = [bootstrap.personalProject, ...bootstrap.projects];
  const projectNames = new Map(
    projects.map((project) => [project.id, project.name]),
  );
  const threads: CachedThreadSummary[] = [];
  const append = (items: readonly ProjectThreadItem[]): void => {
    for (const { node } of items) {
      if (threads.length >= CACHED_THREAD_LIST_LIMIT) return;
      const { thread } = node;
      threads.push({
        id: thread.id,
        projectId: thread.projectId,
        title: threadTitle(thread),
        projectName: isProjectlessProjectId(thread.projectId)
          ? null
          : (projectNames.get(thread.projectId) ?? null),
        depth: node.depth,
        latestAttentionAt: thread.latestAttentionAt,
        marker: threadMarker(thread),
        stamp: threadStamp(thread),
      });
      append(node.children);
    }
  };
  append(
    buildChronologicalThreadList(
      projects.flatMap((project) => project.threads),
      compareRecentThreads,
    ),
  );
  return { savedAt, threads };
}

function entryForRow(row: ThreadTimelineViewRow): CachedThreadEntry | null {
  switch (row.kind) {
    case "conversation":
      return row.text.trim().length === 0
        ? null
        : { id: row.id, kind: row.role, text: row.text };
    case "system":
      return row.systemKind === "error"
        ? {
            id: row.id,
            kind: "error",
            text: [row.title, row.detail].filter(Boolean).join("\n"),
          }
        : null;
    case "turn":
    case "work":
    case "bundle-summary":
    case "step-summary":
      return {
        id: row.id,
        kind: "activity",
        text: buildTimelineRowTitle(row, {
          summaryStyle: "bundle",
          workStyle: "default",
          isActiveLatestBundle: false,
        }).plain,
      };
  }
}

function clampText(text: string): string {
  return text.length <= CACHED_ENTRY_TEXT_LIMIT
    ? text
    : `${sliceUtf16Head(text, CACHED_ENTRY_TEXT_LIMIT)}…`;
}

export function projectThread(
  rows: readonly TimelineRow[],
  savedAt: number,
): CachedThread {
  const entries: CachedThreadEntry[] = [];
  for (const row of buildTimelineViewRows(rows)) {
    const entry = entryForRow(row);
    if (entry === null) continue;
    const previous = entries.at(-1);
    if (entry.kind === "activity" && previous?.kind === "activity") {
      entries[entries.length - 1] = entry;
      continue;
    }
    entries.push({ ...entry, text: clampText(entry.text) });
  }
  return { savedAt, entries: entries.slice(-CACHED_ENTRY_LIMIT) };
}
