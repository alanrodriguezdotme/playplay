import {
  BUILT_IN_THEMES,
  THEME_LABELS,
  type BuiltInTheme,
} from "../../contexts/ThemeContext";
import { Button } from "./Button";

interface ThemePickerProps {
  /** Currently selected theme key. */
  value: string;
  onChange: (theme: BuiltInTheme) => void;
  /** "list" stacks swatches vertically (dropdown menus); "grid" wraps them
   *  inline (settings page). */
  orientation?: "list" | "grid";
  /** Outline each swatch — for inline use without a surrounding panel. */
  bordered?: boolean;
  className?: string;
}

/**
 * The theme swatch list. Single source for the `BUILT_IN_THEMES` picker used
 * by the patron/admin layout menus and the admin display-theme setting, so
 * they stay consistent. Renders labels from THEME_LABELS, not raw keys.
 */
export function ThemePicker({
  value,
  onChange,
  orientation = "grid",
  bordered = false,
  className = "",
}: ThemePickerProps) {
  const container =
    orientation === "list" ? "flex flex-col gap-1" : "flex flex-wrap gap-1";

  return (
    <div className={[container, className].filter(Boolean).join(" ")}>
      {BUILT_IN_THEMES.map((t) => {
        const selected = value === t;
        // const cls = [
        //   "whitespace-nowrap text-on-primary",
        //   bordered ? "border-theme" : "",
        //   selected
        //     ? `bg-primary${bordered ? " border-primary" : ""}`
        //     : `hover:text-on-surface hover:bg-surface-alt${
        //         bordered ? " border-border" : ""
        //       }`,
        // ]
        //   .filter(Boolean)
        //   .join(" ");

        return (
          <Button
            key={t}
            variant={selected ? "primary" : "secondary"}
            size="xs"
            onClick={() => onChange(t)}
            className={selected ? "" : "cursor-pointer whitespace-nowrap"}
          >
            {THEME_LABELS[t]}
          </Button>
        );
      })}
    </div>
  );
}
