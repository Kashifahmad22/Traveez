/**
 * Daily payment reminder run (FIN-003-BE, D-082 (6)): 06:00 Asia/Kolkata, for every organisation, syncs each
 * non-cancelled booking that has a current schedule or an open reminder. One transaction per booking; a failure
 * is logged (booking id and error class only, never an amount) and the run continues with the next booking.
 * `runFor` takes `today` so tests can run any day; the cron only supplies the real one.
 */
import { Inject, Injectable, Logger } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { PrismaService } from "../db/prisma.service";
import { kolkataToday } from "../quotations/quotation-lock";
import { ReminderSyncService } from "./reminder-sync.service";

export interface ReminderRunResult {
  bookings: number;
  synced: number;
  failed: number;
}

/** 06:00 every day, in Asia/Kolkata (D-007, D-082). */
export const REMINDER_CRON = "0 6 * * *";

@Injectable()
export class PaymentReminderJob {
  private readonly logger = new Logger(PaymentReminderJob.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ReminderSyncService) private readonly sync: ReminderSyncService,
  ) {}

  @Cron(REMINDER_CRON, { name: "payment-reminders-daily", timeZone: "Asia/Kolkata" })
  async runDaily(): Promise<void> {
    try {
      const result = await this.runFor(kolkataToday(new Date()));
      this.logger.log(
        `payment reminders: ${result.synced} synced, ${result.failed} failed of ${result.bookings}`,
      );
    } catch (e) {
      this.logger.error(`payment reminder run failed: ${errorName(e)}`);
    }
  }

  /** Syncs every candidate booking of every organisation for the given Asia/Kolkata date. */
  async runFor(today: string): Promise<ReminderRunResult> {
    const result: ReminderRunResult = { bookings: 0, synced: 0, failed: 0 };
    const orgs = await this.prisma.organization.findMany({ select: { id: true } });
    for (const org of orgs) {
      const bookings = await this.prisma.booking.findMany({
        where: {
          organizationId: org.id,
          status: { not: "CANCELLED" },
          OR: [
            { paymentScheduleRevisions: { some: {} } },
            { paymentReminders: { some: { task: { status: "OPEN" } } } },
          ],
        },
        select: { id: true },
        orderBy: { id: "asc" },
      });
      for (const b of bookings) {
        result.bookings += 1;
        try {
          await this.prisma.$transaction((tx) => this.sync.syncBooking(tx, org.id, b.id, today));
          result.synced += 1;
        } catch (e) {
          result.failed += 1;
          this.logger.error(`payment reminder sync failed for booking ${b.id}: ${errorName(e)}`);
        }
      }
    }
    return result;
  }
}

function errorName(e: unknown): string {
  return e instanceof Error ? e.name : "unknown error";
}
