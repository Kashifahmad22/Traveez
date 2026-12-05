// Mirrors how the React/Vite app will consume shared contracts (browser bundle, no Node built-ins).
import {
  PERMISSION_KEYS,
  SENSITIVE_PERMISSIONS,
  currentUserSchema,
  hasPermission,
  pageQuerySchema,
  type CurrentUser,
} from "@ghar/contracts";

function check(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}

const me: CurrentUser = currentUserSchema.parse({
  userId: "0193a9f2-6c1e-7b3a-9f00-0000000000a1",
  employeeId: "0193a9f2-6c1e-7b3a-9f00-0000000000b1",
  name: "Hotel Manager",
  email: "h1@example.com",
  status: "ACTIVE",
  isOwner: false,
  primaryDepartment: null,
  departments: [],
  permissions: [{ key: "hotels.view", scope: "assigned" }],
  sensitive: ["sensitive.hotel_rates"],
  maxDiscountBps: 0,
  permissionsVersion: 1,
  sessionExpiresAt: "2026-12-06T20:00:00Z",
});
check(hasPermission(me, "hotels.view"), "hotels.view expected");
check(!hasPermission(me, "transport.view"), "transport.view must be denied");
check(pageQuerySchema.parse({}).pageSize === 25, "page default");
check(SENSITIVE_PERMISSIONS.length === 8, "8 sensitive keys");
console.log(`web (ESM browser bundle) consumer OK: ${PERMISSION_KEYS.length} permission keys`);
