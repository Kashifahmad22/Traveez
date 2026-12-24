/**
 * ANL-001-BE: employee performance (D-097, EMPLOYEE_ACCESS §7, AC-16). The route guard requires
 * reports.view; the record scope is the employee scope rule (access/employee-scope.ts) with the caller's
 * reports.view scope. Single lookups and the list apply that rule to the same employee rows, so a
 * colleague outside the scope is a 404 on the single route and simply absent from the list.
 *
 * Figures come from a fixed number of grouped queries per request (six, batched over every employee in
 * scope), never one query per employee. Attribution, boundaries and the figure definitions are in
 * packages/contracts/src/reports.ts (header) and performance-window.ts.
 */
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  type EmployeePerformance,
  type EmployeePerformanceList,
  employeePerformanceListSchema,
  PERFORMANCE_MAX_ROWS,
  type PerformanceQuery,
} from "@ghar/contracts";
import { canAccessEmployee, employeeScopeWhere } from "../access/employee-scope";
import { hasSensitive, type Principal } from "../access/access-core";
import { BusinessRuleException } from "../access/exceptions";
import { PrismaService } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";
import { emptyCounts, type PerformanceCounts, toEmployeePerformance } from "./performance-figures";
import { performanceWindow, type PerformanceWindow } from "./performance-window";

const REPORT_KEY = "reports.view" as const;
const REVENUE_KEY = "sensitive.financial_reports" as const;

@Injectable()
export class PerformanceService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** GET /employees/:id/performance. Missing, foreign-organisation and out-of-scope ids: the same 404. */
  async single(
    p: Principal,
    employeeId: string,
    q: PerformanceQuery,
  ): Promise<EmployeePerformance> {
    const e = await this.prisma.employee.findFirst({
      where: { id: employeeId, organizationId: p.organizationId },
      select: { id: true, name: true, organizationId: true, primaryDepartmentId: true },
    });
    if (!e || !canAccessEmployee(p, REPORT_KEY, e)) throw new NotFoundException();
    const win = performanceWindow(q.from, q.to, new Date());
    const counts = (await this.countsFor(p.organizationId, [e.id], win)).get(e.id) ?? emptyCounts();
    return toEmployeePerformance({
      employee: e,
      period: win,
      counts,
      includeRevenue: hasSensitive(p, REVENUE_KEY),
    });
  }

  /**
   * GET /reports/employee-performance: one row per employee in scope, by name then id. More than
   * PERFORMANCE_MAX_ROWS employees is refused (422 report_too_large) instead of truncated.
   */
  async list(p: Principal, q: PerformanceQuery): Promise<EmployeePerformanceList> {
    const rows = await this.prisma.employee.findMany({
      where: employeeScopeWhere(p, REPORT_KEY) as Prisma.EmployeeWhereInput,
      select: { id: true, name: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      take: PERFORMANCE_MAX_ROWS + 1,
    });
    if (rows.length > PERFORMANCE_MAX_ROWS) {
      throw new BusinessRuleException([
        {
          path: "",
          code: "report_too_large",
          message: `At most ${PERFORMANCE_MAX_ROWS} employees; narrow the scope`,
        },
      ]);
    }
    const win = performanceWindow(q.from, q.to, new Date());
    const counts = await this.countsFor(
      p.organizationId,
      rows.map((r) => r.id),
      win,
    );
    const includeRevenue = hasSensitive(p, REVENUE_KEY);
    return employeePerformanceListSchema.parse({
      from: win.from,
      to: win.to,
      asOf: win.asOf,
      items: rows.map((employee) =>
        toEmployeePerformance({
          employee,
          period: win,
          counts: counts.get(employee.id) ?? emptyCounts(),
          includeRevenue,
        }),
      ),
    });
  }

  /** Six grouped queries for every id at once; rows are folded per employee (owner / assignee / completer). */
  private async countsFor(
    organizationId: string,
    ids: readonly string[],
    w: PerformanceWindow,
  ): Promise<Map<string, PerformanceCounts>> {
    const owners = { in: [...ids] };
    const created = { gte: w.start, lt: w.end };
    const [enquiries, completed, overdue, quotations, converted, bookings] = await Promise.all([
      this.prisma.enquiry.groupBy({
        by: ["ownerId", "status"],
        where: { organizationId, ownerId: owners, createdAt: created },
        _count: { _all: true },
      }),
      this.prisma.task.groupBy({
        by: ["completedById"],
        where: { organizationId, completedById: owners, status: "DONE", completedAt: created },
        _count: { _all: true },
      }),
      this.prisma.task.groupBy({
        by: ["assigneeId"],
        where: {
          organizationId,
          assigneeId: owners,
          status: "OPEN",
          dueAt: { lt: w.overdueBefore },
        },
        _count: { _all: true },
      }),
      this.prisma.quotation.groupBy({
        by: ["ownerId"],
        where: { organizationId, ownerId: owners, createdAt: created },
        _count: { _all: true },
      }),
      this.prisma.quotation.groupBy({
        by: ["ownerId"],
        where: {
          organizationId,
          ownerId: owners,
          createdAt: created,
          bookings: { some: {} },
        },
        _count: { _all: true },
      }),
      this.prisma.booking.groupBy({
        by: ["ownerId", "status"],
        where: { organizationId, ownerId: owners, createdAt: created },
        _count: { _all: true },
        _sum: { totalPaise: true },
      }),
    ]);

    const out = new Map<string, PerformanceCounts>();
    const at = (id: string): PerformanceCounts => {
      let c = out.get(id);
      if (!c) {
        c = emptyCounts();
        out.set(id, c);
      }
      return c;
    };
    for (const r of enquiries) {
      const c = at(r.ownerId);
      const n = r._count._all;
      c.enquiriesCreated += n;
      if (r.status === "WON") c.enquiriesWon += n;
      else if (r.status === "LOST") c.enquiriesLost += n;
      else c.enquiriesOpen += n;
    }
    for (const r of completed) {
      if (r.completedById !== null) at(r.completedById).followUpsCompleted += r._count._all;
    }
    for (const r of overdue) at(r.assigneeId).followUpsOverdueOpen += r._count._all;
    for (const r of quotations) at(r.ownerId).quotationsCreated += r._count._all;
    for (const r of converted) at(r.ownerId).quotationsConverted += r._count._all;
    for (const r of bookings) {
      const c = at(r.ownerId);
      const n = r._count._all;
      c.bookingsCreated += n;
      if (r.status === "CANCELLED") c.bookingsCancelled += n;
      else c.revenuePaise += r._sum.totalPaise ?? 0n;
    }
    return out;
  }
}
