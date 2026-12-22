import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { problem } from "@/test/msw/problems";
import { costingDraftVersion, quotationDetail, QUOTATION_ONE } from "@/test/quotation-fixtures";
import type { QuotationDetail } from "@ghar/contracts";
import {
  ALL_QUOTATION_KEYS,
  DETAIL_URL,
  openQuotation,
  serveQuotation,
  serveUserKeys,
} from "../quotation-test-helpers";
import { at } from "@/test/at";

registerMswLifecycle();

const DRAFT_URL = `${DETAIL_URL(QUOTATION_ONE)}/draft`;
const ACTION = (name: string) => `${DETAIL_URL(QUOTATION_ONE)}/${name}`;

function draftDetail(
  allowedActions: QuotationDetail["allowedActions"],
  extra: Partial<QuotationDetail> = {},
): QuotationDetail {
  return quotationDetail({
    state: "DRAFT",
    currentVersionNo: 2,
    version: 3,
    current: costingDraftVersion(),
    versions: [
      { versionNo: 2, state: "DRAFT", createdAt: "2026-12-09T10:00:00.000Z", finalizedAt: null },
    ],
    allowedActions,
    ...extra,
  });
}

/** Records the JSON body of the first request to a write URL. */
function recordBody(
  method: "put" | "patch" | "post",
  url: string,
  status = 200,
  respond?: () => Response,
) {
  const bodies: unknown[] = [];
  server.use(
    http[method](url, async ({ request }) => {
      bodies.push(await request.json().catch(() => undefined));
      if (respond) return respond();
      return HttpResponse.json(quotationDetail({ version: 4, state: "APPROVED" }), {
        status,
      });
    }),
  );
  return bodies;
}

describe("content edit", () => {
  it("sends the PATCH body exactly with expectedVersion and cleared fields as null", async () => {
    const user = userEvent.setup();
    serveQuotation(draftDetail(["edit_content"]));
    const bodies = recordBody("patch", `${DRAFT_URL}/content`);
    await openQuotation();
    await user.click(screen.getByRole("button", { name: "Edit content" }));
    const form = screen.getByRole("form", { name: "Edit quotation content" });
    const inclusions = within(form).getByLabelText("Inclusions (one per line)");
    await user.clear(inclusions);
    await user.type(inclusions, "Sightseeing{enter}  Breakfast  ");
    await user.clear(within(form).getByLabelText("Payment terms"));
    await user.click(within(form).getByRole("button", { name: "Save content" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({
      expectedVersion: 3,
      validUntil: "2027-01-31",
      inclusions: ["Sightseeing", "Breakfast"],
      exclusions: ["Personal expenses"],
      termsText: "Rates subject to availability at booking.",
      paymentTermsText: null,
      notesToCustomer: "Thank you for choosing us.",
    });
  });

  it("keeps edits and offers Reload latest on a 409", async () => {
    const user = userEvent.setup();
    let detailCalls = 0;
    serveQuotation(draftDetail(["edit_content"]), [
      http.get(DETAIL_URL(QUOTATION_ONE), () => {
        detailCalls += 1;
        return HttpResponse.json(draftDetail(["edit_content"]));
      }),
    ]);
    recordBody("patch", `${DRAFT_URL}/content`, 409, () =>
      problem(409, "CONFLICT", { currentRevision: "4" }),
    );
    await openQuotation();
    await user.click(screen.getByRole("button", { name: "Edit content" }));
    const form = screen.getByRole("form", { name: "Edit quotation content" });
    const terms = within(form).getByLabelText("Terms");
    await user.clear(terms);
    await user.type(terms, "My edited terms");
    await user.click(within(form).getByRole("button", { name: "Save content" }));
    expect(await screen.findByText(/changed by someone else/)).toBeInTheDocument();
    expect(within(form).getByLabelText("Terms")).toHaveValue("My edited terms");
    const before = detailCalls;
    await user.click(screen.getByRole("button", { name: "Reload latest" }));
    await waitFor(() => expect(detailCalls).toBeGreaterThan(before));
    expect(within(form).getByLabelText("Terms")).toHaveValue("My edited terms");
  });
});

describe("pricing", () => {
  it("sends paise strings and basis points exactly, from rupee input", async () => {
    const user = userEvent.setup();
    serveQuotation(draftDetail(["price", "edit_content"]));
    const bodies = recordBody("put", `${DRAFT_URL}/pricing`);
    await openQuotation();
    await user.click(screen.getByRole("button", { name: "Price" }));
    const form = screen.getByRole("form", { name: "Price quotation" });
    const amounts = within(form).getAllByLabelText("Unit cost amount");
    await user.clear(at(amounts, 0));
    await user.type(at(amounts, 0), "1,500.50");
    const markups = within(form).getAllByLabelText("Markup value");
    await user.clear(at(markups, 0));
    await user.type(at(markups, 0), "12");
    await user.clear(at(amounts, 1));
    await user.type(at(amounts, 1), "12");
    await user.type(at(markups, 1), "5");
    await user.click(within(form).getByRole("button", { name: "Save and price" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({
      expectedVersion: 3,
      isOverseasPackage: false,
      lines: [
        {
          category: "HOTEL",
          description: "Hotel stay, Goa beach resort",
          quantity: 4,
          unitCost: { currency: "INR", amountMinor: "150050" },
          supplierTaxRuleCode: null,
          supplierPriceIncludesTax: false,
          markup: { kind: "bps", bps: 1200 },
        },
        {
          category: "TRANSPORT",
          unitCost: { currency: "INR", amountMinor: "1200" },
          markup: { kind: "bps", bps: 500 },
        },
      ],
    });
    expect(bodies[0]).not.toHaveProperty("supplyModel");
  });

  it.each(["1.234", "-5", "1e3"])(
    "does not send %j and says what is wrong on that line",
    async (amount) => {
      const user = userEvent.setup();
      serveQuotation(draftDetail(["price"]));
      const bodies = recordBody("put", `${DRAFT_URL}/pricing`);
      await openQuotation();
      await user.click(screen.getByRole("button", { name: "Price" }));
      const form = screen.getByRole("form", { name: "Price quotation" });
      const amounts = within(form).getAllByLabelText("Unit cost amount");
      await user.clear(at(amounts, 0));
      await user.type(at(amounts, 0), amount);
      await user.click(within(form).getByRole("button", { name: "Save and price" }));
      expect(
        await within(form).findByText(/Enter a plain amount|Use at most 2 decimal/),
      ).toBeInTheDocument();
      expect(bodies).toHaveLength(0);
    },
  );

  it("shows a 400 pricing field error on the line field it names", async () => {
    const user = userEvent.setup();
    serveQuotation(draftDetail(["price"]));
    recordBody("put", `${DRAFT_URL}/pricing`, 400, () =>
      problem(400, "VALIDATION_FAILED", {
        fieldErrors: [
          { path: "lines.1.supplierTaxRuleCode", code: "tax_rule_missing", message: "x" },
        ],
      }),
    );
    await openQuotation();
    await user.click(screen.getByRole("button", { name: "Price" }));
    const form = screen.getByRole("form", { name: "Price quotation" });
    const amounts = within(form).getAllByLabelText("Unit cost amount");
    const markups = within(form).getAllByLabelText("Markup value");
    await user.type(at(amounts, 0), "10");
    await user.type(at(markups, 0), "5");
    await user.type(at(amounts, 1), "10");
    await user.type(at(markups, 1), "5");
    await user.click(within(form).getByRole("button", { name: "Save and price" }));
    const fieldset = within(form).getByRole("group", { name: /Line 2/ });
    expect(
      await within(fieldset).findByText("No tax rule applies to this line."),
    ).toBeInTheDocument();
    expect(
      within(form).getAllByLabelText("Supplier tax rule code (optional)")[0],
    ).not.toHaveAccessibleDescription(/No tax rule/);
  });
});

describe("decisions", () => {
  it("finalises with expectedVersion and reports the new state", async () => {
    const user = userEvent.setup();
    serveQuotation(draftDetail(["finalize"]));
    const bodies = recordBody("post", ACTION("finalize"));
    await openQuotation();
    await user.click(screen.getByRole("button", { name: "Finalise" }));
    await waitFor(() => expect(bodies).toEqual([{ expectedVersion: 3 }]));
    expect(await screen.findByRole("status")).toHaveTextContent("Finalised and approved.");
  });

  it("approves with a comment of at least five characters", async () => {
    const user = userEvent.setup();
    serveQuotation(draftDetail(["approve", "reject"]));
    const bodies = recordBody("post", ACTION("approve"));
    await openQuotation();
    await user.click(screen.getByRole("button", { name: "Approve" }));
    const dialog = screen.getByRole("dialog", { name: "Approve quotation" });
    await user.type(within(dialog).getByLabelText("Reason"), "abc");
    await user.click(within(dialog).getByRole("button", { name: "Approve" }));
    expect(await within(dialog).findByText("Enter at least 5 characters.")).toBeInTheDocument();
    expect(bodies).toHaveLength(0);
    await user.type(within(dialog).getByLabelText("Reason"), "de, approved");
    await user.click(within(dialog).getByRole("button", { name: "Approve" }));
    await waitFor(() =>
      expect(bodies).toEqual([{ expectedVersion: 3, comment: "abcde, approved" }]),
    );
  });

  it("approves without a comment (the contract makes it optional): no comment key is sent", async () => {
    const user = userEvent.setup();
    serveQuotation(draftDetail(["approve", "reject"]));
    const bodies = recordBody("post", ACTION("approve"));
    await openQuotation();
    await user.click(screen.getByRole("button", { name: "Approve" }));
    const dialog = screen.getByRole("dialog", { name: "Approve quotation" });
    await user.click(within(dialog).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(bodies).toEqual([{ expectedVersion: 3 }]));
  });

  it("rejects with a required reason", async () => {
    const user = userEvent.setup();
    serveQuotation(draftDetail(["reject"]));
    const bodies = recordBody("post", ACTION("reject"));
    await openQuotation();
    await user.click(screen.getByRole("button", { name: "Reject" }));
    const dialog = screen.getByRole("dialog", { name: "Reject quotation" });
    await user.type(within(dialog).getByLabelText("Reason"), "Margin too thin here");
    await user.click(within(dialog).getByRole("button", { name: "Reject" }));
    await waitFor(() =>
      expect(bodies).toEqual([{ expectedVersion: 3, comment: "Margin too thin here" }]),
    );
  });

  it("revises into a new draft", async () => {
    const user = userEvent.setup();
    serveQuotation(draftDetail(["revise"]));
    const bodies = recordBody("post", ACTION("revise"), 200, () =>
      HttpResponse.json(
        quotationDetail({ version: 4, current: costingDraftVersion({ versionNo: 3 }) }),
      ),
    );
    await openQuotation();
    await user.click(screen.getByRole("button", { name: "Revise" }));
    await waitFor(() => expect(bodies).toEqual([{ expectedVersion: 3 }]));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "A new draft (version 3) is ready to edit.",
    );
  });

  it("shows a 409 on finalise with Reload latest", async () => {
    const user = userEvent.setup();
    serveQuotation(draftDetail(["finalize"]));
    recordBody("post", ACTION("finalize"), 409, () => problem(409, "CONFLICT"));
    await openQuotation();
    await user.click(screen.getByRole("button", { name: "Finalise" }));
    expect(await screen.findByRole("button", { name: "Reload latest" })).toBeInTheDocument();
  });
});

describe("QUO-003 self-approval", () => {
  const NOTE = "You finalised this version, so a colleague must approve it.";
  const SELF_APPROVAL_MESSAGE =
    "You finalised this version, so a colleague with approval rights must approve it.";

  function pendingDetail(allowedActions: QuotationDetail["allowedActions"]): QuotationDetail {
    return quotationDetail({
      state: "PENDING_APPROVAL",
      currentVersionNo: 2,
      version: 3,
      current: costingDraftVersion({ state: "PENDING_APPROVAL" }),
      versions: [
        {
          versionNo: 2,
          state: "PENDING_APPROVAL",
          createdAt: "2026-12-09T10:00:00.000Z",
          finalizedAt: "2026-12-10T10:00:00.000Z",
        },
      ],
      allowedActions,
    });
  }

  it("shows the note to an approver whose pending version has no approve action", async () => {
    serveQuotation(pendingDetail(["reject"]));
    await openQuotation();
    expect(screen.getByRole("note")).toHaveTextContent(NOTE);
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reject" })).toBeInTheDocument();
  });

  it("does not show the note when approve is allowed", async () => {
    serveQuotation(pendingDetail(["approve", "reject"]));
    await openQuotation();
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Approve" })).toBeInTheDocument();
  });

  it("does not show the note to a caller without quotations.approve", async () => {
    serveUserKeys(ALL_QUOTATION_KEYS.filter((k) => k !== "quotations.approve"));
    serveQuotation(pendingDetail(["reject"]));
    await openQuotation();
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
  });

  it("does not show the note once the version is no longer pending", async () => {
    serveQuotation(
      quotationDetail({
        state: "DRAFT",
        currentVersionNo: 2,
        version: 3,
        current: costingDraftVersion(),
        allowedActions: [],
      }),
    );
    await openQuotation();
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
  });

  it("maps a 422 self_approval_forbidden in the approve dialog and refreshes the quotation", async () => {
    const user = userEvent.setup();
    serveQuotation(pendingDetail(["approve", "reject"]));
    let detailReads = 0;
    server.use(
      http.post(ACTION("approve"), () =>
        problem(422, "BUSINESS_RULE_VIOLATION", {
          fieldErrors: [{ path: "", code: "self_approval_forbidden", message: "x" }],
        }),
      ),
    );
    await openQuotation();
    server.use(
      http.get(DETAIL_URL(QUOTATION_ONE), () => {
        detailReads += 1;
        return undefined;
      }),
    );
    const readsBefore = detailReads;
    await user.click(screen.getByRole("button", { name: "Approve" }));
    const dialog = screen.getByRole("dialog", { name: "Approve quotation" });
    await user.click(within(dialog).getByRole("button", { name: "Approve" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(SELF_APPROVAL_MESSAGE);
    await waitFor(() => expect(detailReads).toBeGreaterThan(readsBefore));
    expect(screen.getByRole("dialog", { name: "Approve quotation" })).toBeInTheDocument();
  });
});
