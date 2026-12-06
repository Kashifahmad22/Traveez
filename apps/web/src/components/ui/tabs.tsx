import { type KeyboardEvent, type ReactNode, useRef } from "react";
import { cn } from "@/lib/utils";

export interface TabDef<T extends string> {
  id: T;
  label: string;
}

export interface TabsProps<T extends string> {
  /** Prefix for the DOM ids of the tabs and the panel. Must be unique on the page. */
  idPrefix: string;
  label: string;
  tabs: readonly TabDef<T>[];
  value: T;
  onValueChange: (value: T) => void;
  children: ReactNode;
}

export function tabDomId(idPrefix: string, id: string): string {
  return `${idPrefix}-tab-${id}`;
}

export function panelDomId(idPrefix: string): string {
  return `${idPrefix}-panel`;
}

/**
 * Accessible tablist (WAI-ARIA pattern): roving tabindex, Left/Right/Home/End move and select.
 * The tabs are data-driven, so later screens add a tab by adding an item to the list.
 */
export function Tabs<T extends string>({
  idPrefix,
  label,
  tabs,
  value,
  onValueChange,
  children,
}: TabsProps<T>) {
  const listRef = useRef<HTMLDivElement>(null);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = tabs.findIndex((tab) => tab.id === value);
    let nextIndex: number | undefined;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % tabs.length;
    else if (event.key === "ArrowLeft") nextIndex = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = tabs.length - 1;
    if (nextIndex === undefined) return;
    const target = tabs[nextIndex];
    if (!target) return;
    event.preventDefault();
    onValueChange(target.id);
    document.getElementById(tabDomId(idPrefix, target.id))?.focus();
  };

  return (
    <div>
      <div
        ref={listRef}
        role="tablist"
        aria-label={label}
        onKeyDown={onKeyDown}
        className="flex gap-1 overflow-x-auto border-b border-border"
      >
        {tabs.map((tab) => {
          const selected = tab.id === value;
          return (
            <button
              key={tab.id}
              id={tabDomId(idPrefix, tab.id)}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={panelDomId(idPrefix)}
              tabIndex={selected ? 0 : -1}
              onClick={() => onValueChange(tab.id)}
              className={cn(
                "-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring",
                selected
                  ? "border-accent text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
      <div
        role="tabpanel"
        id={panelDomId(idPrefix)}
        aria-labelledby={tabDomId(idPrefix, value)}
        tabIndex={0}
        className="pt-4 focus-visible:outline-2 focus-visible:outline-ring"
      >
        {children}
      </div>
    </div>
  );
}
