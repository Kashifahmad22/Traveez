import { render, screen } from "@testing-library/react";
import { motion } from "motion/react";
import { describe, expect, it } from "vitest";
import {
  AppMotionConfig,
  DURATION,
  LIST_STAGGER_LIMIT,
  dialog,
  fade,
  list,
  listItem,
} from "./motion";

describe("motion conventions", () => {
  it("keeps durations short (feedback, not waiting)", () => {
    for (const seconds of Object.values(DURATION)) {
      expect(seconds).toBeGreaterThan(0);
      expect(seconds).toBeLessThanOrEqual(0.3);
    }
    expect(LIST_STAGGER_LIMIT).toBeLessThanOrEqual(12);
  });

  it("defines the hidden/visible states every preset needs", () => {
    for (const variants of [fade, dialog, list, listItem]) {
      expect(variants).toHaveProperty("hidden");
      expect(variants).toHaveProperty("visible");
    }
    expect(fade).toHaveProperty("exit");
    expect(dialog).toHaveProperty("exit");
  });

  it("renders motion children inside the app config", () => {
    render(
      <AppMotionConfig>
        <motion.p initial="hidden" animate="visible" variants={fade}>
          Hello
        </motion.p>
      </AppMotionConfig>,
    );
    expect(screen.getByText("Hello")).toBeInTheDocument();
  });
});
