import { z } from "zod";
import {
  cachedThreadListSchema,
  cachedThreadSchema,
  type CachedThread,
  type CachedThreadList,
} from "./cached-thread";

export interface ThreadCacheStorage {
  getString(key: string): string | undefined;
  set(key: string, value: string): void;
  remove(key: string): void;
  getAllKeys(): string[];
  clearAll(): void;
}

export interface ThreadCacheStore {
  readList(profileId: string): CachedThreadList | null;
  writeList(profileId: string, list: CachedThreadList): void;
  readThread(profileId: string, threadId: string): CachedThread | null;
  readStamp(profileId: string, threadId: string): string | null;
  writeThread(
    profileId: string,
    threadId: string,
    stamp: string,
    thread: CachedThread,
  ): void;
  retainThreads(profileId: string, threadIds: ReadonlySet<string>): void;
  readOpenedThreadIds(profileId: string): readonly string[];
  noteOpenedThread(profileId: string, threadId: string): void;
  removeProfile(profileId: string): void;
  clearAll(): void;
  subscribe(listener: () => void): () => void;
}

export const OPENED_THREAD_LIMIT = 10;
const KEY_PREFIX = "v1";
const openedThreadIdsSchema = z.array(z.string());
const NO_THREAD_IDS: readonly string[] = [];

export function createMemoryThreadCacheStorage(): ThreadCacheStorage {
  const entries = new Map<string, string>();
  return {
    getString: (key) => entries.get(key),
    set(key, value) {
      entries.set(key, value);
    },
    remove(key) {
      entries.delete(key);
    },
    getAllKeys: () => [...entries.keys()],
    clearAll() {
      entries.clear();
    },
  };
}

export function createThreadCacheStore(
  storage: ThreadCacheStorage,
): ThreadCacheStore {
  const listeners = new Set<() => void>();
  const parsedByKey = new Map<string, { raw: string; value: unknown }>();

  const profilePrefix = (profileId: string) => `${KEY_PREFIX}/${profileId}/`;
  const listKey = (profileId: string) => `${profilePrefix(profileId)}list`;
  const openedKey = (profileId: string) => `${profilePrefix(profileId)}opened`;
  const threadPrefix = (profileId: string) =>
    `${profilePrefix(profileId)}thread/`;
  const stampPrefix = (profileId: string) =>
    `${profilePrefix(profileId)}stamp/`;

  function emit(): void {
    for (const listener of listeners) listener();
  }

  function read<T>(key: string, schema: z.ZodType<T>): T | null {
    const raw = storage.getString(key);
    if (raw === undefined) {
      parsedByKey.delete(key);
      return null;
    }
    const known = parsedByKey.get(key);
    if (known?.raw === raw) return known.value as T | null;
    let value: T | null = null;
    try {
      const parsed = schema.safeParse(JSON.parse(raw));
      value = parsed.success ? parsed.data : null;
    } catch {
      value = null;
    }
    parsedByKey.set(key, { raw, value });
    return value;
  }

  function remove(key: string): void {
    storage.remove(key);
    parsedByKey.delete(key);
  }

  const readOpenedThreadIds = (profileId: string): readonly string[] =>
    read(openedKey(profileId), openedThreadIdsSchema) ?? NO_THREAD_IDS;

  return {
    readList: (profileId) => read(listKey(profileId), cachedThreadListSchema),
    writeList(profileId, list) {
      storage.set(listKey(profileId), JSON.stringify(list));
      emit();
    },
    readThread: (profileId, threadId) =>
      read(`${threadPrefix(profileId)}${threadId}`, cachedThreadSchema),
    readStamp: (profileId, threadId) =>
      storage.getString(`${stampPrefix(profileId)}${threadId}`) ?? null,
    writeThread(profileId, threadId, stamp, thread) {
      storage.set(
        `${threadPrefix(profileId)}${threadId}`,
        JSON.stringify(thread),
      );
      storage.set(`${stampPrefix(profileId)}${threadId}`, stamp);
      emit();
    },
    retainThreads(profileId, threadIds) {
      const prefixes = [threadPrefix(profileId), stampPrefix(profileId)];
      let removed = false;
      for (const key of storage.getAllKeys()) {
        const prefix = prefixes.find((candidate) => key.startsWith(candidate));
        if (prefix === undefined) continue;
        if (threadIds.has(key.slice(prefix.length))) continue;
        remove(key);
        removed = true;
      }
      if (removed) emit();
    },
    readOpenedThreadIds,
    noteOpenedThread(profileId, threadId) {
      const opened = readOpenedThreadIds(profileId);
      if (opened[0] === threadId) return;
      const next = [threadId, ...opened.filter((id) => id !== threadId)];
      storage.set(
        openedKey(profileId),
        JSON.stringify(next.slice(0, OPENED_THREAD_LIMIT)),
      );
    },
    removeProfile(profileId) {
      const prefix = profilePrefix(profileId);
      for (const key of storage.getAllKeys()) {
        if (key.startsWith(prefix)) remove(key);
      }
      emit();
    },
    clearAll() {
      storage.clearAll();
      parsedByKey.clear();
      emit();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
