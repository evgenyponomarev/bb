import { memo, useMemo } from "react";
import {
  FlatList,
  Linking,
  ScrollView,
  Text as RNText,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { isExternallyOpenable } from "@/lib/shell";
import type { CachedThreadEntry } from "@/lib/thread-cache";
import {
  parseMarkdownBlocks,
  parseMarkdownSpans,
  type MarkdownBlock,
} from "@/lib/thread-cache/markdown-blocks";
import { useTheme } from "@/theme";
import { resolveFont } from "@/theme/fonts";
import { Text } from "@/ui";

function MarkdownText({
  text,
  heading = false,
}: {
  text: string;
  heading?: boolean;
}) {
  const { tokens } = useTheme();
  return (
    <Text
      variant="bodyLarge"
      weight={heading ? "semibold" : undefined}
      className="shrink"
      selectable
    >
      {parseMarkdownSpans(text).map((span, index) => {
        const { url } = span;
        switch (span.style) {
          case "plain":
            return span.text;
          case "strong":
            return (
              <RNText key={index} style={resolveFont({ weight: "semibold" })}>
                {span.text}
              </RNText>
            );
          case "emphasis":
            return (
              <RNText key={index} style={{ fontStyle: "italic" }}>
                {span.text}
              </RNText>
            );
          case "code":
            return (
              <RNText
                key={index}
                style={[
                  resolveFont({ mono: true }),
                  { fontSize: 15, backgroundColor: tokens.surfaceRecessed },
                ]}
              >
                {span.text}
              </RNText>
            );
          case "link":
            return url !== undefined && isExternallyOpenable(url) ? (
              <RNText
                key={index}
                accessibilityRole="link"
                style={{ color: tokens.primary }}
                onPress={() => {
                  void Linking.openURL(url).catch(() => undefined);
                }}
              >
                {span.text}
              </RNText>
            ) : (
              span.text
            );
        }
      })}
    </Text>
  );
}

function MarkdownBlockView({ block }: { block: MarkdownBlock }) {
  switch (block.kind) {
    case "paragraph":
      return <MarkdownText text={block.text} />;
    case "heading":
      return <MarkdownText text={block.text} heading />;
    case "list-item":
      return (
        <View
          className="flex-row gap-2"
          style={{ paddingLeft: block.indent * 16 }}
        >
          <Text variant="bodyLarge" tone="muted">
            {block.marker}
          </Text>
          <MarkdownText text={block.text} />
        </View>
      );
    case "quote":
      return (
        <View className="border-l-2 border-border pl-3">
          <MarkdownText text={block.text} />
        </View>
      );
    case "code":
      return (
        <ScrollView
          horizontal
          className="rounded-md bg-surface-recessed"
          style={{ flexGrow: 0 }}
          contentContainerStyle={{ padding: 12 }}
        >
          <Text mono variant="footnote" selectable>
            {block.text}
          </Text>
        </ScrollView>
      );
  }
}

function Markdown({ text }: { text: string }) {
  const blocks = useMemo(() => parseMarkdownBlocks(text), [text]);
  return (
    <View className="gap-2">
      {blocks.map((block, index) => (
        <MarkdownBlockView key={index} block={block} />
      ))}
    </View>
  );
}

const Entry = memo(function Entry({ entry }: { entry: CachedThreadEntry }) {
  switch (entry.kind) {
    case "user":
      return (
        <View className="max-w-[85%] self-end rounded-xl bg-surface-recessed px-4 py-2.5">
          <Text variant="bodyLarge" selectable>
            {entry.text}
          </Text>
        </View>
      );
    case "assistant":
      return <Markdown text={entry.text} />;
    case "activity":
      return (
        <Text variant="footnote" tone="muted" numberOfLines={1}>
          {entry.text}
        </Text>
      );
    case "error":
      return (
        <Text variant="body" tone="destructive" selectable>
          {entry.text}
        </Text>
      );
  }
});

export function SavedThreadReader({
  entries,
  onScrollOffset,
}: {
  entries: readonly CachedThreadEntry[];
  onScrollOffset: (offset: number) => void;
}) {
  const insets = useSafeAreaInsets();
  const newestFirst = useMemo(() => [...entries].reverse(), [entries]);
  return (
    <FlatList
      inverted
      data={newestFirst}
      keyExtractor={(entry) => entry.id}
      renderItem={({ item }) => (
        <View className="px-4 py-2.5">
          <Entry entry={item} />
        </View>
      )}
      contentContainerStyle={{
        flexGrow: 1,
        justifyContent: "flex-end",
        paddingTop: insets.bottom + 16,
        paddingBottom: 8,
      }}
      initialNumToRender={8}
      scrollEventThrottle={100}
      onScroll={(event) => onScrollOffset(event.nativeEvent.contentOffset.y)}
      testID="startup-thread-reader"
    />
  );
}
