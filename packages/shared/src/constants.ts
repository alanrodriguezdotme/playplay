// ---- Default Settings ----

export const DEFAULTS = {
  MAX_SONGS_PER_USER: 3,
  VOTE_THRESHOLD: -5,
  ALLOW_DOWNVOTES: false,
  OTP_TTL_SECONDS: 300,
  PORT: 3001,
  DISPLAY_QR_SIZE: 120,
  DISPLAY_SHOW_HEADER: true,
  DISPLAY_THEME: "dark" as const,
  OTP_DELIVERY_MODE: "none" as const,
  MUSIC_SOURCE: "local" as const,
  DEFAULT_PLAYLIST_SOURCE: "history" as const,
  DEFAULT_PLAYLIST_SHUFFLE: true,
  RATE_LIMIT_WINDOW_MS: 30 * 60 * 1000, // 30 minutes
  // Registration is rate-limited two ways. The per-IP cap is a generous
  // anti-flood backstop — a whole venue shares one network address, so it
  // must clear a real crowd of first-time patrons while still stopping a
  // script hammering the endpoint. The per-device cap is the tight one the
  // user-facing message actually refers to: a single device should never
  // need to register more than a handful of times in a window.
  RATE_LIMIT_REGISTER_PER_IP: 60,
  RATE_LIMIT_REGISTER_PER_DEVICE: 5,
  // Admin login brute-force protection (per IP).
  RATE_LIMIT_ADMIN_LOGIN_PER_IP: 5,
  SPOTIFY_RELAY_URL: "https://spotify-relay.vercel.app",
} as const;

// ---- Socket.IO Events ----

export const SOCKET_EVENTS = {
  // Client → Server
  VENUE_JOIN: "venue:join",

  // Server → Client
  QUEUE_UPDATED: "queue:updated",
  NOW_PLAYING_CHANGED: "now-playing:changed",
  QUEUE_ENTRY_ADDED: "queue:entry-added",
  QUEUE_ENTRY_REMOVED: "queue:entry-removed",

  // Client → Server (playback)
  PLAYBACK_ENDED: "playback:ended",
  PLAYBACK_START: "playback:start",

  // Admin audio ownership
  PLAYBACK_CLAIM: "playback:claim",
  PLAYBACK_RELEASE: "playback:release",

  // Admin → Server (playback control)
  PLAYBACK_PLAY: "playback:play",
  PLAYBACK_PAUSE: "playback:pause",
  // Admin → Server: clear the current track without advancing to a fallback.
  PLAYBACK_STOP: "playback:stop",

  // Audio owner → Server (playback position sync)
  PLAYBACK_STATE: "playback:state",

  // Server → All clients (authoritative playback state)
  PLAYBACK_SYNC: "playback:sync",

  // Venue-displayed OTP
  VENUE_OTP_SHOW: "venue-otp:show",
  VENUE_OTP_HIDE: "venue-otp:hide",
} as const;

// ---- Themes ----

/**
 * Every selectable built-in theme key. Single source of truth shared by
 * the web theme system (labels/fonts live in the web ThemeContext) and the
 * server's displayTheme validation. Add a new theme key here once.
 */
export const BUILT_IN_THEMES = [
  "dark",
  "light",
  "midnight",
  "lounge",
  "outrun",
  "hank",
  "y2k",
  "vicious",
  "bubblegum",
  "cypher",
  "blues",
  "roots",
  "shadow",
] as const;

export type BuiltInTheme = (typeof BUILT_IN_THEMES)[number];

/**
 * Legacy theme keys → their current replacement. Covers the original
 * neon/edm names and the keys that were later renamed to their display
 * names, so stored prefs and saved venue settings keep resolving.
 */
export const LEGACY_THEME_ALIASES: Record<string, BuiltInTheme> = {
  neon: "outrun",
  edm: "outrun",
  synthwave: "outrun",
  sunset: "lounge",
  country: "hank",
  disco: "y2k",
  punk: "vicious",
  hazard: "vicious",
  pop: "bubblegum",
  hiphop: "cypher",
};

/** Type guard for a valid built-in theme key. */
export function isBuiltInTheme(value: unknown): value is BuiltInTheme {
  return (
    typeof value === "string" &&
    (BUILT_IN_THEMES as readonly string[]).includes(value)
  );
}

/**
 * Normalize a raw/stored theme value to a current key: applies legacy
 * aliases, validates, and falls back when unrecognized.
 */
export function resolveTheme(
  raw: string | null | undefined,
  fallback: BuiltInTheme = "dark",
): BuiltInTheme {
  if (!raw) return fallback;
  const aliased = LEGACY_THEME_ALIASES[raw] ?? raw;
  return isBuiltInTheme(aliased) ? aliased : fallback;
}

// ---- Roles ----

export const ROLES = {
  PATRON: "PATRON",
  ADMIN: "ADMIN",
} as const;

// ---- Queue Entry Statuses ----

export const QUEUE_STATUS = {
  QUEUED: "QUEUED",
  PLAYING: "PLAYING",
  PLAYED: "PLAYED",
  REMOVED: "REMOVED",
} as const;
