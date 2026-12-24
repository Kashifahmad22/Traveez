import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { financeExportFileName } from "@ghar/contracts";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { csvResponseInit } from "@/test/crm-management-fixtures";
import { makeGrantedUser } from "@/test/fixtures";
import { API } from "@/test/msw/customer-handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";
import { EXPORT_FAILED_COPY, EXPORT_FORBIDDEN_COPY, EXPORT_TOO_LARGE_COPY } from "./messages";

registerMswLifecycle();

const CUSTOMER = "sensitive.customer_payments" as const;
const SUPPLIER = "sensitive.supplier_payments" as const;
const PAGE = "/finance/exports";
const FROM_INPUT = /^from$/i;
const TO_INPUT = /^to$/i;

interface Download {
  name: string;
  blob: Blob;
}
const downloads: Download[] = [];
let clicked = 0;

beforeEach(() => {
  downloads.length = 0;
  clicked = 0;
  // Fixed "today" in IST (2026-12-23) so the default range is deterministic. Only Date is faked.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-23T06:00:00.000Z"));
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    writable: true,
    value: vi.fn((blob: Blob) => {
      downloads.push({ name: "", blob });
      return "blob:test-download";
    }),
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    writable: true,
    value: vi.fn(),
  });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    clicked += 1;
    const last = downloads[downloads.length - 1];
    if (last) last.name = this.download;
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function asUser(keys: string[], sensitive: string[]) {
  server.use(
    http.get(`${API}/me`, () =>
      HttpResponse.json(makeGrantedUser(keys, { sensitive: sensitive as never })),
    ),
  );
}

/** Records the request URL of each export and answers with a small CSV named by the contract. */
function serveExports(seen: URL[], register: string, from = "2026-04-01", to = "2026-12-23") {
  const name = financeExportFileName(register as never, from, to);
  server.use(
    http.get(`${API}/finance/exports/:register`, ({ request, params }) => {
      seen.push(new URL(request.url));
      return new HttpResponse(`Col\r\n${String(params.register)}\r\n`, csvResponseInit(name));
    }),
  );
  return name;
}

function card(title: string) {
  return screen.getByRole("heading", { name: title }).closest("section") as HTMLElement;
}

describe("accountant exports page", () => {
  it("shows the heading and the draft and CA note at the top", async () => {
    asUser(["finance.export"], [CUSTOMER, SUPPLIER]);
    renderApp(PAGE);
    expect(
      await screen.findByRole("heading", { level: 1, name: "Accountant exports" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("note")).toHaveTextContent(
      "Draft invoices are included and marked as drafts. GSTR-1 files come after your CA signs off. The TCS register is provisional until your CA confirms the TCS rules.",
    );
  });

  it("defaults the range to 1 April of the financial year through today (IST)", async () => {
    asUser(["finance.export"], [CUSTOMER]);
    renderApp(PAGE);
    expect(await screen.findByLabelText(FROM_INPUT)).toHaveValue("2026-04-01");
    expect(screen.getByLabelText(TO_INPUT)).toHaveValue("2026-12-23");
  });

  it("shows one card per register the user may download, by sensitive key", async () => {
    asUser(["finance.export"], [CUSTOMER]);
    renderApp(PAGE);
    await screen.findByRole("heading", { name: "Sales register" });
    expect(screen.getByRole("heading", { name: "Receipts register" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Purchase register" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Supplier payments register" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Download purchase register CSV" })).toBeNull();
  });

  it("shows the TCS register card for customer payments access, and not without it", async () => {
    asUser(["finance.export"], [CUSTOMER]);
    const { unmount } = renderApp(PAGE);
    expect(await screen.findByRole("heading", { name: "TCS register" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download TCS register CSV" })).toBeInTheDocument();
    expect(
      screen.getByText(
        "TCS collected on overseas-package receipts, with reversals. Provisional until your CA confirms the TCS rules.",
      ),
    ).toBeInTheDocument();
    unmount();

    asUser(["finance.export"], [SUPPLIER]);
    renderApp(PAGE);
    await screen.findByRole("heading", { name: "Purchase register" });
    expect(screen.queryByRole("heading", { name: "TCS register" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Download TCS register CSV" })).toBeNull();
  });

  it("downloads the TCS register from its own path with the range", async () => {
    const seen: URL[] = [];
    asUser(["finance.export"], [CUSTOMER]);
    serveExports(seen, "tcs-register", "2026-04-01", "2026-12-23");
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderApp(PAGE);
    await user.click(await screen.findByRole("button", { name: "Download TCS register CSV" }));
    expect(await screen.findByText("TCS register downloaded.")).toBeInTheDocument();
    expect(seen[0]?.pathname).toBe(`${API}/finance/exports/tcs-register`);
  });

  it("shows the supplier cards for supplier payments access", async () => {
    asUser(["finance.export"], [SUPPLIER]);
    renderApp(PAGE);
    expect(await screen.findByRole("heading", { name: "Purchase register" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Supplier payments register" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Sales register" })).toBeNull();
  });

  it("shows no download without finance.export, and no request is made", async () => {
    const seen: URL[] = [];
    serveExports(seen, "sales-register");
    asUser(["finance.view"], [CUSTOMER, SUPPLIER]);
    renderApp(PAGE);
    expect(
      await screen.findByText("You do not have permission for this action."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Download .* CSV/ })).toBeNull();
    expect(seen).toHaveLength(0);
  });

  it("sends from and to and uses the register's path, then saves the server's file", async () => {
    const seen: URL[] = [];
    const name = serveExports(seen, "sales-register", "2026-04-01", "2026-12-23");
    asUser(["finance.export"], [CUSTOMER]);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderApp(PAGE);
    await user.click(await screen.findByRole("button", { name: "Download sales register CSV" }));

    expect(await screen.findByText("Sales register downloaded.")).toBeInTheDocument();
    expect(seen).toHaveLength(1);
    expect(seen[0]?.pathname).toBe(`${API}/finance/exports/sales-register`);
    expect(Object.fromEntries(seen[0]?.searchParams ?? [])).toEqual({
      from: "2026-04-01",
      to: "2026-12-23",
    });
    expect(clicked).toBe(1);
    expect(downloads[0]?.name).toBe(name);
    expect(await downloads[0]?.blob.text()).toBe("Col\r\nsales-register\r\n");
  });

  it("uses the edited dates in the request", async () => {
    const seen: URL[] = [];
    serveExports(seen, "receipts-register", "2026-05-01", "2026-05-31");
    asUser(["finance.export"], [CUSTOMER]);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderApp(PAGE);
    const from = await screen.findByLabelText(FROM_INPUT);
    fireEvent.change(from, { target: { value: "2026-05-01" } });
    fireEvent.change(screen.getByLabelText(TO_INPUT), { target: { value: "2026-05-31" } });
    await user.click(screen.getByRole("button", { name: "Download receipts register CSV" }));
    expect(await screen.findByText("Receipts register downloaded.")).toBeInTheDocument();
    expect(Object.fromEntries(seen[0]?.searchParams ?? [])).toEqual({
      from: "2026-05-01",
      to: "2026-05-31",
    });
    expect(seen[0]?.pathname).toBe(`${API}/finance/exports/receipts-register`);
  });

  it("shows the range error and sends nothing when To is before From", async () => {
    const seen: URL[] = [];
    serveExports(seen, "sales-register");
    asUser(["finance.export"], [CUSTOMER]);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderApp(PAGE);
    const from = await screen.findByLabelText(FROM_INPUT);
    fireEvent.change(from, { target: { value: "2026-06-02" } });
    fireEvent.change(screen.getByLabelText(TO_INPUT), { target: { value: "2026-06-01" } });
    await user.click(screen.getByRole("button", { name: "Download sales register CSV" }));
    expect(await screen.findByText("To must not be before From.")).toBeInTheDocument();
    expect(screen.getByLabelText(TO_INPUT)).toHaveAttribute("aria-invalid", "true");
    expect(seen).toHaveLength(0);
  });

  it("shows the 366-day limit and sends nothing for a longer range", async () => {
    const seen: URL[] = [];
    serveExports(seen, "sales-register");
    asUser(["finance.export"], [CUSTOMER]);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderApp(PAGE);
    const from = await screen.findByLabelText(FROM_INPUT);
    fireEvent.change(from, { target: { value: "2025-12-22" } });
    await user.click(screen.getByRole("button", { name: "Download sales register CSV" }));
    expect(await screen.findByText("Choose at most 366 days.")).toBeInTheDocument();
    expect(seen).toHaveLength(0);
  });

  it("keeps the button disabled and shows Preparing… while the download is pending", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    asUser(["finance.export"], [CUSTOMER]);
    server.use(
      http.get(`${API}/finance/exports/:register`, async () => {
        await gate;
        return new HttpResponse(
          "Col\r\n",
          csvResponseInit("sales-register-2026-04-01-to-2026-12-23.csv"),
        );
      }),
    );
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderApp(PAGE);
    await user.click(await screen.findByRole("button", { name: "Download sales register CSV" }));

    const pending = within(card("Sales register")).getByRole("button", { name: "Preparing…" });
    expect(pending).toBeDisabled();
    expect(
      within(card("Receipts register")).queryByRole("button", { name: "Preparing…" }),
    ).toBeNull();
    release();
    expect(await screen.findByText("Sales register downloaded.")).toBeInTheDocument();
    expect(
      within(card("Sales register")).getByRole("button", { name: "Download sales register CSV" }),
    ).toBeEnabled();
  });

  it("explains export_too_large in plain words and saves nothing", async () => {
    asUser(["finance.export"], [CUSTOMER]);
    server.use(
      http.get(`${API}/finance/exports/:register`, () =>
        problem(422, "BUSINESS_RULE_VIOLATION", {
          fieldErrors: [{ path: "", code: "export_too_large", message: "server text" }],
        }),
      ),
    );
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderApp(PAGE);
    await user.click(await screen.findByRole("button", { name: "Download sales register CSV" }));
    expect(await within(card("Sales register")).findByRole("alert")).toHaveTextContent(
      EXPORT_TOO_LARGE_COPY,
    );
    expect(EXPORT_TOO_LARGE_COPY).toBe("Too many rows for one file. Choose a shorter date range.");
    expect(clicked).toBe(0);
  });

  it("says you don't have access for a 403, without server text", async () => {
    asUser(["finance.export"], [CUSTOMER]);
    server.use(http.get(`${API}/finance/exports/:register`, () => problem(403, "FORBIDDEN")));
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderApp(PAGE);
    await user.click(await screen.findByRole("button", { name: "Download receipts register CSV" }));
    expect(await within(card("Receipts register")).findByRole("alert")).toHaveTextContent(
      "You don't have access to this register.",
    );
    expect(EXPORT_FORBIDDEN_COPY).toBe("You don't have access to this register.");
    expect(clicked).toBe(0);
  });

  it("shows the generic copy for any other failure", async () => {
    asUser(["finance.export"], [CUSTOMER]);
    server.use(http.get(`${API}/finance/exports/:register`, () => problem(500, "INTERNAL")));
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderApp(PAGE);
    await user.click(await screen.findByRole("button", { name: "Download sales register CSV" }));
    await waitFor(() =>
      expect(within(card("Sales register")).getByRole("alert")).toHaveTextContent(
        EXPORT_FAILED_COPY,
      ),
    );
    expect(clicked).toBe(0);
  });
});
