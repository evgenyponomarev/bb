import { FlatList, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { formatRelativeTime } from "@/lib/relative-time";
import type { CachedThreadSummary } from "@/lib/thread-cache";
import { useTheme } from "@/theme";
import { Text } from "@/ui";

const ROW_HEIGHT = 60;
const MAX_INDENT_DEPTH = 4;

const MARKER_LABEL: Record<CachedThreadSummary["marker"], string | null> = {
  none: null,
  unread: "Unread",
  "needs-input": "Needs input",
  error: "Failed",
};

function ThreadRow({
  thread,
  now,
  onPress,
}: {
  thread: CachedThreadSummary;
  now: number;
  onPress: () => void;
}) {
  const { tokens } = useTheme();
  const markerColor = {
    none: undefined,
    unread: tokens.primary,
    "needs-input": tokens.warningText,
    error: tokens.destructiveText,
  }[thread.marker];
  const metadata = [
    thread.projectName,
    formatRelativeTime(thread.latestAttentionAt, now),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[thread.title, metadata, MARKER_LABEL[thread.marker]]
        .filter(Boolean)
        .join(", ")}
      onPress={onPress}
      testID={`startup-thread-${thread.id}`}
      className="flex-row items-center gap-3 pr-4 active:bg-state-active"
      style={{
        height: ROW_HEIGHT,
        paddingLeft: 16 + Math.min(thread.depth, MAX_INDENT_DEPTH) * 16,
      }}
    >
      <View className="min-w-0 flex-1 gap-0.5">
        <Text variant="bodyLarge" weight="medium" numberOfLines={1}>
          {thread.title}
        </Text>
        <Text variant="footnote" tone="muted" numberOfLines={1}>
          {metadata}
        </Text>
      </View>
      {markerColor === undefined ? null : (
        <View
          className="h-2 w-2 rounded-full"
          style={{ backgroundColor: markerColor }}
        />
      )}
    </Pressable>
  );
}

export function SavedThreadList({
  threads,
  now,
  onOpenThread,
  onScrollOffset,
}: {
  threads: readonly CachedThreadSummary[];
  now: number;
  onOpenThread: (thread: CachedThreadSummary) => void;
  onScrollOffset: (offset: number) => void;
}) {
  const insets = useSafeAreaInsets();
  return (
    <FlatList
      data={threads}
      keyExtractor={(thread) => thread.id}
      getItemLayout={(_, index) => ({
        length: ROW_HEIGHT,
        offset: ROW_HEIGHT * index,
        index,
      })}
      renderItem={({ item }) => (
        <ThreadRow thread={item} now={now} onPress={() => onOpenThread(item)} />
      )}
      contentContainerStyle={{
        paddingTop: 8,
        paddingBottom: insets.bottom + 16,
      }}
      scrollEventThrottle={100}
      onScroll={(event) => onScrollOffset(event.nativeEvent.contentOffset.y)}
      testID="startup-thread-list"
    />
  );
}
