import { useEffect, useRef, useState } from "react";
import { Outlet } from "react-router";
import { Button } from "@/components/ui/button";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { visibleNav } from "./access";
import { SideNav } from "./side-nav";
import { UserMenu } from "./user-menu";

/** Responsive shell: sidebar from the lg breakpoint, slide-over menu below it. */
export function AppShell() {
  const user = useAuthenticatedUser();
  const groups = visibleNav(user);
  const [menuOpen, setMenuOpen] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  return (
    <div className="min-h-screen bg-background">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-surface focus:p-2"
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-border bg-surface px-4">
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="icon"
            className="lg:hidden"
            aria-label={menuOpen ? "Close menu" : "Open menu"}
            aria-expanded={menuOpen}
            aria-controls="mobile-menu"
            onClick={() => setMenuOpen((open) => !open)}
          >
            <span aria-hidden="true" className="text-lg">
              {menuOpen ? "×" : "☰"}
            </span>
          </Button>
          <span className="text-base font-semibold text-foreground">Ghar Beyond</span>
        </div>
        <UserMenu user={user} />
      </header>
      <div className="flex">
        <aside className="sticky top-14 hidden h-[calc(100vh-3.5rem)] w-60 shrink-0 overflow-y-auto border-r border-border bg-surface px-3 lg:block">
          <SideNav groups={groups} />
        </aside>
        {menuOpen ? (
          <div
            id="mobile-menu"
            role="dialog"
            aria-modal="true"
            aria-label="Main menu"
            className="fixed inset-0 z-40 flex lg:hidden"
          >
            <button
              type="button"
              aria-label="Close menu backdrop"
              tabIndex={-1}
              className="absolute inset-0 bg-slate-900/40"
              onClick={() => setMenuOpen(false)}
            />
            <div className="relative h-full w-72 overflow-y-auto bg-surface px-3 shadow-xl">
              <div className="flex justify-end pt-2">
                <Button
                  ref={closeRef}
                  variant="outline"
                  size="sm"
                  onClick={() => setMenuOpen(false)}
                >
                  Close
                </Button>
              </div>
              <SideNav groups={groups} onNavigate={() => setMenuOpen(false)} />
            </div>
          </div>
        ) : null}
        <main
          id="main-content"
          tabIndex={-1}
          className="min-w-0 flex-1 p-4 focus:outline-none lg:p-8"
        >
          <Outlet />
        </main>
      </div>
    </div>
  );
}
