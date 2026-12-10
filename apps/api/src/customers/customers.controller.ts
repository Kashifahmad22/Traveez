import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from "@nestjs/common";
import type { Request, Response } from "express";
import {
  archiveCustomerRequestSchema,
  assignmentHistorySchema,
  createCustomerRequestSchema,
  customerDetailSchema,
  customerExportQuerySchema,
  customerListQuerySchema,
  customerSummarySchema,
  pageResultSchema,
  restoreCustomerRequestSchema,
  transferCustomerOwnerRequestSchema,
  updateCustomerRequestSchema,
  type CustomerExportQuery,
  type CustomerListQuery,
} from "@ghar/contracts";
import type { z } from "zod";
import { Auth } from "../access/request-auth.decorator";
import { Requires } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { requestMeta } from "../common/request-meta";
import { uuidParam } from "../common/uuid.pipe";
import { ZodPipe } from "../common/zod.pipe";
import { AssignmentHistoryService } from "../crm-management/assignment-history.service";
import { csvDownload } from "../crm-management/crm-exports";
import { istDateOf } from "../tasks/task-due";
import { CustomersService } from "./customers.service";

const listResult = pageResultSchema(customerSummarySchema);

/**
 * Record-scope failures answer 404 (CustomersService / CustomerAccessService.loadScoped). A caller
 * without the module grant at all is refused by @Requires with 403 before reaching this code.
 */
@Controller("customers")
export class CustomersController {
  constructor(
    @Inject(CustomersService) private readonly svc: CustomersService,
    @Inject(AssignmentHistoryService) private readonly history: AssignmentHistoryService,
  ) {}

  @Get()
  @Requires("customers.view")
  async list(
    @Auth() a: RequestAuth,
    @Query(ZodPipe(customerListQuerySchema)) q: CustomerListQuery,
  ) {
    return listResult.parse(await this.svc.list(a.principal, q));
  }

  /** Literal path: declared before `:id` so it is never read as an id (CRM-6, D-083). */
  @Get("export")
  @Requires("customers.export")
  async export(
    @Auth() a: RequestAuth,
    @Query(ZodPipe(customerExportQuerySchema)) q: CustomerExportQuery,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const out = await this.svc.exportCsv(a.principal, q, requestMeta(req));
    return csvDownload(res, "customers", istDateOf(new Date()), out.csv);
  }

  @Post()
  @Requires("customers.create")
  async create(
    @Auth() a: RequestAuth,
    @Body(ZodPipe(createCustomerRequestSchema)) b: z.output<typeof createCustomerRequestSchema>,
    @Req() req: Request,
  ) {
    return customerDetailSchema.parse(await this.svc.create(a.principal, b, requestMeta(req)));
  }

  // GET /customers/lookup lives in CustomerLookupController, registered before this controller.

  @Get(":id")
  @Requires("customers.view")
  async get(@Auth() a: RequestAuth, @Param("id", uuidParam) id: string) {
    return customerDetailSchema.parse(await this.svc.get(a.principal, id));
  }

  @Get(":id/assignment-history")
  @Requires("customers.view")
  async assignmentHistory(@Auth() a: RequestAuth, @Param("id", uuidParam) id: string) {
    return assignmentHistorySchema.parse(await this.history.forCustomer(a.principal, id));
  }

  @Patch(":id")
  @Requires("customers.edit")
  async update(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(updateCustomerRequestSchema)) b: z.output<typeof updateCustomerRequestSchema>,
    @Req() req: Request,
  ) {
    return customerDetailSchema.parse(await this.svc.update(a.principal, id, b, requestMeta(req)));
  }

  @Post(":id/archive")
  @HttpCode(200)
  @Requires("customers.delete")
  async archive(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(archiveCustomerRequestSchema)) b: z.output<typeof archiveCustomerRequestSchema>,
    @Req() req: Request,
  ) {
    return customerDetailSchema.parse(
      await this.svc.archive(a.principal, id, b.reason, requestMeta(req)),
    );
  }

  @Post(":id/restore")
  @HttpCode(200)
  @Requires("customers.delete")
  async restore(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(restoreCustomerRequestSchema)) b: z.output<typeof restoreCustomerRequestSchema>,
    @Req() req: Request,
  ) {
    return customerDetailSchema.parse(
      await this.svc.restore(a.principal, id, b.reason, requestMeta(req)),
    );
  }

  @Post(":id/owner")
  @HttpCode(200)
  @Requires("customers.assign")
  async transferOwner(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(transferCustomerOwnerRequestSchema))
    b: z.output<typeof transferCustomerOwnerRequestSchema>,
    @Req() req: Request,
  ) {
    return customerDetailSchema.parse(
      await this.svc.transferOwner(
        a.principal,
        id,
        { employeeId: b.employeeId, reason: b.reason, expectedVersion: b.expectedVersion },
        requestMeta(req),
      ),
    );
  }
}
