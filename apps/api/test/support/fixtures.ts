import { Body, Controller, Get, Module, Post } from "@nestjs/common";
import { calendarDateSchema, PERMISSION_KEYS, type PermissionKey } from "@ghar/contracts";
import { z } from "zod";
import { Public, Requires } from "../../src/access/decorators";
import { PermissionDeniedException } from "../../src/access/exceptions";
import { ZodPipe } from "../../src/common/zod.pipe";
import { type Env, loadEnv } from "../../src/config/env";

// Test-only controllers. They are passed to createApp() via extraModules and never reach dist/.

const bookingInput = z.strictObject({ name: z.string().min(1), travelDate: calendarDateSchema });

@Controller("test/hotels")
class GuardedHotelsController {
  @Get()
  @Requires("hotels.view")
  list(): { items: [] } {
    return { items: [] };
  }
}

@Controller("test/zod")
class ZodController {
  @Post()
  @Public()
  create(
    @Body(ZodPipe(bookingInput)) body: z.output<typeof bookingInput>,
  ): z.output<typeof bookingInput> {
    return body;
  }
}

@Controller("test/boom")
class BoomController {
  @Get()
  @Public()
  explode(): never {
    throw new Error("db password=hunter2 connection refused at /srv/secret/path");
  }
}

@Controller("test/forbidden")
class ForbiddenController {
  @Get()
  @Public()
  deny(): never {
    throw new PermissionDeniedException("hotels.view");
  }
}

@Controller("test/unguarded")
class UnguardedController {
  @Get()
  list(): { items: [] } {
    return { items: [] };
  }
}

@Module({
  controllers: [GuardedHotelsController, ZodController, BoomController, ForbiddenController],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- Nest module, decorated class
export class TestRoutesModule {}

@Module({ controllers: [UnguardedController] })
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- Nest module, decorated class
export class UnguardedRoutesModule {}

export function testEnv(overrides: Partial<Record<keyof Env, string>> = {}): Env {
  return loadEnv({
    NODE_ENV: "test",
    DATABASE_URL: "postgresql://ghar:not-a-real-password@localhost:5432/ghar_test",
    APP_ORIGIN: "http://localhost:5173",
    // Test-only values; never used outside the test suite.
    SESSION_SECRET: "test-session-secret-not-for-production-use-0001",
    FIELD_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
    COOKIE_SECURE: "false",
    ...overrides,
  });
}

/** Keeps the contracts permission registry in use in tests (guards against typos in fixtures). */
export const KNOWN_PERMISSION: PermissionKey = PERMISSION_KEYS[0] ?? "dashboard.view";
