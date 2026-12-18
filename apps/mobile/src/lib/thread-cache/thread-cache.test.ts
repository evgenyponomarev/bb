import { PERSONAL_PROJECT_ID, type ThreadListEntry } from "@bb/domain";
import type {
  ChangedMessage,
  SidebarBootstrapResponse,
  TimelineRow,
} from "@bb/server-contract";
import { makeThreadListEntry } from "@bb/test-helpers/domain-fixtures";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CACHED_ENTRY_LIMIT,
  CACHED_ENTRY_TEXT_LIMIT,
  projectThread,
  projectThreadList,
} from "./project-threads";
import {
  createMemoryThreadCacheStorage,
  createThreadCacheStore,
  OPENED_THREAD_LIMIT,
} from "./thread-cache-store";
import {
  CACHE_REFRESH_DEBOUNCE_MS,
  CACHED_THREAD_LIMIT,
  createThreadCacheSync,
  type ThreadCacheClient,
} from "./thread-cache-sync";

type Project = SidebarBootstrapResponse["personalProject"];

function project(
  id: string,
  name: string,
  threads: ThreadListEntry[],
): Project {
  return { id, name, threads } as Project;
}

function bootstrap(
  threads: ThreadListEntry[],
  personalThreads: ThreadListEntry[] = [],
): SidebarBootstrapResponse {
  return {
    sections: [],
    projects: [project("proj_test", "bb", threads)],
    personalProject: project(PERSONAL_PROJECT_ID, "Personal", personalThreads),
  };
}

function entry(
  id: string,
  at: number,
  overrides: Parameters<typeof makeThreadListEntry>[0] = {},
): ThreadListEntry {
  return makeThreadListEntry({
    id,
    title: id,
    latestAttentionAt: at,
    updatedAt: at,
    lastReadAt: at,
    ...overrides,
  });
}

function rowBase(id: string, sequence: number) {
  return {
    id,
    threadId: "thr",
    turnId: "turn",
    sourceSeqStart: sequence,
    sourceSeqEnd: sequence,
    startedAt: sequence,
    createdAt: sequence,
  };
}

function userRow(id: string, sequence: number, text: string): TimelineRow {
  return {
    ...rowBase(id, sequence),
    kind: "conversation",
    messageSeq: sequence,
    role: "user",
    initiator: "user",
    senderThreadId: null,
    systemMessageKind: "unlabeled",
    systemMessageSubject: null,
    text,
    mentions: [],
    attachments: null,
    turnRequest: { isGrouped: false, kind: "message", status: "accepted" },
  };
}

function assistantRow(id: string, sequence: number, text: string): TimelineRow {
  return {
    ...rowBase(id, sequence),
    kind: "conversation",
    messageSeq: sequence,
    role: "assistant",
    text,
    attachments: null,
    turnRequest: null,
  };
}

function turnRow(id: string, sequence: number): TimelineRow {
  return {
    ...rowBase(id, sequence),
    kind: "turn",
    turnId: id,
    status: "completed",
    summaryCount: 4,
    completedAt: sequence + 61_000,
    children: null,
  };
}

describe("projectThreadList", () => {
  it("keeps the home screen's order, nesting, project names, and markers", () => {
    const list = projectThreadList(
      bootstrap(
        [
          entry("old", 10),
          entry("child", 50, { parentThreadId: "old", lastReadAt: null }),
          entry("asks", 40, { hasPendingInteraction: true }),
          entry("broken", 30, { status: "error", lastReadAt: 1 }),
          entry("secret", 99, { visibility: "hidden" }),
          entry("untitled", 20, { title: " ", titleFallback: "Fallback" }),
        ],
        [entry("loose", 60, { projectId: PERSONAL_PROJECT_ID })],
      ),
      1_000,
    );

    expect(
      list.threads.map((thread) => [
        thread.id,
        thread.title,
        thread.projectName,
        thread.depth,
        thread.marker,
      ]),
    ).toEqual([
      ["loose", "loose", null, 0, "none"],
      ["asks", "asks", "bb", 0, "needs-input"],
      ["broken", "broken", "bb", 0, "error"],
      ["untitled", "Fallback", "bb", 0, "none"],
      ["old", "old", "bb", 0, "none"],
      ["child", "child", "bb", 1, "unread"],
    ]);
  });
});

describe("projectThread", () => {
  it("keeps messages and folds the work between them into one line", () => {
    const thread = projectThread(
      [
        userRow("u1", 1, "Ship it"),
        turnRow("t1", 2),
        turnRow("t2", 3),
        assistantRow("a1", 4, "Done"),
        assistantRow("blank", 5, "  "),
      ],
      1_000,
    );

    expect(thread.entries.map(({ kind }) => kind)).toEqual([
      "user",
      "activity",
      "assistant",
    ]);
    expect(thread.entries[1]?.text).toMatch(/1m/u);
  });

  it("keeps the newest messages and shortens very long ones", () => {
    const rows = Array.from({ length: CACHED_ENTRY_LIMIT + 5 }, (_, index) =>
      userRow(`u${index}`, index, "x".repeat(CACHED_ENTRY_TEXT_LIMIT + 1)),
    );
    const { entries } = projectThread(rows, 1_000);
    expect(entries).toHaveLength(CACHED_ENTRY_LIMIT);
    expect(entries.at(-1)?.id).toBe(`u${CACHED_ENTRY_LIMIT + 4}`);
    expect(entries[0]?.text).toBe(`${"x".repeat(CACHED_ENTRY_TEXT_LIMIT)}…`);
  });
});

describe("createThreadCacheStore", () => {
  it("survives a restart, returns stable snapshots, and isolates servers", () => {
    const storage = createMemoryThreadCacheStorage();
    const list = projectThreadList(bootstrap([entry("a", 1)]), 1_000);
    createThreadCacheStore(storage).writeList("p1", list);
    createThreadCacheStore(storage).writeList("p2", list);

    const store = createThreadCacheStore(storage);
    expect(store.readList("p1")).toEqual(list);
    expect(store.readList("p1")).toBe(store.readList("p1"));

    store.removeProfile("p1");
    expect(store.readList("p1")).toBeNull();
    expect(store.readList("p2")).toEqual(list);
  });

  it("treats damaged data as nothing saved", () => {
    const storage = createMemoryThreadCacheStorage();
    const store = createThreadCacheStore(storage);
    storage.set("v1/p1/list", "{");
    storage.set("v1/p1/thread/a", JSON.stringify({ entries: "no" }));
    expect(store.readList("p1")).toBeNull();
    expect(store.readThread("p1", "a")).toBeNull();
  });
});

describe("createThreadCacheSync", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function setup(initial: ThreadListEntry[]) {
    let threads = initial;
    const listeners = new Set<(message: ChangedMessage) => void>();
    const sidebarBootstrap = vi.fn(async () => bootstrap(threads));
    const timeline = vi.fn(async ({ threadId }: { threadId: string }) => ({
      rows: [assistantRow("a1", 1, `Reply in ${threadId}`)],
    }));
    const client = {
      sdk: { projects: { sidebarBootstrap }, threads: { timeline } },
      realtime: {
        subscribe: vi.fn(),
        unsubscribe: vi.fn(),
        onChanged(listener: (message: ChangedMessage) => void) {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
      },
    } as unknown as ThreadCacheClient;
    const store = createThreadCacheStore(createMemoryThreadCacheStorage());
    return {
      client,
      store,
      sync: createThreadCacheSync({ store, now: () => 1_000 }),
      sidebarBootstrap,
      timeline,
      fetchedThreadIds: () =>
        timeline.mock.calls.map(([{ threadId }]) => threadId),
      setThreads(next: ThreadListEntry[]) {
        threads = next;
      },
      async change(changes: string[]) {
        for (const listener of listeners) {
          listener({
            type: "changed",
            entity: "thread",
            changes,
          } as ChangedMessage);
        }
        await vi.advanceTimersByTimeAsync(CACHE_REFRESH_DEBOUNCE_MS);
      },
    };
  }

  it("saves the list and recent threads, then refetches only what changed", async () => {
    const test = setup([entry("a", 2), entry("b", 1)]);
    test.sync.start("p1", test.client);
    await vi.advanceTimersByTimeAsync(0);

    expect(test.fetchedThreadIds()).toEqual(["a", "b"]);
    expect(test.store.readThread("p1", "b")?.entries[0]?.text).toBe(
      "Reply in b",
    );

    test.timeline.mockClear();
    test.setThreads([entry("a", 2), entry("b", 3)]);
    await test.change(["status-changed"]);
    expect(test.fetchedThreadIds()).toEqual(["b"]);

    test.sidebarBootstrap.mockClear();
    await test.change(["events-appended"]);
    expect(test.sidebarBootstrap).not.toHaveBeenCalled();
  });

  it("keeps everything saved when the connection fails mid-refresh", async () => {
    const test = setup([entry("a", 2), entry("b", 1)]);
    const stop = test.sync.start("p1", test.client);
    await vi.advanceTimersByTimeAsync(0);
    stop();

    test.setThreads([entry("a", 5), entry("b", 4)]);
    test.timeline.mockRejectedValue(new TypeError("Network request failed"));
    test.sync.start("p1", test.client);
    await vi.advanceTimersByTimeAsync(0);
    expect(test.store.readThread("p1", "a")?.entries).toHaveLength(1);
    expect(test.store.readThread("p1", "b")?.entries).toHaveLength(1);

    test.sidebarBootstrap.mockRejectedValue(new TypeError("offline"));
    await test.change(["status-changed"]);
    expect(test.store.readList("p1")?.threads).toHaveLength(2);
  });

  it("drops deleted threads but keeps older ones that were opened", async () => {
    const recent = Array.from({ length: CACHED_THREAD_LIMIT }, (_, index) =>
      entry(`recent-${index}`, 1_000 + index),
    );
    const test = setup([...recent, entry("older", 2), entry("oldest", 1)]);
    test.sync.start("p1", test.client);
    await vi.advanceTimersByTimeAsync(0);
    expect(test.store.readThread("p1", "older")).toBeNull();

    test.sync.noteOpened("p1", "older");
    await vi.advanceTimersByTimeAsync(CACHE_REFRESH_DEBOUNCE_MS);
    expect(test.store.readThread("p1", "older")).not.toBeNull();
    expect(test.store.readThread("p1", "oldest")).toBeNull();

    test.setThreads([...recent.slice(1), entry("older", 2)]);
    await test.change(["thread-deleted"]);
    expect(test.store.readThread("p1", "older")).not.toBeNull();
    expect(test.store.readThread("p1", "recent-0")).toBeNull();
  });

  it("writes nothing after it stops", async () => {
    const test = setup([entry("a", 1)]);
    const stop = test.sync.start("p1", test.client);
    stop();
    await vi.advanceTimersByTimeAsync(CACHE_REFRESH_DEBOUNCE_MS);
    expect(test.store.readList("p1")).toBeNull();
  });

  it("remembers a bounded number of opened threads, newest first", () => {
    const { store } = setup([]);
    for (let index = 0; index < OPENED_THREAD_LIMIT + 2; index += 1) {
      store.noteOpenedThread("p1", `t${index}`);
    }
    store.noteOpenedThread("p1", "t5");
    const opened = store.readOpenedThreadIds("p1");
    expect(opened).toHaveLength(OPENED_THREAD_LIMIT);
    expect(opened.slice(0, 2)).toEqual(["t5", `t${OPENED_THREAD_LIMIT + 1}`]);
  });
});
