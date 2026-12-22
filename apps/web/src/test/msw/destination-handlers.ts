import {
  createDestinationRequestSchema,
  updateDestinationRequestSchema,
  archiveDestinationRequestSchema,
  restoreDestinationRequestSchema,
  destinationParentAllowed,
  type Destination,
  type DestinationType,
} from "@ghar/contracts";
import { http, HttpResponse } from "msw";
import { destinationFixture, sampleDestinations } from "../destination-fixtures";
import { problem } from "./problems";

const API = "/api/v1";

/** Business-rule failure as the API sends it: a 422 with the rule code on a field error. */
export function ruleProblem(code: string, path = "name") {
  return problem(422, "BUSINESS_RULE_VIOLATION", {
    fieldErrors: [{ path, code, message: `Rule ${code}` }],
  });
}

function namesOf(destination: Destination): string[] {
  return [destination.name, ...destination.aliases].map((name) => name.toLowerCase());
}

/**
 * Default SUP-4 backend: an in-memory list seeded from sampleDestinations(). It applies the contract's query and
 * body schemas, the duplicate-name rule among active siblings and the stale-version check (409). Tests replace
 * single endpoints with server.use(...) to serve other failures.
 */
export function destinationDefaultHandlers(seed: Destination[] = sampleDestinations()) {
  let store: Destination[] = seed.map((destination) => ({ ...destination }));
  const find = (id: string) => store.find((destination) => destination.id === id);
  const pathOf = (destination: Destination) => destination.path;

  return [
    http.get(`${API}/destinations/options`, ({ request }) => {
      const url = new URL(request.url);
      const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
      const limit = Number(url.searchParams.get("limit") ?? "10");
      if (q === "") return problem(400, "VALIDATION_FAILED");
      const matches = store
        .filter((d) => !d.archived && namesOf(d).some((name) => name.includes(q)))
        .sort((a, b) => {
          const aPrefix = a.name.toLowerCase().startsWith(q) ? 0 : 1;
          const bPrefix = b.name.toLowerCase().startsWith(q) ? 0 : 1;
          return aPrefix - bPrefix || a.name.localeCompare(b.name);
        })
        .slice(0, limit)
        .map((d) => ({
          id: d.id,
          type: d.type,
          name: d.name,
          path: pathOf(d),
          isDomestic: d.isDomestic,
        }));
      return HttpResponse.json({ items: matches });
    }),

    http.get(`${API}/destinations`, ({ request }) => {
      const url = new URL(request.url);
      const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
      const type = url.searchParams.get("type") as DestinationType | null;
      const includeArchived = url.searchParams.get("includeArchived") === "true";
      const page = Number(url.searchParams.get("page") ?? "1");
      const pageSize = Number(url.searchParams.get("pageSize") ?? "25");
      const rows = store
        .filter((d) => includeArchived || !d.archived)
        .filter((d) => (type ? d.type === type : true))
        .filter((d) => (q ? namesOf(d).some((name) => name.includes(q)) : true))
        .sort((a, b) => pathOf(a).localeCompare(pathOf(b)));
      const items = rows.slice((page - 1) * pageSize, page * pageSize);
      return HttpResponse.json({ items, page, pageSize, total: rows.length });
    }),

    http.post(`${API}/destinations`, async ({ request }) => {
      const parsed = createDestinationRequestSchema.safeParse(await request.json());
      if (!parsed.success) return problem(400, "VALIDATION_FAILED");
      const body = parsed.data;
      const parent = body.parentId ? find(body.parentId) : undefined;
      if (body.parentId && (!parent || parent.archived))
        return ruleProblem("parent_not_available", "parentId");
      if (parent && !destinationParentAllowed(parent.type, body.type)) {
        return ruleProblem("parent_rank", "parentId");
      }
      const sameLevel = store.some(
        (d) =>
          !d.archived &&
          d.name.toLowerCase() === body.name.toLowerCase() &&
          (d.parent?.id ?? null) === (parent?.id ?? null),
      );
      if (sameLevel) return ruleProblem("duplicate_name");
      const created = destinationFixture({
        id: `01970000-0000-7000-8000-${(0xb00 + store.length).toString(16).padStart(12, "0")}`,
        name: body.name,
        type: body.type,
        aliases: body.aliases,
        parent: parent ? { id: parent.id, name: parent.name, type: parent.type } : null,
        countryCode: parent ? parent.countryCode : (body.countryCode ?? ""),
        isDomestic: parent ? parent.isDomestic : body.countryCode === "IN",
        path: parent ? `${body.name}, ${parent.path}` : body.name,
      });
      store = [...store, created];
      return HttpResponse.json(created, { status: 201 });
    }),

    http.patch(`${API}/destinations/:id`, async ({ params, request }) => {
      const current = find(String(params.id));
      if (!current) return problem(404, "NOT_FOUND");
      const parsed = updateDestinationRequestSchema.safeParse(await request.json());
      if (!parsed.success) return problem(400, "VALIDATION_FAILED");
      if (parsed.data.expectedVersion !== current.version) return problem(409, "VERSION_CONFLICT");
      if (current.archived) return ruleProblem("record_archived");
      const next: Destination = {
        ...current,
        name: parsed.data.name ?? current.name,
        aliases: parsed.data.aliases ?? current.aliases,
        version: current.version + 1,
      };
      store = store.map((d) => (d.id === current.id ? next : d));
      return HttpResponse.json(next);
    }),

    http.post(`${API}/destinations/:id/archive`, async ({ params, request }) => {
      const current = find(String(params.id));
      if (!current) return problem(404, "NOT_FOUND");
      const parsed = archiveDestinationRequestSchema.safeParse(await request.json());
      if (!parsed.success) return problem(400, "VALIDATION_FAILED");
      if (parsed.data.expectedVersion !== current.version) return problem(409, "VERSION_CONFLICT");
      if (current.archived) return ruleProblem("already_archived");
      const next = { ...current, archived: true, version: current.version + 1 };
      store = store.map((d) => (d.id === current.id ? next : d));
      return HttpResponse.json(next);
    }),

    http.post(`${API}/destinations/:id/restore`, async ({ params, request }) => {
      const current = find(String(params.id));
      if (!current) return problem(404, "NOT_FOUND");
      const parsed = restoreDestinationRequestSchema.safeParse(await request.json());
      if (!parsed.success) return problem(400, "VALIDATION_FAILED");
      if (parsed.data.expectedVersion !== current.version) return problem(409, "VERSION_CONFLICT");
      if (!current.archived) return ruleProblem("not_archived");
      const next = { ...current, archived: false, version: current.version + 1 };
      store = store.map((d) => (d.id === current.id ? next : d));
      return HttpResponse.json(next);
    }),
  ];
}
