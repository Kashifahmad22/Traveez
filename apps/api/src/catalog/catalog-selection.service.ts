/**
 * Selection service (ENG-1-BE, EMPLOYEE_ACCESS §4.6, D-074). Organisation-wide reference data for
 * itinerary building: no record scope, only active records with an active supplier. Anything else
 * (archived, supplier archived, foreign organisation, missing, malformed) is the same 404. Every
 * response is built by the projection mappers in catalog-selection.ts.
 */
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type {
  HotelSelection,
  hotelSelectionQuerySchema,
  VehicleSelection,
  vehicleSelectionQuerySchema,
} from "@ghar/contracts";
import type { z } from "zod";
import type { Principal } from "../access/access-core";
import { PrismaService } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";
import {
  HOTEL_SELECTION_SELECT,
  hotelSelectionOf,
  selectableHotels,
  selectableVehicles,
  VEHICLE_SELECTION_SELECT,
  vehicleSelectionOf,
} from "./catalog-selection";

export interface SelectionPage<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

@Injectable()
export class CatalogSelectionService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async hotels(
    p: Principal,
    q: z.output<typeof hotelSelectionQuerySchema>,
  ): Promise<SelectionPage<HotelSelection>> {
    const filters: Prisma.HotelWhereInput[] = [selectableHotels(p.organizationId)];
    if (q.q) {
      filters.push({
        OR: [
          { name: { contains: q.q, mode: "insensitive" } },
          { city: { contains: q.q, mode: "insensitive" } },
        ],
      });
    }
    if (q.city) filters.push({ city: { equals: q.city, mode: "insensitive" } });
    if (q.starCategory) filters.push({ starCategory: q.starCategory });
    const where: Prisma.HotelWhereInput = { AND: filters };
    const [total, rows] = await Promise.all([
      this.prisma.hotel.count({ where }),
      this.prisma.hotel.findMany({
        where,
        select: HOTEL_SELECTION_SELECT,
        orderBy: [{ name: "asc" }, { id: "asc" }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return {
      items: rows.map((r) => hotelSelectionOf(r)),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  async hotel(p: Principal, id: string): Promise<HotelSelection> {
    const row = await this.prisma.hotel.findFirst({
      where: { AND: [{ id }, selectableHotels(p.organizationId)] },
      select: HOTEL_SELECTION_SELECT,
    });
    if (!row) throw new NotFoundException();
    return hotelSelectionOf(row);
  }

  async vehicles(
    p: Principal,
    q: z.output<typeof vehicleSelectionQuerySchema>,
  ): Promise<SelectionPage<VehicleSelection>> {
    const filters: Prisma.VehicleWhereInput[] = [selectableVehicles(p.organizationId)];
    if (q.q) {
      filters.push({
        OR: [
          { name: { contains: q.q, mode: "insensitive" } },
          { baseCity: { contains: q.q, mode: "insensitive" } },
        ],
      });
    }
    if (q.city) {
      filters.push({
        OR: [
          { baseCity: { equals: q.city, mode: "insensitive" } },
          { operatingCities: { has: q.city } },
        ],
      });
    }
    if (q.vehicleType) filters.push({ vehicleType: q.vehicleType });
    if (q.minSeats) filters.push({ seats: { gte: q.minSeats } });
    const where: Prisma.VehicleWhereInput = { AND: filters };
    const [total, rows] = await Promise.all([
      this.prisma.vehicle.count({ where }),
      this.prisma.vehicle.findMany({
        where,
        select: VEHICLE_SELECTION_SELECT,
        orderBy: [{ name: "asc" }, { id: "asc" }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return {
      items: rows.map((r) => vehicleSelectionOf(r)),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  async vehicle(p: Principal, id: string): Promise<VehicleSelection> {
    const row = await this.prisma.vehicle.findFirst({
      where: { AND: [{ id }, selectableVehicles(p.organizationId)] },
      select: VEHICLE_SELECTION_SELECT,
    });
    if (!row) throw new NotFoundException();
    return vehicleSelectionOf(row);
  }
}
