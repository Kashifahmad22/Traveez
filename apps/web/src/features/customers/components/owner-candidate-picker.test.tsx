import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { OwnerCandidate } from "@ghar/contracts";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { PageOf } from "../api/customers-api";
import { OwnerCandidatePicker } from "./owner-candidate-picker";

const PAGE_SIZE = 25;

function candidate(n: number): OwnerCandidate {
  return {
    employeeId: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    name: `Employee ${n}`,
    departmentName: "Sales",
  };
}

/** Serves `total` candidates for an empty search and one named candidate for "Riya". */
function fakeLoad(total: number) {
  const everyone = Array.from({ length: total }, (_, i) => candidate(i + 1));
  const calls: { q: string; page: number }[] = [];
  const load = vi.fn(async (q: string, page: number): Promise<PageOf<OwnerCandidate>> => {
    calls.push({ q, page });
    const source = q === "" ? everyone : [{ ...candidate(900), name: "Riya Sharma" }];
    const start = (page - 1) * PAGE_SIZE;
    return {
      items: source.slice(start, start + PAGE_SIZE),
      page,
      pageSize: PAGE_SIZE,
      total: source.length,
    };
  });
  return { load, calls };
}

function Harness({ load }: { load: ReturnType<typeof fakeLoad>["load"] }) {
  const [value, setValue] = useState<OwnerCandidate | undefined>();
  return (
    <OwnerCandidatePicker
      label="New owner"
      value={value}
      onChange={setValue}
      load={load}
      queryKeyFor={(q) => ["test", "owners", q]}
    />
  );
}

function renderPicker(load: ReturnType<typeof fakeLoad>["load"]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <Harness load={load} />
    </QueryClientProvider>,
  );
}

describe("owner candidate picker paging", () => {
  it("shows the first page, then loads the next page for the same search on Show more", async () => {
    const { load, calls } = fakeLoad(30);
    renderPicker(load);
    const list = await screen.findByRole("list", { name: "Eligible employees" });
    expect(within(list).getAllByRole("button")).toHaveLength(PAGE_SIZE);
    expect(screen.getByRole("status")).toHaveTextContent("Showing 25 of 30.");

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Show more" }));
    await waitFor(() => expect(within(list).getAllByRole("button")).toHaveLength(30));
    expect(calls).toContainEqual({ q: "", page: 2 });
    expect(screen.queryByRole("button", { name: "Show more" })).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Showing 30 of 30.");
  });

  it("starts again from page 1 when the search text changes", async () => {
    const { load, calls } = fakeLoad(30);
    renderPicker(load);
    await screen.findByRole("list", { name: "Eligible employees" });
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Show more" }));
    await waitFor(() => expect(calls).toContainEqual({ q: "", page: 2 }));

    await user.type(screen.getByRole("searchbox", { name: "New owner" }), "Riya");
    const riya = await screen.findByRole("button", { name: /Riya Sharma/ });
    expect(riya).toBeInTheDocument();
    expect(calls.at(-1)).toEqual({ q: "Riya", page: 1 });
    expect(screen.queryByRole("button", { name: "Show more" })).not.toBeInTheDocument();
  });

  it("keeps the loaded employees when Show more fails, and says so", async () => {
    const { load } = fakeLoad(30);
    const failing = vi.fn(async (q: string, page: number, signal: AbortSignal) => {
      if (page === 2) throw new Error("network down");
      return load(q, page, signal);
    });
    renderPicker(failing as unknown as ReturnType<typeof fakeLoad>["load"]);
    const list = await screen.findByRole("list", { name: "Eligible employees" });
    await userEvent.setup().click(screen.getByRole("button", { name: "Show more" }));
    expect(await screen.findByText("Could not load more employees.")).toBeInTheDocument();
    expect(within(list).getAllByRole("button")).toHaveLength(PAGE_SIZE);
    expect(screen.queryByText("Could not load employees.")).not.toBeInTheDocument();
  });
});
