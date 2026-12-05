import { NotFoundException, ParseUUIDPipe } from "@nestjs/common";

/** Path ids: malformed values are answered exactly like unknown ids (404), never as a validation hint. */
export const uuidParam = new ParseUUIDPipe({
  version: "7",
  exceptionFactory: () => new NotFoundException(),
});
