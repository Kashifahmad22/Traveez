import type { EmployeeAccessConfig } from "@ghar/contracts";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import {
  DEV_ID,
  RIYA_ID,
  TEMPLATE_ID,
  accessConfig,
  grant,
  previewFor,
} from "@/test/admin-fixtures";
import { adminDefaultHandlers, API } from "@/test/msw/admin-handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";

registerMswLifecycle();

/**
 * FE-002 hardening: template/copy operations keep the same concurrency guarantees as manual edits.
 * A fake server holds Riya's access. "Someone else" changes it (version 4 → 6) at the moment our
 * operation is sent, so the operation gets 409 VERSION_CONFLICT.
 */

const ACCESS_PATH = `/team/employees/${RIYA_ID}?tab=access`;
const REASON = "Moving to the enquiry desk";

const INITIAL = accessConfig({ permissionsVersion: 4 });
/** What another admin saved meanwhile: Transport view only. */
const LATEST = accessConfig({
  permissionsVersion: 6,
  grants: [grant("transport", "view", "all")],
  maxDiscountBps: 0,
});
const AFTER_SECOND_APPLY = accessConfig({
  permissionsVersion: 7,
  grants: [grant("transport", "view", "all"), grant("crm", "view", "all")],
  maxDiscountBps: 0,
});

interface FakeServer {
  access: EmployeeAccessConfig;
  writes: { path: string; body: Record<string, unknown> }[];
  accessReads: number;
  /** Number of upcoming GET access calls that answer 503 (the query retries 5xx). */
  failReads: number;
}

/**
 * GET access returns the server's current access. The first write (template, copy or PUT) is refused
 * with 409 after "someone else" moves the access to LATEST; later writes succeed only with the current
 * version (as the API does) and return AFTER_SECOND_APPLY.
 */
function fakeServer(): FakeServer {
  const state: FakeServer = { access: INITIAL, writes: [], accessReads: 0, failReads: 0 };
  async function write(request: Request, path: string) {
    const body = (await request.json()) as Record<string, unknown>;
    state.writes.push({ path, body });
    if (state.writes.length === 1) {
      state.access = LATEST;
      return problem(409, "VERSION_CONFLICT");
    }
    if (body.expectedPermissionsVersion !== state.access.permissionsVersion) {
      return problem(409, "VERSION_CONFLICT");
    }
    state.access = AFTER_SECOND_APPLY;
    return HttpResponse.json(state.access);
  }
  // Defaults first; the handlers below are registered afterwards so they take precedence.
  server.use(...adminDefaultHandlers());
  server.use(
    http.get(`${API}/employees/:employeeId/access`, () => {
      state.accessReads += 1;
      if (state.failReads > 0) {
        state.failReads -= 1;
        return problem(503, "INTERNAL_ERROR");
      }
      return HttpResponse.json(state.access);
    }),
    http.post(`${API}/employees/:employeeId/access/preview`, () =>
      HttpResponse.json(
        previewFor(state.access, {
          grants: [
            ...state.access.grants.filter((g) => !(g.module === "crm" && g.action === "view")),
            grant("crm", "view", "all"),
          ],
          sensitive: [],
          maxDiscountBps: 0,
        }),
      ),
    ),
    http.post(`${API}/employees/:employeeId/access/apply-template`, ({ request }) =>
      write(request, "apply-template"),
    ),
    http.post(`${API}/employees/:employeeId/access/copy-from`, ({ request }) =>
      write(request, "copy-from"),
    ),
    http.put(`${API}/employees/:employeeId/access`, ({ request }) => write(request, "put")),
  );
  return state;
}

type User = ReturnType<typeof userEvent.setup>;

async function applyTemplate(user: User) {
  await user.click(await screen.findByRole("button", { name: "Apply template" }));
  const dialog = await screen.findByRole("dialog", { name: "Apply a template" });
  await user.selectOptions(within(dialog).getByRole("combobox", { name: "Template" }), TEMPLATE_ID);
  await user.click(within(dialog).getByRole("button", { name: "Review changes" }));
  await user.type(await within(dialog).findByLabelText("Reason for this change"), REASON);
  await user.click(within(dialog).getByRole("button", { name: /^Apply / }));
}

async function copyFromDev(user: User) {
  await user.click(await screen.findByRole("button", { name: "Copy from employee" }));
  const dialog = await screen.findByRole("dialog", { name: "Copy access from another employee" });
  await user.type(within(dialog).getByLabelText("Name, email or code"), "a");
  await user.click(within(dialog).getByRole("button", { name: "Search" }));
  await user.click(await within(dialog).findByRole("button", { name: /Dev Mehta/ }));
  await user.type(await within(dialog).findByLabelText("Reason for this change"), REASON);
  await user.click(within(dialog).getByRole("button", { name: "Copy access" }));
}

function cell(name: string) {
  return screen.getByRole("combobox", { name });
}

/** The grid shows INITIAL as saved. */
function expectInitialGrid() {
  expect(cell("CRM, View")).toHaveValue("department");
  expect(cell("Transport, View")).toHaveValue("");
}

/** The grid shows LATEST as saved, with nothing marked unsaved. */
function expectLatestGrid() {
  expect(cell("CRM, View")).toHaveValue("");
  expect(cell("Transport, View")).toHaveValue("all");
  expect(screen.queryByRole("region", { name: "Unsaved changes" })).not.toBeInTheDocument();
}

describe("template and copy conflicts", () => {
  it("template apply 409: nothing applied, reload adopts the latest version, and the next apply uses it", async () => {
    const fake = fakeServer();
    const user = userEvent.setup();
    renderApp(ACCESS_PATH);
    await screen.findByRole("combobox", { name: "CRM, View" });
    await applyTemplate(user);

    const panel = (await screen.findByText(/The template was not applied\./)).closest(
      "[role=alert]",
    );
    if (!(panel instanceof HTMLElement)) throw new Error("conflict panel is not an alert");
    expect(panel).toHaveTextContent("The template was not applied.");
    expect(panel).toHaveTextContent("apply the template again");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    // The old access is not presented as editable or as the new saved state, and nothing else can start.
    expectInitialGrid();
    expect(cell("CRM, View")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Apply template" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Copy from employee" })).toBeDisabled();
    expect(screen.queryByText(/Template .* applied\./)).not.toBeInTheDocument();
    expect(fake.writes).toHaveLength(1);
    expect(fake.writes[0]?.body.expectedPermissionsVersion).toBe(4);

    await user.click(screen.getByRole("button", { name: "Reload latest" }));

    expect(
      await screen.findByText(/The template was not applied: apply it again/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reload latest" })).not.toBeInTheDocument();
    expectLatestGrid();
    expect(cell("CRM, View")).toBeEnabled();

    // The next operation is previewed and sent against the reloaded version (6), not the stale one.
    await applyTemplate(user);
    await waitFor(() => expect(fake.writes).toHaveLength(2));
    expect(fake.writes[1]?.body).toMatchObject({
      templateId: TEMPLATE_ID,
      mode: "merge",
      expectedPermissionsVersion: 6,
    });
    expect(await screen.findByText(/Template .* applied\./)).toBeInTheDocument();
    expect(cell("CRM, View")).toHaveValue("all");
  });

  it("copy access 409: nothing copied, reload adopts the latest version, and the next copy uses it", async () => {
    const fake = fakeServer();
    const user = userEvent.setup();
    renderApp(ACCESS_PATH);
    await screen.findByRole("combobox", { name: "CRM, View" });
    await copyFromDev(user);

    expect(await screen.findByText("The access was not copied.", { exact: false })).toBeVisible();
    expectInitialGrid();
    expect(screen.queryByText(/Access copied from/)).not.toBeInTheDocument();
    expect(fake.writes[0]?.body).toMatchObject({
      sourceEmployeeId: DEV_ID,
      expectedPermissionsVersion: 4,
    });

    await user.click(screen.getByRole("button", { name: "Reload latest" }));
    expect(await screen.findByText(/Nothing was copied: copy again/)).toBeInTheDocument();
    expectLatestGrid();

    await copyFromDev(user);
    await waitFor(() => expect(fake.writes).toHaveLength(2));
    expect(fake.writes[1]?.body).toMatchObject({
      sourceEmployeeId: DEV_ID,
      expectedPermissionsVersion: 6,
    });
    expect(await screen.findByText("Access copied from Dev Mehta.")).toBeInTheDocument();
  });

  it("a preview that reports a newer version opens the same conflict flow and never applies", async () => {
    const fake = fakeServer();
    // Someone else changed the access after the tab loaded but before the preview.
    const user = userEvent.setup();
    renderApp(ACCESS_PATH);
    await screen.findByRole("combobox", { name: "CRM, View" });
    fake.access = LATEST;
    await user.click(screen.getByRole("button", { name: "Apply template" }));
    const dialog = await screen.findByRole("dialog", { name: "Apply a template" });
    await user.selectOptions(
      within(dialog).getByRole("combobox", { name: "Template" }),
      TEMPLATE_ID,
    );
    await user.click(within(dialog).getByRole("button", { name: "Review changes" }));

    expect(await screen.findByText(/The template was not applied\./)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(fake.writes).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "Reload latest" }));
    await waitFor(() => expectLatestGrid());
  });

  it("a failed reload keeps the conflict open and does not replace the baseline", async () => {
    const fake = fakeServer();
    const user = userEvent.setup();
    renderApp(ACCESS_PATH);
    await screen.findByRole("combobox", { name: "CRM, View" });
    await applyTemplate(user);
    await screen.findByText(/The template was not applied\./);

    fake.failReads = 1;
    await user.click(screen.getByRole("button", { name: "Reload latest" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Reload latest" })).toBeEnabled(),
    );
    expect(screen.getByText(/The template was not applied\./)).toBeInTheDocument();
    expectInitialGrid();
    expect(cell("CRM, View")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Apply template" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Reload latest" }));
    await waitFor(() => expectLatestGrid());
  });

  it("dirty manual edits are never silently lost on a conflict, and the rebase needs a new review", async () => {
    const fake = fakeServer();
    const user = userEvent.setup();
    renderApp(ACCESS_PATH);
    await screen.findByRole("combobox", { name: "CRM, View" });
    await user.selectOptions(cell("Hotels, Edit"), "own");
    await user.click(screen.getByRole("button", { name: "Review changes" }));
    await user.type(await screen.findByLabelText("Reason for this change"), REASON);
    await user.click(screen.getByRole("button", { name: "Save access" }));

    const panel = await screen.findByText(/Your changes were not saved\./);
    expect(panel).toBeInTheDocument();
    expect(
      screen.getByText(/You have unsaved edits\. "Reload latest" discards them/),
    ).toBeVisible();
    // The edit is still on screen while the user decides.
    expect(cell("Hotels, Edit")).toHaveValue("own");
    // Template/copy cannot start on top of a conflict.
    expect(screen.getByRole("button", { name: "Apply template" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Keep my changes and review again" }));
    await waitFor(() => expect(cell("Transport, View")).toHaveValue("all"));
    expect(cell("Hotels, Edit")).toHaveValue("own");
    expect(screen.queryByRole("button", { name: "Save access" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Review changes" })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Review changes" }));
    await user.type(await screen.findByLabelText("Reason for this change"), REASON);
    await user.click(screen.getByRole("button", { name: "Save access" }));
    await waitFor(() => expect(fake.writes).toHaveLength(2));
    expect(fake.writes[1]?.body.expectedPermissionsVersion).toBe(6);
  });

  it("a failed background refetch keeps the editor and its unsaved edits on screen", async () => {
    const fake = fakeServer();
    const user = userEvent.setup();
    const { queryClient } = renderApp(ACCESS_PATH);
    await screen.findByRole("combobox", { name: "CRM, View" });
    await user.selectOptions(cell("Hotels, Edit"), "own");

    // Fail the read and both retries, so the query really ends in its error state.
    const readsBefore = fake.accessReads;
    fake.failReads = 3;
    await queryClient.invalidateQueries({ queryKey: ["admin", "access", RIYA_ID] });
    await waitFor(() => expect(fake.accessReads).toBe(readsBefore + 3), { timeout: 10_000 });
    await waitFor(() =>
      expect(queryClient.getQueryState(["admin", "access", RIYA_ID])?.status).toBe("error"),
    );

    expect(cell("Hotels, Edit")).toHaveValue("own");
    expect(screen.getByRole("region", { name: "Unsaved changes" })).toBeVisible();
  }, 15_000);

  it("reload with unsaved edits replaces the baseline explicitly and the next save uses the new version", async () => {
    const fake = fakeServer();
    const user = userEvent.setup();
    renderApp(ACCESS_PATH);
    await screen.findByRole("combobox", { name: "CRM, View" });
    await user.selectOptions(cell("Hotels, Edit"), "own");
    await user.click(screen.getByRole("button", { name: "Review changes" }));
    await user.type(await screen.findByLabelText("Reason for this change"), REASON);
    await user.click(screen.getByRole("button", { name: "Save access" }));
    await screen.findByText(/Your changes were not saved\./);

    // The user chose to discard: the grid now shows exactly the latest saved access.
    await user.click(screen.getByRole("button", { name: "Reload latest" }));
    await waitFor(() => expectLatestGrid());
    expect(cell("Hotels, Edit")).toHaveValue("");

    await user.selectOptions(cell("Suppliers, View"), "own");
    await user.click(screen.getByRole("button", { name: "Review changes" }));
    await user.type(await screen.findByLabelText("Reason for this change"), REASON);
    await user.click(screen.getByRole("button", { name: "Save access" }));
    await waitFor(() => expect(fake.writes).toHaveLength(2));
    expect(fake.writes[1]?.body.expectedPermissionsVersion).toBe(6);
  });
});
