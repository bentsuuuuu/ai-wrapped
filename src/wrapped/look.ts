import { useLayoutEffect } from "react";
import { inkOn, readable } from "@shared/contrast";
import { worstPanel } from "@shared/lookColors";
import { CLASSIC, type Look } from "@shared/themes";

/** After a Theme's own font: scripts it lacks fall through to today's stack (--w-font in wrapped.css). */
const FALLBACK_FONTS = '"Archivo Wrapped", "Archivo", "Helvetica Neue", Arial, sans-serif';
const CLASSIC_GOOD = "#c6e84b";
const CLASSIC_WARN = "#ff9a85";

/** "12, 11, 16": the commas matter, see the note in wrapped.css. */
const triple = (hex: string): string => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ");

/** The variables of wrapped.css's :root for a Look. Classic is the defaults already there. */
export const lookVars = (look: Look): Record<string, string> => {
  const palette = look.palettes?.[0];
  if (!palette) return {};
  const base = triple(look.base);
  const surface = triple(look.surface);
  const raised = triple(look.raised);
  const panel = worstPanel(look);
  return {
    "--w-base": look.base,
    "--w-scene-base": look.base,
    "--w-scrim-rgb": base,
    "--w-dim-rgb": base,
    "--w-dim-2-rgb": base,
    "--w-panel-rgb": surface,
    "--w-chip-rgb": surface,
    "--w-card-from-rgb": triple(look.card.face),
    "--w-card-to-rgb": triple(look.card.face),
    "--w-raised-rgb": raised,
    "--w-dialog-rgb": raised,
    "--w-panel-solid": look.raised,
    "--w-panel-alpha": String(look.panelAlpha),
    "--w-ink-rgb": triple(look.text),
    "--w-text": look.text,
    "--w-strong": look.text,
    "--w-tint": look.text,
    "--w-text-2": look.muted,
    "--w-text-3": look.faint,
    "--w-line": look.line,
    "--w-line-strong": look.lineStrong,
    "--w-solid": look.text,
    "--w-on-solid": look.base,
    "--w-accent": palette.accent,
    "--w-soft": palette.soft,
    "--w-on-accent": inkOn(palette.accent, look),
    "--w-lilac": palette.soft,
    // Beside --w-tint in the pearl letters, so it must read like text; the surface would hide them.
    "--w-pearl": look.text,
    "--w-neutral": look.muted,
    "--w-good": readable(CLASSIC_GOOD, panel, look.text, 4.5),
    "--w-warn": readable(CLASSIC_WARN, panel, look.text, 4.5),
    "--w-font": `"${look.fontText}", ${FALLBACK_FONTS}`,
    "--w-font-display": `"${look.fontDisplay}", ${FALLBACK_FONTS}`,
    "--w-display-weight": String(look.displayWeight),
    "--w-tracking": `${look.displayTracking}em`,
    "--w-display-scale": String(look.displayScale),
    "--w-radius": `${look.radiusPanel}px`,
    "--w-radius-scale": String(look.radiusPanel / 28),
    "--w-radius-pill": `${look.radiusControl}px`,
    "--w-shadow-strength": look.variant === "light" ? "0.35" : "1",
    ...(look.textureValue ? { "--w-texture": look.textureValue } : {}),
    // Grid lines only show where the backdrop is close to the paper, never as light lines on a dark colour.
    ...(look.texture === "grid" ? { "--w-texture-blend": look.variant === "light" ? "darken" : "lighten" } : {}),
  };
};

type LookRoot = Pick<HTMLElement, "getAttribute" | "setAttribute" | "removeAttribute"> & {
  style: Pick<CSSStyleDeclaration, "getPropertyValue" | "setProperty" | "removeProperty">;
};

/** Puts a Look on the page and returns the undo: other pages in the same document stay Classic. */
export const applyLook = (look: Look, root: LookRoot, meta: { content: string } | null): (() => void) => {
  if (look === CLASSIC) return () => {};
  const undo: Array<() => void> = [];
  for (const [name, value] of Object.entries({ ...lookVars(look), "color-scheme": look.variant })) {
    const before = root.style.getPropertyValue(name);
    undo.push(() => (before ? root.style.setProperty(name, before) : root.style.removeProperty(name)));
    root.style.setProperty(name, value);
  }
  for (const [name, value] of [["data-theme", look.theme], ["data-variant", look.variant]] as const) {
    const before = root.getAttribute(name);
    undo.push(() => (before === null ? root.removeAttribute(name) : root.setAttribute(name, before)));
    root.setAttribute(name, value);
  }
  if (meta) {
    const before = meta.content;
    undo.push(() => (meta.content = before));
    meta.content = look.base;
  }
  return () => undo.forEach((run) => run());
};

export const useLook = (look: Look): void => {
  useLayoutEffect(() => applyLook(look, document.documentElement, document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')), [look]);
};
