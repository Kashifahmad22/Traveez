import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse, type HttpHandler } from "msw";
import { describe, expect, it } from "vitest";
import { renderApp } from "@/test/render-app";
import { gstRegistration } from "@/test/invoice-fixtures";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { serveStaff } from "@/features/payments/payment-test-helpers";
import { REGISTRATION_ONE } from "@/test/invoice-fixtures";

registerMswLifecycle();

const GST_URL = "/api/v1/gst-registrations";
const ADDRESS_URL = `${GST_URL}/${REGISTRATION_ONE}/address`;
const ADDRESS = { line1: "12 MG Road", line2: null, city: "Pune", pincode: "411001" };

async function openTax(
  registrations = [gstRegistration()],
  keys: readonly string[] = ["gst.view", "gst.edit"],
  handlers: HttpHandler[] = [],
) {
  serveStaff(keys);
  server.use(
    http.get(GST_URL, () => HttpResponse.json(registrations)),
    ...handlers,
  );
  renderApp("/settings/tax");
  return screen.findByRole("heading", { level: 1, name: "GST registrations" });
}

describe("GST registrations (Settings › Tax)", () => {
  it("says a registration has no address yet and offers to set one", async () => {
    await openTax();
    const item = (await screen.findByText(/27AABCU9603R1ZX/)).closest("li") as HTMLElement;
    expect(within(item).getByText("No address yet — invoices need one.")).toBeInTheDocument();
    expect(within(item).getByRole("button", { name: "Set address" })).toBeInTheDocument();
    expect(within(item).getByText("Default")).toBeInTheDocument();
  });

  it("shows the saved address and offers to change it", async () => {
    await openTax([
      gstRegistration({
        address: { line1: "12 MG Road", line2: "Near Park", city: "Pune", pincode: "411001" },
      }),
    ]);
    const item = (await screen.findByText(/27AABCU9603R1ZX/)).closest("li") as HTMLElement;
    expect(within(item).getByText("12 MG Road, Near Park, Pune, 411001")).toBeInTheDocument();
    expect(within(item).getByRole("button", { name: "Change address" })).toBeInTheDocument();
  });

  it("hides the address actions without gst.edit", async () => {
    await openTax([gstRegistration()], ["gst.view"]);
    await screen.findByText(/27AABCU9603R1ZX/);
    expect(screen.queryByRole("button", { name: "Set address" })).not.toBeInTheDocument();
  });

  it("says when there are no registrations", async () => {
    await openTax([]);
    expect(await screen.findByText("No GST registrations yet.")).toBeInTheDocument();
  });

  it("saves the address with its reason and confirms", async () => {
    const bodies: Record<string, unknown>[] = [];
    const user = userEvent.setup();
    await openTax([gstRegistration()], undefined, [
      http.put(ADDRESS_URL, async ({ request }) => {
        bodies.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json(gstRegistration({ address: ADDRESS }));
      }),
    ]);
    await user.click(await screen.findByRole("button", { name: "Set address" }));
    const dialog = await screen.findByRole("dialog", { name: "Registration address" });
    await user.type(within(dialog).getByLabelText("Address line 1"), "12 MG Road");
    await user.type(within(dialog).getByLabelText("City"), "Pune");
    await user.type(within(dialog).getByLabelText("PIN code"), "411001");
    await user.type(within(dialog).getByLabelText("Reason"), "Owner entered the address");
    await user.click(within(dialog).getByRole("button", { name: "Save address" }));

    expect(await screen.findByRole("status")).toHaveTextContent("Address saved.");
    expect(bodies).toEqual([
      {
        address: { line1: "12 MG Road", city: "Pune", pincode: "411001" },
        reason: "Owner entered the address",
      },
    ]);
  });

  it("sends line 2 only when it is typed and checks the PIN", async () => {
    const bodies: Record<string, unknown>[] = [];
    const user = userEvent.setup();
    await openTax([gstRegistration()], undefined, [
      http.put(ADDRESS_URL, async ({ request }) => {
        bodies.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json(gstRegistration({ address: ADDRESS }));
      }),
    ]);
    await user.click(await screen.findByRole("button", { name: "Set address" }));
    const dialog = await screen.findByRole("dialog", { name: "Registration address" });
    await user.type(within(dialog).getByLabelText("Address line 1"), "12 MG Road");
    await user.type(within(dialog).getByLabelText("City"), "Pune");
    await user.type(within(dialog).getByLabelText("PIN code"), "12345");
    await user.type(within(dialog).getByLabelText("Reason"), "Owner entered the address");
    await user.click(within(dialog).getByRole("button", { name: "Save address" }));
    expect(await within(dialog).findByText("PIN code is 6 digits.")).toBeInTheDocument();
    expect(bodies).toHaveLength(0);

    await user.clear(within(dialog).getByLabelText("PIN code"));
    await user.type(within(dialog).getByLabelText("PIN code"), "411001");
    await user.type(within(dialog).getByLabelText("Address line 2 (optional)"), "Near Park");
    await user.click(within(dialog).getByRole("button", { name: "Save address" }));
    await screen.findByRole("status");
    expect(bodies[0]).toEqual({
      address: { line1: "12 MG Road", line2: "Near Park", city: "Pune", pincode: "411001" },
      reason: "Owner entered the address",
    });
  });

  it("shows the no-permission copy when the API refuses the save", async () => {
    const user = userEvent.setup();
    await openTax([gstRegistration()], undefined, [
      http.put(ADDRESS_URL, () => problem(403, "FORBIDDEN", { requiredPermission: "gst.edit" })),
    ]);
    await user.click(await screen.findByRole("button", { name: "Set address" }));
    const dialog = await screen.findByRole("dialog", { name: "Registration address" });
    await user.type(within(dialog).getByLabelText("Address line 1"), "12 MG Road");
    await user.type(within(dialog).getByLabelText("City"), "Pune");
    await user.type(within(dialog).getByLabelText("PIN code"), "411001");
    await user.type(within(dialog).getByLabelText("Reason"), "Owner entered the address");
    await user.click(within(dialog).getByRole("button", { name: "Save address" }));
    expect(
      await within(dialog).findByText("You do not have permission to make this change."),
    ).toBeInTheDocument();
  });
});
