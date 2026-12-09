/**
 * Server-side PDF rendering of quotations (QUO-002-BE, D-077; SYSTEM_ARCHITECTURE §8): headless
 * Chromium through playwright-core. The page is loaded with setContent, JavaScript disabled and every
 * request aborted, so the HTML can reach nothing but itself. One shared browser is started lazily and
 * closed on module destroy; each render gets its own context, closed in finally. A render has 30 s in
 * total. The HTML and the customer data are never logged; failures surface as a generic 503.
 */
import {
  Inject,
  Injectable,
  type OnModuleDestroy,
  ServiceUnavailableException,
} from "@nestjs/common";
import { type Browser, type BrowserContext, chromium } from "playwright-core";
import type { Env } from "../config/env";
import { ENV } from "../config/env.token";

export const PDF_RENDER_TIMEOUT_MS = 30_000;

export interface RenderInput {
  html: string;
  headerTemplate: string;
  footerTemplate: string;
}

@Injectable()
export class QuotationPdfRenderer implements OnModuleDestroy {
  private browser: Promise<Browser> | null = null;

  constructor(@Inject(ENV) private readonly env: Env) {}

  /** A4 PDF bytes of the HTML. Throws ServiceUnavailableException on any failure or timeout. */
  async render(input: RenderInput): Promise<Buffer> {
    let context: BrowserContext | undefined;
    let timer: NodeJS.Timeout | undefined;
    const work = (async (): Promise<Buffer> => {
      const browser = await this.getBrowser();
      context = await browser.newContext({
        javaScriptEnabled: false,
        acceptDownloads: false,
        serviceWorkers: "block",
      });
      context.setDefaultTimeout(PDF_RENDER_TIMEOUT_MS);
      const page = await context.newPage();
      await page.route("**/*", (route) => route.abort());
      await page.setContent(input.html, { waitUntil: "load", timeout: PDF_RENDER_TIMEOUT_MS });
      const pdf = await page.pdf({
        format: "A4",
        printBackground: true,
        displayHeaderFooter: true,
        headerTemplate: input.headerTemplate,
        footerTemplate: input.footerTemplate,
        margin: { top: "15mm", bottom: "18mm", left: "15mm", right: "15mm" },
      });
      return Buffer.from(pdf);
    })();
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new Error("pdf render timed out"));
        void context?.close().catch(() => undefined);
      }, PDF_RENDER_TIMEOUT_MS);
    });
    try {
      return await Promise.race([work, timeout]);
    } catch {
      throw new ServiceUnavailableException("The quotation PDF could not be rendered");
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      await context?.close().catch(() => undefined);
    }
  }

  async onModuleDestroy(): Promise<void> {
    const pending = this.browser;
    this.browser = null;
    if (pending) await (await pending.catch(() => null))?.close().catch(() => undefined);
  }

  /** The shared browser; a crashed or closed one is replaced on the next render. */
  private getBrowser(): Promise<Browser> {
    if (this.browser === null) {
      const launching = chromium.launch({
        headless: true,
        ...(this.env.PDF_CHROMIUM_EXECUTABLE
          ? { executablePath: this.env.PDF_CHROMIUM_EXECUTABLE }
          : {}),
      });
      this.browser = launching;
      launching.then(
        (b) =>
          b.on("disconnected", () => {
            if (this.browser === launching) this.browser = null;
          }),
        () => {
          if (this.browser === launching) this.browser = null;
        },
      );
    }
    return this.browser;
  }
}
