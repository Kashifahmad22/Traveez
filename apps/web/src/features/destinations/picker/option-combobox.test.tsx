import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { OptionCombobox, type ComboboxItem } from "./option-combobox";

const ITEMS: ComboboxItem[] = [
  { key: "goa", label: "Goa", description: "Goa, India" },
  { key: "calangute", label: "Calangute", description: "Calangute, Goa, India" },
];

function Harness({
  items = ITEMS,
  onChoose = () => undefined,
  onFreeText,
}: {
  items?: ComboboxItem[];
  onChoose?: (item: ComboboxItem) => void;
  onFreeText?: (text: string) => void;
}) {
  const [value, setValue] = useState("");
  return (
    <OptionCombobox
      id="picker"
      listLabel="Suggestions"
      value={value}
      onValueChange={setValue}
      items={value.trim() === "" ? [] : items}
      onChoose={onChoose}
      {...(onFreeText ? { onFreeText } : {})}
    />
  );
}

describe("OptionCombobox", () => {
  it("shows each option with its secondary text, and marks the combobox expanded", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = screen.getByRole("combobox");
    expect(input).toHaveAttribute("aria-expanded", "false");
    await user.type(input, "g");
    const list = screen.getByRole("listbox", { name: "Suggestions" });
    expect(input).toHaveAttribute("aria-expanded", "true");
    expect(input).toHaveAttribute("aria-controls", list.id);
    const options = screen.getAllByRole("option");
    expect(options[0]).toHaveTextContent("Goa");
    expect(options[0]).toHaveTextContent("Goa, India");
    expect(options[1]).toHaveTextContent("Calangute, Goa, India");
  });

  it("moves the highlight with the arrow keys and chooses it with Enter", async () => {
    const user = userEvent.setup();
    const onChoose = vi.fn();
    render(<Harness onChoose={onChoose} />);
    const input = screen.getByRole("combobox");
    await user.type(input, "go");
    await user.keyboard("{ArrowDown}");
    expect(input).toHaveAttribute("aria-activedescendant", screen.getAllByRole("option")[0]?.id);
    expect(screen.getAllByRole("option")[0]).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{ArrowDown}");
    expect(screen.getAllByRole("option")[1]).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{ArrowUp}");
    await user.keyboard("{Enter}");
    expect(onChoose).toHaveBeenCalledWith(expect.objectContaining({ key: "goa", label: "Goa" }));
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(input).toHaveAttribute("aria-expanded", "false");
  });

  it("uses typed text on Enter when no option is highlighted", async () => {
    const user = userEvent.setup();
    const onChoose = vi.fn();
    const onFreeText = vi.fn();
    render(<Harness onChoose={onChoose} onFreeText={onFreeText} />);
    await user.type(screen.getByRole("combobox"), "  Kashmir  {Enter}");
    expect(onFreeText).toHaveBeenCalledWith("Kashmir");
    expect(onChoose).not.toHaveBeenCalled();
  });

  it("offers the typed text as a visible Add option, which a click chooses", async () => {
    const user = userEvent.setup();
    const onFreeText = vi.fn();
    render(<Harness onFreeText={onFreeText} />);
    await user.type(screen.getByRole("combobox"), "Kashmir");
    const add = screen.getByRole("option", { name: "Add “Kashmir”" });
    await user.click(add);
    expect(onFreeText).toHaveBeenCalledWith("Kashmir");
  });

  it("offers no Add option when there is no free-text handler", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(screen.getByRole("combobox"), "Kashmir");
    expect(screen.queryByRole("option", { name: /Add/ })).toBeNull();
  });

  it("closes on Escape without letting the key reach the page (so a dialog stays open)", async () => {
    const user = userEvent.setup();
    const pageListener = vi.fn();
    document.addEventListener("keydown", pageListener);
    try {
      render(<Harness />);
      const input = screen.getByRole("combobox");
      await user.type(input, "g");
      expect(screen.getByRole("listbox")).toBeInTheDocument();
      pageListener.mockClear();
      fireEvent.keyDown(input, { key: "Escape" });
      expect(screen.queryByRole("listbox")).toBeNull();
      expect(pageListener).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener("keydown", pageListener);
    }
  });

  it("lets Escape reach the page when the list is already closed", async () => {
    const user = userEvent.setup();
    const pageListener = vi.fn();
    document.addEventListener("keydown", pageListener);
    try {
      render(<Harness />);
      await user.click(screen.getByRole("combobox"));
      await user.keyboard("{Escape}");
      expect(pageListener).toHaveBeenCalled();
    } finally {
      document.removeEventListener("keydown", pageListener);
    }
  });

  it("never submits the surrounding form on Enter", () => {
    const onSubmit = vi.fn();
    render(
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <Harness onFreeText={() => undefined} />
      </form>,
    );
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "Goa" } });
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("is disabled as a whole when the caller says so", () => {
    render(
      <OptionCombobox
        id="picker"
        listLabel="Suggestions"
        value="Goa"
        onValueChange={() => undefined}
        items={ITEMS}
        onChoose={() => undefined}
        disabled
      />,
    );
    expect(screen.getByRole("combobox")).toBeDisabled();
    expect(screen.queryByRole("listbox")).toBeNull();
  });
});
