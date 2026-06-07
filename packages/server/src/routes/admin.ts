import { Router } from "express";
import { resolve } from "node:path";
import bcrypt from "bcryptjs";
import { startScanJob, getJob, getActiveJobForVenue, cancelJob, type ScanJob } from "../services/scanJobs.js";
import { applyDefaultPlaylistConfig } from "../services/defaultPlaylist.js";
import { clearFallbackCursor } from "../services/playbackState.js";
import { validateLocalPath, PathValidationError } from "../lib/paths.js";
import { prisma, parseSettings, stringifySettings } from "../lib/prisma.js";
import { getVenueSettings, getLibraryRoot } from "../lib/settings.js";
import { buildMergedVenueSettings } from "../lib/venueSettingsUpdate.js";
import { encryptSecret } from "../lib/secrets.js";
import { broadcastQueueUpdated } from "../socket/broadcast.js";
import { QUEUE_STATUS } from "@playplay/shared";
import type {
  AdminVenueSettingsUpdateBody,
  AdminVenueInfoUpdateBody,
  AdminUserUpdateBody,
  AdminSongUpdateBody,
  DefaultPlaylistConfig,
  VenueSettings,
} from "@playplay/shared";

const router: Router = Router();

function venueResponse(venue: {
  id: string;
  name: string;
  slug: string;
  email: string;
  phone: string;
  settings: string;
}) {
  return {
    id: venue.id,
    name: venue.name,
    slug: venue.slug,
    email: venue.email,
    phone: venue.phone,
    settings: getVenueSettings(venue),
  };
}

function defaultPlaylistChanged(a: DefaultPlaylistConfig, b: DefaultPlaylistConfig): boolean {
  if (a.source !== b.source) return true;
  if (a.shuffle !== b.shuffle) return true;
  if (a.source === "local") {
    return a.local?.kind !== b.local?.kind || a.local?.path !== b.local?.path;
  }
  if (a.source === "spotify") {
    return a.spotify?.playlistId !== b.spotify?.playlistId;
  }
  if (a.source === "history") {
    return (a.history?.lookbackDays ?? null) !== (b.history?.lookbackDays ?? null);
  }
  return false;
}

// ---- Venue ----

// GET /api/admin/venue
router.get("/venue", async (req, res, next) => {
  try {
    const venue = await prisma.venue.findUnique({
      where: { id: req.user!.venueId },
    });
    if (!venue) {
      res.status(404).json({ error: "not_found", message: "Venue not found" });
      return;
    }
    res.json(venueResponse(venue));
  } catch (err) {
    next(err);
  }
});

// PATCH /api/admin/venue
router.patch("/venue", async (req, res, next) => {
  try {
    const body = req.body as AdminVenueInfoUpdateBody;
    const venue = await prisma.venue.findUnique({
      where: { id: req.user!.venueId },
    });
    if (!venue) {
      res.status(404).json({ error: "not_found", message: "Venue not found" });
      return;
    }

    const data: Record<string, string> = {};
    if (body.name !== undefined) {
      if (typeof body.name !== "string" || body.name.trim().length === 0) {
        res.status(400).json({ error: "validation", message: "name must be a non-empty string" });
        return;
      }
      data.name = body.name.trim();
    }
    if (body.email !== undefined) {
      if (typeof body.email !== "string") {
        res.status(400).json({ error: "validation", message: "email must be a string" });
        return;
      }
      data.email = body.email.trim();
    }
    if (body.phone !== undefined) {
      if (typeof body.phone !== "string") {
        res.status(400).json({ error: "validation", message: "phone must be a string" });
        return;
      }
      data.phone = body.phone.trim();
    }

    if (Object.keys(data).length === 0) {
      res.status(400).json({ error: "validation", message: "No fields to update" });
      return;
    }

    const updated = await prisma.venue.update({
      where: { id: venue.id },
      data,
    });

    res.json(venueResponse(updated));
  } catch (err) {
    next(err);
  }
});

// PATCH /api/admin/venue/settings
router.patch("/venue/settings", async (req, res, next) => {
  try {
    const body = req.body as AdminVenueSettingsUpdateBody;
    const venue = await prisma.venue.findUnique({
      where: { id: req.user!.venueId },
    });
    if (!venue) {
      res.status(404).json({ error: "not_found", message: "Venue not found" });
      return;
    }

    const currentSettings: VenueSettings = getVenueSettings(venue);
    // Merge into the RAW stored settings (not the lossy public view from
    // getVenueSettings) so private fields the public view omits — e.g. the
    // encrypted Spotify credentials under `spotify.clientIdEnc` — survive the save.
    const result = buildMergedVenueSettings(parseSettings(venue.settings), body);
    if ("error" in result) {
      res.status(result.error.status).json({ error: result.error.code, message: result.error.message });
      return;
    }
    const { merged, nextDefaultPlaylist } = result;

    // musicLibraryPath needs async filesystem validation, so it's handled here
    // rather than in the synchronous merge helper.
    if (body.musicLibraryPath !== undefined) {
      if (typeof body.musicLibraryPath !== "string") {
        res.status(400).json({ error: "validation", message: "musicLibraryPath must be a string" });
        return;
      }
      const trimmed = body.musicLibraryPath.trim();
      if (trimmed.length > 0) {
        try {
          const canonical = await validateLocalPath(trimmed, {
            allowUnc: true,
            allowAbsoluteOutsideBase: true,
            mustExist: true,
            mustBeDirectory: true,
          });
          merged.musicLibraryPath = canonical;
        } catch (err) {
          if (err instanceof PathValidationError) {
            res.status(400).json({ error: err.code, message: err.message });
            return;
          }
          throw err;
        }
      } else {
        merged.musicLibraryPath = "";
      }
    }

    // Apply default-playlist rebuild before persisting (so we can capture
    // enriched metadata like Spotify's lastSyncedAt) and reject on errors.
    if (nextDefaultPlaylist && defaultPlaylistChanged(currentSettings.defaultPlaylist, nextDefaultPlaylist)) {
      const libraryRoot = getLibraryRoot({ ...currentSettings, ...merged } as VenueSettings);
      try {
        const enriched = await applyDefaultPlaylistConfig(venue.id, nextDefaultPlaylist, libraryRoot);
        merged.defaultPlaylist = enriched;
        clearFallbackCursor(venue.id);
      } catch (err) {
        res.status(400).json({
          error: "default_playlist_rebuild_failed",
          message: err instanceof Error ? err.message : "Failed to apply default playlist",
        });
        return;
      }
    } else if (nextDefaultPlaylist) {
      // Same source identity but maybe shuffle changed — just reset cursor
      clearFallbackCursor(venue.id);
    }

    const updated = await prisma.venue.update({
      where: { id: venue.id },
      data: { settings: stringifySettings(merged) },
    });

    res.json(venueResponse(updated));
  } catch (err) {
    next(err);
  }
});

// ---- Users ----

// GET /api/admin/users
router.get("/users", async (req, res, next) => {
  try {
    const venueId = req.user!.venueId;
    const page = Math.max(1, parseInt(req.query.page as string) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string) || 50));
    const skip = (page - 1) * limit;
    const search = (req.query.search as string) || "";
    const roleFilter = req.query.role as string | undefined;
    const blockedFilter = req.query.blocked as string | undefined;

    const where: any = { venueId };

    if (search) {
      where.OR = [
        { displayName: { contains: search } },
        { phone: { contains: search } },
        { deviceId: { contains: search } },
      ];
    }
    if (roleFilter === "ADMIN" || roleFilter === "PATRON") {
      where.role = roleFilter;
    }
    if (blockedFilter === "true") {
      where.blocked = true;
    } else if (blockedFilter === "false") {
      where.blocked = false;
    }

    const [users, total] = await Promise.all([
      prisma.user.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
      prisma.user.count({ where }),
    ]);

    res.json({
      users: users.map((u) => ({
        id: u.id,
        phone: u.phone,
        deviceId: u.deviceId,
        displayName: u.displayName,
        avatarEmoji: u.avatarEmoji,
        role: u.role,
        blocked: u.blocked,
        createdAt: u.createdAt.toISOString(),
      })),
      total,
      page,
      totalPages: Math.ceil(total / limit),
    });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/admin/users/:id
router.patch("/users/:id", async (req, res, next) => {
  try {
    const venueId = req.user!.venueId;
    const userId = req.params.id;
    const body = req.body as AdminUserUpdateBody;

    const user = await prisma.user.findFirst({
      where: { id: userId, venueId },
    });
    if (!user) {
      res.status(404).json({ error: "not_found", message: "User not found" });
      return;
    }

    // Prevent self-demotion
    if (userId === req.user!.id && body.role && body.role !== "ADMIN") {
      res.status(400).json({ error: "self_demotion", message: "Cannot remove your own admin role" });
      return;
    }

    const data: any = {};
    if (body.blocked !== undefined) data.blocked = body.blocked;
    if (body.role !== undefined) {
      if (body.role !== "ADMIN" && body.role !== "PATRON") {
        res.status(400).json({ error: "validation", message: "Role must be ADMIN or PATRON" });
        return;
      }
      data.role = body.role;
    }

    const updated = await prisma.user.update({
      where: { id: userId },
      data,
    });

    // If blocking, remove their queued entries
    if (body.blocked === true) {
      const removed = await prisma.queueEntry.updateMany({
        where: { addedById: userId, venueId, status: QUEUE_STATUS.QUEUED },
        data: { status: QUEUE_STATUS.REMOVED },
      });
      if (removed.count > 0) {
        broadcastQueueUpdated(venueId).catch(console.error);
      }
    }

    res.json({
      id: updated.id,
      phone: updated.phone,
      deviceId: updated.deviceId,
      displayName: updated.displayName,
      avatarEmoji: updated.avatarEmoji,
      role: updated.role,
      blocked: updated.blocked,
      createdAt: updated.createdAt.toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

// ---- Songs ----

// PATCH /api/admin/songs/:id
router.patch("/songs/:id", async (req, res, next) => {
  try {
    const venueId = req.user!.venueId;
    const songId = req.params.id;
    const body = req.body as AdminSongUpdateBody;

    const song = await prisma.song.findFirst({
      where: { id: songId, venueId },
    });
    if (!song) {
      res.status(404).json({ error: "not_found", message: "Song not found" });
      return;
    }

    if (typeof body.blocked !== "boolean") {
      res.status(400).json({ error: "validation", message: "blocked must be a boolean" });
      return;
    }

    const updated = await prisma.song.update({
      where: { id: songId },
      data: { blocked: body.blocked },
    });

    // If blocking, remove queued entries for this song
    if (body.blocked === true) {
      const removed = await prisma.queueEntry.updateMany({
        where: { songId, venueId, status: QUEUE_STATUS.QUEUED },
        data: { status: QUEUE_STATUS.REMOVED },
      });
      if (removed.count > 0) {
        broadcastQueueUpdated(venueId).catch(console.error);
      }
    }

    res.json({
      id: updated.id,
      title: updated.title,
      artist: updated.artist,
      album: updated.album,
      duration: updated.duration,
      filePath: updated.filePath,
      blocked: updated.blocked,
      isDefault: updated.isDefault,
      isFallbackOnly: updated.isFallbackOnly,
      totalPlays: updated.totalPlays,
      totalAdds: updated.totalAdds,
      createdAt: updated.createdAt.toISOString(),
      source: updated.source,
      spotifyTrackId: updated.spotifyTrackId,
      artworkUrl: updated.artworkUrl,
    });
  } catch (err) {
    next(err);
  }
});

// ---- Stats ----

// GET /api/admin/stats
router.get("/stats", async (req, res, next) => {
  try {
    const venueId = req.user!.venueId;
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    const [
      totalSongs,
      totalUnblockedSongs,
      totalUsers,
      activeUsersToday,
      totalPlayed,
      totalQueued,
      topSongs,
      recentActivity,
    ] = await Promise.all([
      prisma.song.count({ where: { venueId } }),
      prisma.song.count({ where: { venueId, blocked: false } }),
      prisma.user.count({ where: { venueId } }),
      prisma.queueEntry.findMany({
        where: {
          venueId,
          createdAt: { gte: todayStart },
          addedById: { not: null },
        },
        select: { addedById: true },
        distinct: ["addedById"],
      }).then((r) => r.length),
      prisma.queueEntry.count({ where: { venueId, status: QUEUE_STATUS.PLAYED } }),
      prisma.queueEntry.count({ where: { venueId, status: QUEUE_STATUS.QUEUED } }),
      prisma.song.findMany({
        where: { venueId, blocked: false },
        orderBy: { totalPlays: "desc" },
        take: 5,
        select: { id: true, title: true, artist: true, totalPlays: true },
      }),
      prisma.queueEntry.findMany({
        where: { venueId },
        orderBy: { createdAt: "desc" },
        take: 10,
        include: {
          song: true,
          addedBy: { select: { id: true, displayName: true, avatarEmoji: true, role: true } },
          votes: { select: { userId: true, value: true } },
        },
      }),
    ]);

    res.json({
      totalSongs,
      totalUnblockedSongs,
      totalUsers,
      activeUsersToday,
      totalPlayed,
      totalQueued,
      topSongs,
      recentActivity: recentActivity.map((e) => ({
        id: e.id,
        song: {
          id: e.song.id,
          title: e.song.title,
          artist: e.song.artist,
          album: e.song.album,
          duration: e.song.duration,
          totalPlays: e.song.totalPlays,
          totalAdds: e.song.totalAdds,
          isBlocked: e.song.blocked,
        },
        addedBy: e.addedBy
          ? { id: e.addedBy.id, displayName: e.addedBy.displayName, avatarEmoji: e.addedBy.avatarEmoji ?? null, role: e.addedBy.role }
          : null,
        status: e.status,
        voteScore: e.voteScore,
        currentUserVote: null,
        createdAt: e.createdAt.toISOString(),
        playedAt: e.playedAt?.toISOString() ?? null,
      })),
    });
  } catch (err) {
    next(err);
  }
});

// ---- Default Playlist Path Validation ----
// POST /api/admin/default-playlist/validate-path { kind: "folder" | "m3u", path: string }
router.post("/default-playlist/validate-path", async (req, res, next) => {
  try {
    const { kind, path } = req.body ?? {};
    if (kind !== "folder" && kind !== "m3u") {
      res.status(400).json({ error: "validation", message: "kind must be 'folder' or 'm3u'" });
      return;
    }
    if (typeof path !== "string" || path.trim().length === 0) {
      res.status(400).json({ error: "validation", message: "path is required" });
      return;
    }
    const venue = await prisma.venue.findUnique({ where: { id: req.user!.venueId } });
    if (!venue) {
      res.status(404).json({ error: "not_found", message: "Venue not found" });
      return;
    }
    const libraryRoot = getLibraryRoot(getVenueSettings(venue));
    try {
      const canonical = await validateLocalPath(path, {
        baseDir: libraryRoot,
        allowUnc: true,
        allowAbsoluteOutsideBase: true,
        mustExist: true,
        mustBeFile: kind === "m3u",
        mustBeDirectory: kind === "folder",
      });
      res.json({ valid: true, canonical });
    } catch (err) {
      if (err instanceof PathValidationError) {
        res.status(400).json({ valid: false, error: err.code, message: err.message });
        return;
      }
      throw err;
    }
  } catch (err) {
    next(err);
  }
});

// ---- Music Library Path Validation ----
// POST /api/admin/music-library/validate-path { path: string }
router.post("/music-library/validate-path", async (req, res, next) => {
  try {
    const { path } = req.body ?? {};
    if (typeof path !== "string" || path.trim().length === 0) {
      res.status(400).json({ error: "validation", message: "path is required" });
      return;
    }
    try {
      const canonical = await validateLocalPath(path, {
        allowUnc: true,
        allowAbsoluteOutsideBase: true,
        mustExist: true,
        mustBeDirectory: true,
      });
      res.json({ valid: true, canonical });
    } catch (err) {
      if (err instanceof PathValidationError) {
        res.status(400).json({ valid: false, error: err.code, message: err.message });
        return;
      }
      throw err;
    }
  } catch (err) {
    next(err);
  }
});

// ---- Music Scan ----
function serializeJob(job: ScanJob) {
  return {
    id: job.id,
    status: job.status,
    phase: job.phase,
    startedAt: new Date(job.startedAt).toISOString(),
    finishedAt: job.finishedAt ? new Date(job.finishedAt).toISOString() : null,
    total: job.total,
    processed: job.processed,
    added: job.added,
    updated: job.updated,
    skipped: job.skipped,
    removed: job.removed,
    errors: job.errors,
    currentFile: job.currentFile,
    errorMessage: job.errorMessage,
  };
}

// POST /api/admin/music/scan — start (or attach to) a background scan
router.post("/music/scan", async (req, res, next) => {
  try {
    const venue = await prisma.venue.findUnique({
      where: { id: req.user!.venueId },
    });
    if (!venue) {
      res.status(404).json({ error: "not_found", message: "Venue not found" });
      return;
    }

    const libraryPath = getLibraryRoot(getVenueSettings(venue));
    const job = startScanJob(venue.id, libraryPath);
    console.log(`[Music Scan] venue=${venue.slug}: job=${job.id} started`);
    res.status(202).json(serializeJob(job));
  } catch (err) {
    next(err);
  }
});

// GET /api/admin/music/scan — current/last job for this venue
router.get("/music/scan", async (req, res, next) => {
  try {
    const job = getActiveJobForVenue(req.user!.venueId);
    if (!job) {
      res.json(null);
      return;
    }
    res.json(serializeJob(job));
  } catch (err) {
    next(err);
  }
});

// GET /api/admin/music/scan/:id — fetch a specific job by id
router.get("/music/scan/:id", async (req, res, next) => {
  try {
    const job = getJob(req.params.id);
    if (!job || job.venueId !== req.user!.venueId) {
      res.status(404).json({ error: "not_found", message: "Scan job not found" });
      return;
    }
    res.json(serializeJob(job));
  } catch (err) {
    next(err);
  }
});

// DELETE /api/admin/music/scan/:id — cancel a running scan
router.delete("/music/scan/:id", async (req, res, next) => {
  try {
    const job = getJob(req.params.id);
    if (!job || job.venueId !== req.user!.venueId) {
      res.status(404).json({ error: "not_found", message: "Scan job not found" });
      return;
    }
    cancelJob(job.id);
    res.json(serializeJob(job));
  } catch (err) {
    next(err);
  }
});

// POST /api/admin/music/clear — wipe all local songs (and their queue history)
// for this venue. Fallback-only rows used by the default playlist are kept.
router.post("/music/clear", async (req, res, next) => {
  try {
    const venueId = req.user!.venueId;

    const active = getActiveJobForVenue(venueId);
    if (active) {
      res.status(409).json({
        error: "scan_in_progress",
        message: "Stop the active scan before clearing the library",
      });
      return;
    }

    const result = await prisma.$transaction(async (tx) => {
      const songs = await tx.song.findMany({
        where: { venueId, source: "local", isFallbackOnly: false },
        select: { id: true },
      });
      const songIds = songs.map((s) => s.id);
      if (songIds.length === 0) {
        return { deletedSongs: 0, deletedQueueEntries: 0 };
      }
      const queueDel = await tx.queueEntry.deleteMany({
        where: { songId: { in: songIds } },
      });
      const songDel = await tx.song.deleteMany({
        where: { id: { in: songIds } },
      });
      return {
        deletedSongs: songDel.count,
        deletedQueueEntries: queueDel.count,
      };
    });

    console.log(
      `[Music Clear] venue=${venueId}: songs=${result.deletedSongs} queueEntries=${result.deletedQueueEntries}`
    );
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// ---- Listening History ----

// POST /api/admin/history/reset — wipe play history for this venue: delete every
// PLAYED queue entry (their votes cascade away) and zero each song's
// totalPlays/totalAdds counters. Leaves the live queue (QUEUED/PLAYING), the
// song catalog, and users untouched.
router.post("/history/reset", async (req, res, next) => {
  try {
    const venueId = req.user!.venueId;

    const result = await prisma.$transaction(async (tx) => {
      const history = await tx.queueEntry.deleteMany({
        where: { venueId, status: QUEUE_STATUS.PLAYED },
      });
      const songs = await tx.song.updateMany({
        where: { venueId },
        data: { totalPlays: 0, totalAdds: 0 },
      });
      return { deletedHistoryEntries: history.count, resetSongs: songs.count };
    });

    // The PLAYED log feeds the "from history" default-playlist pool; drop its cursor.
    clearFallbackCursor(venueId);
    await broadcastQueueUpdated(venueId);

    console.log(
      `[History Reset] venue=${venueId}: history=${result.deletedHistoryEntries} songs=${result.resetSongs}`
    );
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// ---- Password ----

// PATCH /api/admin/change-password
router.patch("/change-password", async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body;

    if (!currentPassword || !newPassword) {
      res.status(400).json({ error: "BAD_REQUEST", message: "currentPassword and newPassword are required" });
      return;
    }

    if (typeof newPassword !== "string" || newPassword.length < 4) {
      res.status(400).json({ error: "BAD_REQUEST", message: "newPassword must be at least 4 characters" });
      return;
    }

    const venue = await prisma.venue.findUnique({
      where: { id: req.user!.venueId },
    });
    if (!venue) {
      res.status(404).json({ error: "NOT_FOUND", message: "Venue not found" });
      return;
    }

    const valid = await bcrypt.compare(currentPassword, venue.passwordHash);
    if (!valid) {
      res.status(401).json({ error: "UNAUTHORIZED", message: "Current password is incorrect" });
      return;
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);
    await prisma.venue.update({
      where: { id: venue.id },
      data: { passwordHash },
    });

    res.json({ message: "Password changed successfully" });
  } catch (err) {
    next(err);
  }
});

// ---- Spotify Credentials ----

// PATCH /api/admin/spotify/config
// Body: { clientId?: string, clientSecret?: string, relayUrl?: string | null }
// Updates only the provided fields. Sending empty strings is treated as "leave unchanged".
router.patch("/spotify/config", async (req, res, next) => {
  try {
    const { clientId, clientSecret, relayUrl } = req.body ?? {};
    const venue = await prisma.venue.findUnique({ where: { id: req.user!.venueId } });
    if (!venue) {
      res.status(404).json({ error: "not_found", message: "Venue not found" });
      return;
    }
    const raw = parseSettings(venue.settings);
    const spotify = (raw.spotify && typeof raw.spotify === "object")
      ? { ...(raw.spotify as Record<string, unknown>) }
      : {};

    if (typeof clientId === "string" && clientId.trim().length > 0) {
      spotify.clientIdEnc = encryptSecret(clientId.trim());
    }
    if (typeof clientSecret === "string" && clientSecret.trim().length > 0) {
      spotify.clientSecretEnc = encryptSecret(clientSecret.trim());
    }
    if (relayUrl === null) {
      delete spotify.relayUrl;
    } else if (typeof relayUrl === "string") {
      const trimmed = relayUrl.trim();
      if (trimmed.length === 0) {
        delete spotify.relayUrl;
      } else {
        spotify.relayUrl = trimmed;
      }
    }

    raw.spotify = spotify;
    const updated = await prisma.venue.update({
      where: { id: venue.id },
      data: { settings: stringifySettings(raw) },
    });
    res.json(venueResponse(updated));
  } catch (err) {
    next(err);
  }
});

// DELETE /api/admin/spotify/config — clear stored Spotify creds for this venue.
router.delete("/spotify/config", async (req, res, next) => {
  try {
    const venue = await prisma.venue.findUnique({ where: { id: req.user!.venueId } });
    if (!venue) {
      res.status(404).json({ error: "not_found", message: "Venue not found" });
      return;
    }
    const raw = parseSettings(venue.settings);
    delete raw.spotify;
    // Also clear the OAuth tokens, since those were authorized against the old creds.
    await prisma.spotifyAuth.deleteMany({ where: { venueId: venue.id } });
    const updated = await prisma.venue.update({
      where: { id: venue.id },
      data: { settings: stringifySettings(raw) },
    });
    res.json(venueResponse(updated));
  } catch (err) {
    next(err);
  }
});

export default router;
