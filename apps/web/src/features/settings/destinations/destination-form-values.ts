import {
  createDestinationRequestSchema,
  updateDestinationRequestSchema,
  type CreateDestinationRequest,
  type Destination,
  type DestinationType,
  type UpdateDestinationRequest,
} from "@ghar/contracts";
import { parseList } from "@/features/catalog/shared/wire";

/** A parent place chosen in the "Located in" picker: id for the request, path for the display. */
export interface ParentChoice {
  id: string;
  name: string;
  type: DestinationType;
  path: string;
}

/** Text the add and edit dialogs hold. Only the contract schemas decide what is valid. */
export interface DestinationFormValues {
  type: DestinationType;
  name: string;
  countryCode: string;
  parent: ParentChoice | undefined;
  /** Other names, comma separated, as typed. */
  aliases: string;
}

export type DestinationFormField = "type" | "name" | "countryCode" | "parentId" | "aliases";
export type DestinationFormErrors = Partial<Record<DestinationFormField, string>>;

const FORM_FIELDS: readonly string[] = ["type", "name", "countryCode", "parentId", "aliases"];

export function emptyDestinationFormValues(): DestinationFormValues {
  return { type: "CITY", name: "", countryCode: "", parent: undefined, aliases: "" };
}

/** The parent's own path: the destination's path without its own name in front. */
function parentPathOf(destination: Destination): string {
  const prefix = `${destination.name}, `;
  if (destination.path.startsWith(prefix)) return destination.path.slice(prefix.length);
  return destination.parent?.name ?? "";
}

export function destinationFormValuesFrom(destination: Destination): DestinationFormValues {
  const parent = destination.parent;
  return {
    type: destination.type,
    name: destination.name,
    countryCode: destination.type === "COUNTRY" ? destination.countryCode : "",
    parent: parent
      ? { id: parent.id, name: parent.name, type: parent.type, path: parentPathOf(destination) }
      : undefined,
    aliases: destination.aliases.join(", "),
  };
}

function errorsFrom(issues: readonly { path: readonly PropertyKey[]; message: string }[]) {
  const errors: DestinationFormErrors = {};
  for (const issue of issues) {
    const head = issue.path[0];
    const field = typeof head === "string" && FORM_FIELDS.includes(head) ? head : undefined;
    if (field !== undefined && errors[field as DestinationFormField] === undefined) {
      errors[field as DestinationFormField] = issue.message;
    }
  }
  return errors;
}

export type BuildResult<T> = { ok: true; body: T } | { ok: false; errors: DestinationFormErrors };

/**
 * POST body for a new place. A country carries its code and no parent; any other place carries its parent and no
 * code (it takes the parent's country). Blank names and codes are caught here with plain copy.
 */
export function buildCreateDestinationBody(
  values: DestinationFormValues,
): BuildResult<CreateDestinationRequest> {
  const errors: DestinationFormErrors = {};
  const name = values.name.trim();
  if (name === "") errors.name = "Enter a name.";
  const isCountry = values.type === "COUNTRY";
  const candidate = {
    type: values.type,
    name,
    aliases: parseList(values.aliases),
    ...(isCountry
      ? { countryCode: values.countryCode.trim().toUpperCase() || undefined }
      : { parentId: values.parent?.id }),
  };
  const parsed = createDestinationRequestSchema.safeParse(candidate);
  if (parsed.success && Object.keys(errors).length === 0) return { ok: true, body: parsed.data };
  return {
    ok: false,
    errors: { ...errorsFrom(parsed.success ? [] : parsed.error.issues), ...errors },
  };
}

/**
 * PATCH body for an edit: expectedVersion plus only the fields that changed. Nothing changed gives no body, so the
 * dialog closes without a request. Type and country never change, so they are not in the body.
 */
export function buildUpdateDestinationBody(
  values: DestinationFormValues,
  destination: Destination,
): BuildResult<UpdateDestinationRequest | undefined> {
  const errors: DestinationFormErrors = {};
  const name = values.name.trim();
  if (name === "") errors.name = "Enter a name.";
  const changes: Record<string, unknown> = {};
  if (name !== destination.name) changes.name = name;
  if (
    destination.type !== "COUNTRY" &&
    values.parent &&
    values.parent.id !== destination.parent?.id
  ) {
    changes.parentId = values.parent.id;
  }
  const aliases = parseList(values.aliases);
  if (JSON.stringify(aliases) !== JSON.stringify(destination.aliases)) changes.aliases = aliases;
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  if (Object.keys(changes).length === 0) return { ok: true, body: undefined };
  const parsed = updateDestinationRequestSchema.safeParse({
    expectedVersion: destination.version,
    ...changes,
  });
  if (parsed.success) return { ok: true, body: parsed.data };
  return { ok: false, errors: errorsFrom(parsed.error.issues) };
}

/**
 * Keeps the parent only while it can hold the chosen type: a parent must be of a strictly higher rank, and a country
 * takes no parent at all. Used when the Type select changes.
 */
export function parentForType(
  parent: ParentChoice | undefined,
  type: DestinationType,
  allowed: (parent: DestinationType, child: DestinationType) => boolean,
): ParentChoice | undefined {
  if (!parent) return undefined;
  return allowed(parent.type, type) ? parent : undefined;
}
