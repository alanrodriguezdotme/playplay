import { ChevronUp, ChevronDown, Heart } from "lucide-react";
import { useVenue } from "../../contexts/VenueContext";

interface VoteButtonsProps {
  voteScore: number;
  currentUserVote?: number | null;
  onVote: (value: 1 | -1 | 0) => void;
  size?: "sm" | "lg";
  disabled?: boolean;
}

export function VoteButtons({
  voteScore,
  currentUserVote,
  onVote,
  size = "sm",
  disabled = false,
}: VoteButtonsProps) {
  const { venue } = useVenue();
  // Default to upvote-only while venue info is still loading, so a downvote
  // button never flashes in and then disappears.
  const allowDownvotes = venue?.allowDownvotes ?? false;

  const isLarge = size === "lg";
  const iconSize = isLarge ? "h-6 w-6" : "h-4 w-4";
  // A heart carries more visual weight than a thin chevron at the same box size.
  const heartSize = isLarge ? "h-5 w-5" : "h-4 w-4";
  const btnSize = isLarge ? "h-8 w-8" : "h-6 w-6";
  const textSize = isLarge ? "text-lg" : "text-md";
  const isUpvoted = currentUserVote === 1;

  if (!allowDownvotes) {
    return (
      <button
        onClick={() => onVote(isUpvoted ? 0 : 1)}
        disabled={disabled}
        className={`shrink-0 flex items-center justify-center rounded-full transition-colors disabled:opacity-40 ${
          isLarge ? "gap-2.5 px-3.5 py-2" : "gap-2 py-2 px-4"
        } ${
          isUpvoted
            ? "bg-primary text-on-primary"
            : "bg-surface-alt text-on-surface-muted hover:text-on-surface"
        }`}
        aria-label={isUpvoted ? "Unlike" : "Like"}
      >
        <Heart
          className={heartSize}
          strokeWidth={2.25}
          fill={isUpvoted ? "currentColor" : "none"}
        />
        <span className={`${textSize} font-family-accent tabular-nums`}>
          {voteScore}
        </span>
      </button>
    );
  }

  return (
    <div className="shrink-0 flex flex-col items-center gap-0.5">
      <button
        onClick={() => onVote(isUpvoted ? 0 : 1)}
        disabled={disabled}
        className={`${btnSize} flex items-center justify-center rounded-full transition-colors ${
          isUpvoted
            ? "bg-primary text-on-primary"
            : "text-on-surface-muted hover:bg-surface-alt hover:text-on-surface"
        } disabled:opacity-40`}
        aria-label={isUpvoted ? "Remove upvote" : "Upvote"}
      >
        <ChevronUp className={iconSize} strokeWidth={2.5} />
      </button>
      <span
        className={`${textSize} font-family-accent text-primary tabular-nums text-on-surface p-1`}
      >
        {voteScore}
      </span>
      <button
        onClick={() => onVote(currentUserVote === -1 ? 0 : -1)}
        disabled={disabled}
        className={`${btnSize} flex items-center justify-center rounded-full transition-colors ${
          currentUserVote === -1
            ? "bg-destructive text-white"
            : "text-on-surface-muted hover:bg-surface-alt hover:text-on-surface"
        } disabled:opacity-40`}
        aria-label={currentUserVote === -1 ? "Remove downvote" : "Downvote"}
      >
        <ChevronDown className={iconSize} strokeWidth={2.5} />
      </button>
    </div>
  );
}
