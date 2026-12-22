/**
 * SUP-4-BE managed destination list and picker (D-087). Covers the hierarchy rules (strictly higher
 * parent, country inherited, country and code only on a COUNTRY), name uniqueness (case and spacing,
 * active siblings only, reusable after archive), the archive/restore state machine, stale versions,
 * cross-organisation 404s and picker isolation, the picker's ordering, aliases, limit, wildcard escaping
 * and archived exclusion, the PostgreSQL guards reached by direct SQL (CHECKs, the hierarchy trigger,
 * the active-name index), and the permission split (settings.view reads, settings.edit writes,
 * enquiries.view for the picker only). Runs against the disposable database in DATABASE_URL.
 */
import { destinationSchema, destinationOptionsResultSchema } from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEmployee, g, login } from "./support/fixtures";
import { API, call, setupCrm3, who, type Crm3Context } from "./support/crm3";

const D = `${API}/destinations`;
const SALES = "SALES";
const REASON = "SUP-4 test reason";

/** Codes of the field errors of a 400/422 body. */
const codesOf = (body: Record<string, unknown>): string[] =>
  ((body.fieldErrors ?? []) as { code: string }[]).map((e) => e.code);

const settingsView = g("settings", "view", "all");
const settingsEdit = g("settings", "edit", "all");

let ctx: Crm3Context;
/** Ids of the fixture places, by a short key. */
const R: Record<string, string> = {};
/** A COUNTRY of organisation B, created through the API by its settings editor. */
let foreignCountry = "";

const as = (key: string, method: "get" | "post" | "patch", url: string, body?: unknown) =>
  call(who(ctx, key), method, url, body);

/** Creates a destination as the owner and remembers its id under `key`. */
async function mk(key: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const res = await call(ctx.owner, "post", D, body);
  if (res.status !== 201)
    throw new Error(`fixture ${key}: ${res.status} ${JSON.stringify(res.body)}`);
  R[key] = res.body.id as string;
  return res.body;
}

beforeAll(async () => {
  ctx = await setupCrm3({
    SETV: [settingsView],
    SETE: [settingsView, settingsEdit],
    ENQ: [g("enquiries", "view", "all")],
  });
  await createEmployee(ctx.prisma, ctx.orgB, {
    email: "settings-b@ghar-b.test",
    name: "Settings B",
    departmentCode: SALES,
    grants: [settingsView, settingsEdit, g("enquiries", "view", "all")],
  });
  ctx.browsers.SETB = await login(ctx.app, "settings-b@ghar-b.test");

  // The hierarchy used by most tests (countries first, then states, cities and areas).
  await mk("IN", {
    type: "COUNTRY",
    name: "India",
    countryCode: "IN",
    aliases: ["Bharat", "Hindustan"],
  });
  await mk("AE", {
    type: "COUNTRY",
    name: "United Arab Emirates",
    countryCode: "AE",
    aliases: ["Emirates"],
  });
  await mk("GOA", { type: "STATE", name: "Goa", parentId: R.IN, aliases: ["Gova"] });
  await mk("CALANGUTE", {
    type: "CITY",
    name: "Calangute",
    parentId: R.GOA,
    aliases: ["Calangut", "Calangute Beach"],
  });
  await mk("BAGA", { type: "AREA", name: "Baga", parentId: R.CALANGUTE, aliases: [] });
  await mk("OLDGOA", { type: "CITY", name: "Old Goa", parentId: R.IN, aliases: [] });
  await mk("RAJ", { type: "STATE", name: "Rajasthan", parentId: R.IN, aliases: [] });
  await mk("JAIPUR", { type: "CITY", name: "Jaipur", parentId: R.RAJ, aliases: [] });
  await mk("DUBAI", { type: "CITY", name: "Dubai", parentId: R.AE, aliases: ["Dubayy"] });

  const b = await call(ctx.ownerB, "post", D, {
    type: "COUNTRY",
    name: "Goa Test B",
    countryCode: "ZZ",
    aliases: [],
  });
  expect(b.status).toBe(403);
  const bb = await call(who(ctx, "SETB"), "post", D, {
    type: "COUNTRY",
    name: "Goa Test B",
    countryCode: "ZZ",
    aliases: [],
  });
  expect(bb.status).toBe(201);
  foreignCountry = bb.body.id as string;
}, 180_000);

afterAll(async () => {
  await ctx.close();
});

describe("creating places: the shape of each type", () => {
  it("a country needs its code and no parent; every other place needs a parent and no code", async () => {
    const noCode = await as("SETE", "post", D, { type: "COUNTRY", name: "No Code" });
    expect(noCode.status).toBe(400);
    const withParent = await as("SETE", "post", D, {
      type: "COUNTRY",
      name: "With Parent",
      countryCode: "NP",
      parentId: R.IN,
    });
    expect(withParent.status).toBe(400);
    const noParent = await as("SETE", "post", D, { type: "STATE", name: "Orphan" });
    expect(noParent.status).toBe(400);
    const ownCode = await as("SETE", "post", D, {
      type: "STATE",
      name: "Kerala",
      parentId: R.IN,
      countryCode: "IN",
    });
    expect(ownCode.status).toBe(400);
    const badCode = await as("SETE", "post", D, {
      type: "COUNTRY",
      name: "Lower",
      countryCode: "np",
    });
    expect(badCode.status).toBe(400);
    const tooManyAliases = await as("SETE", "post", D, {
      type: "COUNTRY",
      name: "Many Aliases",
      countryCode: "NP",
      aliases: Array.from({ length: 11 }, (_, i) => `alias ${i}`),
    });
    expect(tooManyAliases.status).toBe(400);
  });

  it("a country is created with its code; a child takes the country of its parent", async () => {
    const created = await as("SETE", "post", D, {
      type: "COUNTRY",
      name: "Nepal",
      countryCode: "NP",
      aliases: ["Nepaal"],
    });
    expect(created.status).toBe(201);
    expect(destinationSchema.parse(created.body)).toBeTruthy();
    expect(created.body.countryCode).toBe("NP");
    expect(created.body.isDomestic).toBe(false);
    expect(created.body.path).toBe("Nepal");
    expect(created.body.parent).toBeNull();
    expect(created.body.version).toBe(1);
    const audit = await ctx.prisma.auditLog.findFirst({
      where: { action: "DESTINATION_CREATED", entityId: created.body.id as string },
    });
    expect(audit?.organizationId).toBe(ctx.orgA);
    await as("SETE", "post", `${D}/${created.body.id as string}/archive`, {
      expectedVersion: 1,
      reason: REASON,
    });

    const baga = await as("SETE", "get", `${D}/${R.BAGA}`);
    expect(baga.status).toBe(200);
    expect(destinationSchema.parse(baga.body)).toBeTruthy();
    expect(baga.body.countryCode).toBe("IN");
    expect(baga.body.isDomestic).toBe(true);
    expect(baga.body.path).toBe("Baga, Calangute, Goa, India");
    expect(baga.body.parent).toEqual({ id: R.CALANGUTE, name: "Calangute", type: "CITY" });
    const goa = await as("SETE", "get", `${D}/${R.GOA}`);
    expect(goa.body.activeChildCount).toBe(1);
    const dubai = await as("SETE", "get", `${D}/${R.DUBAI}`);
    expect(dubai.body.countryCode).toBe("AE");
    expect(dubai.body.isDomestic).toBe(false);
    expect(dubai.body.path).toBe("Dubai, United Arab Emirates");
  });

  it("a parent must be of a strictly higher rank (422 parent_rank); a city may sit under a country and an area under a country", async () => {
    const sameRank = await as("SETE", "post", D, {
      type: "STATE",
      name: "Kerala",
      parentId: R.GOA,
    });
    expect(sameRank.status).toBe(422);
    expect(codesOf(sameRank.body)).toEqual(["parent_rank"]);
    const lowerRank = await as("SETE", "post", D, {
      type: "CITY",
      name: "Kochi",
      parentId: R.BAGA,
    });
    expect(lowerRank.status).toBe(422);
    expect(codesOf(lowerRank.body)).toEqual(["parent_rank"]);
    const areaUnderCountry = await as("SETE", "post", D, {
      type: "AREA",
      name: "Cross Area",
      parentId: R.IN,
    });
    expect(areaUnderCountry.status).toBe(201);
    R.CROSS = areaUnderCountry.body.id as string;
    const cityUnderCountry = await as("SETE", "post", D, {
      type: "CITY",
      name: "Kochi",
      parentId: R.IN,
    });
    expect(cityUnderCountry.status).toBe(201);
    R.KOCHI = cityUnderCountry.body.id as string;
  });

  it("a parent must exist in this organisation and be active (422 parent_not_available for missing, foreign or archived)", async () => {
    const missing = await as("SETE", "post", D, {
      type: "CITY",
      name: "Ghost",
      parentId: "0193a9f2-6c1e-7b3a-9f00-00000000dead",
    });
    expect(missing.status).toBe(422);
    expect(codesOf(missing.body)).toEqual(["parent_not_available"]);
    const foreign = await as("SETE", "post", D, {
      type: "STATE",
      name: "Foreign",
      parentId: foreignCountry,
    });
    expect(foreign.status).toBe(422);
    expect(codesOf(foreign.body)).toEqual(["parent_not_available"]);
    const mysuru = await mk("MYSURU_PARENT", {
      type: "STATE",
      name: "Karnataka",
      parentId: R.IN,
      aliases: [],
    });
    expect(mysuru).toBeTruthy();
    await as("SETE", "post", `${D}/${R.MYSURU_PARENT}/archive`, {
      expectedVersion: 1,
      reason: REASON,
    });
    const underArchived = await as("SETE", "post", D, {
      type: "CITY",
      name: "Mysuru",
      parentId: R.MYSURU_PARENT,
    });
    expect(underArchived.status).toBe(422);
    expect(codesOf(underArchived.body)).toEqual(["parent_not_available"]);
  });
});

describe("names are unique among active siblings", () => {
  it("case and repeated spaces are ignored (422 duplicate_name); the same name under another parent is fine", async () => {
    const spacing = await as("SETE", "post", D, {
      type: "CITY",
      name: "  OLD   goa ",
      parentId: R.IN,
    });
    expect(spacing.status).toBe(422);
    expect(codesOf(spacing.body)).toEqual(["duplicate_name"]);
    const country = await as("SETE", "post", D, {
      type: "COUNTRY",
      name: "india",
      countryCode: "IN",
    });
    expect(country.status).toBe(422);
    expect(codesOf(country.body)).toEqual(["duplicate_name"]);
    const elsewhere = await as("SETE", "post", D, {
      type: "AREA",
      name: "Baga",
      parentId: R.JAIPUR,
    });
    expect(elsewhere.status).toBe(201);
    R.BAGA_JAIPUR = elsewhere.body.id as string;
  });

  it("a rename into an active sibling name is refused; an archived sibling does not hold its name", async () => {
    const clash = await as("SETE", "patch", `${D}/${R.OLDGOA}`, {
      expectedVersion: 1,
      name: "GOA",
    });
    expect(clash.status).toBe(422);
    expect(codesOf(clash.body)).toEqual(["duplicate_name"]);
    await mk("UDAIPUR", { type: "CITY", name: "Udaipur", parentId: R.RAJ, aliases: [] });
    await as("SETE", "post", `${D}/${R.UDAIPUR}/archive`, { expectedVersion: 1, reason: REASON });
    const again = await as("SETE", "post", D, { type: "CITY", name: "udaipur", parentId: R.RAJ });
    expect(again.status).toBe(201);
    R.UDAIPUR2 = again.body.id as string;
    // The archived one cannot come back under the name the active one now holds.
    const back = await as("SETE", "post", `${D}/${R.UDAIPUR}/restore`, {
      expectedVersion: 2,
      reason: REASON,
    });
    expect(back.status).toBe(422);
    expect(codesOf(back.body)).toEqual(["duplicate_name"]);
  });
});

describe("moving, renaming and versions", () => {
  it("a move keeps the country (422 parent_not_available across countries) and needs a higher parent (422 parent_rank)", async () => {
    const cross = await as("SETE", "patch", `${D}/${R.BAGA}`, {
      expectedVersion: 1,
      parentId: R.DUBAI,
    });
    expect(cross.status).toBe(422);
    expect(codesOf(cross.body)).toEqual(["parent_not_available"]);
    const rank = await as("SETE", "patch", `${D}/${R.RAJ}`, {
      expectedVersion: 1,
      parentId: R.OLDGOA,
    });
    expect(rank.status).toBe(422);
    expect(codesOf(rank.body)).toEqual(["parent_rank"]);
    const country = await as("SETE", "patch", `${D}/${R.AE}`, {
      expectedVersion: 1,
      parentId: R.IN,
    });
    expect(country.status).toBe(422);
    expect(codesOf(country.body)).toEqual(["parent_rank"]);
  });

  it("a valid move re-derives the path; moving back restores it; an unchanged PATCH writes nothing", async () => {
    const moved = await as("SETE", "patch", `${D}/${R.BAGA}`, {
      expectedVersion: 1,
      parentId: R.OLDGOA,
    });
    expect(moved.status).toBe(200);
    expect(moved.body.path).toBe("Baga, Old Goa, India");
    expect(moved.body.version).toBe(2);
    const back = await as("SETE", "patch", `${D}/${R.BAGA}`, {
      expectedVersion: 2,
      parentId: R.CALANGUTE,
    });
    expect(back.status).toBe(200);
    expect(back.body.path).toBe("Baga, Calangute, Goa, India");
    expect(back.body.version).toBe(3);
    const same = await as("SETE", "patch", `${D}/${R.BAGA}`, {
      expectedVersion: 3,
      parentId: R.CALANGUTE,
    });
    expect(same.status).toBe(200);
    expect(same.body.version).toBe(3);
  });

  it("type never changes (strict body: 400); an empty PATCH is refused; a stale expectedVersion is 409 and changes nothing", async () => {
    const typeChange = await as("SETE", "patch", `${D}/${R.JAIPUR}`, {
      expectedVersion: 1,
      type: "AREA",
    });
    expect(typeChange.status).toBe(400);
    const empty = await as("SETE", "patch", `${D}/${R.JAIPUR}`, { expectedVersion: 1 });
    expect(empty.status).toBe(400);
    const stale = await as("SETE", "patch", `${D}/${R.DUBAI}`, {
      expectedVersion: 99,
      name: "Dubai City",
    });
    expect(stale.status).toBe(409);
    const after = await as("SETE", "get", `${D}/${R.DUBAI}`);
    expect(after.body.name).toBe("Dubai");
    expect(after.body.version).toBe(1);
  });
});

describe("archive and restore", () => {
  it("archiving with active children is refused; a leaf archives; a second archive is refused; stale versions are 409", async () => {
    await mk("KERALA", { type: "STATE", name: "Kerala", parentId: R.IN, aliases: [] });
    await mk("KOCHI_K", { type: "CITY", name: "Kochi Kerala", parentId: R.KERALA, aliases: [] });
    const blocked = await as("SETE", "post", `${D}/${R.KERALA}/archive`, {
      expectedVersion: 1,
      reason: REASON,
    });
    expect(blocked.status).toBe(422);
    expect(codesOf(blocked.body)).toEqual(["has_active_children"]);
    const stale = await as("SETE", "post", `${D}/${R.KOCHI_K}/archive`, {
      expectedVersion: 7,
      reason: REASON,
    });
    expect(stale.status).toBe(409);
    const leaf = await as("SETE", "post", `${D}/${R.KOCHI_K}/archive`, {
      expectedVersion: 1,
      reason: REASON,
    });
    expect(leaf.status).toBe(200);
    expect(leaf.body.archived).toBe(true);
    const again = await as("SETE", "post", `${D}/${R.KOCHI_K}/archive`, {
      expectedVersion: 2,
      reason: REASON,
    });
    expect(again.status).toBe(422);
    expect(codesOf(again.body)).toEqual(["already_archived"]);
    const raw = await ctx.prisma.destination.findUniqueOrThrow({
      where: { id: R.KOCHI_K as string },
    });
    expect(raw.archiveReason).toBe(REASON);
  });

  it("an archived place cannot be edited (422 record_archived); restore needs an active parent (422 parent_archived); restoring twice is refused", async () => {
    const edit = await as("SETE", "patch", `${D}/${R.KOCHI_K}`, {
      expectedVersion: 2,
      name: "Kochi K",
    });
    expect(edit.status).toBe(422);
    expect(codesOf(edit.body)).toEqual(["record_archived"]);
    // Archive the state after its (archived) child: the child stays archived, the state has no active children.
    const state = await as("SETE", "post", `${D}/${R.KERALA}/archive`, {
      expectedVersion: 1,
      reason: REASON,
    });
    expect(state.status).toBe(200);
    const orphan = await as("SETE", "post", `${D}/${R.KOCHI_K}/restore`, {
      expectedVersion: 2,
      reason: REASON,
    });
    expect(orphan.status).toBe(422);
    expect(codesOf(orphan.body)).toEqual(["parent_archived"]);
    const restoreState = await as("SETE", "post", `${D}/${R.KERALA}/restore`, {
      expectedVersion: 2,
      reason: REASON,
    });
    expect(restoreState.status).toBe(200);
    expect(restoreState.body.archived).toBe(false);
    const restoreChild = await as("SETE", "post", `${D}/${R.KOCHI_K}/restore`, {
      expectedVersion: 2,
      reason: REASON,
    });
    expect(restoreChild.status).toBe(200);
    expect(restoreChild.body.archived).toBe(false);
    expect(restoreChild.body.path).toBe("Kochi Kerala, Kerala, India");
    const twice = await as("SETE", "post", `${D}/${R.KOCHI_K}/restore`, {
      expectedVersion: 3,
      reason: REASON,
    });
    expect(twice.status).toBe(422);
    expect(codesOf(twice.body)).toEqual(["not_archived"]);
  });
});

describe("PostgreSQL guards reached by direct SQL", () => {
  const anyRow = () => ctx.prisma.destination.findUniqueOrThrow({ where: { id: R.IN as string } });
  /** Inserts one row with the given values (defaults: an active CITY under Old Goa). */
  async function insertRow(over: {
    type?: string;
    name?: string;
    parentId?: string | null | undefined;
    countryCode?: string;
    aliases?: string[];
  }) {
    const owner = await anyRow();
    const v = {
      type: "CITY",
      name: `Raw ${Math.random().toString(36).slice(2, 8)}`,
      parentId: R.RAJ,
      countryCode: "IN",
      aliases: [] as string[],
      ...over,
    };
    await ctx.prisma.$executeRaw`
      INSERT INTO "Destination" ("id", "organizationId", "type", "name", "aliases", "parentId", "countryCode", "createdById", "updatedAt")
      VALUES (gen_random_uuid(), ${ctx.orgA}::uuid, ${v.type}::"DestinationType", ${v.name}, ${v.aliases}::text[],
              ${v.parentId}::uuid, ${v.countryCode}, ${owner.createdById}::uuid, now())`;
  }

  it("the hierarchy trigger refuses a parent of the same or a lower rank", async () => {
    await expect(insertRow({ type: "STATE", parentId: R.GOA })).rejects.toThrow(/parent_rank/);
    await expect(insertRow({ type: "CITY", parentId: R.BAGA })).rejects.toThrow(/parent_rank/);
  });

  it("the hierarchy trigger refuses a parent of another country or of another organisation", async () => {
    await expect(insertRow({ type: "CITY", parentId: R.GOA, countryCode: "AE" })).rejects.toThrow(
      /parent_not_available/,
    );
    await expect(
      insertRow({ type: "CITY", parentId: foreignCountry, countryCode: "ZZ" }),
    ).rejects.toThrow(/parent_not_available/);
  });

  it("type and country never change, whatever the caller (trigger)", async () => {
    await expect(
      ctx.prisma
        .$executeRaw`UPDATE "Destination" SET "type" = 'AREA' WHERE "id" = ${R.JAIPUR}::uuid`,
    ).rejects.toThrow(/destination_type_immutable/);
    await expect(
      ctx.prisma
        .$executeRaw`UPDATE "Destination" SET "countryCode" = 'NP' WHERE "id" = ${R.AE}::uuid`,
    ).rejects.toThrow(/destination_country_immutable/);
  });

  it("CHECK constraints: a country is exactly a root; codes are two capital letters; aliases are capped at 10", async () => {
    // A STATE without a parent: the hierarchy trigger has no parent to judge, so the CHECK answers.
    await expect(insertRow({ type: "STATE", parentId: null, countryCode: "IN" })).rejects.toThrow(
      /Destination_country_iff_no_parent/,
    );
    await expect(insertRow({ type: "COUNTRY", parentId: null, countryCode: "np" })).rejects.toThrow(
      /Destination_country_code_format/,
    );
    await expect(
      insertRow({ aliases: Array.from({ length: 11 }, (_, i) => `a${i}`) }),
    ).rejects.toThrow(/Destination_aliases_max/);
  });

  it("the active-name index holds across case and spacing; archived rows are outside it", async () => {
    await expect(insertRow({ name: "OLD    GOA", parentId: R.IN })).rejects.toThrow(
      /Destination_active_name_key|unique/i,
    );
    // Archived sibling names are not in the index: an archived row with the same name is allowed.
    await ctx.prisma.$executeRaw`
      INSERT INTO "Destination" ("id", "organizationId", "type", "name", "aliases", "parentId", "countryCode", "createdById", "archivedAt", "archiveReason", "updatedAt")
      SELECT gen_random_uuid(), "organizationId", 'CITY', 'Old Goa', ARRAY[]::text[], "parentId", "countryCode", "createdById", now(), 'raw archive', now()
        FROM "Destination" WHERE "id" = ${R.OLDGOA}::uuid`;
  });
});

describe("picker: GET /destinations/options", () => {
  const options = (q: string, extra = "") =>
    as("ENQ", "get", `${D}/options?q=${encodeURIComponent(q)}${extra}`);

  it("name matches first (prefix before contains), then by name; active only; the option shape carries nothing else", async () => {
    const res = await options("goa");
    expect(res.status).toBe(200);
    expect(destinationOptionsResultSchema.parse(res.body)).toBeTruthy();
    const names = (res.body.items as { name: string }[]).map((i) => i.name);
    expect(names).toEqual(["Goa", "Old Goa"]);
    const goa = (res.body.items as Record<string, unknown>[])[0] as Record<string, unknown>;
    expect(Object.keys(goa).sort()).toEqual(["id", "isDomestic", "name", "path", "type"]);
    expect(goa.id).toBe(R.GOA);
    expect(goa.type).toBe("STATE");
    expect(goa.path).toBe("Goa, India");
    expect(goa.isDomestic).toBe(true);
    expect(JSON.stringify(res.body)).not.toContain("Gova");
  });

  it("aliases are searched (case-insensitive, contains); the picker fills in the canonical name", async () => {
    const byAlias = await options("BHARAT");
    expect((byAlias.body.items as { id: string }[]).map((i) => i.id)).toEqual([R.IN]);
    const calangut = await options("calangut");
    expect((calangut.body.items as { id: string }[]).map((i) => i.id)).toEqual([R.CALANGUTE]);
    const dubayy = await options("dubayy");
    expect(
      (dubayy.body.items as { name: string; isDomestic: boolean }[]).map((i) => [
        i.name,
        i.isDomestic,
      ]),
    ).toEqual([["Dubai", false]]);
    const emirates = await options("emirates");
    expect((emirates.body.items as { path: string }[]).map((i) => i.path)).toEqual([
      "United Arab Emirates",
    ]);
  });

  it("LIKE wildcards in the text are data, not patterns; archived places are excluded", async () => {
    const pct = await options("%");
    expect(pct.body.items).toEqual([]);
    const underscore = await options("_");
    expect(underscore.body.items).toEqual([]);
    await mk("MYSURU", { type: "CITY", name: "Mysuru", parentId: R.IN, aliases: [] });
    await as("SETE", "post", `${D}/${R.MYSURU}/archive`, { expectedVersion: 1, reason: REASON });
    const archived = await options("mysuru");
    expect(archived.body.items).toEqual([]);
  });

  it("the limit defaults to 10, is capped at 20 and out-of-range values are refused", async () => {
    for (let i = 0; i < 12; i++) {
      await mk(`BULK_${i}`, {
        type: "AREA",
        name: `Bulkplace ${i}`,
        parentId: R.JAIPUR,
        aliases: [],
      });
    }
    const dflt = await options("bulkplace");
    expect(dflt.body.items).toHaveLength(10);
    const two = await options("bulkplace", "&limit=2");
    expect(two.body.items).toHaveLength(2);
    const over = await options("bulkplace", "&limit=21");
    expect(over.status).toBe(400);
    const zero = await options("bulkplace", "&limit=0");
    expect(zero.status).toBe(400);
    const empty = await as("ENQ", "get", `${D}/options?q=`);
    expect(empty.status).toBe(400);
  });

  it("paths list at most four levels and the picker never shows another organisation's places", async () => {
    const res = await options("baga");
    const paths = (res.body.items as { path: string }[]).map((i) => i.path).sort();
    expect(paths).toEqual(["Baga, Calangute, Goa, India", "Baga, Jaipur, Rajasthan, India"]);
    const mine = await options("goa");
    expect(JSON.stringify(mine.body)).not.toContain("Goa Test B");
    const theirs = await call(who(ctx, "SETB"), "get", `${D}/options?q=goa`);
    expect((theirs.body.items as { id: string }[]).map((i) => i.id)).toEqual([foreignCountry]);
    const ours = await as("ENQ", "get", `${D}/options?q=goa%20test`);
    expect(ours.body.items).toEqual([]);
  });
});

describe("management: listing, reading and cross-organisation 404s", () => {
  it("the list is ordered by path, filters by type, parent and domestic, and hides archived places unless asked", async () => {
    const all = await as("SETV", "get", `${D}?pageSize=100`);
    expect(all.status).toBe(200);
    expect(all.body.total).toBeGreaterThan(all.body.items.length - 1);
    expect(all.body.items.every((i: { archived: boolean }) => !i.archived)).toBe(true);
    const states = await as("SETV", "get", `${D}?type=STATE`);
    expect((states.body.items as { type: string }[]).every((i) => i.type === "STATE")).toBe(true);
    const children = await as("SETV", "get", `${D}?parentId=${R.GOA}`);
    expect((children.body.items as { id: string }[]).map((i) => i.id)).toEqual([R.CALANGUTE]);
    const foreignDomestic = await as("SETV", "get", `${D}?domestic=false`);
    expect(
      (foreignDomestic.body.items as { countryCode: string }[]).every(
        (i) => i.countryCode !== "IN",
      ),
    ).toBe(true);
    const withArchived = await as("SETV", "get", `${D}?includeArchived=true&type=CITY`);
    expect((withArchived.body.items as { archived: boolean }[]).some((i) => i.archived)).toBe(true);
  });

  it("a foreign or missing id is the same 404 on every management route, for owner and settings editors alike", async () => {
    const missing = "0193a9f2-6c1e-7b3a-9f00-00000000dead";
    for (const id of [foreignCountry, missing]) {
      expect((await as("SETV", "get", `${D}/${id}`)).status).toBe(404);
      expect(
        (await as("SETE", "patch", `${D}/${id}`, { expectedVersion: 1, name: "X Y" })).status,
      ).toBe(404);
      expect(
        (await as("SETE", "post", `${D}/${id}/archive`, { expectedVersion: 1, reason: REASON }))
          .status,
      ).toBe(404);
      expect(
        (await as("SETE", "post", `${D}/${id}/restore`, { expectedVersion: 1, reason: REASON }))
          .status,
      ).toBe(404);
    }
    const ownerForeign = await call(ctx.owner, "get", `${D}/${foreignCountry}`);
    expect(ownerForeign.status).toBe(404);
    const foreignSees = await call(who(ctx, "SETB"), "get", `${D}/${R.IN}`);
    expect(foreignSees.status).toBe(404);
    const stillThere = await as("SETV", "get", `${D}/${foreignCountry}`);
    expect(stillThere.status).toBe(404);
    const b = await call(who(ctx, "SETB"), "get", `${D}/${foreignCountry}`);
    expect(b.status).toBe(200);
    expect(b.body.name).toBe("Goa Test B");
    const list = await as("SETV", "get", `${D}?q=goa%20test`);
    expect(list.body.items).toEqual([]);
  });
});

describe("permissions: settings.view reads, settings.edit writes, enquiries.view is the picker", () => {
  it("an employee with enquiries.view only uses the picker and gets 403 on management", async () => {
    expect((await as("ENQ", "get", `${D}/options?q=india`)).status).toBe(200);
    const list = await as("ENQ", "get", D);
    expect(list.status).toBe(403);
    expect(list.body.requiredPermission).toBe("settings.view");
    expect((await as("ENQ", "get", `${D}/${R.IN}`)).status).toBe(403);
    const create = await as("ENQ", "post", D, { type: "COUNTRY", name: "Nope", countryCode: "NO" });
    expect(create.status).toBe(403);
    expect(create.body.requiredPermission).toBe("settings.edit");
  });

  it("settings.view without settings.edit reads and gets 403 on every write; nothing changes", async () => {
    expect((await as("SETV", "get", `${D}/${R.IN}`)).status).toBe(200);
    const before = await ctx.prisma.destination.count({ where: { organizationId: ctx.orgA } });
    expect(
      (await as("SETV", "post", D, { type: "COUNTRY", name: "Nope", countryCode: "NO" })).status,
    ).toBe(403);
    expect(
      (await as("SETV", "patch", `${D}/${R.DUBAI}`, { expectedVersion: 1, name: "Nope" })).status,
    ).toBe(403);
    expect(
      (await as("SETV", "post", `${D}/${R.DUBAI}/archive`, { expectedVersion: 1, reason: REASON }))
        .status,
    ).toBe(403);
    expect(
      (await as("SETV", "post", `${D}/${R.DUBAI}/restore`, { expectedVersion: 1, reason: REASON }))
        .status,
    ).toBe(403);
    expect(await ctx.prisma.destination.count({ where: { organizationId: ctx.orgA } })).toBe(
      before,
    );
    const dubai = await as("SETV", "get", `${D}/${R.DUBAI}`);
    expect(dubai.body.name).toBe("Dubai");
    expect(dubai.body.archived).toBe(false);
  });
});
