/**
 * Shared SQL and view helpers of the managed destination list (SUP-4-BE, D-087).
 *
 * The path of a place ("Calangute, Goa, India") is computed in SQL from the parent chain of its
 * organisation (at most four levels, so the recursion is short). Picker and list both use it, so
 * they always agree on the text. Name matching escapes LIKE wildcards: the caller's text is data.
 */
import { Prisma } from "../generated/prisma/client";
import {
  HOME_COUNTRY,
  type Destination as DestinationView,
  type DestinationsBusinessRuleCode,
  type DestinationType,
} from "@ghar/contracts";
import { BusinessRuleException } from "../access/exceptions";

/** A 422 BUSINESS_RULE_VIOLATION with one field error (empty path). Codes come from the contract. */
export function destinationRule(
  code: DestinationsBusinessRuleCode,
  message: string,
): BusinessRuleException {
  return new BusinessRuleException([{ path: "", code, message }]);
}

/** Escapes LIKE/ILIKE wildcards and the escape character itself. */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * The path of a place ("Calangute, Goa, India") from its parent chain: the place and at most three
 * ancestors (AREA > CITY > STATE > COUNTRY), joined by ", ". Fixed joins, no recursion; the parents
 * of a place are always in its organisation (composite FK), so the joins carry no organisation
 * predicate of their own. Use with PATH_FROM and a `d` alias on the place.
 */
export const PATH_FROM = Prisma.sql`FROM "Destination" d
  LEFT JOIN "Destination" p1 ON p1."id" = d."parentId"
  LEFT JOIN "Destination" p2 ON p2."id" = p1."parentId"
  LEFT JOIN "Destination" p3 ON p3."id" = p2."parentId"`;
export const PATH_TEXT = Prisma.sql`concat_ws(', ', d."name", p1."name", p2."name", p3."name")`;

/** Case-insensitive "name or alias contains" predicate on a Destination aliased `d`. */
export function nameOrAliasContains(text: string): Prisma.Sql {
  const pattern = `%${escapeLike(text)}%`;
  return Prisma.sql`(d."name" ILIKE ${pattern}
    OR EXISTS (SELECT 1 FROM unnest(d."aliases") AS al WHERE al ILIKE ${pattern}))`;
}

/** The include used to load a destination for its view: parent summary and active child count. */
export const DESTINATION_INCLUDE = {
  parent: { select: { id: true, name: true, type: true } },
  _count: { select: { children: { where: { archivedAt: null } } } },
} as const;

export interface DestinationRow {
  id: string;
  organizationId: string;
  type: DestinationType;
  name: string;
  aliases: string[];
  parentId: string | null;
  countryCode: string;
  archivedAt: Date | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  parent: { id: string; name: string; type: DestinationType } | null;
  _count: { children: number };
}

export function destinationViewOf(row: DestinationRow, path: string): DestinationView {
  return {
    id: row.id,
    type: row.type,
    name: row.name,
    aliases: row.aliases,
    parent: row.parent ? { id: row.parent.id, name: row.parent.name, type: row.parent.type } : null,
    countryCode: row.countryCode,
    isDomestic: row.countryCode === HOME_COUNTRY,
    path,
    activeChildCount: row._count.children,
    archived: row.archivedAt !== null,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
