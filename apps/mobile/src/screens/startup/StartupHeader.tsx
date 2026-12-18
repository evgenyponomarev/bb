import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "@/theme";
import { Button, Icon, Spinner, Text, type IconName } from "@/ui";

export type StartupStatus =
  | { kind: "connecting" }
  | { kind: "offline"; savedLabel: string | null }
  | { kind: "ready" };

function HeaderButton({
  icon,
  label,
  onPress,
  testID,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  testID: string;
}) {
  const { tokens } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      testID={testID}
      className="h-11 w-11 items-center justify-center rounded-full active:bg-state-active"
    >
      <Icon name={icon} size={20} color={tokens.foreground} />
    </Pressable>
  );
}

function statusText(status: StartupStatus): string {
  switch (status.kind) {
    case "connecting":
      return "Connecting…";
    case "offline":
      return status.savedLabel === null
        ? "Offline · retrying"
        : `Offline · saved ${status.savedLabel}`;
    case "ready":
      return "Connected";
  }
}

export function StartupHeader({
  title,
  status,
  onBack,
  onGoLive,
  onOpenSettings,
}: {
  title: string;
  status: StartupStatus;
  onBack: (() => void) | null;
  onGoLive: () => void;
  onOpenSettings: () => void;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View
      className="border-b border-border-hairline bg-background"
      style={{ paddingTop: insets.top }}
    >
      <View className="min-h-[52px] flex-row items-center px-2 pb-1">
        {onBack ? (
          <HeaderButton
            icon="ChevronLeft"
            label="Back to threads"
            onPress={onBack}
            testID="startup-back"
          />
        ) : null}
        <View className="min-w-0 flex-1 px-2">
          <Text variant="headline" numberOfLines={1}>
            {title}
          </Text>
          <View
            className="flex-row items-center gap-1.5"
            accessibilityLiveRegion="polite"
          >
            {status.kind === "ready" ? null : (
              <View style={{ width: 12, transform: [{ scale: 0.6 }] }}>
                <Spinner />
              </View>
            )}
            <Text
              variant="footnote"
              tone="muted"
              numberOfLines={1}
              testID="startup-status"
            >
              {statusText(status)}
            </Text>
          </View>
        </View>
        {status.kind === "ready" ? (
          <Button size="sm" onPress={onGoLive} testID="startup-go-live">
            Go live
          </Button>
        ) : null}
        <HeaderButton
          icon="Settings"
          label="Device settings"
          onPress={onOpenSettings}
          testID="startup-settings"
        />
      </View>
    </View>
  );
}
