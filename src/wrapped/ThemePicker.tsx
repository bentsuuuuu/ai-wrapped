import { useEffect, useRef, type KeyboardEvent } from "react";
import { CLASSIC, type Look } from "@shared/themes";
import { LOOKS } from "@shared/themes.generated";
import { t } from "./i18n";
import { STORY_PALETTES } from "./palettes";

const OPTIONS: readonly Look[] = [CLASSIC, ...LOOKS];

/** Base, text and three palette colours: the first of each Story Palette, or Classic's own first palette. */
const swatch = (look: Look): string[] => [
  look.base,
  look.text,
  ...(look.palettes ? look.palettes.map((palette) => palette.colors[0]) : STORY_PALETTES.prism.hex).slice(0, 3),
];

interface ThemePickerProps {
  look: Look;
  onLook: (look: Look) => void;
  open: boolean;
  onOpen: (open: boolean) => void;
}

/** Top bar button with the list of looks. It stays open after a choice, so looks can be compared. */
export const ThemePicker = ({ look, onLook, open, onOpen }: ThemePickerProps) => {
  const button = useRef<HTMLButtonElement | null>(null);
  const group = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    group.current?.querySelector<HTMLElement>("[aria-checked='true']")?.focus();
    // On the window: Safari does not focus a button that is clicked, so the key can come from anywhere.
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      onOpen(false);
      button.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onOpen]);

  const onArrow = (event: KeyboardEvent) => {
    const options = [...(group.current?.querySelectorAll<HTMLElement>("[role='radio']") ?? [])];
    const at = options.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: at + 1, ArrowRight: at + 1, ArrowUp: at - 1, ArrowLeft: at - 1, Home: 0, End: options.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    options.at(to % options.length)?.focus();
  };

  return (
    <div
      className="w-theme-picker"
      onBlur={(event) => {
        // Tabbing out closes it. Nothing new has the focus when the window loses it.
        if (open && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) onOpen(false);
      }}
    >
      <button
        ref={button}
        type="button"
        className="w-pill w-theme-button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t("theme.open")}
        title={t("theme.open")}
        onClick={() => onOpen(!open)}
        // The deck takes Space for the next story, which would cancel the press.
        onKeyDown={(event) => event.key === " " && event.stopPropagation()}
      >
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path
            d="M8 1.75a6.25 6.25 0 1 0 0 12.5c.85 0 1.3-.55 1.3-1.2 0-.85-.7-1-.7-1.75 0-.65.5-1.1 1.2-1.1h1.55a2.9 2.9 0 0 0 2.9-2.9C14.25 4.1 11.4 1.75 8 1.75Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <circle cx="5" cy="8" r="1" fill="currentColor" />
          <circle cx="6.8" cy="5" r="1" fill="currentColor" />
          <circle cx="10.2" cy="5.2" r="1" fill="currentColor" />
        </svg>
      </button>
      {open ? (
        <div className="w-menu" role="dialog" aria-labelledby="aiw-theme-title">
          <p id="aiw-theme-title" className="w-label w-theme-title">
            {t("theme.title")}
          </p>
          <div ref={group} role="radiogroup" aria-labelledby="aiw-theme-title" onKeyDown={onArrow}>
            {OPTIONS.map((option) => (
              <button
                key={`${option.theme}-${option.variant}`}
                type="button"
                role="radio"
                className="w-theme-option"
                aria-checked={option === look}
                tabIndex={option === look ? 0 : -1}
                onClick={() => option !== look && onLook(option)}
              >
                <span className="w-theme-swatch" aria-hidden="true">
                  {swatch(option).map((color, i) => (
                    <i key={i} style={{ background: color }} />
                  ))}
                </span>
                <span className="w-menu-title">{option.name}</span>
                <span className="w-theme-variant">{t(option.variant === "light" ? "theme.light" : "theme.dark")}</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
};
