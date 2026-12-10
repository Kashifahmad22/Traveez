import { PaymentRemindersCard } from "./payment-reminders-card";

/** Settings > Payment reminders (FIN-003, D-082). */
export function PaymentRemindersPage() {
  return (
    <section className="max-w-3xl space-y-6" aria-labelledby="payment-reminders-heading">
      <header>
        <h1 id="payment-reminders-heading" className="text-2xl font-semibold text-foreground">
          Payment reminders
        </h1>
      </header>
      <PaymentRemindersCard />
    </section>
  );
}
