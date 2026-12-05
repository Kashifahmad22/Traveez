import { Module } from "@nestjs/common";
import { HealthController } from "./health.controller";

@Module({ controllers: [HealthController] })
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- Nest module, decorated class
export class HealthModule {}
