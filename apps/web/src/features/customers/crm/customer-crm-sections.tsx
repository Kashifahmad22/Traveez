import { hasPermission, permissionKey } from "@ghar/contracts";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { InteractionsSection } from "./interactions/interactions-section";
import { NotesSection } from "./notes/notes-section";
import { customerNotesSource } from "./notes/notes-source";
import { PreferencesSection } from "./preferences/preferences-section";
import { TravellersSection } from "./travellers/travellers-section";

/**
 * The CRM-3 sections of the customer page. Interactions and notes are hidden without crm.view. These
 * checks are cosmetic: every request is still authorised by the API.
 */
export function CustomerCrmSections({ customerId }: { customerId: string }) {
  const user = useAuthenticatedUser();
  const canViewCrm = hasPermission(user, permissionKey("crm", "view"));
  return (
    <>
      <TravellersSection customerId={customerId} />
      <PreferencesSection customerId={customerId} />
      {canViewCrm ? <InteractionsSection customerId={customerId} /> : null}
      {canViewCrm ? <NotesSection source={customerNotesSource(customerId)} /> : null}
    </>
  );
}
