import { describe, expect, it } from "vitest";
import type { PermissionChange } from "@ghar/contracts";
import { accessConfig, grant, RIYA_ID } from "@/test/admin-fixtures";
import { describeChange } from "./describe-change";
import {
  applyDiscountText,
  applyScope,
  applySensitive,
  changeCount,
  discardEdits,
  initialEditorState,
  isDirty,
  rebaseEdits,
  shouldFollowServer,
  snapshotKey,
} from "./editor-state";
import { draftFrom } from "./access-model";

describe("editor state", () => {
  it("starts clean, with the discount shown as percent text", () => {
    const state = initialEditorState(accessConfig({ maxDiscountBps: 1250 }));
    expect(isDirty(state)).toBe(false);
    expect(state.discountText).toBe("12.5");
    expect(state.baseVersion).toBe(4);
  });

  it("counts each changed cell, sensitive key and the discount once", () => {
    let state = initialEditorState(accessConfig());
    state = applyScope(state, "crm", "view", "all");
    state = applySensitive(state, "sensitive.margins", true);
    state = applyDiscountText(state, "5");
    expect(changeCount(state)).toBe(3);
    // Setting a cell back to its saved value is no longer a change.
    state = applyScope(state, "crm", "view", "department");
    expect(changeCount(state)).toBe(2);
  });

  it("an invalid discount text does not touch the draft value", () => {
    const state = applyDiscountText(initialEditorState(accessConfig()), "12.555");
    expect(state.draft.maxDiscountBps).toBe(1000);
    expect(state.discountText).toBe("12.555");
    expect(isDirty(state)).toBe(false);
  });

  it("discard returns to the loaded state", () => {
    let state = initialEditorState(accessConfig());
    state = applyScope(state, "hotels", "view", null);
    state = discardEdits(state);
    expect(isDirty(state)).toBe(false);
    expect(state.draft.grants.get("hotels.view")).toBe("all");
  });

  it("a clean draft follows a newer server version; a dirty draft does not", () => {
    const clean = initialEditorState(accessConfig());
    const newer = accessConfig({ permissionsVersion: 5 });
    expect(shouldFollowServer(clean, newer)).toBe(true);
    const dirty = applyScope(clean, "crm", "view", "all");
    expect(shouldFollowServer(dirty, newer)).toBe(false);
  });

  it("rebase keeps only the user's changed cells, on top of the latest server state", () => {
    let state = initialEditorState(accessConfig());
    state = applyScope(state, "crm", "view", "all");
    state = applySensitive(state, "sensitive.profit", true);
    const latest = accessConfig({
      permissionsVersion: 5,
      maxDiscountBps: 500,
      grants: [grant("crm", "view", "own"), grant("reports", "view", "own")],
      sensitive: [],
    });
    const rebased = rebaseEdits(state, latest);
    expect(rebased.baseVersion).toBe(5);
    expect(rebased.draft.grants.get("crm.view")).toBe("all");
    expect(rebased.draft.grants.get("reports.view")).toBe("own");
    expect(rebased.draft.sensitive.has("sensitive.profit")).toBe(true);
    // The discount was not edited, so the latest server value wins.
    expect(rebased.draft.maxDiscountBps).toBe(500);
    expect(changeCount(rebased)).toBe(2);
  });

  it("the review key changes whenever the saved payload would change", () => {
    const base = initialEditorState(accessConfig()).draft;
    const edited = applyScope(initialEditorState(accessConfig()), "crm", "view", "all").draft;
    expect(snapshotKey(base)).not.toBe(snapshotKey(edited));
    expect(snapshotKey(draftFrom(accessConfig()))).toBe(snapshotKey(base));
    expect(RIYA_ID).toBeTruthy();
  });
});

describe("describeChange", () => {
  it("renders the server's change summary in labelled sections", () => {
    const change: PermissionChange = {
      added: [grant("gst", "view", "all")],
      removed: [grant("crm", "delete", "own")],
      scopeChanged: [{ module: "crm", action: "view", from: "department", to: "all" }],
      sensitiveAdded: ["sensitive.margins"],
      sensitiveRemoved: [],
      maxDiscountBps: { from: 1000, to: 1250 },
    };
    const headings = describeChange(change).map((section) => section.heading);
    expect(headings).toEqual([
      "Access added",
      "Access removed",
      "Scope changed",
      "Sensitive data added",
      "Maximum discount",
    ]);
    expect(describeChange(change)[2]?.items).toEqual(["CRM – View: Department → All"]);
    expect(describeChange(change)[4]?.items).toEqual(["10% → 12.5%"]);
  });

  it("returns nothing for an empty change", () => {
    expect(
      describeChange({
        added: [],
        removed: [],
        scopeChanged: [],
        sensitiveAdded: [],
        sensitiveRemoved: [],
        maxDiscountBps: null,
      }),
    ).toEqual([]);
  });
});
