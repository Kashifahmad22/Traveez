import type { PipeTransform } from "@nestjs/common";
import type { z } from "zod";

/**
 * Validates @Body / @Query / @Param values with a Zod schema. Failures throw the ZodError, which the
 * global exception filter maps to 400 VALIDATION_FAILED with contract fieldErrors.
 *
 *   @Body(ZodPipe(createHotelSchema)) body: CreateHotel
 */
export function ZodPipe<S extends z.ZodType>(schema: S): PipeTransform<unknown, z.output<S>> {
  return {
    transform(value: unknown): z.output<S> {
      const result = schema.safeParse(value);
      if (!result.success) throw result.error;
      return result.data as z.output<S>;
    },
  };
}
