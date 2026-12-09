import { Link } from "react-router";
import { Button } from "@/components/ui/button";

/**
 * Trips > Itineraries. There is no list endpoint for itineraries: they are built per enquiry, so this page points
 * the user to the enquiries list, where each enquiry shows its options.
 */
export function ItineraryIndexPage() {
  return (
    <section className="max-w-2xl space-y-4" aria-labelledby="itineraries-index-heading">
      <h1 id="itineraries-index-heading" className="text-2xl font-semibold text-foreground">
        Itineraries
      </h1>
      <p className="text-sm text-muted-foreground">
        Itineraries are built for an enquiry. Open the enquiry to see its options, create a new
        option, or open an option to edit its days, hotels and vehicles.
      </p>
      <Button asChild>
        <Link to="/sales/enquiries">Go to enquiries</Link>
      </Button>
    </section>
  );
}
