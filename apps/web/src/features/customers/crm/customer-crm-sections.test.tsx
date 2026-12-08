import { screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { cursorPage, interaction, note, traveller } from "@/test/crm-fixtures";
import { registerMswLifecycle } from "@/test/msw/server";
import {
  INTERACTIONS_URL,
  NOTES_URL,
  openCustomer,
  serveCustomer,
  serveUserWith,
  TRAVELLERS_URL,
} from "./crm-test-helpers";

registerMswLifecycle();

describe("CRM-3 sections on the customer page", () => {
  it("hides interactions and notes, and does not request them, without crm.view", async () => {
    const requested: string[] = [];
    serveUserWith(["customers.view", "customers.edit"]);
    serveCustomer([
      http.get(INTERACTIONS_URL, () => {
        requested.push("interactions");
        return HttpResponse.json(cursorPage([]));
      }),
      http.get(NOTES_URL, () => {
        requested.push("notes");
        return HttpResponse.json(cursorPage([]));
      }),
    ]);
    await openCustomer();
    expect(await screen.findByRole("region", { name: "Travellers" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Travel preferences" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Interactions" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Notes" })).not.toBeInTheDocument();
    expect(requested).toEqual([]);
  });

  it("shows interactions and notes with crm.view", async () => {
    serveUserWith(["customers.view", "crm.view"]);
    serveCustomer();
    await openCustomer();
    expect(await screen.findByRole("region", { name: "Interactions" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Notes" })).toBeInTheDocument();
  });

  it("keeps the details and the activity timeline working alongside the CRM sections", async () => {
    serveCustomer();
    await openCustomer();
    expect(await screen.findByRole("region", { name: "Activity" })).toBeInTheDocument();
    expect(screen.getByText("Pune")).toBeInTheDocument();
  });

  it("does not render a response with an unexpected extra field", async () => {
    serveCustomer([
      http.get(TRAVELLERS_URL, () =>
        HttpResponse.json({
          items: [{ ...traveller(), passportNumber: "Z1234567" }],
        }),
      ),
      http.get(INTERACTIONS_URL, () =>
        HttpResponse.json(cursorPage([{ ...interaction(), internalCost: 900 }])),
      ),
      http.get(NOTES_URL, () =>
        HttpResponse.json(cursorPage([{ ...note(), body: "Visible text", extra: true }])),
      ),
    ]);
    await openCustomer();
    const travellers = await screen.findByRole("region", { name: "Travellers" });
    const interactions = screen.getByRole("region", { name: "Interactions" });
    const notes = screen.getByRole("region", { name: "Notes" });
    expect(
      await within(travellers).findByText("Something went wrong.", {}, { timeout: 8000 }),
    ).toBeInTheDocument();
    expect(
      await within(interactions).findByText("Something went wrong.", {}, { timeout: 8000 }),
    ).toBeInTheDocument();
    expect(
      await within(notes).findByText("Something went wrong.", {}, { timeout: 8000 }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Anaya Kapoor")).not.toBeInTheDocument();
    expect(screen.queryByText("Visible text")).not.toBeInTheDocument();
    expect(screen.queryByText("Z1234567")).not.toBeInTheDocument();
  });
});
