// Mirrors how the NestJS API (CommonJS) will consume shared contracts.
import assert from "node:assert/strict";
import {
  PERMISSION_KEYS,
  type PermissionKey,
  currentUserSchema,
  notFoundErrorSchema,
  NOT_FOUND_DETAIL,
  serializePaise,
} from "@ghar/contracts";

const required: PermissionKey = "hotels.edit";
assert.ok(PERMISSION_KEYS.includes(required));
assert.equal(serializePaise(6_000_000n), "6000000");
assert.equal(
  notFoundErrorSchema.safeParse({
    type: "about:blank",
    title: "Not found",
    status: 404,
    code: "NOT_FOUND",
    detail: NOT_FOUND_DETAIL,
    correlationId: "c1",
  }).success,
  true,
);
assert.equal(typeof currentUserSchema.safeParse, "function");
assert.equal(typeof require, "function", "expected a CommonJS module");
console.log(`api (CommonJS) consumer OK: ${PERMISSION_KEYS.length} permission keys`);
