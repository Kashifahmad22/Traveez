import { screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import {
  openCustomer,
  serveCustomer,
  serveUserWith,
} from "@/features/customers/crm/crm-test-helpers";
import { openEnquiry, serveEnquiry } from "@/features/enquiries/enquiry-test-helpers";
import { CUSTOMER_ONE } from "@/test/customer-fixtures";
import { ENQUIRY_ONE } from "@/test/enquiry-fixtures";
import { enquiryDefaultHandlers } from "@/test/msw/enquiry-handlers";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { task } from "@/test/task-fixtures";
import { API, paramsOf, serveTasks } from "../task-test-helpers";

registerMswLifecycle();

describe("record task panels", () => {
  it("lists the customer's tasks with view=all and the open status", async () => {
    const seen = serveTasks([task()]);
    serveCustomer(enquiryDefaultHandlers());
    await openCustomer();
    await waitFor(() =>
      expect(paramsOf(seen.at(-1))).toEqual({
        view: "all",
        status: "OPEN",
        customerId: CUSTOMER_ONE,
        page: "1",
        pageSize: "25",
      }),
    );
    expect(await screen.findByRole("region", { name: "Follow-ups" })).toBeInTheDocument();
  });

  it("lists the enquiry's tasks by enquiryId", async () => {
    const seen = serveTasks([]);
    server.use(
      http.get(`${API}/quotations`, () =>
        HttpResponse.json({ items: [], page: 1, pageSize: 25, total: 0 }),
      ),
    );
    serveEnquiry([]);
    await openEnquiry();
    await waitFor(() => expect(paramsOf(seen.at(-1)).enquiryId).toBe(ENQUIRY_ONE));
    expect(paramsOf(seen.at(-1))).not.toHaveProperty("customerId");
  });

  it("shows the empty message for the status shown", async () => {
    serveTasks([]);
    serveCustomer(enquiryDefaultHandlers());
    await openCustomer();
    expect(await screen.findByText("No open follow-ups on this record.")).toBeInTheDocument();
  });

  it("is hidden without followups.view and makes no task request", async () => {
    const seen = serveTasks([task()]);
    serveUserWith(["customers.view"]);
    serveCustomer(enquiryDefaultHandlers());
    await openCustomer();
    expect(screen.queryByRole("region", { name: "Follow-ups" })).toBeNull();
    expect(seen).toHaveLength(0);
  });

  it("hides Add follow-up without followups.create", async () => {
    serveTasks([]);
    serveUserWith(["customers.view", "followups.view"]);
    serveCustomer(enquiryDefaultHandlers());
    await openCustomer();
    expect(await screen.findByRole("region", { name: "Follow-ups" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add follow-up" })).toBeNull();
  });
});
