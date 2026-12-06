import { CUSTOMER_SOURCES, CUSTOMER_TYPES } from "@ghar/contracts";
import { SOURCE_LABELS, TYPE_LABELS } from "../labels";

export const TYPE_OPTIONS = CUSTOMER_TYPES.map((value) => ({ value, label: TYPE_LABELS[value] }));
export const CUSTOMER_SOURCE_OPTIONS = CUSTOMER_SOURCES.map((value) => ({
  value,
  label: SOURCE_LABELS[value],
}));
