/**
 * ANL-002-BE business summary (D-098, EMPLOYEE_ACCESS §7–§8). Reach comes from the caller's reports.view scope:
 * all → every department (archived ones only when they have records in the figures) plus the no-department
 * row; department → the caller's departments only, no no-department row; own/assigned → 403 naming
 * reports.view. Records belong to a department through their own departmentId, as every list does.
 *
 * Figures come from a fixed number of queries per request, never one per department: three grouped Prisma
 * queries (enquiries, quotations, bookings by departmentId), plus two grouped SQL queries for the money keys
 * (collected, receivable) when the caller holds sensitive.financial_reports. Boundaries come from
 * performance-window.ts (IST), the figure definitions from the header of packages/contracts/src/business-summary.ts.
 */
import { Inject, Injectable } from "@nestjs/common";
import {
  type BusinessSummary,
  businessSummarySchema,
  type BusinessSummaryRow,
  type PerformanceQuery,
} from "@ghar/contracts";
import { hasSensitive, type Principal, scopeOf } from "../access/access-core";
import { PermissionDeniedException } from "../access/exceptions";
import { PrismaService } from "../db/prisma.service";
import { Prisma } from "../generated/prisma/client";
import {
  emptySummaryCounts,
  sumSummaryCounts,
  type SummaryCounts,
  toSummaryRow,
} from "./business-summary-figures";
import { performanceWindow, type PerformanceWindow } from "./performance-window";

const REPORT_KEY = "reports.view" as const;
const MONEY_KEY = "sensitive.financial_reports" as const;

/** A caller's reach over departments: every department, or the listed ones. */
export type SummaryReach = { kind: "all" } | { kind: "department"; departmentIds: string[] };

/** The reach of reports.view; own and assigned scope cannot see a department report (403). */
export function summaryReachOf(p: Principal): SummaryReach {
  const s = scopeOf(p, REPORT_KEY);
  if (s === "all") return { kind: "all" };
  if (s === "department") return { kind: "department", departmentIds: [...p.departmentIds] };
  throw new PermissionDeniedException(REPORT_KEY);
}

/** Key of the no-department group in the grouped results. */
type DeptKey = string | null;

@Injectable()
export class BusinessSummaryService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** GET /reports/business-summary: one row per department in reach, then the no-department row, then the total. */
  async summary(p: Principal, q: PerformanceQuery): Promise<BusinessSummary> {
    const reach = summaryReachOf(p);
    const win = performanceWindow(q.from, q.to, new Date());
    const includeMoney = hasSensitive(p, MONEY_KEY);
    const noDepartments = reach.kind === "department" && reach.departmentIds.length === 0;
    const byDept = noDepartments
      ? new Map<DeptKey, SummaryCounts>()
      : await this.figures(p.organizationId, reach, win, includeMoney);

    const departments = await this.departmentsWithRecords(p.organizationId, reach, byDept);
    const counted: {
      department: { departmentId: string; name: string } | null;
      counts: SummaryCounts;
    }[] = departments.map((d) => ({
      department: { departmentId: d.id, name: d.name },
      counts: byDept.get(d.id) ?? emptySummaryCounts(),
    }));
    if (reach.kind === "all") {
      counted.push({ department: null, counts: byDept.get(null) ?? emptySummaryCounts() });
    }

    const rows: BusinessSummaryRow[] = counted.map((r) =>
      toSummaryRow({ department: r.department, counts: r.counts, includeMoney }),
    );
    const total = toSummaryRow({
      department: null,
      counts: sumSummaryCounts(counted.map((r) => r.counts)),
      includeMoney,
    });
    return businessSummarySchema.parse({
      from: win.from,
      to: win.to,
      asOf: win.asOf,
      rows,
      total,
    });
  }

  /**
   * Departments listed: active ones in reach, plus archived ones that have records in the figures. Ordered by
   * name then id (the no-department row is appended by the caller, so it stays last).
   */
  private async departmentsWithRecords(
    organizationId: string,
    reach: SummaryReach,
    figures: Map<DeptKey, SummaryCounts>,
  ): Promise<{ id: string; name: string }[]> {
    if (reach.kind === "department" && reach.departmentIds.length === 0) return [];
    const withRecords = [...figures.keys()].filter((k): k is string => k !== null);
    return this.prisma.department.findMany({
      where: {
        organizationId,
        ...(reach.kind === "department" ? { id: { in: reach.departmentIds } } : {}),
        OR: [{ archivedAt: null }, { id: { in: withRecords } }],
      },
      select: { id: true, name: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    });
  }

  /**
   * The counts of every department in reach (and the no-department group under null). The grouped queries
   * never see a department outside the reach: the filter is applied to every one of them.
   */
  private async figures(
    organizationId: string,
    reach: SummaryReach,
    w: PerformanceWindow,
    includeMoney: boolean,
  ): Promise<Map<DeptKey, SummaryCounts>> {
    const dept = reach.kind === "department" ? { in: reach.departmentIds } : undefined;
    const scope = { organizationId, ...(dept ? { departmentId: dept } : {}) };
    const created = { gte: w.start, lt: w.end };
    const [enquiries, quotations, bookings] = await Promise.all([
      this.prisma.enquiry.groupBy({
        by: ["departmentId", "status"],
        where: { ...scope, createdAt: created },
        _count: { _all: true },
      }),
      this.prisma.quotation.groupBy({
        by: ["departmentId"],
        where: { ...scope, createdAt: created },
        _count: { _all: true },
      }),
      this.prisma.booking.groupBy({
        by: ["departmentId", "status"],
        where: { ...scope, createdAt: created },
        _count: { _all: true },
        _sum: { totalPaise: true },
      }),
    ]);

    const out = new Map<DeptKey, SummaryCounts>();
    const at = (k: DeptKey): SummaryCounts => {
      let c = out.get(k);
      if (!c) {
        c = emptySummaryCounts();
        out.set(k, c);
      }
      return c;
    };
    for (const r of enquiries) {
      const c = at(r.departmentId);
      c.enquiriesCreated += r._count._all;
      if (r.status === "WON") c.enquiriesWon += r._count._all;
    }
    for (const r of quotations) at(r.departmentId).quotationsCreated += r._count._all;
    for (const r of bookings) {
      const c = at(r.departmentId);
      c.bookingsCreated += r._count._all;
      if (r.status === "CANCELLED") c.bookingsCancelled += r._count._all;
      else c.bookedPaise += r._sum.totalPaise ?? 0n;
    }

    if (includeMoney) {
      const deptSql =
        reach.kind === "department"
          ? Prisma.sql`AND b."departmentId"::text IN (${Prisma.join(reach.departmentIds)})`
          : Prisma.empty;
      const collected = await this.prisma.$queryRaw<
        { departmentId: string | null; amount: string }[]
      >`
        SELECT x."departmentId", SUM(x.v)::text AS amount
          FROM (
            SELECT b."departmentId"::text AS "departmentId", p."amountPaise" AS v
              FROM "CustomerPayment" p
              JOIN "Booking" b ON b."id" = p."bookingId" AND b."organizationId" = p."organizationId"
             WHERE p."organizationId" = ${organizationId}::uuid
               AND p."status" = 'RECEIVED'
               AND p."receivedOn" >= ${w.from}::date AND p."receivedOn" <= ${w.to}::date
               ${deptSql}
            UNION ALL
            SELECT b."departmentId"::text, -r."amountPaise"
              FROM "CustomerPaymentReturn" r
              JOIN "Booking" b ON b."id" = r."bookingId" AND b."organizationId" = r."organizationId"
             WHERE r."organizationId" = ${organizationId}::uuid
               AND r."kind" = 'REFUND'
               AND r."returnedOn" >= ${w.from}::date AND r."returnedOn" <= ${w.to}::date
               ${deptSql}
            UNION ALL
            SELECT b."departmentId"::text, -r."amountPaise"
              FROM "CustomerPaymentReturn" r
              JOIN "Booking" b ON b."id" = r."bookingId" AND b."organizationId" = r."organizationId"
             WHERE r."organizationId" = ${organizationId}::uuid
               AND r."kind" = 'REVERSAL'
               AND r."recordedAt" >= ${w.start} AND r."recordedAt" < ${w.end}
               ${deptSql}
          ) x
         GROUP BY x."departmentId"`;
      for (const r of collected) at(r.departmentId).collectedPaise += BigInt(r.amount);

      const receivable = await this.prisma.$queryRaw<
        { departmentId: string | null; amount: string }[]
      >`
        SELECT b."departmentId"::text AS "departmentId",
               SUM(GREATEST(0, b."totalPaise" - COALESCE(pay.received, 0) + COALESCE(ret.returned, 0)))::text AS amount
          FROM "Booking" b
          LEFT JOIN (
            SELECT p."bookingId", SUM(p."amountPaise") AS received
              FROM "CustomerPayment" p
             WHERE p."organizationId" = ${organizationId}::uuid AND p."status" = 'RECEIVED'
             GROUP BY p."bookingId"
          ) pay ON pay."bookingId" = b."id"
          LEFT JOIN (
            SELECT r."bookingId", SUM(r."amountPaise") AS returned
              FROM "CustomerPaymentReturn" r
              JOIN "CustomerPayment" p ON p."id" = r."paymentId" AND p."organizationId" = r."organizationId"
             WHERE r."organizationId" = ${organizationId}::uuid AND p."status" = 'RECEIVED'
             GROUP BY r."bookingId"
          ) ret ON ret."bookingId" = b."id"
         WHERE b."organizationId" = ${organizationId}::uuid
           AND b."status" <> 'CANCELLED'
           ${deptSql}
         GROUP BY b."departmentId"`;
      for (const r of receivable) at(r.departmentId).receivablePaise += BigInt(r.amount);
    }
    return out;
  }
}
