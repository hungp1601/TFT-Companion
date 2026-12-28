import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { IconCheck, IconChevronDown } from "./icons";

export interface IconSelectOption<T extends string | number> {
  value: T;
  label: string;
  /** Shown instead of the label while the list is closed, where room is tight. */
  shortLabel?: string;
  icon?: ReactNode;
}

/**
 * A `hex-filter-select` lookalike whose options carry icons (native <select> cannot show
 * them). Listbox pattern: arrows / Home / End move, Enter or Space picks, Escape closes.
 */
export function IconSelect<T extends string | number>({
  value,
  options,
  onChange,
  ariaLabel,
  title,
  busy = false,
}: {
  value: T;
  options: IconSelectOption<T>[];
  onChange: (value: T) => void;
  ariaLabel: string;
  title?: string;
  busy?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const id = useId();
  const selectedIdx = Math.max(0, options.findIndex((o) => o.value === value));
  const selected = options[selectedIdx];

  useEffect(() => {
    if (!open) return;
    listRef.current?.focus();
    const close = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  useEffect(() => {
    if (open) listRef.current?.querySelector(`[data-idx="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  const show = () => {
    setActive(selectedIdx);
    setOpen(true);
  };
  const pick = (idx: number) => {
    const opt = options[idx];
    setOpen(false);
    buttonRef.current?.focus();
    if (opt && opt.value !== value) onChange(opt.value);
  };

  const onButtonKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      show();
    }
  };
  const onListKey = (e: KeyboardEvent) => {
    const last = options.length - 1;
    const moves: Record<string, () => number> = {
      ArrowDown: () => Math.min(last, active + 1),
      ArrowUp: () => Math.max(0, active - 1),
      Home: () => 0,
      End: () => last,
    };
    if (moves[e.key]) {
      e.preventDefault();
      setActive(moves[e.key]());
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      pick(active);
    } else if (e.key === "Escape" || e.key === "Tab") {
      if (e.key === "Escape") e.preventDefault();
      setOpen(false);
      buttonRef.current?.focus();
    }
  };

  return (
    <div className="hex-icon-select" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className="hex-filter-select hex-icon-select-btn"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${ariaLabel}: ${selected?.label ?? ""}`}
        aria-busy={busy}
        title={title ?? ariaLabel}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onButtonKey}
      >
        {selected?.icon && <span className="hex-icon-select-icon">{selected.icon}</span>}
        <span className="hex-icon-select-label">{selected?.shortLabel ?? selected?.label}</span>
        <IconChevronDown size={13} className="hex-icon-select-chevron" />
      </button>
      {open && (
        <ul
          ref={listRef}
          className="hex-icon-select-list"
          role="listbox"
          tabIndex={-1}
          aria-label={ariaLabel}
          aria-activedescendant={`${id}-${active}`}
          onKeyDown={onListKey}
        >
          {options.map((o, i) => (
            <li
              key={String(o.value)}
              id={`${id}-${i}`}
              data-idx={i}
              role="option"
              aria-selected={i === selectedIdx}
              className={`hex-icon-select-option ${i === active ? "active" : ""}`}
              onPointerEnter={() => setActive(i)}
              onClick={() => pick(i)}
            >
              <span className="hex-icon-select-icon">{o.icon}</span>
              <span className="hex-icon-select-label">{o.label}</span>
              {i === selectedIdx && <IconCheck size={13} className="hex-icon-select-check" />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
