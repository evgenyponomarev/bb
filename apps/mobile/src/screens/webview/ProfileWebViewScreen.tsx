import {
  MOBILE_BRIDGE_VERSION,
  buildBridgeInjectionScript,
  type NativeShellHandshake,
} from "@bb/mobile-bridge";
import Constants from "expo-constants";
import { nativeApplicationVersion, nativeBuildVersion } from "expo-application";
import CookieManager from "@react-native-cookies/cookies";
import {
  Redirect,
  useFocusEffect,
  useLocalSearchParams,
  useRouter,
} from "expo-router";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import { AppState, BackHandler, Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebViewKeyboardFrame } from "./WebViewKeyboardFrame";
import { WebView, type WebViewProps } from "react-native-webview";
import {
  getThreadLocationPath,
  parseThreadLocationPath,
  stripRoutePathSuffix,
} from "@bb/client-core";
import { revealApp, useProfiles } from "@/app-shell";
import {
  getDeviceAccessStore,
  getDeviceAuthRegistry,
  getThreadCacheStore,
  getThreadCacheSync,
  nativeDeviceCrypto,
  nativeSessionCache,
} from "@/lib/native";
import { adoptDirectDevice } from "@/lib/profiles";
import { isConnectAnchorRoute } from "@/lib/routes";
import { describeThisDevice } from "@/lib/device-label";
import { createMobileFetch } from "@/lib/sdk/mobile-fetch";
import {
  allowsSubframeLoad,
  bridgeServersForProfiles,
  buildShellUrl,
  canSwitchToProfile,
  isExternallyOpenable,
  isShellNavigation,
  resolveOpenWindowAction,
  resolveShellLoadPath,
  resolveShellOpen,
  resolveShellScreenState,
  resolveRetryPhase,
  resolveStartupState,
  revealsShellFailure,
  SHELL_ORIGIN_WHITELIST,
  shellPathFromUrl,
  shouldReloadForSession,
  subscribeToShellCommands,
  type ShellLoadPhase,
  type StartupState,
} from "@/lib/shell";
import {
  addServerHref,
  firstParam,
  settingsSectionHref,
} from "@/screens/shell/hrefs";
import { StartupScreen, useSavedThreadList } from "@/screens/startup";
import { useTheme } from "@/theme";
import { Button, EmptyStatePanel, Text, toast } from "@/ui";
import { describeError } from "@/lib/describe-error";
import { Linking } from "react-native";
import { useShellAutoRetry } from "./useShellAutoRetry";
import { useShellBridge } from "./useShellBridge";
import { getActiveProfileConnector } from "@/app-shell/connector";
import {
  SHELL_NATIVE_DOWNLOADS_SUPPORTED,
  useShellFileSaver,
} from "./useShellFileSaver";

const APP_VERSION =
  nativeApplicationVersion ?? String(Constants.expoConfig?.version ?? "0.0.0");
const ANDROID_VERSION_CODE = Number(nativeBuildVersion);

const IDLE_SESSION = { status: "idle" } as const;
const LOADING_PHASE: ShellLoadPhase = { kind: "loading" };
const PAGE_REPORT_GRACE_MS = 4_000;
const HAND_OVER_DELAY_MS = 150;
const HELD_SCROLL_OFFSET = 60;
const STALLED_STATE: OfflineState = {
  kind: "offline",
  title: "Cannot reach this server",
  detail: "The server is not answering.",
};

type OfflineState = Extract<StartupState, { kind: "offline" }>;

const adoptionFetch = createMobileFetch((input, init) => fetch(input, init));

export function ProfileWebViewScreen() {
  const { tokens } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ profileId?: string; path?: string }>();
  const {
    status,
    profiles,
    activeProfile,
    connection,
    setActiveProfile,
    updateProfile,
  } = useProfiles();

  const requestedProfileId = firstParam(params.profileId);
  const requestedPath = firstParam(params.path);

  const profile = activeProfile;
  const activeServerUrl =
    profile === null
      ? null
      : connection !== null && connection.profile.id === profile.id
        ? connection.client.serverUrl
        : profile.serverUrl;
  const usingConnectRoute =
    profile !== null &&
    activeServerUrl !== null &&
    isConnectAnchorRoute(profile, activeServerUrl);
  const session = connection?.session ?? IDLE_SESSION;
  const webViewRef = useRef<WebView>(null);
  const canGoBack = useRef(false);
  const pageNavigates = useRef(false);
  const loadScope =
    profile === null || activeServerUrl === null
      ? null
      : `${profile.id}#${activeServerUrl}`;
  const [loadState, setLoadState] = useState<{
    scope: string | null;
    phase: ShellLoadPhase;
  }>({ scope: null, phase: LOADING_PHASE });
  const load: ShellLoadPhase =
    loadState.scope === loadScope ? loadState.phase : LOADING_PHASE;
  const setLoad = useCallback(
    (next: ShellLoadPhase | ((previous: ShellLoadPhase) => ShellLoadPhase)) => {
      setLoadState((previous) => {
        const current =
          previous.scope === loadScope ? previous.phase : LOADING_PHASE;
        const phase = typeof next === "function" ? next(current) : next;
        return { scope: loadScope, phase };
      });
    },
    [loadScope],
  );
  const [reloadKey, setReloadKey] = useState(0);
  const [openPath, setOpenPath] = useState<string | null>(null);
  const [visited, setVisited] = useState<{
    profileId: string;
    path: string;
  } | null>(null);
  const liveKey = `${loadScope}#${reloadKey}`;
  const [handedOverKey, setHandedOverKey] = useState<string | null>(null);
  const [startupSelection, setStartupSelection] = useState<{
    profileId: string;
    path: string;
  } | null>(null);
  const [heldByReader, setHeldByReader] = useState(false);
  const [lastOffline, setLastOffline] = useState<{
    profileId: string;
    state: OfflineState;
  } | null>(null);
  const savedThreads = useSavedThreadList(profile?.id ?? null);

  useEffect(() => {
    canGoBack.current = false;
    pageNavigates.current = false;
  }, [loadScope, reloadKey]);

  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== "android") return;
      const subscription = BackHandler.addEventListener(
        "hardwareBackPress",
        () => {
          if (!canGoBack.current || webViewRef.current === null) return false;
          webViewRef.current.goBack();
          return true;
        },
      );
      return () => subscription.remove();
    }, []),
  );

  const visitedPath =
    visited !== null && visited.profileId === profile?.id ? visited.path : null;
  const loadPath = resolveShellLoadPath({ openPath, visitedPath });
  const sourceUrl =
    profile === null || activeServerUrl === null
      ? null
      : buildShellUrl(activeServerUrl, loadPath);

  const rememberPath = useCallback(
    (path: string) => {
      if (profile === null) return;
      setVisited((previous) =>
        previous !== null &&
        previous.profileId === profile.id &&
        previous.path === path
          ? previous
          : { profileId: profile.id, path },
      );
      const threadId = threadIdForPath(path);
      if (threadId !== null) {
        getThreadCacheSync().noteOpened(profile.id, threadId);
      }
    },
    [profile],
  );

  const openDeviceSettings = useCallback(() => {
    router.push(settingsSectionHref("device"));
  }, [router]);

  const onFileDownload = useShellFileSaver();

  const voiceServerUrl =
    Platform.OS === "ios" && activeServerUrl?.startsWith("https://")
      ? activeServerUrl
      : null;
  const bridge = useShellBridge(webViewRef, {
    voiceServerUrl,
    onReady: (path) => {
      setLoad({ kind: "ready" });
      setOpenPath(null);
      revealApp();
      rememberPath(path);
    },
    onPath: rememberPath,
    onCapabilities: (capabilities) => {
      pageNavigates.current = capabilities.includes("navigate");
    },
    onOpenNative: (screen) => {
      if (screen === "device-settings") openDeviceSettings();
      if (screen === "add-server") router.push("/settings/servers/add");
    },
    onRenewSession: () => getActiveProfileConnector().renewBrowserSession(),
    onAdoptDevice: async (code) => {
      if (profile?.mode !== "direct" || profile.access !== null) return false;
      const device = await adoptDirectDevice({
        serverUrl: profile.serverUrl,
        code,
        label: `bb mobile on ${describeThisDevice()}`,
        crypto: nativeDeviceCrypto,
        fetchImpl: adoptionFetch,
        store: getDeviceAccessStore(),
      });
      if (device === null) return false;
      const access = { credentialId: device.credentialId };
      await getDeviceAuthRegistry().forProfile({ ...profile, access });
      await updateProfile(profile.id, { access });
      return true;
    },
    onSwitchServer: (id) => {
      if (!canSwitchToProfile(profiles, activeProfile?.id ?? null, id)) return;
      router.setParams({ profileId: undefined, path: undefined });
      setActiveProfile(id).catch((error: unknown) => {
        toast.error("Could not switch server", {
          description: describeError(error),
        });
      });
    },
  });

  const openRequest = useEffectEvent(
    (profileId: string | undefined, path: string | undefined) => {
      setStartupSelection(null);
      setHeldByReader(false);
      const switchingProfile =
        profileId !== undefined &&
        profileId !== activeProfile?.id &&
        profiles.some((candidate) => candidate.id === profileId);
      if (switchingProfile) void setActiveProfile(profileId);
      if (path === undefined || path.length === 0) return;
      const action = resolveShellOpen({
        switchingProfile,
        load,
        pageNavigates: pageNavigates.current,
      });
      if (action === "navigate") {
        bridge.send({ type: "navigate", path });
        rememberPath(path);
        return;
      }
      setOpenPath(path);
      if (switchingProfile) return;
      setLoad({ kind: "loading" });
      setReloadKey((value) => value + 1);
    },
  );

  useEffect(() => {
    if (status !== "ready") return;
    if (requestedProfileId === undefined && requestedPath === undefined) {
      return;
    }
    router.setParams({ profileId: undefined, path: undefined });
    openRequest(requestedProfileId, requestedPath);
  }, [requestedPath, requestedProfileId, router, status]);

  const servers = useMemo(
    () => bridgeServersForProfiles(profiles, activeProfile?.id ?? null),
    [activeProfile?.id, profiles],
  );
  const hasSentServers = useRef(false);
  useEffect(() => {
    if (!hasSentServers.current) {
      hasSentServers.current = true;
      return;
    }
    bridge.send({ type: "servers", servers });
  }, [bridge, servers]);

  const profileId = profile?.id ?? null;
  const connectProfileId = profile?.mode === "connect" ? profile.id : null;
  useEffect(
    () =>
      subscribeToShellCommands((command) => {
        if (command.kind === "clear-website-data") {
          webViewRef.current?.clearCache(true);
          void CookieManager.clearAll(false);
          void CookieManager.clearAll(true);
          if (connectProfileId !== null) {
            void nativeSessionCache.clear(connectProfileId);
          }
          if (profileId !== null) {
            getThreadCacheStore().removeProfile(profileId);
          }
        }
        setLoad({ kind: "loading" });
        setReloadKey((value) => value + 1);
      }),
    [connectProfileId, profileId, setLoad],
  );

  const safeArea = useMemo(
    () => ({
      top: insets.top,
      right: insets.right,
      bottom: insets.bottom,
      left: insets.left,
    }),
    [insets.bottom, insets.left, insets.right, insets.top],
  );
  const hasSentHandshake = useRef(false);
  useEffect(() => {
    if (!hasSentHandshake.current) {
      hasSentHandshake.current = true;
      return;
    }
    bridge.send({ type: "safe-area", safeArea });
  }, [bridge, safeArea]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") bridge.send({ type: "resume" });
    });
    return () => subscription.remove();
  }, [bridge]);

  const previousSession = useRef(session);
  useEffect(() => {
    if (
      shouldReloadForSession(previousSession.current, session, Date.now(), load)
    ) {
      setReloadKey((value) => value + 1);
      setLoad({ kind: "loading" });
    }
    previousSession.current = session;
  }, [load, session, setLoad]);

  const handshake = useMemo<NativeShellHandshake | null>(() => {
    if (profile === null || sourceUrl === null) return null;
    return {
      bridgeVersion: MOBILE_BRIDGE_VERSION,
      appVersion: APP_VERSION,
      ...(Platform.OS === "android" &&
      Number.isSafeInteger(ANDROID_VERSION_CODE) &&
      ANDROID_VERSION_CODE > 0
        ? { androidVersionCode: ANDROID_VERSION_CODE }
        : {}),
      platform: Platform.OS === "android" ? "android" : "ios",
      profileMode: profile.mode,
      secureContext: sourceUrl.startsWith("https://"),
      safeArea,
      capabilities: [
        "haptic",
        "badge",
        "share",
        "open-external",
        "safe-area",
        "open-native",
        ...(voiceServerUrl ? (["voice-recording"] as const) : []),
      ],
      ...(!usingConnectRoute
        ? {
            deviceAccess:
              profile.mode === "direct" && profile.access === null
                ? ("adopt" as const)
                : ("sign-in" as const),
          }
        : {}),
      ...(SHELL_NATIVE_DOWNLOADS_SUPPORTED
        ? { nativeDownloads: true as const }
        : {}),
    };
  }, [profile, safeArea, sourceUrl, usingConnectRoute, voiceServerUrl]);

  const retry = useCallback(() => {
    setLoad({ kind: "loading" });
    setReloadKey((value) => value + 1);
    getActiveProfileConnector().retryNow();
  }, [setLoad]);

  const screen = resolveShellScreenState({
    storeReady: status === "ready",
    hasAnyProfile: profiles.length > 0,
    hasProfile: profile !== null && sourceUrl !== null,
    requiresSession: usingConnectRoute,
    session,
    load,
  });

  const showsFailure = revealsShellFailure(screen, usingConnectRoute);
  useEffect(() => {
    if (showsFailure) revealApp();
  }, [showsFailure]);

  if (
    screen.kind !== "webview" &&
    (load.kind === "ready" || load.kind === "loaded")
  ) {
    setLoad(LOADING_PHASE);
    setHandedOverKey(null);
  }

  const isLoaded = load.kind === "loaded";
  useEffect(() => {
    if (!isLoaded) return;
    const timer = setTimeout(
      () =>
        setLoad((previous) =>
          previous.kind === "loaded" ? { kind: "ready" } : previous,
        ),
      PAGE_REPORT_GRACE_MS,
    );
    return () => clearTimeout(timer);
  }, [isLoaded, setLoad]);

  const startup = resolveStartupState({
    screen,
    load,
    requiresSession: usingConnectRoute,
    hasSavedThreads: savedThreads !== null && savedThreads.threads.length > 0,
  });
  const pageLive =
    screen.kind === "webview" &&
    screen.serverErrorStatus === null &&
    load.kind === "ready";
  const awaitingHandOver = pageLive && handedOverKey !== liveKey;
  const showsStartup =
    profile !== null && (startup.kind !== "hidden" || awaitingHandOver);

  const knownOffline =
    lastOffline !== null && lastOffline.profileId === profileId
      ? lastOffline.state
      : null;
  if (
    profileId !== null &&
    startup.kind === "offline" &&
    startup.detail !== knownOffline?.detail
  ) {
    setLastOffline({ profileId, state: startup });
  }
  if (pageLive && lastOffline !== null) setLastOffline(null);
  const startupState =
    startup.kind === "connecting" && knownOffline !== null
      ? knownOffline
      : startup;

  const startupPath =
    startupSelection !== null && startupSelection.profileId === profileId
      ? startupSelection.path
      : loadPath;
  const startupThreadId = threadIdForPath(startupPath);
  const openInStartup = (path: string) => {
    if (profileId === null) return;
    setStartupSelection({ profileId, path });
    setHeldByReader(false);
  };

  const showStartupPathInPage = useEffectEvent(() => {
    if (startupPath !== loadPath) openRequest(undefined, startupPath);
  });
  useEffect(() => {
    if (!awaitingHandOver || heldByReader) return;
    let cancel = () => {};
    const timer = setTimeout(() => {
      showStartupPathInPage();
      cancel = bridge.whenSettled(startupPath, () => {
        setStartupSelection(null);
        setHandedOverKey(liveKey);
      });
    }, HAND_OVER_DELAY_MS);
    return () => {
      clearTimeout(timer);
      cancel();
    };
  }, [awaitingHandOver, bridge, heldByReader, liveKey, startupPath]);

  const shellRetry = useShellAutoRetry({
    phase: resolveRetryPhase({ screen, load, startup }),
    onRetry: (reason) => {
      if (reason === "stalled") {
        getActiveProfileConnector().reportLoadFailure();
        if (profileId !== null) {
          setLastOffline({ profileId, state: STALLED_STATE });
        }
      }
      retry();
    },
  });

  if (screen.kind === "no-profile") {
    return <Redirect href="/settings/servers/add" />;
  }

  return (
    <View className="flex-1">
      <View
        className="flex-1"
        accessibilityElementsHidden={showsStartup}
        importantForAccessibility={
          showsStartup ? "no-hide-descendants" : "auto"
        }
      >
        {renderPage()}
      </View>
      {showsStartup && profile !== null ? (
        <StartupScreen
          key={profile.id}
          profileId={profile.id}
          serverLabel={profile.label}
          state={startupState}
          held={awaitingHandOver && heldByReader}
          list={savedThreads}
          threadId={startupThreadId}
          onOpenThread={(thread) => {
            getThreadCacheSync().noteOpened(profile.id, thread.id);
            openInStartup(
              getThreadLocationPath({
                threadId: thread.id,
                projectId: thread.projectId,
              }),
            );
          }}
          onBack={() => openInStartup("/")}
          onGoLive={() => setHeldByReader(false)}
          onRetry={retry}
          onOpenSettings={openDeviceSettings}
          onScrollOffset={(offset) =>
            setHeldByReader(offset > HELD_SCROLL_OFFSET)
          }
          onLayout={revealApp}
        />
      ) : null}
    </View>
  );

  function renderPage(): ReactNode {
    if (screen.kind === "loading" || screen.kind === "no-profile") return null;
    if (screen.kind === "error") {
      return screen.action === "re-pair" ? (
        <View className="flex-1 justify-center p-6" testID="shell-error">
          <EmptyStatePanel>
            <View className="items-center gap-3">
              <Text className="text-center text-base font-semibold">
                {screen.title}
              </Text>
              <Text className="text-center text-sm text-muted-foreground">
                {screen.detail}
              </Text>
              <Button
                testID="shell-repair"
                onPress={() =>
                  router.push(
                    profile === null
                      ? "/settings/servers"
                      : profile.mode === "direct"
                        ? addServerHref({ profileId: profile.id })
                        : `/connect?profileId=${encodeURIComponent(profile.id)}`,
                  )
                }
              >
                Pair again
              </Button>
              <Button
                variant="ghost"
                testID="shell-device-settings"
                onPress={openDeviceSettings}
              >
                Device settings
              </Button>
            </View>
          </EmptyStatePanel>
        </View>
      ) : null;
    }
    if (
      activeServerUrl === null ||
      loadScope === null ||
      sourceUrl === null ||
      handshake === null
    ) {
      return null;
    }
    return (
      <WebViewKeyboardFrame
        style={{ flex: 1, backgroundColor: tokens.background }}
        testID="shell-webview"
      >
        <ShellWebView
          key={`${loadScope}#${reloadKey}`}
          ref={webViewRef}
          initialUrl={sourceUrl}
          style={{ backgroundColor: tokens.background }}
          originWhitelist={SHELL_ORIGIN_WHITELIST}
          sharedCookiesEnabled
          javaScriptEnabled
          domStorageEnabled
          allowsInlineMediaPlayback
          mediaPlaybackRequiresUserAction={false}
          mediaCapturePermissionGrantType="grant"
          hideKeyboardAccessoryView
          allowsBackForwardNavigationGestures={false}
          bounces={false}
          setBuiltInZoomControls={false}
          pullToRefreshEnabled={false}
          automaticallyAdjustContentInsets={false}
          contentInsetAdjustmentBehavior="never"
          webviewDebuggingEnabled={__DEV__}
          injectedJavaScript={
            Platform.OS === "ios"
              ? `(function () {
                const viewport = document.querySelector('meta[name="viewport"]');
                if (viewport) viewport.content += ", maximum-scale=1, user-scalable=no";
              })(); true;`
              : undefined
          }
          injectedJavaScriptBeforeContentLoaded={buildBridgeInjectionScript(
            handshake,
            servers,
          )}
          onMessage={(event) => {
            canGoBack.current = event.nativeEvent.canGoBack;
            bridge.onMessage(event);
          }}
          onShouldStartLoadWithRequest={(request) => {
            if (
              request.isTopFrame === false &&
              allowsSubframeLoad(request.url, activeServerUrl)
            ) {
              return true;
            }
            if (isShellNavigation(request.url, activeServerUrl)) return true;
            if (isExternallyOpenable(request.url)) {
              void Linking.openURL(request.url).catch(() => undefined);
            }
            return false;
          }}
          onFileDownload={
            SHELL_NATIVE_DOWNLOADS_SUPPORTED ? onFileDownload : undefined
          }
          onOpenWindow={
            !SHELL_NATIVE_DOWNLOADS_SUPPORTED
              ? undefined
              : (event) => {
                  const { targetUrl } = event.nativeEvent;
                  switch (resolveOpenWindowAction(targetUrl, activeServerUrl)) {
                    case "save":
                      webViewRef.current?.injectJavaScript(
                        `var link = document.createElement("a");link.href = ${JSON.stringify(targetUrl)};link.download = "";document.body.append(link);link.click();link.remove();true;`,
                      );
                      return;
                    case "navigate":
                      webViewRef.current?.injectJavaScript(
                        `window.location.assign(${JSON.stringify(targetUrl)});true;`,
                      );
                      return;
                    case "external":
                      void Linking.openURL(targetUrl).catch(() => undefined);
                      return;
                    case "ignore":
                      return;
                  }
                }
          }
          onLoadStart={() => {
            pageNavigates.current = false;
            bridge.resetVoice();
          }}
          onNavigationStateChange={(state) => {
            canGoBack.current = state.canGoBack;
            const path = shellPathFromUrl(state.url, activeServerUrl);
            if (path !== null) rememberPath(path);
          }}
          onLoadProgress={() => shellRetry.current?.noteProgress()}
          onLoadEnd={() =>
            setLoad((previous) =>
              previous.kind === "loading" ? { kind: "loaded" } : previous,
            )
          }
          onError={(event) => {
            getActiveProfileConnector().reportLoadFailure();
            setLoad({
              kind: "failed",
              detail: event.nativeEvent.description || "Unknown error",
            });
          }}
          onHttpError={(event) => {
            const { statusCode } = event.nativeEvent;
            if (statusCode >= 400)
              setLoad({ kind: "http-error", status: statusCode });
          }}
          onContentProcessDidTerminate={() => {
            bridge.resetVoice();
            retry();
          }}
          onRenderProcessGone={retry}
        />
        {screen.serverErrorStatus !== null ? (
          <View
            pointerEvents="box-none"
            className="absolute inset-x-0 bottom-0 items-center"
            style={{ paddingBottom: insets.bottom + 16 }}
            testID="shell-server-error"
          >
            <Button
              variant="outline"
              icon="Settings"
              testID="shell-server-error-device-settings"
              onPress={openDeviceSettings}
            >
              Device settings
            </Button>
          </View>
        ) : null}
      </WebViewKeyboardFrame>
    );
  }
}

function threadIdForPath(path: string): string | null {
  return parseThreadLocationPath(stripRoutePathSuffix(path));
}

type ShellWebViewProps = Omit<WebViewProps, "source"> & {
  initialUrl: string;
  ref: Ref<WebView>;
};

function ShellWebView({ initialUrl, ref, ...props }: ShellWebViewProps) {
  const [source] = useState(() => ({ uri: initialUrl }));
  return <WebView {...props} ref={ref} source={source} />;
}
