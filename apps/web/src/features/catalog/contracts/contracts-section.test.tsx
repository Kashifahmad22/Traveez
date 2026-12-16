import { configure, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { makeGrantedUser } from "@/test/fixtures";
import { HOTEL_ID } from "@/test/catalog-fixtures";
import { CONTRACT_ID, hotelContract } from "@/test/hotel-rates-fixtures";
import { catalogHandlers } from "@/test/msw/catalog-handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";

configure({ asyncUtilTimeout: 5000 });
registerMswLifecycle();

const DETAIL_CONTRACTS = `/catalog/hotel-properties/${HOTEL_ID}?tab=contracts`;
const CONTRACTS_PATH = `/api/v1/hotels/${HOTEL_ID}/contracts`;

function asSensitiveUser(overrides: Parameters<typeof server.use>[0][] = []) {
  server.use(
    ...overrides,
    ...catalogHandlers(),
    http.get("/api/v1/me", () =>
      HttpResponse.json(
        makeGrantedUser(["hotels.view", "hotels.edit"], {
          sensitive: ["sensitive.hotel_rates"] as never,
        }),
      ),
    ),
  );
}

describe("contracts tab", () => {
  it("maps contract_has_active_rates on cancel to its message and keeps the contract", async () => {
    asSensitiveUser([
      http.get(CONTRACTS_PATH, () =>
        HttpResponse.json({ items: [hotelContract({ activeRateCount: 2 })] }),
      ),
      http.post(`/api/v1/hotel-contracts/${CONTRACT_ID}/cancel`, () =>
        problem(422, "BUSINESS_RULE_VIOLATION", {
          fieldErrors: [{ path: "", code: "contract_has_active_rates", message: "active rates" }],
        }),
      ),
    ]);
    renderApp(DETAIL_CONTRACTS);

    await userEvent.click(
      await screen.findByRole("button", { name: "Cancel contract FY 2026-27 net contract" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Cancel contract" });
    await userEvent.type(within(dialog).getByLabelText("Reason"), "Hotel closing");
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel contract" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(/still has active rates/);
  });

  it("adds a contract with its dates and sends the optional reference", async () => {
    let body: Record<string, unknown> | undefined;
    asSensitiveUser([
      http.post(CONTRACTS_PATH, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(hotelContract({ name: "Summer 2027" }), { status: 201 });
      }),
    ]);
    renderApp(DETAIL_CONTRACTS);

    await userEvent.click(await screen.findByRole("button", { name: "Add contract" }));
    const dialog = await screen.findByRole("dialog", { name: "Add contract" });
    await userEvent.type(within(dialog).getByLabelText(/Contract name/), "Summer 2027");
    await userEvent.type(within(dialog).getByLabelText("Reference"), "NC-27");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add contract" }));

    expect(await screen.findByText("Contract added.")).toBeVisible();
    expect(body).toMatchObject({ name: "Summer 2027", reference: "NC-27" });
    expect(body).toHaveProperty("validFrom");
    expect(body).toHaveProperty("validTo");
    expect(body).not.toHaveProperty("notes");
  });
});
