/**
 * Minimal browser-like HTTP client for tests: keeps cookies from Set-Cookie and, like the SPA,
 * echoes the gb_csrf cookie in x-csrf-token on unsafe methods (unless told not to).
 */
import type { INestApplication } from "@nestjs/common";
import request from "supertest";

export class Browser {
  readonly cookies = new Map<string, string>();
  constructor(private readonly app: INestApplication) {}

  private absorb(res: request.Response): void {
    const raw = res.headers["set-cookie"] as unknown as string[] | undefined;
    for (const c of raw ?? []) {
      const [pair] = c.split(";");
      const eq = (pair ?? "").indexOf("=");
      const name = (pair ?? "").slice(0, eq);
      const value = (pair ?? "").slice(eq + 1);
      if (value === "" || /Expires=Thu, 01 Jan 1970/i.test(c)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  private cookieHeader(): string {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  }

  async send(
    method: "get" | "post" | "put" | "patch" | "delete",
    url: string,
    body?: unknown,
    opts: { csrf?: "auto" | "none" | string } = {},
  ): Promise<request.Response> {
    let r = request(this.app.getHttpServer())[method](url);
    if (this.cookies.size > 0) r = r.set("Cookie", this.cookieHeader());
    const csrf = opts.csrf ?? "auto";
    if (method !== "get" && csrf !== "none") {
      const token = csrf === "auto" ? this.cookies.get("gb_csrf") : csrf;
      if (token) r = r.set("x-csrf-token", token);
    }
    const res = body === undefined ? await r : await r.send(body as object);
    this.absorb(res);
    return res;
  }

  get(url: string) {
    return this.send("get", url);
  }
  post(url: string, body?: unknown, opts?: { csrf?: "auto" | "none" | string }) {
    return this.send("post", url, body, opts);
  }
  put(url: string, body?: unknown, opts?: { csrf?: "auto" | "none" | string }) {
    return this.send("put", url, body, opts);
  }
}
