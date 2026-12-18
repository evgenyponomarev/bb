import { useEffect } from "react";
import { getThreadCacheStore, getThreadCacheSync } from "@/lib/native";
import { useProfiles } from "./ProfilesProvider";
import { useRealtimeConnectionState } from "./useRealtimeState";

export function ThreadCacheSyncHost() {
  const { connection } = useProfiles();
  const connected = useRealtimeConnectionState() === "connected";
  const profileId = connection?.profile.id ?? null;
  const client = connection?.client ?? null;
  const signedOut = connection?.session.status === "auth-required";

  useEffect(() => {
    if (profileId === null || client === null || !connected) return;
    return getThreadCacheSync().start(profileId, client);
  }, [client, connected, profileId]);

  useEffect(() => {
    if (signedOut && profileId !== null) {
      getThreadCacheStore().removeProfile(profileId);
    }
  }, [profileId, signedOut]);

  return null;
}
