import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { makeGrantedUser } from "@/test/fixtures";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";
import { paymentReminderSettings } from "@/test/settings-fixtures";
import { REMINDER_CONFLICT_MESSAGE, REMINDER_SAVED_MESSAGE } from "./payment-reminders-card";

registerMswLifecycle();

const API = "/api/v1";
const SETTINGS_URL = `${API}/settings/payment-reminders`;
const PAGE = "/settings/payment-reminders";

function asUser(keys: string[]) {
  server.use(http.get(`${API}/me`, () => HttpResponse.json(makeGrantedUser(keys))));
}

/** Records every PUT body and answers with `respond`. */
function onPut(respond: (body: Record<string, unknown>) => Response) {
  const bodies: Record<string, unknown>[] = [];
  server.use(
    http.put(SETTINGS_URL, async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      bodies.push(body);
      return respond(body);
    }),
  );
  return bodies;
}

describe("payment reminders settings card", () => {
  it("is read-only without settings.edit", async () => {
    asUser(["settings.view"]);
    renderApp(PAGE);
    const section = await screen.findByRole("region", { name: "Reminder timing" });

    expect(within(section).getByText("3 days before the due date")).toBeInTheDocument();
    expect(within(section).getByText("1 day after the due date")).toBeInTheDocument();
    expect(within(section).queryByRole("combobox")).toBeNull();
    expect(within(section).queryByRole("button", { name: /Save reminder settings/ })).toBeNull();
  });

  it("shows the booking-owner copy with the settings", async () => {
    asUser(["settings.view"]);
    renderApp(PAGE);
    const section = await screen.findByRole("region", { name: "Reminder timing" });
    expect(section).toHaveTextContent("assigned to the booking owner");
    expect(section).toHaveTextContent("closes automatically when its instalment is paid");
  });

  it("shows Off for a switched-off reminder, read-only", async () => {
    asUser(["settings.view"]);
    server.use(
      http.get(SETTINGS_URL, () =>
        HttpResponse.json(paymentReminderSettings({ daysBefore: null, daysAfter: null })),
      ),
    );
    renderApp(PAGE);
    const section = await screen.findByRole("region", { name: "Reminder timing" });
    expect(within(section).getByText(/^Off \(no reminder before/)).toBeInTheDocument();
    expect(within(section).getByText(/^Off \(no overdue reminder\)/)).toBeInTheDocument();
  });

  it("saves with the version it read and shows the saved notice", async () => {
    asUser(["settings.view", "settings.edit"]);
    const user = userEvent.setup();
    const bodies = onPut((body) =>
      HttpResponse.json(
        paymentReminderSettings({
          daysBefore: body.daysBefore as number | null,
          daysAfter: body.daysAfter as number | null,
          version: 2,
        }),
      ),
    );
    renderApp(PAGE);
    const before = await screen.findByLabelText("Remind before the due date");
    await user.selectOptions(before, "7");
    await user.click(screen.getByRole("button", { name: "Save reminder settings" }));

    expect(await screen.findByRole("status")).toHaveTextContent(REMINDER_SAVED_MESSAGE);
    expect(bodies).toEqual([{ expectedVersion: 1, daysBefore: 7, daysAfter: 1 }]);
  });

  it("sends null for Off on either window", async () => {
    asUser(["settings.view", "settings.edit"]);
    const user = userEvent.setup();
    const bodies = onPut(() => HttpResponse.json(paymentReminderSettings({ version: 2 })));
    renderApp(PAGE);
    await user.selectOptions(await screen.findByLabelText("Remind before the due date"), "off");
    await user.selectOptions(
      screen.getByLabelText("Remind after the due date, while unpaid"),
      "off",
    );
    await user.click(screen.getByRole("button", { name: "Save reminder settings" }));

    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({ expectedVersion: 1, daysBefore: null, daysAfter: null });
  });

  it("shows the reload prompt on 409 and reloads the latest settings", async () => {
    asUser(["settings.view", "settings.edit"]);
    const user = userEvent.setup();
    onPut(() => problem(409, "VERSION_CONFLICT"));
    renderApp(PAGE);
    await user.selectOptions(await screen.findByLabelText("Remind before the due date"), "5");

    // Installed after the first read, so every read from here on is the reloaded, newer version.
    let reads = 0;
    server.use(
      http.get(SETTINGS_URL, () => {
        reads += 1;
        return HttpResponse.json(paymentReminderSettings({ daysBefore: 10, version: 2 }));
      }),
    );
    await user.click(screen.getByRole("button", { name: "Save reminder settings" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(REMINDER_CONFLICT_MESSAGE);

    await user.click(within(alert).getByRole("button", { name: "Reload settings" }));
    expect(await screen.findByDisplayValue("10 days before the due date")).toBeInTheDocument();
    expect(screen.queryByText(REMINDER_CONFLICT_MESSAGE)).toBeNull();
    expect(reads).toBe(1);
  });

  it("shows the server's permission message for a refused save", async () => {
    asUser(["settings.view", "settings.edit"]);
    const user = userEvent.setup();
    onPut(() => problem(403, "FORBIDDEN"));
    renderApp(PAGE);
    await screen.findByLabelText("Remind before the due date");
    await user.click(screen.getByRole("button", { name: "Save reminder settings" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "You do not have permission to make this change.",
    );
  });
});
