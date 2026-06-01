import { useEffect, useState } from "react";
import { SOCKET_EVENTS } from "@playplay/shared";
import type { PlaybackSyncState } from "@playplay/shared";
import { useSocketContext } from "../contexts/SocketContext";

export interface PlaybackProgress {
  currentTime: number;
  duration: number;
  isPlaying: boolean;
  currentSongId: string | null;
}

/**
 * Subscribes to the server's authoritative PLAYBACK_SYNC broadcasts and
 * returns the live position directly. The server is the single source of
 * truth: it extrapolates the position from a wall clock and pushes a fresh
 * value on a fast heartbeat, so clients must NOT interpolate on top of it —
 * doing so double-counts the elapsed time and makes the bar sawtooth. Any
 * client joined to the venue room (patron, display) receives these.
 */
export function usePlaybackProgress(): PlaybackProgress {
  const { socket } = useSocketContext();
  const [sync, setSync] = useState<PlaybackSyncState | null>(null);

  // Listen for authoritative playback state
  useEffect(() => {
    if (!socket) return;
    const onSync = (state: PlaybackSyncState) => setSync(state);
    socket.on(SOCKET_EVENTS.PLAYBACK_SYNC, onSync);
    return () => {
      socket.off(SOCKET_EVENTS.PLAYBACK_SYNC, onSync);
    };
  }, [socket]);

  return {
    currentTime: sync?.currentTime ?? 0,
    duration: sync?.duration ?? 0,
    isPlaying: sync?.isPlaying ?? false,
    currentSongId: sync?.currentSongId ?? null,
  };
}
