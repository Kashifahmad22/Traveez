import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { SUPPLIER_HOTEL, supplierDetail } from "@/test/supplier-fixtures";
import { HOTEL_BASE, OTHER_BASE, supplierDefaultHandlers } from "@/test/msw/supplier-handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";
import { GST_VERIFICATION_RESET_NOTE, SUPPLIER_VERSION_CONFLICT_MESSAGE } from "../messages";

// First renders cold-start the router and shell; allow more than the default 5s under parallel load.
vi.setConfig({ testTimeout: 20_000 });

registerMswLifecycle();

const DETAIL_PATH = `/catalog/hotels/${SUPPLIER_HOTEL}/edit`;
const DETAIL_URL = `${HOTEL_BASE}/${SUPPLIER_HOTEL}`;

/** Captures the body of the first matching write, and answers with `reply`. */
function captureWrite(
  method: "post" | "patch",
  url: string,
  reply: () => Response = () =>
    HttpResponse.json(supplierDetail(), { status: method === "post" ? 201 : 200 }),
) {
  const seen: { body: Record<string, unknown> | undefined; calls: number } = {
    body: undefined,
    calls: 0,
  };
  server.use(
    http[method](url, async ({ request }) => {
      seen.calls += 1;
      seen.body = (await request.json()) as Record<string, unknown>;
      return reply();
    }),
    ...supplierDefaultHandlers(),
  );
  return seen;
}

async function fillName(name: string) {
  await userEvent.type(await screen.findByLabelText("Supplier name"), name);
}

describe("supplier form: create (hotel)", () => {
  it("posts a registered hotel with its GSTIN, and pre-fills the registered state from it", async () => {
    server.use(...supplierDefaultHandlers());
    const seen = captureWrite("post", HOTEL_BASE);
    renderApp("/catalog/hotels/new");
    await fillName("Sea View Resort");
    await userEvent.selectOptions(screen.getByLabelText("GST status"), "REGISTERED");
    await userEvent.type(screen.getByLabelText("GSTIN"), "07aabcu9603r1zx");
    expect(screen.getByLabelText("Registered state code")).toHaveValue("07");
    await userEvent.click(screen.getByRole("button", { name: "Create supplier" }));

    await waitFor(() => expect(seen.calls).toBe(1));
    expect(seen.body).toMatchObject({
      category: "HOTEL",
      name: "Sea View Resort",
      gstStatus: "REGISTERED",
      gstin: "07AABCU9603R1ZX",
      gstStateCode: "07",
    });
    expect(seen.body).not.toHaveProperty("notes");
  });

  it("asks for the GSTIN and registered state before it sends a registered supplier", async () => {
    server.use(...supplierDefaultHandlers());
    const seen = captureWrite("post", HOTEL_BASE);
    renderApp("/catalog/hotels/new");
    await fillName("Sea View Resort");
    await userEvent.selectOptions(screen.getByLabelText("GST status"), "REGISTERED");
    await userEvent.click(screen.getByRole("button", { name: "Create supplier" }));

    const messages = await screen.findAllByText("Required for a registered supplier", {
      selector: "p",
    });
    expect(messages).toHaveLength(2);
    expect(screen.getByLabelText("GSTIN")).toHaveAttribute("aria-invalid", "true");
    expect(seen.calls).toBe(0);
  });

  it("refuses a registered state that differs from the GSTIN", async () => {
    server.use(...supplierDefaultHandlers());
    const seen = captureWrite("post", HOTEL_BASE);
    renderApp("/catalog/hotels/new");
    await fillName("Sea View Resort");
    await userEvent.selectOptions(screen.getByLabelText("GST status"), "REGISTERED");
    await userEvent.type(screen.getByLabelText("GSTIN"), "07AABCU9603R1ZX");
    await userEvent.clear(screen.getByLabelText("Registered state code"));
    await userEvent.type(screen.getByLabelText("Registered state code"), "27");
    await userEvent.click(screen.getByRole("button", { name: "Create supplier" }));

    expect(await screen.findByText("Must match the GSTIN")).toBeVisible();
    expect(seen.calls).toBe(0);
  });

  it("hides the GST fields unless the status is Registered", async () => {
    server.use(...supplierDefaultHandlers());
    renderApp("/catalog/hotels/new");
    await screen.findByLabelText("Supplier name");
    expect(screen.getByLabelText("GST status")).toHaveValue("UNKNOWN");
    expect(screen.queryByLabelText("GSTIN")).toBeNull();
    expect(screen.queryByLabelText("Registered state code")).toBeNull();
  });

  it("shows the hotel category as fixed, with no category choice", async () => {
    server.use(...supplierDefaultHandlers());
    renderApp("/catalog/hotels/new");
    expect(await screen.findByText("Hotel")).toBeVisible();
    expect(screen.queryByLabelText("Category")).toBeNull();
  });

  it("explains that location is not used for GST", async () => {
    server.use(...supplierDefaultHandlers());
    renderApp("/catalog/hotels/new");
    expect(await screen.findByText(/Location is not used for GST/)).toBeVisible();
  });

  it("shows a server category error at form level, since a hotel category is not editable", async () => {
    server.use(
      http.post(HOTEL_BASE, () =>
        problem(400, "VALIDATION_FAILED", {
          fieldErrors: [
            { path: "category", code: "category_not_in_family", message: "Not allowed" },
          ],
        }),
      ),
      ...supplierDefaultHandlers(),
    );
    renderApp("/catalog/hotels/new");
    await fillName("Sea View Resort");
    await userEvent.click(screen.getByRole("button", { name: "Create supplier" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Choose a category from this list.");
  });
});

describe("supplier form: create (other)", () => {
  it("offers only the other family's categories", async () => {
    server.use(...supplierDefaultHandlers());
    renderApp("/catalog/suppliers/new");
    const category = await screen.findByLabelText("Category");
    const options = within(category)
      .getAllByRole("option")
      .map((o) => o.textContent);
    expect(options).toEqual([
      "Choose a category",
      "Activity",
      "DMC",
      "Guide",
      "Visa",
      "Insurance",
      "Other",
    ]);
  });

  it("posts the chosen category to the other base", async () => {
    server.use(...supplierDefaultHandlers());
    const seen = captureWrite("post", OTHER_BASE);
    renderApp("/catalog/suppliers/new");
    await userEvent.selectOptions(await screen.findByLabelText("Category"), "GUIDE");
    await fillName("City Guide Co");
    await userEvent.click(screen.getByRole("button", { name: "Create supplier" }));
    await waitFor(() => expect(seen.calls).toBe(1));
    expect(seen.body).toMatchObject({
      category: "GUIDE",
      name: "City Guide Co",
      gstStatus: "UNKNOWN",
    });
  });
});

describe("supplier form: edit", () => {
  it("sends only the changed field with the version the form was loaded at", async () => {
    server.use(...supplierDefaultHandlers());
    const seen = captureWrite("patch", DETAIL_URL, () =>
      HttpResponse.json(supplierDetail({ city: "Panaji", version: 2 })),
    );
    renderApp(DETAIL_PATH);
    const city = await screen.findByLabelText("City");
    await userEvent.clear(city);
    await userEvent.type(city, "Panaji");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(seen.calls).toBe(1));
    expect(seen.body).toEqual({ expectedVersion: 1, city: "Panaji" });
  });

  it("warns that verification will be reset when the GST status changes, and sends the reset fields", async () => {
    server.use(...supplierDefaultHandlers());
    const seen = captureWrite("patch", DETAIL_URL, () =>
      HttpResponse.json(supplierDetail({ version: 2 })),
    );
    renderApp(DETAIL_PATH);
    await screen.findByLabelText("GST status");
    expect(screen.queryByRole("note")).toBeNull();

    await userEvent.selectOptions(screen.getByLabelText("GST status"), "UNKNOWN");
    expect(screen.getByRole("note")).toHaveTextContent(GST_VERIFICATION_RESET_NOTE);
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(seen.calls).toBe(1));
    expect(seen.body).toEqual({
      expectedVersion: 1,
      gstStatus: "UNKNOWN",
      gstin: null,
      gstStateCode: null,
    });
  });

  it("sends nothing when nothing changed, and returns to the detail", async () => {
    server.use(...supplierDefaultHandlers());
    const seen = captureWrite("patch", DETAIL_URL);
    renderApp(DETAIL_PATH);
    await screen.findByLabelText("City");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByRole("heading", { level: 1, name: "Sea View Resort" });
    expect(seen.calls).toBe(0);
  });

  it("shows the version conflict message on a 409", async () => {
    server.use(
      http.patch(DETAIL_URL, () => problem(409, "VERSION_CONFLICT")),
      ...supplierDefaultHandlers(),
    );
    renderApp(DETAIL_PATH);
    const city = await screen.findByLabelText("City");
    await userEvent.clear(city);
    await userEvent.type(city, "Panaji");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(SUPPLIER_VERSION_CONFLICT_MESSAGE);
  });
});
