import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import {
  accessRequest,
  CUSTOMER_ONE,
  customerDetail,
  customerPage,
  ownerCandidate,
  PHONE,
  REQUEST_ID,
} from "@/test/customer-fixtures";
import { IDS, makeGrantedUser } from "@/test/fixtures";
import { API, customerDefaultHandlers } from "@/test/msw/customer-handlers";
import { problem } from "@/test/msw/problems";
import { RIYA_ID } from "@/test/admin-fixtures";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";

registerMswLifecycle();

const VISIBLE_CUSTOMER = {
  result: "VISIBLE",
  customer: {
    id: CUSTOMER_ONE,
    displayName: "Meera Kapoor",
    phoneE164: PHONE,
    lifecycle: "PROSPECT",
    archived: false,
    owner: { employeeId: IDS.employee, name: "Asha Verma" },
    matchedOn: "PRIMARY",
  },
};

/** Lookups for the phone the user types. Records each phone parameter the API received. */
function lookupAnswers(body: object) {
  const phones: (string | null)[] = [];
  server.use(
    http.get(`${API}/customers/lookup`, ({ request }) => {
      phones.push(new URL(request.url).searchParams.get("phone"));
      return HttpResponse.json(body);
    }),
  );
  return phones;
}

/** Renders the create page and waits for the app to finish its /me bootstrap. */
async function openCreate() {
  renderApp("/sales/customers/new");
  await screen.findByRole("heading", { name: "New customer" });
}

async function typePhone(text: string) {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Primary phone"), text);
  return user;
}

describe("create customer: lookup before create", () => {
  it("sends the number in E.164 and continues with the form when nothing matches", async () => {
    server.use(...customerDefaultHandlers());
    const phones = lookupAnswers({ result: "NOT_FOUND" });
    await openCreate();
    await typePhone("98765 43210");
    expect(await screen.findByText("No existing customer uses this number.")).toBeInTheDocument();
    expect(phones).toContain("+919876543210");
    expect(screen.getByRole("button", { name: "Create customer" })).toBeEnabled();
  });

  it("links to a visible customer and blocks saving the same number", async () => {
    server.use(...customerDefaultHandlers());
    lookupAnswers(VISIBLE_CUSTOMER);
    await openCreate();
    await typePhone("9876543210");
    expect(await screen.findByRole("link", { name: "Open the existing customer" })).toHaveAttribute(
      "href",
      `/sales/customers/${CUSTOMER_ONE}`,
    );
    expect(screen.getByRole("button", { name: "Create customer" })).toBeDisabled();
  });

  it("says another team member owns it, with no details, and offers a request", async () => {
    server.use(...customerDefaultHandlers());
    lookupAnswers({ result: "RESTRICTED", canRequestAccess: true, pendingRequestId: null });
    await openCreate();
    await typePhone("9876543210");
    expect(
      await screen.findByText("This customer already exists and is owned by another team member."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Meera Kapoor/)).not.toBeInTheDocument();
    expect(screen.getByLabelText("Why do you need this customer?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create customer" })).toBeDisabled();
  });

  it("sends the access request and then shows it as pending", async () => {
    server.use(...customerDefaultHandlers());
    let pending = false;
    const bodies: unknown[] = [];
    server.use(
      http.get(`${API}/customers/lookup`, () =>
        HttpResponse.json({
          result: "RESTRICTED",
          canRequestAccess: !pending,
          pendingRequestId: pending ? REQUEST_ID : null,
        }),
      ),
      http.post(`${API}/customer-access-requests`, async ({ request }) => {
        bodies.push(await request.json());
        pending = true;
        return HttpResponse.json(accessRequest(), { status: 201 });
      }),
    );
    await openCreate();
    const user = await typePhone("9876543210");
    await user.type(
      await screen.findByLabelText("Why do you need this customer?"),
      "Goa trip for her family",
    );
    await user.click(screen.getByRole("button", { name: "Request access" }));
    expect(await screen.findByText("Access request pending")).toBeInTheDocument();
    expect(bodies).toEqual([{ phone: "+919876543210", reason: "Goa trip for her family" }]);
  });

  it("explains when the caller cannot request access", async () => {
    server.use(...customerDefaultHandlers());
    lookupAnswers({ result: "RESTRICTED", canRequestAccess: false, pendingRequestId: null });
    await openCreate();
    await typePhone("9876543210");
    expect(
      await screen.findByText(/You cannot request access to this customer/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Request access" })).not.toBeInTheDocument();
  });

  it("shows an existing pending request without a second form", async () => {
    server.use(...customerDefaultHandlers());
    lookupAnswers({ result: "RESTRICTED", canRequestAccess: true, pendingRequestId: REQUEST_ID });
    await openCreate();
    await typePhone("9876543210");
    expect(await screen.findByText("Access request pending")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View my access requests" })).toHaveAttribute(
      "href",
      "/sales/my-access-requests",
    );
    expect(screen.queryByLabelText("Why do you need this customer?")).not.toBeInTheDocument();
  });

  it("explains a lookup rate limit in minutes", async () => {
    server.use(...customerDefaultHandlers());
    server.use(
      http.get(`${API}/customers/lookup`, () =>
        problem(429, "RATE_LIMITED", { retryAfterSeconds: 900 }),
      ),
    );
    await openCreate();
    await typePhone("9876543210");
    expect(
      await screen.findByText("Too many lookups, try again in 15 minutes."),
    ).toBeInTheDocument();
  });

  it("explains a rate limit on the access request in minutes", async () => {
    server.use(...customerDefaultHandlers());
    lookupAnswers({ result: "RESTRICTED", canRequestAccess: true, pendingRequestId: null });
    server.use(
      http.post(`${API}/customer-access-requests`, () =>
        problem(429, "RATE_LIMITED", { retryAfterSeconds: 600 }),
      ),
    );
    await openCreate();
    const user = await typePhone("9876543210");
    await user.type(
      await screen.findByLabelText("Why do you need this customer?"),
      "Goa trip for her family",
    );
    await user.click(screen.getByRole("button", { name: "Request access" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Too many lookups, try again in 10 minutes.",
    );
  });
});

describe("create customer: submit", () => {
  it("asks for a name and a number before calling the API", async () => {
    server.use(...customerDefaultHandlers());
    let posted = false;
    server.use(
      http.post(`${API}/customers`, () => {
        posted = true;
        return HttpResponse.json(customerDetail(), { status: 201 });
      }),
    );
    const user = userEvent.setup();
    await openCreate();
    await user.click(screen.getByRole("button", { name: "Create customer" }));
    expect(await screen.findByText("Enter the customer's name.")).toBeInTheDocument();
    expect(screen.getByText("Enter a phone number.")).toBeInTheDocument();
    expect(screen.getByLabelText("Name", { exact: true })).toHaveAccessibleDescription(
      "Enter the customer's name.",
    );
    expect(screen.getByLabelText("Primary phone")).toHaveAccessibleDescription(
      /Enter a phone number\./,
    );
    expect(posted).toBe(false);
  });

  it("sends the contract body and opens the new customer", async () => {
    server.use(...customerDefaultHandlers());
    lookupAnswers({ result: "NOT_FOUND" });
    const bodies: unknown[] = [];
    server.use(
      http.post(`${API}/customers`, async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(customerDetail(), { status: 201 });
      }),
      http.get(`${API}/customers/${CUSTOMER_ONE}`, () => HttpResponse.json(customerDetail())),
    );
    const user = userEvent.setup();
    await openCreate();
    await user.type(screen.getByLabelText("Name", { exact: true }), "Meera Kapoor");
    await user.type(screen.getByLabelText("Primary phone"), "+91 98765-43210");
    await user.type(screen.getByLabelText("Tags (optional)"), " vip , family ,");
    await user.click(screen.getByRole("button", { name: "Create customer" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({
      type: "INDIVIDUAL",
      displayName: "Meera Kapoor",
      phone: PHONE,
      alternatePhones: [],
      country: "IN",
      tags: ["vip", "family"],
    });
    expect(bodies[0]).not.toHaveProperty("email");
    expect(await screen.findByRole("heading", { name: "Meera Kapoor" })).toBeInTheDocument();
  });

  it("shows the field error on the phone and a link when a race returns 409 with existingId", async () => {
    server.use(...customerDefaultHandlers());
    lookupAnswers({ result: "NOT_FOUND" });
    server.use(
      http.post(`${API}/customers`, () =>
        problem(409, "DUPLICATE_RECORD", {
          fieldErrors: [
            {
              path: "phone",
              code: "phone_in_use",
              message: "This number belongs to a customer already.",
            },
          ],
          existingId: CUSTOMER_ONE,
        }),
      ),
    );
    const user = userEvent.setup();
    await openCreate();
    await user.type(screen.getByLabelText("Name", { exact: true }), "Meera Kapoor");
    await user.type(screen.getByLabelText("Primary phone"), "9876543210");
    await user.click(screen.getByRole("button", { name: "Create customer" }));
    expect(
      await screen.findByText("This number belongs to a customer already."),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Primary phone")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("link", { name: "Open the existing customer" })).toHaveAttribute(
      "href",
      `/sales/customers/${CUSTOMER_ONE}`,
    );
  });

  it("shows the field error without a link when the caller may not see the existing customer", async () => {
    server.use(...customerDefaultHandlers());
    lookupAnswers({ result: "NOT_FOUND" });
    server.use(
      http.post(`${API}/customers`, () =>
        problem(409, "DUPLICATE_RECORD", {
          fieldErrors: [
            {
              path: "alternatePhones.1",
              code: "phone_in_use",
              message: "This alternate number is taken.",
            },
          ],
        }),
      ),
    );
    const user = userEvent.setup();
    await openCreate();
    await user.type(screen.getByLabelText("Name", { exact: true }), "Meera Kapoor");
    await user.type(screen.getByLabelText("Primary phone"), "9876543210");
    await user.click(screen.getByRole("button", { name: "Add alternate number" }));
    await user.click(screen.getByRole("button", { name: "Add alternate number" }));
    await user.type(screen.getByLabelText("Alternate phone 2"), "9123456789");
    await user.click(screen.getByRole("button", { name: "Create customer" }));
    expect(await screen.findByText("This alternate number is taken.")).toBeInTheDocument();
    expect(screen.getByLabelText("Alternate phone 2")).toHaveAttribute("aria-invalid", "true");
    expect(
      screen.queryByRole("link", { name: "Open the existing customer" }),
    ).not.toBeInTheDocument();
  });
});

describe("create customer: owner picker", () => {
  it("is absent without customers.assign", async () => {
    server.use(...customerDefaultHandlers());
    server.use(
      http.get(`${API}/me`, () => HttpResponse.json(makeGrantedUser(["customers.create"]))),
    );
    await openCreate();
    expect(await screen.findByLabelText("Name", { exact: true })).toBeInTheDocument();
    expect(screen.queryByLabelText(/Owner \(optional/)).not.toBeInTheDocument();
  });

  it("appears with customers.assign alone, lists the server's owner candidates, and never reads /employees", async () => {
    const candidateSearches: string[] = [];
    let employeesRead = false;
    server.use(...customerDefaultHandlers());
    server.use(
      http.get(`${API}/me`, () =>
        HttpResponse.json(makeGrantedUser(["customers.create", "customers.assign"])),
      ),
      http.get(`${API}/customers/owner-candidates`, ({ request }) => {
        candidateSearches.push(new URL(request.url).search);
        return HttpResponse.json(customerPage([ownerCandidate()]));
      }),
      http.get(`${API}/employees`, () => {
        employeesRead = true;
        return problem(403, "FORBIDDEN", { requiredPermission: "employees.view" });
      }),
    );
    await openCreate();
    const list = await screen.findByRole("list", { name: "Eligible employees" });
    expect(within(list).getByRole("button", { name: /Riya Sharma.*Sales/ })).toBeInTheDocument();
    expect(screen.getByLabelText("Owner (optional, defaults to you)")).toBeInTheDocument();
    expect(candidateSearches.length).toBeGreaterThan(0);
    expect(employeesRead).toBe(false);
  });

  it("sends ownerEmployeeId only when someone other than the default owner is picked", async () => {
    const bodies: unknown[] = [];
    lookupAnswers({ result: "NOT_FOUND" });
    server.use(...customerDefaultHandlers());
    server.use(
      http.get(`${API}/me`, () =>
        HttpResponse.json(makeGrantedUser(["customers.create", "customers.assign"])),
      ),
      http.get(`${API}/customers/owner-candidates`, () =>
        HttpResponse.json(customerPage([ownerCandidate()])),
      ),
      http.post(`${API}/customers`, async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(customerDetail(), { status: 201 });
      }),
      http.get(`${API}/customers/${CUSTOMER_ONE}`, () => HttpResponse.json(customerDetail())),
    );
    const user = userEvent.setup();
    await openCreate();
    await user.type(screen.getByLabelText("Name", { exact: true }), "Meera Kapoor");
    await user.type(screen.getByLabelText("Primary phone"), "9876543210");
    await user.click(await screen.findByRole("button", { name: /Riya Sharma/ }));
    await user.click(screen.getByRole("button", { name: "Create customer" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ ownerEmployeeId: RIYA_ID });
  });

  it("omits ownerEmployeeId (the caller is the owner) when nobody is picked", async () => {
    const bodies: unknown[] = [];
    lookupAnswers({ result: "NOT_FOUND" });
    server.use(...customerDefaultHandlers());
    server.use(
      http.get(`${API}/me`, () =>
        HttpResponse.json(makeGrantedUser(["customers.create", "customers.assign"])),
      ),
      http.get(`${API}/customers/owner-candidates`, () =>
        HttpResponse.json(customerPage([ownerCandidate()])),
      ),
      http.post(`${API}/customers`, async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(customerDetail(), { status: 201 });
      }),
      http.get(`${API}/customers/${CUSTOMER_ONE}`, () => HttpResponse.json(customerDetail())),
    );
    const user = userEvent.setup();
    await openCreate();
    await user.type(screen.getByLabelText("Name", { exact: true }), "Meera Kapoor");
    await user.type(screen.getByLabelText("Primary phone"), "9876543210");
    await user.click(screen.getByRole("button", { name: "Create customer" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).not.toHaveProperty("ownerEmployeeId");
  });
});

const ASSIGN_ME = () =>
  http.get(`${API}/me`, () =>
    HttpResponse.json(makeGrantedUser(["customers.create", "customers.assign"])),
  );

describe("create customer: owner picker errors and paging", () => {
  it("on invalid_owner clears the pick, shows the server message by the picker, reloads candidates, and resubmits without an owner", async () => {
    const bodies: unknown[] = [];
    let candidateReads = 0;
    lookupAnswers({ result: "NOT_FOUND" });
    server.use(...customerDefaultHandlers());
    server.use(
      ASSIGN_ME(),
      http.get(`${API}/customers/owner-candidates`, () => {
        candidateReads += 1;
        return HttpResponse.json(customerPage([ownerCandidate()]));
      }),
      http.post(`${API}/customers`, async ({ request }) => {
        bodies.push(await request.json());
        if (bodies.length === 1) {
          return problem(400, "VALIDATION_FAILED", {
            fieldErrors: [
              { path: "ownerEmployeeId", code: "invalid_owner", message: "Riya is suspended" },
            ],
          });
        }
        return HttpResponse.json(customerDetail(), { status: 201 });
      }),
      http.get(`${API}/customers/${CUSTOMER_ONE}`, () => HttpResponse.json(customerDetail())),
    );
    const user = userEvent.setup();
    await openCreate();
    await user.type(screen.getByLabelText("Name", { exact: true }), "Meera Kapoor");
    await user.type(screen.getByLabelText("Primary phone"), "9876543210");
    await user.click(await screen.findByRole("button", { name: /Riya Sharma/ }));
    await user.click(screen.getByRole("button", { name: "Create customer" }));

    expect(await screen.findByText("Riya is suspended")).toBeInTheDocument();
    const search = screen.getByRole("searchbox", { name: "Owner (optional, defaults to you)" });
    expect(search).toHaveAccessibleDescription(/Riya is suspended/);
    expect(screen.getAllByText("Riya is suspended")).toHaveLength(1);
    expect(candidateReads).toBeGreaterThanOrEqual(2);

    await user.click(screen.getByRole("button", { name: "Create customer" }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1]).not.toHaveProperty("ownerEmployeeId");
  });

  it("shows a Show more button and how many employees are shown when the server has more than the page", async () => {
    const page25 = Array.from({ length: 25 }, (_, i) =>
      ownerCandidate({
        employeeId: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
        name: `Employee ${i + 1}`,
      }),
    );
    server.use(...customerDefaultHandlers());
    server.use(
      ASSIGN_ME(),
      http.get(`${API}/customers/owner-candidates`, () =>
        HttpResponse.json(customerPage(page25, 40)),
      ),
    );
    await openCreate();
    expect(await screen.findByText("Showing 25 of 40.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show more" })).toBeInTheDocument();
  });

  it("shows no Show more button when the server total equals the items shown", async () => {
    server.use(...customerDefaultHandlers());
    server.use(
      ASSIGN_ME(),
      http.get(`${API}/customers/owner-candidates`, () =>
        HttpResponse.json(customerPage([ownerCandidate()])),
      ),
    );
    await openCreate();
    await screen.findByRole("button", { name: /Riya Sharma/ });
    expect(screen.queryByRole("button", { name: "Show more" })).not.toBeInTheDocument();
  });
});

describe("create customer: owner becomes ineligible before save", () => {
  it.each([
    "Unknown or inactive employee",
    "This employee cannot view customers",
    "This employee is outside your departments",
  ])(
    "shows %s by the picker, clears the pick, reloads, and creates without an owner",
    async (message) => {
      const bodies: unknown[] = [];
      let candidateReads = 0;
      lookupAnswers({ result: "NOT_FOUND" });
      server.use(...customerDefaultHandlers());
      server.use(
        ASSIGN_ME(),
        http.get(`${API}/customers/owner-candidates`, () => {
          candidateReads += 1;
          return HttpResponse.json(customerPage([ownerCandidate()]));
        }),
        http.post(`${API}/customers`, async ({ request }) => {
          bodies.push(await request.json());
          if (bodies.length === 1) {
            return problem(400, "VALIDATION_FAILED", {
              fieldErrors: [{ path: "ownerEmployeeId", code: "invalid_owner", message }],
            });
          }
          return HttpResponse.json(customerDetail(), { status: 201 });
        }),
        http.get(`${API}/customers/${CUSTOMER_ONE}`, () => HttpResponse.json(customerDetail())),
      );
      const user = userEvent.setup();
      await openCreate();
      await user.type(screen.getByLabelText("Name", { exact: true }), "Meera Kapoor");
      await user.type(screen.getByLabelText("Primary phone"), "9876543210");
      await user.click(await screen.findByRole("button", { name: /Riya Sharma/ }));
      await user.click(screen.getByRole("button", { name: "Create customer" }));

      expect(await screen.findByText(message)).toBeInTheDocument();
      expect(
        screen.getByRole("searchbox", { name: "Owner (optional, defaults to you)" }),
      ).toHaveAccessibleDescription(new RegExp(message));
      expect(candidateReads).toBeGreaterThanOrEqual(2);

      await user.click(screen.getByRole("button", { name: "Create customer" }));
      await waitFor(() => expect(bodies).toHaveLength(2));
      expect(bodies[1]).not.toHaveProperty("ownerEmployeeId");
      await waitFor(() => expect(screen.queryByText(message)).not.toBeInTheDocument());
    },
  );
});
