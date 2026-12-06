import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import {
  MODULE_ACTIONS,
  MODULES,
  type PermissionGrant,
  type SensitivePermission,
} from "@ghar/contracts";
import { accessConfig, grant, previewFor, RIYA_ID, TEMPLATE_ID, uid } from "@/test/admin-fixtures";
import { IDS, makeGrantedUser } from "@/test/fixtures";
import { stubMatchMedia } from "@/test/match-media";
import { adminDefaultHandlers, API } from "@/test/msw/admin-handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";

registerMswLifecycle();

const GRID = "Module permissions by action";
const ACCESS_URL = `${API}/employees/${RIYA_ID}/access`;
const PREVIEW_URL = `${API}/employees/${RIYA_ID}/access/preview`;
const SAVE_URL = `${API}/employees/${RIYA_ID}/access`;

interface Snapshot {
  grants: PermissionGrant[];
  sensitive: SensitivePermission[];
  maxDiscountBps: number;
}

/** Riya's grants after the test changes CRM view to "all" (registry order). */
const CRM_VIEW_ALL: PermissionGrant[] = [
  grant("crm", "view", "all"),
  grant("crm", "create", "own"),
  grant("customers", "view", "department"),
  grant("hotels", "view", "all"),
];

async function openRiya(path = `/team/employees/${RIYA_ID}?tab=access`) {
  renderApp(path);
  return screen.findByRole("table", { name: GRID });
}

async function changeCrmViewToAll(user: ReturnType<typeof userEvent.setup>) {
  await user.selectOptions(screen.getByRole("combobox", { name: "CRM, View" }), "all");
}

function deferred() {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { gate, release };
}

describe("access grid", () => {
  it("renders every module, labels the unavailable cells and makes only valid pairs editable", async () => {
    server.use(...adminDefaultHandlers());
    const grid = await openRiya();
    expect(within(grid).getAllByRole("row")).toHaveLength(MODULES.length + 1);
    expect(within(grid).getAllByText("Not available for Dashboard")).toHaveLength(6);
    const validPairs = MODULES.reduce((count, module) => count + MODULE_ACTIONS[module].length, 0);
    expect(within(grid).getAllByRole("combobox")).toHaveLength(validPairs);
    expect(screen.getByRole("combobox", { name: "CRM, View" })).toHaveValue("department");
    expect(screen.getByRole("combobox", { name: "CRM, Create" })).toHaveValue("own");
  });

  it("marks a changed scope and a changed sensitive switch as unsaved", async () => {
    server.use(...adminDefaultHandlers());
    const user = userEvent.setup();
    await openRiya();
    await changeCrmViewToAll(user);
    expect(await screen.findByRole("region", { name: "Unsaved changes" })).toHaveTextContent(
      "1 unsaved change",
    );
    await user.click(screen.getByRole("switch", { name: "Margins" }));
    expect(screen.getByRole("switch", { name: "Margins" })).toBeChecked();
    expect(screen.getByRole("region", { name: "Unsaved changes" })).toHaveTextContent(
      "2 unsaved changes",
    );
    expect(screen.getAllByText("changed").length).toBeGreaterThan(0);
  });

  it("discard returns the grid to the saved state", async () => {
    server.use(...adminDefaultHandlers());
    const user = userEvent.setup();
    await openRiya();
    await changeCrmViewToAll(user);
    await user.click(await screen.findByRole("button", { name: "Discard" }));
    expect(screen.queryByRole("region", { name: "Unsaved changes" })).not.toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "CRM, View" })).toHaveValue("department");
  });

  it("rejects a discount with more than two decimals and blocks review", async () => {
    server.use(...adminDefaultHandlers());
    const user = userEvent.setup();
    await openRiya();
    const discount = screen.getByRole("textbox", { name: "Maximum discount (%)" });
    await user.clear(discount);
    await user.type(discount, "12.555");
    expect(screen.getByText("Enter 0–100 with up to two decimals")).toBeInTheDocument();
    expect(discount).toHaveAttribute("aria-invalid", "true");
    expect(await screen.findByRole("button", { name: "Review changes" })).toBeDisabled();
  });

  it("shows the template name and the copied-preset notice", async () => {
    server.use(...adminDefaultHandlers());
    server.use(
      http.get(ACCESS_URL, () =>
        HttpResponse.json(accessConfig({ templateAppliedId: TEMPLATE_ID })),
      ),
    );
    await openRiya();
    expect(await screen.findByText(/Template applied: Sales executive\./)).toBeInTheDocument();
    expect(
      screen.getByText(/Changing a template later does not change this employee's access/),
    ).toBeInTheDocument();
  });

  it("uses the stacked module cards on narrow screens", async () => {
    const restore = stubMatchMedia(false);
    try {
      server.use(...adminDefaultHandlers());
      const user = userEvent.setup();
      renderApp(`/team/employees/${RIYA_ID}?tab=access`);
      const list = await screen.findByRole("list", { name: "Module permissions" });
      expect(within(list).getAllByRole("combobox", { name: /^CRM, / })).toHaveLength(5);
      expect(screen.queryByRole("table", { name: GRID })).not.toBeInTheDocument();
      await user.selectOptions(screen.getByRole("combobox", { name: "CRM, View" }), "all");
      expect(screen.getByRole("region", { name: "Unsaved changes" })).toHaveTextContent(
        "1 unsaved change",
      );
    } finally {
      restore();
    }
  });
});

describe("review and save", () => {
  it("previews the explicit snapshot and shows the server's change summary", async () => {
    server.use(...adminDefaultHandlers());
    let previewBody: Snapshot | undefined;
    server.use(
      http.post(PREVIEW_URL, async ({ request }) => {
        previewBody = (await request.json()) as Snapshot;
        return HttpResponse.json(previewFor(accessConfig(), previewBody));
      }),
    );
    const user = userEvent.setup();
    await openRiya();
    await changeCrmViewToAll(user);
    await user.click(await screen.findByRole("button", { name: "Review changes" }));
    expect(await screen.findByRole("heading", { name: "Review changes" })).toBeInTheDocument();
    expect(previewBody).toEqual({
      source: "explicit",
      grants: CRM_VIEW_ALL,
      sensitive: [],
      maxDiscountBps: 1000,
    });
    expect(screen.getByText("Scope changed")).toBeInTheDocument();
    expect(screen.getByText("CRM – View: Department → All")).toBeInTheDocument();
  });

  it("sends the discount as integer basis points", async () => {
    server.use(...adminDefaultHandlers());
    let previewBody: Snapshot | undefined;
    server.use(
      http.post(PREVIEW_URL, async ({ request }) => {
        previewBody = (await request.json()) as Snapshot;
        return HttpResponse.json(previewFor(accessConfig(), previewBody));
      }),
    );
    const user = userEvent.setup();
    await openRiya();
    const discount = screen.getByRole("textbox", { name: "Maximum discount (%)" });
    await user.clear(discount);
    await user.type(discount, "12.5");
    await user.click(await screen.findByRole("button", { name: "Review changes" }));
    await screen.findByRole("heading", { name: "Review changes" });
    expect(previewBody?.maxDiscountBps).toBe(1250);
  });

  it("violations list the reasons and keep Save disabled", async () => {
    server.use(...adminDefaultHandlers());
    server.use(
      http.post(PREVIEW_URL, async ({ request }) => {
        const body = (await request.json()) as Snapshot;
        return HttpResponse.json(
          previewFor(accessConfig(), body, {
            violations: [{ code: "GRANT_EXCEEDS_ACTOR", key: "hotels.view", scope: "all" }],
          }),
        );
      }),
    );
    const user = userEvent.setup();
    await openRiya();
    await changeCrmViewToAll(user);
    await user.click(await screen.findByRole("button", { name: "Review changes" }));
    await screen.findByRole("heading", { name: "Review changes" });
    await user.type(screen.getByLabelText("Reason for this change"), "Quarterly sales review");
    expect(screen.getByText("You cannot save these changes.")).toBeInTheDocument();
    expect(
      screen.getByText(
        'You cannot grant hotels.view at scope "all" because it is beyond your own access.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save access" })).toBeDisabled();
  });

  it("warns that saving signs the employee out everywhere", async () => {
    server.use(...adminDefaultHandlers());
    server.use(
      http.post(PREVIEW_URL, async ({ request }) => {
        const body = (await request.json()) as Snapshot;
        return HttpResponse.json(previewFor(accessConfig(), body, { sessionsWillBeRevoked: true }));
      }),
    );
    const user = userEvent.setup();
    await openRiya();
    await changeCrmViewToAll(user);
    await user.click(await screen.findByRole("button", { name: "Review changes" }));
    expect(
      await screen.findByText(
        "Saving signs this employee out everywhere. They must set up two-step verification at their next sign-in.",
      ),
    ).toBeInTheDocument();
  });

  it("save carries expectedPermissionsVersion and the reason, and the grid waits for the response", async () => {
    server.use(...adminDefaultHandlers());
    const gate = deferred();
    let saveBody: Record<string, unknown> | undefined;
    server.use(
      http.post(PREVIEW_URL, async ({ request }) => {
        const body = (await request.json()) as Snapshot;
        return HttpResponse.json(previewFor(accessConfig(), body));
      }),
      http.put(SAVE_URL, async ({ request }) => {
        saveBody = (await request.json()) as Record<string, unknown>;
        await gate.gate;
        return HttpResponse.json(
          accessConfig({
            grants: CRM_VIEW_ALL,
            permissionsVersion: 5,
            updatedAt: "2026-12-06T09:00:00.000Z",
          }),
        );
      }),
    );
    const user = userEvent.setup();
    await openRiya();
    await changeCrmViewToAll(user);
    await user.click(await screen.findByRole("button", { name: "Review changes" }));
    await screen.findByRole("heading", { name: "Review changes" });
    await user.type(screen.getByLabelText("Reason for this change"), "  Quarterly sales review  ");
    await user.click(screen.getByRole("button", { name: "Save access" }));

    await waitFor(() => expect(saveBody).toBeDefined());
    expect(saveBody).toEqual({
      grants: CRM_VIEW_ALL,
      sensitive: [],
      maxDiscountBps: 1000,
      expectedPermissionsVersion: 4,
      reason: "Quarterly sales review",
    });
    // Still pending: no "saved" confirmation, the unsaved draft is still there, nothing applied early.
    expect(screen.getByRole("button", { name: "Saving..." })).toBeDisabled();
    expect(screen.queryByText("Access saved.")).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Unsaved changes" })).toBeInTheDocument();

    gate.release();
    expect(await screen.findByText("Access saved.")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Unsaved changes" })).not.toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "CRM, View" })).toHaveValue("all");
  });

  it("a 403 on save shows the permission message and changes nothing", async () => {
    server.use(...adminDefaultHandlers());
    server.use(
      http.post(PREVIEW_URL, async ({ request }) => {
        const body = (await request.json()) as Snapshot;
        return HttpResponse.json(previewFor(accessConfig(), body));
      }),
      http.put(SAVE_URL, () => problem(403, "FORBIDDEN")),
    );
    const user = userEvent.setup();
    await openRiya();
    await changeCrmViewToAll(user);
    await user.click(await screen.findByRole("button", { name: "Review changes" }));
    await screen.findByRole("heading", { name: "Review changes" });
    await user.type(screen.getByLabelText("Reason for this change"), "Quarterly sales review");
    await user.click(screen.getByRole("button", { name: "Save access" }));
    expect(
      await screen.findByText("You do not have permission to make this change."),
    ).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "CRM, View" })).toHaveValue("all");
  });
});

describe("version conflicts", () => {
  async function saveIntoConflict(user: ReturnType<typeof userEvent.setup>) {
    await changeCrmViewToAll(user);
    await user.click(await screen.findByRole("button", { name: "Review changes" }));
    await screen.findByRole("heading", { name: "Review changes" });
    await user.type(screen.getByLabelText("Reason for this change"), "Quarterly sales review");
    await user.click(screen.getByRole("button", { name: "Save access" }));
  }

  function conflictingSave(counter: { puts: number }) {
    return http.put(SAVE_URL, () => {
      counter.puts += 1;
      return problem(409, "VERSION_CONFLICT");
    });
  }

  it("409 shows the conflict panel and Reload latest refetches without a second save", async () => {
    server.use(...adminDefaultHandlers());
    const counter = { puts: 0 };
    let gets = 0;
    server.use(
      http.post(PREVIEW_URL, async ({ request }) => {
        const body = (await request.json()) as Snapshot;
        return HttpResponse.json(previewFor(accessConfig(), body));
      }),
      conflictingSave(counter),
      http.get(ACCESS_URL, () => {
        gets += 1;
        return HttpResponse.json(accessConfig());
      }),
    );
    const user = userEvent.setup();
    await openRiya();
    await saveIntoConflict(user);
    expect(
      await screen.findByText(
        "Someone else changed this employee's access while you were editing.",
      ),
    ).toBeInTheDocument();
    expect(counter.puts).toBe(1);

    const getsBefore = gets;
    await user.click(screen.getByRole("button", { name: "Reload latest" }));
    await waitFor(() => expect(gets).toBeGreaterThan(getsBefore));
    await waitFor(() =>
      expect(
        screen.queryByText("Someone else changed this employee's access while you were editing."),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("combobox", { name: "CRM, View" })).toHaveValue("department");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(counter.puts).toBe(1);
  });

  it("Keep my changes re-applies the user's edits on the latest version and asks for a new review", async () => {
    server.use(...adminDefaultHandlers());
    const counter = { puts: 0 };
    // Someone else saves first: from the conflicting PUT on, the server's latest access is version 5.
    let latest = accessConfig();
    server.use(
      http.post(PREVIEW_URL, async ({ request }) => {
        const body = (await request.json()) as Snapshot;
        return HttpResponse.json(previewFor(latest, body));
      }),
      http.put(SAVE_URL, () => {
        counter.puts += 1;
        latest = accessConfig({ permissionsVersion: 5, maxDiscountBps: 500 });
        return problem(409, "VERSION_CONFLICT");
      }),
      http.get(ACCESS_URL, () => HttpResponse.json(latest)),
    );
    const user = userEvent.setup();
    await openRiya();
    await saveIntoConflict(user);
    await user.click(
      await screen.findByRole("button", { name: "Keep my changes and review again" }),
    );
    await waitFor(() =>
      expect(
        screen.queryByText("Someone else changed this employee's access while you were editing."),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("combobox", { name: "CRM, View" })).toHaveValue("all");
    expect(screen.getByRole("textbox", { name: "Maximum discount (%)" })).toHaveValue("5");
    expect(screen.getByRole("region", { name: "Unsaved changes" })).toHaveTextContent(
      "1 unsaved change",
    );
    expect(screen.queryByRole("heading", { name: "Review changes" })).not.toBeInTheDocument();
    expect(counter.puts).toBe(1);
  });

  it("a version that moved during review shows the conflict panel and never saves", async () => {
    server.use(...adminDefaultHandlers());
    const counter = { puts: 0 };
    server.use(
      http.post(PREVIEW_URL, async ({ request }) => {
        const body = (await request.json()) as Snapshot;
        return HttpResponse.json(
          previewFor(accessConfig(), body, { currentPermissionsVersion: 5 }),
        );
      }),
      conflictingSave(counter),
    );
    const user = userEvent.setup();
    await openRiya();
    await changeCrmViewToAll(user);
    await user.click(await screen.findByRole("button", { name: "Review changes" }));
    expect(
      await screen.findByText(
        "Someone else changed this employee's access while you were editing.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save access" })).not.toBeInTheDocument();
    expect(counter.puts).toBe(0);
  });
});

describe("who may edit", () => {
  it("the owner's access is read-only text with no editor", async () => {
    server.use(...adminDefaultHandlers());
    renderApp(`/team/employees/${IDS.employee}?tab=access`);
    expect(
      await screen.findByText("The owner has full access. It cannot be changed."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("table", { name: GRID })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("your own access is shown read-only", async () => {
    server.use(...adminDefaultHandlers());
    server.use(
      http.get(`${API}/me`, () =>
        HttpResponse.json(
          makeGrantedUser(["employees.view", "employees.edit"], { employeeId: RIYA_ID }),
        ),
      ),
    );
    await openRiya();
    expect(await screen.findByText("You cannot change your own access.")).toBeInTheDocument();
    for (const select of screen.getAllByRole("combobox")) expect(select).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Review changes" })).not.toBeInTheDocument();
  });

  it("a viewer without employees.edit sees the same grid read-only", async () => {
    server.use(...adminDefaultHandlers());
    server.use(
      http.get(`${API}/me`, () =>
        HttpResponse.json(makeGrantedUser(["employees.view"], { employeeId: uid(50) })),
      ),
    );
    await openRiya();
    expect(
      await screen.findByText("You can view this access but not change it."),
    ).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "CRM, View" })).toHaveValue("department");
    expect(screen.getByRole("combobox", { name: "CRM, View" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Review changes" })).not.toBeInTheDocument();
  });

  it("a viewer with employees.edit can change another employee's access", async () => {
    server.use(...adminDefaultHandlers());
    server.use(
      http.get(`${API}/me`, () =>
        HttpResponse.json(
          makeGrantedUser(["employees.view", "employees.edit"], { employeeId: uid(50) }),
        ),
      ),
    );
    await openRiya();
    expect(await screen.findByRole("combobox", { name: "CRM, View" })).toBeEnabled();
  });
});
