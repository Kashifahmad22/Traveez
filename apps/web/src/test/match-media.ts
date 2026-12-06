import { vi } from "vitest";

/**
 * Pretends the viewport matches (or not) every media query. Returns a restore function. Used to test
 * the mobile layouts; the default test environment has no matchMedia, so the desktop layout renders.
 */
export function stubMatchMedia(matches: boolean): () => void {
  const previous = window.matchMedia;
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
  return () => {
    window.matchMedia = previous;
  };
}
