import { describe, expect, it } from "vitest";
import {
  buildCreateBookingBody,
  istLocalToInstantIso,
  toIstDateTimeLocal,
  type AcceptanceFormValues,
} from "./acceptance-values";

const QUOTATION = "01970000-0000-7000-8000-000000007001";

const base: AcceptanceFormValues = {
  acceptedAt: "2026-12-08T10:00",
  channel: "WHATSAPP",
  note: "",
  customerConfirmed: true,
};

describe("acceptance form values", () => {
  it("reads the datetime-local text as IST and sends UTC", () => {
    expect(istLocalToInstantIso("2026-12-08T10:00")).toBe("2026-12-08T04:30:00.000Z");
    expect(istLocalToInstantIso("2026-12-08T10:00:00")).toBe("2026-12-08T04:30:00.000Z");
  });

  it("rejects text that is not a date and time", () => {
    expect(istLocalToInstantIso("")).toBeNull();
    expect(istLocalToInstantIso("08/12/2026 10:00")).toBeNull();
  });

  it("formats an instant as IST local text", () => {
    expect(toIstDateTimeLocal(new Date("2026-12-08T04:30:00.000Z"))).toBe("2026-12-08T10:00");
  });

  it("builds exactly the conversion request, with no note key when the note is empty", () => {
    const body = buildCreateBookingBody(base, QUOTATION, 2);
    expect(body).toEqual({
      quotationId: QUOTATION,
      versionNo: 2,
      acceptance: {
        customerConfirmed: true,
        acceptedAt: "2026-12-08T04:30:00.000Z",
        channel: "WHATSAPP",
      },
    });
    expect(body.acceptance).not.toHaveProperty("note");
  });

  it("sends the trimmed note when one is given", () => {
    const body = buildCreateBookingBody({ ...base, note: "  Confirmed on call  " }, QUOTATION, 1);
    expect(body.acceptance.note).toBe("Confirmed on call");
  });
});
