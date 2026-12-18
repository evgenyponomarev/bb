import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useEffectEvent, useState } from "react";
import { BackHandler, StyleSheet, View } from "react-native";
import Animated, { FadeOut } from "react-native-reanimated";
import { formatRelativeTime } from "@/lib/relative-time";
import type { StartupState } from "@/lib/shell";
import type { CachedThreadList, CachedThreadSummary } from "@/lib/thread-cache";
import { useTheme } from "@/theme";
import { Button, Spinner, Text } from "@/ui";
import { SavedThreadList } from "./SavedThreadList";
import { SavedThreadReader } from "./SavedThreadReader";
import { StartupHeader, type StartupStatus } from "./StartupHeader";
import { useSavedThread } from "./use-saved-threads";

const CLOCK_TICK_MS = 30_000;
const HAND_OVER_FADE_MS = 150;

export interface StartupScreenProps {
  profileId: string;
  serverLabel: string;
  state: StartupState;
  held: boolean;
  list: CachedThreadList | null;
  threadId: string | null;
  onOpenThread: (thread: CachedThreadSummary) => void;
  onBack: () => void;
  onGoLive: () => void;
  onRetry: () => void;
  onOpenSettings: () => void;
  onScrollOffset: (offset: number) => void;
  onLayout: () => void;
}

function Notice({
  title,
  detail,
  onRetry,
}: {
  title: string;
  detail: string;
  onRetry: () => void;
}) {
  return (
    <View
      className="flex-1 items-center justify-center gap-3 p-6"
      testID="startup-offline"
    >
      <Text className="text-center text-base font-semibold">{title}</Text>
      <Text className="text-center text-sm text-muted-foreground">
        {detail}
      </Text>
      <Button onPress={onRetry} testID="startup-retry">
        Try again
      </Button>
    </View>
  );
}

function SavedThreadBody({
  profileId,
  threadId,
  onScrollOffset,
}: Pick<StartupScreenProps, "profileId" | "onScrollOffset"> & {
  threadId: string;
}) {
  const saved = useSavedThread(profileId, threadId);
  if (saved === null || saved.entries.length === 0) {
    return (
      <View className="flex-1 items-center justify-center p-6">
        <Text tone="muted" testID="startup-thread-unsaved">
          Not saved on this phone
        </Text>
      </View>
    );
  }
  return (
    <SavedThreadReader
      key={threadId}
      entries={saved.entries}
      onScrollOffset={onScrollOffset}
    />
  );
}

export function StartupScreen({
  profileId,
  serverLabel,
  state,
  held,
  list,
  threadId,
  onOpenThread,
  onBack,
  onGoLive,
  onRetry,
  onOpenSettings,
  onScrollOffset,
  onLayout,
}: StartupScreenProps) {
  const { tokens } = useTheme();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), CLOCK_TICK_MS);
    return () => clearInterval(timer);
  }, []);

  const releaseHold = useEffectEvent(() => onScrollOffset(0));
  useEffect(() => () => releaseHold(), []);

  const showsThread = threadId !== null;
  useFocusEffect(
    useCallback(() => {
      if (!showsThread) return;
      const subscription = BackHandler.addEventListener(
        "hardwareBackPress",
        () => {
          onBack();
          return true;
        },
      );
      return () => subscription.remove();
    }, [onBack, showsThread]),
  );

  const status: StartupStatus = held
    ? { kind: "ready" }
    : state.kind === "offline"
      ? {
          kind: "offline",
          savedLabel:
            list === null ? null : formatRelativeTime(list.savedAt, now),
        }
      : { kind: "connecting" };
  const thread =
    threadId === null
      ? null
      : (list?.threads.find((candidate) => candidate.id === threadId) ?? null);

  return (
    <Animated.View
      exiting={FadeOut.duration(HAND_OVER_FADE_MS)}
      style={[StyleSheet.absoluteFill, { backgroundColor: tokens.background }]}
      onLayout={onLayout}
      testID="startup-screen"
    >
      <StartupHeader
        title={thread?.title ?? serverLabel}
        status={status}
        onBack={threadId === null ? null : onBack}
        onGoLive={onGoLive}
        onOpenSettings={onOpenSettings}
      />
      {threadId !== null ? (
        <SavedThreadBody
          profileId={profileId}
          threadId={threadId}
          onScrollOffset={onScrollOffset}
        />
      ) : list !== null && list.threads.length > 0 ? (
        <SavedThreadList
          threads={list.threads}
          now={now}
          onOpenThread={onOpenThread}
          onScrollOffset={onScrollOffset}
        />
      ) : state.kind === "offline" ? (
        <Notice title={state.title} detail={state.detail} onRetry={onRetry} />
      ) : (
        <View className="flex-1 items-center justify-center">
          <Spinner />
        </View>
      )}
    </Animated.View>
  );
}
