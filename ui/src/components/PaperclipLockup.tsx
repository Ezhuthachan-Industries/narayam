import type { SVGProps } from "react";

interface PaperclipLockupProps extends Omit<SVGProps<SVGSVGElement>, "children"> {
  decorative?: boolean;
  title?: string;
}

/**
 * Stylus nib ("Narayam") emblem rendered in `currentColor`.
 */
const NARAYAM_MARK_PATH =
  "M45.8 25.2C44.9 24.3 43.4 24.3 42.5 25.2L31.4 36.3L27.1 45.9L36.7 41.6L47.8 30.5C48.7 29.6 48.7 28.1 47.8 27.2L45.8 25.2ZM35.4 39.8L30.8 41.9L32.9 37.3L42.8 27.4L45.3 29.9L35.4 39.8Z";

/**
 * Narayam brand lockup (keeps the `PaperclipLockup` symbol name for upstream compatibility).
 */
export function PaperclipLockup({
  decorative = false,
  title = "Narayam",
  className,
  ...rest
}: PaperclipLockupProps) {
  return (
    <svg
      {...rest}
      className={className}
      viewBox="22.5 22.5 130 27"
      fill="currentColor"
      role={decorative ? undefined : "img"}
      aria-hidden={decorative ? true : undefined}
      aria-label={decorative ? undefined : title}
      focusable="false"
    >
      <path d={NARAYAM_MARK_PATH} />
      <text
        x="54"
        y="42.5"
        fontFamily="Inter, ui-sans-serif, system-ui, -apple-system, sans-serif"
        fontSize="21"
        fontWeight="650"
        letterSpacing="-0.03em"
        fill="currentColor"
      >
        Narayam
      </text>
    </svg>
  );
}

/** The mark alone, cropped square from the same geometry as the lockup. */
export function PaperclipMark({
  decorative = false,
  title = "Narayam",
  className,
  ...rest
}: PaperclipLockupProps) {
  return (
    <svg
      {...rest}
      className={className}
      viewBox="22.5 22.5 26.5 26.5"
      fill="currentColor"
      role={decorative ? undefined : "img"}
      aria-hidden={decorative ? true : undefined}
      aria-label={decorative ? undefined : title}
      focusable="false"
    >
      <path d={NARAYAM_MARK_PATH} />
    </svg>
  );
}
