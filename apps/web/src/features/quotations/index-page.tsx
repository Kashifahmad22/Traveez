import { Link } from "react-router";
import { Button } from "@/components/ui/button";

/**
 * Trips > Quotations. There is no list across enquiries: a quotation belongs to one itinerary option, so this
 * page points the user to the enquiry, where its quotations are listed and created.
 */
export function QuotationIndexPage() {
  return (
    <section className="max-w-2xl space-y-4" aria-labelledby="quotations-index-heading">
      <h1 id="quotations-index-heading" className="text-2xl font-semibold text-foreground">
        Quotations
      </h1>
      <p className="text-sm text-muted-foreground">
        Quotations are made for an itinerary option. Open the enquiry to see its quotations, create
        one for an option, or open a quotation to price it, approve it and share it.
      </p>
      <Button asChild>
        <Link to="/sales/enquiries">Go to enquiries</Link>
      </Button>
    </section>
  );
}
