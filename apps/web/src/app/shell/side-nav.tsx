import { NavLink } from "react-router";
import { cn } from "@/lib/utils";
import type { NavGroup } from "./nav-config";

export interface SideNavProps {
  groups: readonly NavGroup[];
  /** Called after a link is chosen (closes the mobile menu). */
  onNavigate?: () => void;
}

/** Grant-driven navigation. `groups` is already filtered by `visibleNav`. */
export function SideNav({ groups, onNavigate }: SideNavProps) {
  return (
    <nav aria-label="Main" className="space-y-6 py-4">
      <NavLink to="/" end onClick={onNavigate} className={({ isActive }) => linkClass(isActive)}>
        Home
      </NavLink>
      {groups.map((group) => (
        <div key={group.id}>
          <h2 className="px-3 pb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {group.label}
          </h2>
          <ul className="space-y-1">
            {group.items.map((item) => (
              <li key={item.to}>
                <NavLink
                  to={item.to}
                  onClick={onNavigate}
                  className={({ isActive }) => linkClass(isActive)}
                >
                  {item.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function linkClass(isActive: boolean): string {
  return cn(
    "block rounded-md px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ring",
    isActive ? "bg-accent text-accent-foreground" : "text-foreground hover:bg-muted",
  );
}
