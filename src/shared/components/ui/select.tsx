import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";

type SelectOption = {
  value: string;
  label: string;
};

type SelectProps = {
  id?: string;
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  ariaLabel?: string;
  className?: string;
  triggerClassName?: string;
};

type MenuPosition = {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  container: Element;
};

const MENU_MAX_HEIGHT = 220;
const MENU_GAP = 6;
const VIEWPORT_PADDING = 10;

export function Select({
  id,
  value,
  options,
  onChange,
  ariaLabel,
  className,
  triggerClassName,
}: SelectProps) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<MenuPosition | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const selected = options.find((opt) => opt.value === value) ?? options[0];

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const container = trigger.closest('[role="dialog"]') ?? document.body;
    const isBody = container === document.body;
    const cRect = isBody
      ? { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight, width: window.innerWidth, height: window.innerHeight }
      : container.getBoundingClientRect();

    const spaceBelow = cRect.bottom - rect.bottom - VIEWPORT_PADDING;
    const spaceAbove = rect.top - cRect.top - VIEWPORT_PADDING;
    const openUpward =
      spaceBelow < Math.min(MENU_MAX_HEIGHT, options.length * 36 + 12) && spaceAbove > spaceBelow;
    const width = Math.max(rect.width, 150);
    const maxLeft = cRect.width - width - VIEWPORT_PADDING;
    const left = Math.min(
      Math.max(VIEWPORT_PADDING, rect.left - cRect.left),
      Math.max(VIEWPORT_PADDING, maxLeft),
    );

    if (openUpward) {
      setPosition({
        left: Math.round(left),
        width: Math.round(width),
        bottom: Math.round(cRect.bottom - rect.top + MENU_GAP),
        container,
      });
    } else {
      setPosition({
        left: Math.round(left),
        width: Math.round(width),
        top: Math.round(rect.bottom - cRect.top + MENU_GAP),
        container,
      });
    }
  }, [options.length]);

  useLayoutEffect(() => {
    if (!open) {
      setPosition(null);
      return;
    }
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;

    function handleMouseDown(event: MouseEvent) {
      const target = event.target as Node;
      if (
        rootRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
        return;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        const items = menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]');
        if (!items || items.length === 0) return;
        event.preventDefault();
        const activeIndex = Array.from(items).indexOf(
          document.activeElement as HTMLButtonElement,
        );
        const delta = event.key === "ArrowDown" ? 1 : -1;
        const nextIndex =
          activeIndex === -1
            ? event.key === "ArrowDown"
              ? 0
              : items.length - 1
            : (activeIndex + delta + items.length) % items.length;
        items[nextIndex]?.focus();
      }
    }

    function handleScrollOrResize() {
      updatePosition();
    }

    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleScrollOrResize);
    window.addEventListener("scroll", handleScrollOrResize, true);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleScrollOrResize);
      window.removeEventListener("scroll", handleScrollOrResize, true);
    };
  }, [open, updatePosition]);

  return (
    <div ref={rootRef} className={`ui-dropdown ${className ?? ""}`}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-label={ariaLabel}
        className={`ui-select-trigger ${open ? "ui-select-trigger--open" : ""} ${triggerClassName ?? ""}`}
        onClick={() => setOpen((prev) => !prev)}
      >
        <span className="ui-select-value">{selected?.label ?? ""}</span>
        <ChevronDown
          size={14}
          className={`ui-select-chevron ${open ? "ui-select-chevron--open" : ""}`}
          aria-hidden="true"
        />
      </button>

      {open &&
        position &&
        createPortal(
          <div
            ref={menuRef}
            className="ui-select-menu"
            role="listbox"
            aria-label={ariaLabel}
            style={{
              left: `${position.left}px`,
              width: `${position.width}px`,
              ...(position.top !== undefined ? { top: `${position.top}px` } : {}),
              ...(position.bottom !== undefined ? { bottom: `${position.bottom}px` } : {}),
            }}
          >
            {options.map((opt) => {
              const isSelected = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`ui-select-option ${isSelected ? "ui-select-option--selected" : ""}`}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                    triggerRef.current?.focus();
                  }}
                >
                  <span className="ui-select-option-label">{opt.label}</span>
                  {isSelected && (
                    <Check size={13} className="ui-select-check" aria-hidden="true" />
                  )}
                </button>
              );
            })}
          </div>,
          position.container,
        )}
    </div>
  );
}
