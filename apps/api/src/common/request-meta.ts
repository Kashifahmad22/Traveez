import type { Request } from "express";
import type { AuthedRequest } from "../access/request-auth.decorator";

/** Client IP and request id for audit rows. */
export function requestMeta(req: Request): {
  ip?: string | undefined;
  requestId?: string | undefined;
} {
  const id = (req as AuthedRequest).id;
  return { ip: req.ip, requestId: id === undefined ? undefined : String(id) };
}
