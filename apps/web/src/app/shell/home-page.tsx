import { Link } from "react-router";
import { DashboardArea } from "@/features/dashboard";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { visibleNav } from "./access";

export const NO_ACCESS_MESSAGE = "You don't have access to any areas yet. Ask your administrator.";

/**
 * Open to every signed-in user. Shows the user's own profile, the dashboard area (only with
 * dashboard.view, see features/dashboard; sections are whatever the API returned) and the areas they
 * can open.
 */
export function HomePage() {
  const user = useAuthenticatedUser();
  const areas = visibleNav(user).flatMap((group) =>
    group.items.map((item) => ({ ...item, group: group.label })),
  );

  return (
    <div className="max-w-3xl space-y-6">
      <section>
        <h1 className="text-2xl font-semibold text-foreground">Welcome, {user.name}</h1>
        <dl className="mt-4 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-muted-foreground">Email</dt>
            <dd className="break-all text-foreground">{user.email}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Primary department</dt>
            <dd className="text-foreground">{user.primaryDepartment?.name ?? "Not set"}</dd>
          </div>
        </dl>
      </section>
      <DashboardArea />
      <section aria-labelledby="home-areas-heading">
        <h2 id="home-areas-heading" className="text-lg font-semibold text-foreground">
          Your areas
        </h2>
        {areas.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">{NO_ACCESS_MESSAGE}</p>
        ) : (
          <ul className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {areas.map((area) => (
              <li key={area.to}>
                <Link
                  to={area.to}
                  className="block rounded-md border border-border bg-surface px-4 py-3 text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <span className="block font-medium text-foreground">{area.label}</span>
                  <span className="block text-xs text-muted-foreground">{area.group}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
