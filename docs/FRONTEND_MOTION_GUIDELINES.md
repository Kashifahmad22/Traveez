# Frontend Motion Guidelines

Status: v0.1 (6 Dec 2026). Applies to `apps/web`. Tokens and presets live in `apps/web/src/lib/motion.tsx`.

Ghar Beyond is a working tool used all day. Motion exists to give feedback, show where something came from or went, and make loading feel calm. It is never decoration, and it never delays work.

## Tools
- **CSS transitions** (Tailwind `transition-colors`, `transition-opacity`, `duration-150`) for hover, focus, pressed and colour changes. This covers most interactions; no JavaScript.
- **Motion for React** (`motion`, imported from `motion/react`, v15) only where CSS cannot do it cleanly: exit animations (`AnimatePresence`), layout continuity (`layout`, `layoutId`), and list entrance with stagger.
- Use the values from `lib/motion.tsx` (`DURATION`, `EASE`, `SPRING`, `fade`, `dialog`, `list`, `listItem`). Do not write ad-hoc durations or easing curves.
- When the first Motion animation lands, mount `AppMotionConfig` (from `lib/motion.tsx`) once in `AppProviders`. It sets `reducedMotion="user"` for the whole app.

## Duration and easing
| Use | Duration | Easing |
| --- | --- | --- |
| Hover, focus, pressed, colour | 150 ms (CSS) | `ease-out` |
| Small enter (notice, badge, menu) | `DURATION.fast` 120 ms | `EASE.out` |
| Panels, dialogs, page content | `DURATION.base` 180 ms | `EASE.out` in, `EASE.in` out |
| Larger surfaces (drawer) | `DURATION.slow` 240 ms | `EASE.out` |
| Layout moves (reorder, expand) | `SPRING` (firm, no bounce) | spring |

Exits are faster than entrances. Nothing exceeds 300 ms. Never chain animations so that a user waits for one to finish before acting.

## Patterns
- **Page transitions:** no route transition animations. Content may fade in (`fade`) when its data arrives; navigation itself is instant.
- **Dialogs and drawers:** `dialog` variants (fade + 8 px rise + 0.98 scale) with `AnimatePresence` for exit. The overlay fades only. Focus moves to the dialog immediately; animation never delays focus or keyboard input.
- **Buttons and cards:** CSS only: colour/background change on hover, a visible focus ring, an optional `active:` state. No scale on hover, no lifting cards, no animated shadows on data screens.
- **Loading:** skeletons are static blocks (no shimmer) or a subtle CSS pulse. When data arrives, the content fades in over the skeleton's space so the layout does not jump.
- **Lists and tables:** stagger only on the first render of short lists (`list` + `listItem`, at most `LIST_STAGGER_LIMIT` = 12 rows). Never animate rows on paging, sorting, filtering or refetching. Tables with more rows render without entrance animation.
- **Dashboard charts:** draw once on first load (≤ 300 ms); updates swap values without re-animating. Never animate numbers counting up for financial figures: the value shown must be the final value immediately.
- **Feedback:** success and error notices fade in (`fade`); they rely on text and `role="status"` / `role="alert"`, not on motion, to be noticed.

## Reduced motion (required)
- `AppMotionConfig` uses `reducedMotion="user"`: when the operating system asks for reduced motion, Motion disables transform and layout animations and keeps opacity and colour changes.
- For CSS animations use Tailwind `motion-safe:` / `motion-reduce:` variants, e.g. `motion-safe:animate-pulse`.
- No information may be conveyed only by motion. Tests must not depend on animation timing.

## Performance
- Animate only `opacity` and `transform` (`x`, `y`, `scale`). Never animate `width`, `height`, `top`/`left`, box-shadow or filters on large surfaces; use `layout` for size changes.
- Import Motion only in components that use it, so screens without animation do not pay for it. Do not add Motion to shared primitives that render everywhere unless it is needed there.
- Respect the existing bundle warning (main chunk ~600 kB): check the build output when adding Motion to a new screen.

## When not to animate
- Permission and access changes, saves and financial values: show the confirmed server state at once. Never animate a value towards a state the API has not confirmed (no optimistic animation).
- Errors, 403 and 404 states, validation messages: appear immediately.
- Anything that repeats while the user works (polling refetches, background updates, paging).
- Data-dense tables, the permission grid and forms: no motion beyond CSS focus and hover.
- Anything that would make an E2E or component test wait.
