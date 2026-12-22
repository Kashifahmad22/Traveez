import { useId, useState, type KeyboardEvent } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export interface ComboboxItem {
  key: string;
  /** Main text of the option, e.g. the place name. */
  label: string;
  /** Secondary text, e.g. the place's path ("Goa, India"). */
  description?: string;
}

const FREE_TEXT_KEY = "__free-text__";

export interface OptionComboboxProps {
  id: string;
  /** Accessible name of the listbox of options. */
  listLabel: string;
  value: string;
  onValueChange: (text: string) => void;
  items: readonly ComboboxItem[];
  /** Runs when an option is chosen. */
  onChoose: (item: ComboboxItem) => void;
  /**
   * When given, the typed text can be used as it is: it is offered as a visible "Add “text”" option, and Enter
   * with no option highlighted uses it.
   */
  onFreeText?: (text: string) => void;
  placeholder?: string;
  maxLength?: number;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
}

/**
 * Accessible combobox: role combobox on the input, role listbox with role option items. Arrow keys move the
 * highlight, Enter chooses it, Escape closes the list (and stops there, so a dialog stays open). Mouse picks use
 * mousedown so the input keeps focus. Behaviour only; the caller owns the items and what a choice does.
 */
export function OptionCombobox({
  id,
  listLabel,
  value,
  onValueChange,
  items,
  onChoose,
  onFreeText,
  placeholder,
  maxLength,
  disabled = false,
  invalid = false,
  describedBy,
}: OptionComboboxProps) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const typed = value.trim();

  const rows: ComboboxItem[] =
    onFreeText && typed !== ""
      ? [...items, { key: FREE_TEXT_KEY, label: `Add “${typed}”` }]
      : [...items];
  const listed = open && rows.length > 0 && !disabled;
  const highlighted = listed && active >= 0 && active < rows.length ? active : -1;

  function choose(row: ComboboxItem) {
    if (row.key === FREE_TEXT_KEY) {
      onFreeText?.(typed);
    } else {
      onChoose(row);
    }
    setOpen(false);
    setActive(-1);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (rows.length === 0) return;
      setOpen(true);
      setActive((current) => (current < 0 || current >= rows.length - 1 ? 0 : current + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (rows.length === 0) return;
      setOpen(true);
      setActive((current) => (current <= 0 ? rows.length - 1 : current - 1));
    } else if (event.key === "Enter") {
      // Enter belongs to the picker: it never submits the surrounding form.
      event.preventDefault();
      if (highlighted >= 0) {
        const row = rows[highlighted];
        if (row) choose(row);
      } else if (onFreeText && typed !== "") {
        onFreeText(typed);
        setOpen(false);
        setActive(-1);
      }
    } else if (event.key === "Escape") {
      if (listed) {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        setActive(-1);
      }
    }
  }

  return (
    <div className="relative">
      <Input
        id={id}
        role="combobox"
        type="text"
        autoComplete="off"
        aria-autocomplete="list"
        aria-expanded={listed}
        aria-controls={listed ? listId : undefined}
        aria-activedescendant={highlighted >= 0 ? `${listId}-${highlighted}` : undefined}
        aria-invalid={invalid ? true : undefined}
        aria-describedby={describedBy}
        placeholder={placeholder}
        maxLength={maxLength}
        disabled={disabled}
        value={value}
        onChange={(event) => {
          onValueChange(event.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onBlur={() => {
          setOpen(false);
          setActive(-1);
        }}
        onKeyDown={onKeyDown}
      />
      {listed ? (
        <ul
          id={listId}
          role="listbox"
          aria-label={listLabel}
          className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-md border border-border bg-surface py-1 shadow-md"
        >
          {rows.map((row, index) => (
            <li
              key={row.key}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === highlighted}
              onMouseDown={(event) => {
                event.preventDefault();
                choose(row);
              }}
              onMouseEnter={() => setActive(index)}
              className={cn(
                "cursor-pointer px-3 py-2 text-sm",
                index === highlighted ? "bg-muted text-foreground" : "text-foreground",
              )}
            >
              <span className="block">{row.label}</span>
              {row.description ? (
                <span className="block text-xs text-muted-foreground">{row.description}</span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
