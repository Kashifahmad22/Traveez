/**
 * Supplier directory routes (SUP-1-BE; contract: packages/contracts/src/suppliers.ts, SUPPLIER_ROUTES).
 * Three controllers, one per family, each guarded by its own module (@Requires, 403 first), then
 * delegating to the shared SuppliersService with the family (record scope and category filter, 404).
 *
 *   hotel     /hotel-suppliers   hotels.*     HOTEL
 *   transport /transport/vendors transport.*  TRANSPORT
 *   other     /suppliers         suppliers.*  ACTIVITY, DMC, GUIDE, VISA, INSURANCE, OTHER
 */
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Patch,
  Query,
  Req,
} from "@nestjs/common";
import type { Request } from "express";
import {
  archiveSupplierRequestSchema,
  createSupplierRequestSchema,
  restoreSupplierRequestSchema,
  supplierDetailSchema,
  supplierGstVerificationRequestSchema,
  supplierListQuerySchema,
  supplierListResultSchema,
  updateSupplierRequestSchema,
  type CreateSupplierRequest,
  type SupplierFamily,
  type SupplierListQuery,
  type UpdateSupplierRequest,
} from "@ghar/contracts";
import type { z } from "zod";
import { Requires } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { Auth } from "../access/request-auth.decorator";
import { requestMeta } from "../common/request-meta";
import { uuidParam } from "../common/uuid.pipe";
import { ZodPipe } from "../common/zod.pipe";
import { SuppliersService } from "./suppliers.service";

type ArchiveBody = z.output<typeof archiveSupplierRequestSchema>;
type RestoreBody = z.output<typeof restoreSupplierRequestSchema>;
type GstVerificationBody = z.output<typeof supplierGstVerificationRequestSchema>;

/** Shared bodies of one family's handlers; each controller below declares its own decorators. */
class FamilyHandlers {
  constructor(
    protected readonly svc: SuppliersService,
    protected readonly family: SupplierFamily,
  ) {}
}

// ---- hotel: /hotel-suppliers, hotels.* ------------------------------------------------------------

@Controller("hotel-suppliers")
export class HotelSuppliersController extends FamilyHandlers {
  constructor(@Inject(SuppliersService) svc: SuppliersService) {
    super(svc, "hotel");
  }

  @Get()
  @Requires("hotels.view")
  async list(
    @Auth() a: RequestAuth,
    @Query(ZodPipe(supplierListQuerySchema)) q: SupplierListQuery,
  ) {
    return supplierListResultSchema.parse(await this.svc.list(a.principal, this.family, q));
  }

  @Post()
  @Requires("hotels.create")
  async create(
    @Auth() a: RequestAuth,
    @Body(ZodPipe(createSupplierRequestSchema)) b: CreateSupplierRequest,
    @Req() req: Request,
  ) {
    return supplierDetailSchema.parse(
      await this.svc.create(a.principal, this.family, b, requestMeta(req)),
    );
  }

  @Get(":id")
  @Requires("hotels.view")
  async get(@Auth() a: RequestAuth, @Param("id", uuidParam) id: string) {
    return supplierDetailSchema.parse(await this.svc.get(a.principal, this.family, id));
  }

  @Patch(":id")
  @Requires("hotels.edit")
  async update(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(updateSupplierRequestSchema)) b: UpdateSupplierRequest,
    @Req() req: Request,
  ) {
    return supplierDetailSchema.parse(
      await this.svc.update(a.principal, this.family, id, b, requestMeta(req)),
    );
  }

  @Post(":id/archive")
  @HttpCode(200)
  @Requires("hotels.delete")
  async archive(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(archiveSupplierRequestSchema)) b: ArchiveBody,
    @Req() req: Request,
  ) {
    return supplierDetailSchema.parse(
      await this.svc.archive(a.principal, this.family, id, b.reason, requestMeta(req)),
    );
  }

  @Post(":id/restore")
  @HttpCode(200)
  @Requires("hotels.delete")
  async restore(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(restoreSupplierRequestSchema)) b: RestoreBody,
    @Req() req: Request,
  ) {
    return supplierDetailSchema.parse(
      await this.svc.restore(a.principal, this.family, id, b.reason, requestMeta(req)),
    );
  }

  @Post(":id/gst-verification")
  @HttpCode(200)
  @Requires("hotels.approve")
  async gstVerification(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(supplierGstVerificationRequestSchema)) b: GstVerificationBody,
    @Req() req: Request,
  ) {
    return supplierDetailSchema.parse(
      await this.svc.setGstVerification(a.principal, this.family, id, b, requestMeta(req)),
    );
  }
}

// ---- transport: /transport/vendors, transport.* ---------------------------------------------------

@Controller("transport/vendors")
export class TransportVendorsController extends FamilyHandlers {
  constructor(@Inject(SuppliersService) svc: SuppliersService) {
    super(svc, "transport");
  }

  @Get()
  @Requires("transport.view")
  async list(
    @Auth() a: RequestAuth,
    @Query(ZodPipe(supplierListQuerySchema)) q: SupplierListQuery,
  ) {
    return supplierListResultSchema.parse(await this.svc.list(a.principal, this.family, q));
  }

  @Post()
  @Requires("transport.create")
  async create(
    @Auth() a: RequestAuth,
    @Body(ZodPipe(createSupplierRequestSchema)) b: CreateSupplierRequest,
    @Req() req: Request,
  ) {
    return supplierDetailSchema.parse(
      await this.svc.create(a.principal, this.family, b, requestMeta(req)),
    );
  }

  @Get(":id")
  @Requires("transport.view")
  async get(@Auth() a: RequestAuth, @Param("id", uuidParam) id: string) {
    return supplierDetailSchema.parse(await this.svc.get(a.principal, this.family, id));
  }

  @Patch(":id")
  @Requires("transport.edit")
  async update(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(updateSupplierRequestSchema)) b: UpdateSupplierRequest,
    @Req() req: Request,
  ) {
    return supplierDetailSchema.parse(
      await this.svc.update(a.principal, this.family, id, b, requestMeta(req)),
    );
  }

  @Post(":id/archive")
  @HttpCode(200)
  @Requires("transport.delete")
  async archive(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(archiveSupplierRequestSchema)) b: ArchiveBody,
    @Req() req: Request,
  ) {
    return supplierDetailSchema.parse(
      await this.svc.archive(a.principal, this.family, id, b.reason, requestMeta(req)),
    );
  }

  @Post(":id/restore")
  @HttpCode(200)
  @Requires("transport.delete")
  async restore(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(restoreSupplierRequestSchema)) b: RestoreBody,
    @Req() req: Request,
  ) {
    return supplierDetailSchema.parse(
      await this.svc.restore(a.principal, this.family, id, b.reason, requestMeta(req)),
    );
  }

  @Post(":id/gst-verification")
  @HttpCode(200)
  @Requires("transport.approve")
  async gstVerification(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(supplierGstVerificationRequestSchema)) b: GstVerificationBody,
    @Req() req: Request,
  ) {
    return supplierDetailSchema.parse(
      await this.svc.setGstVerification(a.principal, this.family, id, b, requestMeta(req)),
    );
  }
}

// ---- other: /suppliers, suppliers.* ---------------------------------------------------------------

@Controller("suppliers")
export class OtherSuppliersController extends FamilyHandlers {
  constructor(@Inject(SuppliersService) svc: SuppliersService) {
    super(svc, "other");
  }

  @Get()
  @Requires("suppliers.view")
  async list(
    @Auth() a: RequestAuth,
    @Query(ZodPipe(supplierListQuerySchema)) q: SupplierListQuery,
  ) {
    return supplierListResultSchema.parse(await this.svc.list(a.principal, this.family, q));
  }

  @Post()
  @Requires("suppliers.create")
  async create(
    @Auth() a: RequestAuth,
    @Body(ZodPipe(createSupplierRequestSchema)) b: CreateSupplierRequest,
    @Req() req: Request,
  ) {
    return supplierDetailSchema.parse(
      await this.svc.create(a.principal, this.family, b, requestMeta(req)),
    );
  }

  @Get(":id")
  @Requires("suppliers.view")
  async get(@Auth() a: RequestAuth, @Param("id", uuidParam) id: string) {
    return supplierDetailSchema.parse(await this.svc.get(a.principal, this.family, id));
  }

  @Patch(":id")
  @Requires("suppliers.edit")
  async update(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(updateSupplierRequestSchema)) b: UpdateSupplierRequest,
    @Req() req: Request,
  ) {
    return supplierDetailSchema.parse(
      await this.svc.update(a.principal, this.family, id, b, requestMeta(req)),
    );
  }

  @Post(":id/archive")
  @HttpCode(200)
  @Requires("suppliers.delete")
  async archive(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(archiveSupplierRequestSchema)) b: ArchiveBody,
    @Req() req: Request,
  ) {
    return supplierDetailSchema.parse(
      await this.svc.archive(a.principal, this.family, id, b.reason, requestMeta(req)),
    );
  }

  @Post(":id/restore")
  @HttpCode(200)
  @Requires("suppliers.delete")
  async restore(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(restoreSupplierRequestSchema)) b: RestoreBody,
    @Req() req: Request,
  ) {
    return supplierDetailSchema.parse(
      await this.svc.restore(a.principal, this.family, id, b.reason, requestMeta(req)),
    );
  }

  @Post(":id/gst-verification")
  @HttpCode(200)
  @Requires("suppliers.approve")
  async gstVerification(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(supplierGstVerificationRequestSchema)) b: GstVerificationBody,
    @Req() req: Request,
  ) {
    return supplierDetailSchema.parse(
      await this.svc.setGstVerification(a.principal, this.family, id, b, requestMeta(req)),
    );
  }
}
