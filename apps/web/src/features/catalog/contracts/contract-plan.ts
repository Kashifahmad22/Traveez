import {
  createContractRequestSchema,
  updateContractRequestSchema,
  type CreateContractRequest,
  type HotelContract,
  type UpdateContractRequest,
} from "@ghar/contracts";
import { zodErrorsByField } from "../shared/server-field-errors";

export interface ContractFormValues {
  name: string;
  reference: string;
  validFrom: string;
  validTo: string;
  notes: string;
}
export type ContractField = keyof ContractFormValues;
export const CONTRACT_FIELDS: readonly ContractField[] = [
  "name",
  "reference",
  "validFrom",
  "validTo",
  "notes",
];
export type ContractErrors = Partial<Record<ContractField, string>>;
export type ContractPlan<T> =
  { ok: true; body: T } | { ok: false; errors: ContractErrors; message?: string };

export function emptyContractValues(validFrom: string, validTo: string): ContractFormValues {
  return { name: "", reference: "", validFrom, validTo, notes: "" };
}

export function contractValues(contract: HotelContract): ContractFormValues {
  return {
    name: contract.name,
    reference: contract.reference ?? "",
    validFrom: contract.validFrom,
    validTo: contract.validTo,
    notes: contract.notes ?? "",
  };
}

function requiredErrors(values: ContractFormValues): ContractErrors {
  const errors: ContractErrors = {};
  if (values.name.trim() === "") errors.name = "Enter a name for the contract.";
  if (values.validFrom === "") errors.validFrom = "Choose the first date.";
  if (values.validTo === "") errors.validTo = "Choose the last date.";
  return errors;
}

function failed(issues: readonly { path: readonly PropertyKey[]; message: string }[]) {
  const errors = zodErrorsByField(issues, CONTRACT_FIELDS);
  const message = Object.keys(errors).length === 0 ? issues[0]?.message : undefined;
  return message === undefined
    ? { ok: false as const, errors }
    : { ok: false as const, errors, message };
}

export function planContractCreate(
  values: ContractFormValues,
): ContractPlan<CreateContractRequest> {
  const early = requiredErrors(values);
  if (Object.keys(early).length > 0) return { ok: false, errors: early };
  const reference = values.reference.trim();
  const notes = values.notes.trim();
  const parsed = createContractRequestSchema.safeParse({
    name: values.name.trim(),
    validFrom: values.validFrom,
    validTo: values.validTo,
    ...(reference === "" ? {} : { reference }),
    ...(notes === "" ? {} : { notes }),
  });
  return parsed.success ? { ok: true, body: parsed.data } : failed(parsed.error.issues);
}

/** Sends only what changed; the dates travel together as `validity` so the range can be checked. */
export function planContractUpdate(
  values: ContractFormValues,
  baseline: HotelContract,
): ContractPlan<UpdateContractRequest> {
  const early = requiredErrors(values);
  if (Object.keys(early).length > 0) return { ok: false, errors: early };
  const body: Record<string, unknown> = { expectedVersion: baseline.version };
  const name = values.name.trim();
  if (name !== baseline.name) body.name = name;
  const reference = values.reference.trim() === "" ? null : values.reference.trim();
  if (reference !== baseline.reference) body.reference = reference;
  const notes = values.notes.trim() === "" ? null : values.notes.trim();
  if (notes !== baseline.notes) body.notes = notes;
  if (values.validFrom !== baseline.validFrom || values.validTo !== baseline.validTo) {
    body.validity = { validFrom: values.validFrom, validTo: values.validTo };
  }
  if (Object.keys(body).length === 1)
    return { ok: false, errors: {}, message: "Nothing has changed." };
  const parsed = updateContractRequestSchema.safeParse(body);
  return parsed.success ? { ok: true, body: parsed.data } : failed(parsed.error.issues);
}
