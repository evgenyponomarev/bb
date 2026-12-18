import { Paths } from "expo-file-system";
import { createMMKV } from "react-native-mmkv";
import {
  createThreadCacheStore,
  createThreadCacheSync,
  type ThreadCacheStore,
  type ThreadCacheSync,
} from "../thread-cache";

let store: ThreadCacheStore | null = null;
let sync: ThreadCacheSync | null = null;

export function getThreadCacheStore(): ThreadCacheStore {
  store ??= createThreadCacheStore(
    createMMKV({
      id: "bb.thread-cache",
      path: decodeURIComponent(Paths.cache.uri.replace(/^file:\/\//u, "")),
    }),
  );
  return store;
}

export function getThreadCacheSync(): ThreadCacheSync {
  sync ??= createThreadCacheSync({ store: getThreadCacheStore() });
  return sync;
}
