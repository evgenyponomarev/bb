import { createDebouncedCallbackScheduler } from "@bb/domain";
import type { ChangedMessage } from "@bb/server-contract";
import type { ProfileClient } from "../sdk/client-registry";
import { projectThread, projectThreadList } from "./project-threads";
import type { ThreadCacheStore } from "./thread-cache-store";

export const CACHED_THREAD_LIMIT = 30;
export const CACHE_REFRESH_DEBOUNCE_MS = 5_000;
export const CACHE_REFRESH_MAX_WAIT_MS = 60_000;
const CACHED_SEGMENT_LIMIT = 10;

const THREAD_LIST_TARGET = { kind: "thread-list" } as const;

const IGNORED_THREAD_CHANGES: ReadonlySet<string> = new Set([
  "events-appended",
  "tabs-changed",
  "terminals-changed",
  "storage-changed",
]);

export type ThreadCacheClient = {
  sdk: {
    projects: Pick<ProfileClient["sdk"]["projects"], "sidebarBootstrap">;
    threads: Pick<ProfileClient["sdk"]["threads"], "timeline">;
  };
  realtime: Pick<
    ProfileClient["realtime"],
    "subscribe" | "unsubscribe" | "onChanged"
  >;
};

export interface ThreadCacheSync {
  start(profileId: string, client: ThreadCacheClient): () => void;
  noteOpened(profileId: string, threadId: string): void;
}

function affectsCache(message: ChangedMessage): boolean {
  if (message.entity === "project") return true;
  return (
    message.entity === "thread" &&
    message.changes.some((change) => !IGNORED_THREAD_CHANGES.has(change))
  );
}

export function createThreadCacheSync({
  store,
  now = Date.now,
}: {
  store: ThreadCacheStore;
  now?: () => number;
}): ThreadCacheSync {
  let requestRefresh: { profileId: string; run: () => void } | null = null;

  async function refresh(
    profileId: string,
    client: ThreadCacheClient,
    signal: AbortSignal,
  ): Promise<void> {
    const bootstrap = await client.sdk.projects.sidebarBootstrap({ signal });
    if (signal.aborted) return;
    const list = projectThreadList(bootstrap, now());
    store.writeList(profileId, list);

    const opened = store.readOpenedThreadIds(profileId);
    const recent = [...list.threads]
      .sort((left, right) => right.latestAttentionAt - left.latestAttentionAt)
      .slice(0, CACHED_THREAD_LIMIT)
      .map((thread) => thread.id);
    const stamps = new Map(
      list.threads.map((thread) => [thread.id, thread.stamp]),
    );
    const wanted = new Set(
      [...opened, ...recent].filter((threadId) => stamps.has(threadId)),
    );
    store.retainThreads(profileId, wanted);

    for (const threadId of wanted) {
      const stamp = stamps.get(threadId);
      if (stamp === undefined) continue;
      if (store.readStamp(profileId, threadId) === stamp) continue;
      const timeline = await client.sdk.threads.timeline({
        threadId,
        segmentLimit: CACHED_SEGMENT_LIMIT,
        includeNestedRows: false,
        deferContent: true,
        signal,
      });
      if (signal.aborted) return;
      store.writeThread(
        profileId,
        threadId,
        stamp,
        projectThread(timeline.rows, now()),
      );
    }
  }

  return {
    start(profileId, client) {
      const lifetime = new AbortController();
      let running = false;
      let dirty = false;

      const run = (): void => {
        if (lifetime.signal.aborted) return;
        if (running) {
          dirty = true;
          return;
        }
        running = true;
        dirty = false;
        refresh(profileId, client, lifetime.signal)
          .catch(() => undefined)
          .finally(() => {
            running = false;
            if (dirty && !lifetime.signal.aborted) scheduler.schedule();
          });
      };
      const scheduler = createDebouncedCallbackScheduler({
        debounceMs: CACHE_REFRESH_DEBOUNCE_MS,
        maxWaitMs: CACHE_REFRESH_MAX_WAIT_MS,
        onFlush: run,
      });

      client.realtime.subscribe(THREAD_LIST_TARGET);
      const unsubscribeChanged = client.realtime.onChanged((message) => {
        if (affectsCache(message)) scheduler.schedule();
      });
      const registration = { profileId, run };
      requestRefresh = registration;
      run();

      return () => {
        lifetime.abort();
        scheduler.dispose();
        unsubscribeChanged();
        client.realtime.unsubscribe(THREAD_LIST_TARGET);
        if (requestRefresh === registration) requestRefresh = null;
      };
    },
    noteOpened(profileId, threadId) {
      store.noteOpenedThread(profileId, threadId);
      if (store.readStamp(profileId, threadId) !== null) return;
      if (requestRefresh?.profileId === profileId) requestRefresh.run();
    },
  };
}
