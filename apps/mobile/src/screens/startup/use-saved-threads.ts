import { useSyncExternalStore } from "react";
import { getThreadCacheStore } from "@/lib/native";
import type { CachedThread, CachedThreadList } from "@/lib/thread-cache";

export function useSavedThreadList(
  profileId: string | null,
): CachedThreadList | null {
  const store = getThreadCacheStore();
  return useSyncExternalStore(store.subscribe, () =>
    profileId === null ? null : store.readList(profileId),
  );
}

export function useSavedThread(
  profileId: string,
  threadId: string,
): CachedThread | null {
  const store = getThreadCacheStore();
  return useSyncExternalStore(store.subscribe, () =>
    store.readThread(profileId, threadId),
  );
}
