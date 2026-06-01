import type { QueueEntry } from "@playplay/shared";
import { usePlaybackProgress } from "../../hooks/usePlaybackProgress";
import { formatDuration } from "../../utils/time";

interface SongProgressProps {
  entry: QueueEntry;
  className?: string;
}

/**
 * A flex row of elapsed time, a themeable progress bar, and total time.
 * Mirrors the admin scrubber: it trusts the live playback sync's time/duration
 * rather than requiring the server to have tagged the current song. The bar is
 * only zeroed when the sync positively reports a *different* song is playing.
 */
export function SongProgress({ entry, className = "" }: SongProgressProps) {
  const { currentTime, duration, currentSongId } = usePlaybackProgress();

  // Blank only on a known mismatch; an unset currentSongId is treated as "this".
  const isOtherSong = currentSongId !== null && currentSongId !== entry.song.id;
  const total = (duration > 0 ? duration : entry.song.duration) || 0;
  const elapsed = isOtherSong ? 0 : Math.min(currentTime, total || currentTime);
  const pct = total > 0 ? Math.min(100, (elapsed / total) * 100) : 0;

  return (
    <div className={`flex w-full items-center gap-3 ${className}`}>
      <span className="shrink-0 text-xs tabular-nums text-on-surface-muted">
        {formatDuration(elapsed)}
      </span>
      <div className="relative h-1.5 flex-1 overflow-hidden rounded-selector bg-surface-raised">
        <div
          className="absolute inset-y-0 left-0 rounded-selector bg-primary transition-[width] duration-200 ease-linear"
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className="shrink-0 text-xs tabular-nums text-on-surface-muted">
        {formatDuration(total)}
      </span>
    </div>
  );
}
