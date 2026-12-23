import { z } from "zod";
import type { SetRegistrationAddressBody } from "./gst-api";

export interface GstAddressValues {
  line1: string;
  line2: string;
  city: string;
  pincode: string;
  reason: string;
}

export function emptyGstAddressValues(): GstAddressValues {
  return { line1: "", line2: "", city: "", pincode: "", reason: "" };
}

/** Client-side shape checks; the server validates the same rules and the reason. */
export const gstAddressFormSchema = z.object({
  line1: z
    .string()
    .trim()
    .min(1, "Enter the address line 1.")
    .max(120, "Keep this to 120 characters."),
  line2: z.string().trim().max(120, "Keep this to 120 characters."),
  city: z.string().trim().min(1, "Enter the city.").max(60, "Keep the city to 60 characters."),
  pincode: z
    .string()
    .trim()
    .regex(/^[1-9][0-9]{5}$/, "PIN code is 6 digits."),
  reason: z
    .string()
    .trim()
    .min(5, "Give a reason of at least 5 characters.")
    .max(500, "Keep the reason to 500 characters."),
});

/** Request body. An empty line 2 is left out, never sent as "". */
export function buildGstAddressBody(values: GstAddressValues): SetRegistrationAddressBody {
  const line2 = values.line2.trim();
  return {
    address: {
      line1: values.line1.trim(),
      ...(line2 === "" ? {} : { line2 }),
      city: values.city.trim(),
      pincode: values.pincode.trim(),
    },
    reason: values.reason.trim(),
  };
}
