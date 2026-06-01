import type { PlaybackSyncState } from "@playplay/shared";

interface PlaybackState {
  audioOwnerSocketId: string | null;
  audioOwnerDeviceHint: string | null;
  isPlaying: boolean;
  currentSongId: string | null;
  currentTime: number;
  duration: number;
  musicSource: "local" | "spotify";
  /**
   * Wall-clock timestamp (ms) of the last currentTime update. Used to
   * extrapolate the live position between owner reports, which arrive
   * infrequently when the owner tab is backgrounded and its broadcast
   * timer is throttled by the browser.
   */
  updatedAt: number;
  /** Venue slug, captured on join so the server heartbeat can address the room. */
  slug: string | null;
}

const venuePlayback = new Map<string, PlaybackState>();

function getOrCreate(venueId: string): PlaybackState {
  let state = venuePlayback.get(venueId);
  if (!state) {
    state = {
      audioOwnerSocketId: null,
      audioOwnerDeviceHint: null,
      isPlaying: false,
      currentSongId: null,
      currentTime: 0,
      duration: 0,
      musicSource: "local",
      updatedAt: Date.now(),
      slug: null,
    };
    venuePlayback.set(venueId, state);
  }
  return state;
}

export function getPlaybackState(venueId: string): PlaybackSyncState {
  const s = getOrCreate(venueId);
  // Extrapolate the live position from wall-clock time while playing, so a
  // stale last-report (e.g. a throttled background owner tab) doesn't make
  // the bar appear frozen. Pure read — never mutates stored state.
  let currentTime = s.currentTime;
  if (s.isPlaying) {
    const elapsed = (Date.now() - s.updatedAt) / 1000;
    currentTime = s.currentTime + Math.max(0, elapsed);
    if (s.duration > 0) currentTime = Math.min(currentTime, s.duration);
  }
  const { updatedAt: _updatedAt, slug: _slug, ...sync } = s;
  return { ...sync, currentTime };
}

/** Record the venue slug so the playback heartbeat can address its room. */
export function setVenueSlug(venueId: string, slug: string): void {
  getOrCreate(venueId).slug = slug;
}

/**
 * Venues that are currently playing and have a known slug. Used by the server
 * heartbeat to push fresh, extrapolated positions to passive clients (patron /
 * display) that have no audio owner broadcasting to them directly.
 */
export function getPlayingVenues(): Array<{
  venueId: string;
  slug: string;
  state: PlaybackSyncState;
}> {
  const out: Array<{ venueId: string; slug: string; state: PlaybackSyncState }> =
    [];
  for (const [venueId, s] of venuePlayback) {
    if (s.isPlaying && s.slug) {
      out.push({ venueId, slug: s.slug, state: getPlaybackState(venueId) });
    }
  }
  return out;
}

export function claimAudio(
  venueId: string,
  socketId: string,
  deviceHint: string,
): { previousOwner: string | null } {
  const s = getOrCreate(venueId);
  const previousOwner = s.audioOwnerSocketId;
  s.audioOwnerSocketId = socketId;
  s.audioOwnerDeviceHint = deviceHint;
  return { previousOwner };
}

export function releaseAudio(venueId: string, socketId: string): boolean {
  const s = getOrCreate(venueId);
  if (s.audioOwnerSocketId !== socketId) return false;
  s.audioOwnerSocketId = null;
  s.audioOwnerDeviceHint = null;
  s.isPlaying = false;
  return true;
}

export function clearOwnerOnDisconnect(socketId: string): string | null {
  for (const [venueId, state] of venuePlayback) {
    if (state.audioOwnerSocketId === socketId) {
      state.audioOwnerSocketId = null;
      state.audioOwnerDeviceHint = null;
      state.isPlaying = false;
      return venueId;
    }
  }
  return null;
}

export function isAudioOwner(venueId: string, socketId: string): boolean {
  const s = venuePlayback.get(venueId);
  return s?.audioOwnerSocketId === socketId;
}

export function setPlaying(venueId: string, playing: boolean): void {
  const s = getOrCreate(venueId);
  // Bake any extrapolated progress into currentTime before flipping state,
  // so pausing freezes at the right spot and resuming anchors from it.
  if (s.isPlaying && s.currentSongId) {
    const elapsed = Math.max(0, (Date.now() - s.updatedAt) / 1000);
    s.currentTime =
      s.duration > 0
        ? Math.min(s.currentTime + elapsed, s.duration)
        : s.currentTime + elapsed;
  }
  s.isPlaying = playing;
  s.updatedAt = Date.now();
}

export function updatePlaybackPosition(
  venueId: string,
  currentTime: number,
  duration: number,
): void {
  const s = getOrCreate(venueId);
  s.currentTime = currentTime;
  s.duration = duration;
  s.updatedAt = Date.now();
}

export function setCurrentSong(venueId: string, songId: string | null, source?: "local" | "spotify"): void {
  const s = getOrCreate(venueId);
  s.currentSongId = songId;
  s.currentTime = 0;
  s.duration = 0;
  s.updatedAt = Date.now();
  if (source) s.musicSource = source;
  if (!songId) {
    s.isPlaying = false;
  }
}

// ---- Default-playlist fallback cursor (per-venue, in-memory) ----

interface FallbackCursor {
  /** Unique key for the current default-playlist config; bumping this resets the cursor. */
  configKey: string;
  /** ID of the last fallback Song picked (used by ordered playback to advance). */
  lastSongId: string | null;
}

const fallbackCursors = new Map<string, FallbackCursor>();

export function getFallbackCursor(venueId: string, configKey: string): string | null {
  const c = fallbackCursors.get(venueId);
  if (!c || c.configKey !== configKey) return null;
  return c.lastSongId;
}

export function setFallbackCursor(venueId: string, configKey: string, songId: string | null): void {
  fallbackCursors.set(venueId, { configKey, lastSongId: songId });
}

export function clearFallbackCursor(venueId: string): void {
  fallbackCursors.delete(venueId);
}

