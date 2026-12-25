// Logo and series colours on a Look. Only light looks change them: dark looks and Classic keep the exact colours.
import { BRAND_COLORS, type BrandId } from "./brands";
import { contrast, isGrey, mix, readable } from "./contrast";
import type { Look } from "./themes";

/** The panel where text is hardest to read, over any backdrop colour of the Look. */
export const worstPanel = (look: Look): string =>
  (look.palettes ?? [])
    .flatMap((palette) => palette.colors.map((color) => mix(look.surface, mix(color, look.base, look.intensity), look.panelAlpha)))
    .reduce((worst, panel) => (contrast(look.text, panel) < contrast(look.text, worst) ? panel : worst), look.surface);

/** A model's or agent's colour (`#rrggbb`), dark enough for a light panel. */
export const seriesColor = (color: string, look: Look): string => (look.variant === "light" ? readable(color, worstPanel(look), look.text) : color);

/** A logo's own colour; near-white and grey marks take the text colour on light looks. */
export const logoColor = (brand: BrandId, look: Look): string => {
  const color = BRAND_COLORS[brand];
  return look.variant === "light" && isGrey(color) && contrast(color, worstPanel(look)) < 3 ? look.text : color;
};
