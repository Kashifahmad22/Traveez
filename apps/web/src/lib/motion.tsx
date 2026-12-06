import { MotionConfig, type Transition, type Variants } from "motion/react";
import type { ReactNode } from "react";

/**
 * Motion conventions (docs/FRONTEND_MOTION_GUIDELINES.md). Import animation values from here instead
 * of writing ad-hoc numbers, so durations and easing stay consistent across the app.
 *
 * Use Motion only where it clearly helps (enter/exit, layout continuity, list entrance). Hover, focus
 * and colour changes stay plain CSS transitions (Tailwind `transition-colors duration-150`).
 */

/** Seconds. Short UI feedback; nothing here should feel like waiting. */
export const DURATION = {
  fast: 0.12,
  base: 0.18,
  slow: 0.24,
} as const;

/** Standard ease-out for things appearing; ease-in for things leaving. */
export const EASE = {
  out: [0.2, 0, 0, 1],
  in: [0.4, 0, 1, 1],
} as const;

/** A firm spring for layout moves and small pops; no visible bounce. */
export const SPRING: Transition = { type: "spring", stiffness: 500, damping: 40, mass: 1 };

/** Fade in place: page content, panels, notices, skeleton → content. */
export const fade: Variants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { duration: DURATION.base, ease: EASE.out } },
  exit: { opacity: 0, transition: { duration: DURATION.fast, ease: EASE.in } },
};

/** Dialogs and popovers: fade plus a small rise and scale. Under reduced motion only the fade runs. */
export const dialog: Variants = {
  hidden: { opacity: 0, y: 8, scale: 0.98 },
  visible: { opacity: 1, y: 0, scale: 1, transition: { duration: DURATION.base, ease: EASE.out } },
  exit: { opacity: 0, y: 4, scale: 0.98, transition: { duration: DURATION.fast, ease: EASE.in } },
};

/**
 * List entrance: parent staggers its children once on first render. Cap the effect: lists longer
 * than LIST_STAGGER_LIMIT rows should not stagger (render the rest without `variants`).
 */
export const LIST_STAGGER_LIMIT = 12;
export const list: Variants = {
  hidden: {},
  visible: { transition: { staggerChildren: 0.03 } },
};
export const listItem: Variants = {
  hidden: { opacity: 0, y: 4 },
  visible: { opacity: 1, y: 0, transition: { duration: DURATION.base, ease: EASE.out } },
};

/**
 * App-wide Motion settings. `reducedMotion="user"` follows the operating-system setting: transform and
 * layout animations are switched off and only opacity/colour changes remain.
 */
export function AppMotionConfig({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}
