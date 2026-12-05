import { Controller, Get } from "@nestjs/common";
import { Public } from "../access/decorators";

@Controller("health")
export class HealthController {
  @Get()
  @Public()
  check(): { status: "ok" } {
    return { status: "ok" };
  }
}
