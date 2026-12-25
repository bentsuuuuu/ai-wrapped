// Fonts of the link-preview card. resvg loads no system fonts and draws an empty box, or nothing, for a
// character its font lacks, so the family is chosen per string from the characters each file has.
import { join } from "node:path";
import { CLASSIC, type Look } from "../src/shared/themes";

const FONT_DIR = join(import.meta.dir, "fonts");
export const CLASSIC_FILES = ["aw-wide-800.ttf", "aw-wide-700.ttf", "aw-wide-600.ttf", "aw-text-600.ttf", "aw-text-500.ttf"];

/** Family and weight, as cardSvg names them, to the file. How the files were made: fonts/README.md. */
export const THEME_FILES: Record<string, string> = {
  "Zen Maru Gothic 900": "ZenMaruGothic-Black.ttf",
  "Zen Maru Gothic 700": "ZenMaruGothic-Bold.ttf",
  "IBM Plex Sans 700": "IBMPlexSans-Bold.ttf",
  "IBM Plex Sans 600": "IBMPlexSans-SemiBold.ttf",
  "Fredoka 700": "Fredoka-Bold.ttf",
  "Geist 600": "Geist-SemiBold.ttf",
};

/** Printable characters every file of a family has. ogCard.test.ts checks them against the files. */
export const CHARS: Record<string, RegExp> = {
  AW: /^[ -~\u00a0-\u00ff\u0131\u0152\u0153\u02bc\u02c6\u02da\u02dc\u2013\u2014\u2018-\u201a\u201c-\u201e\u2022\u2026\u2032\u2033\u2039\u203a\u2044\u20ac\u2122\u2191\u2193\u2212\u2215]*$/,
  "Zen Maru Gothic": /^[ -~\u00a0-\u00ff\u0131\u0152\u0153\u0174-\u0178\u02c6\u02da\u02dc\u1e80-\u1e85\u1e9e\u1ef2\u1ef3\u2010\u2013\u2014\u2018-\u201a\u201c-\u201e\u2020-\u2022\u2026\u2030\u2032\u2033\u2039\u203a\u2044\u20ac\u2122\u2191\u2193\u2212\u2215]*$/,
  Fredoka: /^[ -~\u00a0-\u00ac\u00ae-\u00ff\u0131\u0141\u0142\u0152\u0153\u0160\u0161\u0178\u017d\u017e\u02c6\u02c7\u02da\u02dc\u2013\u2014\u2018-\u201a\u201c-\u201e\u2020-\u2022\u2026\u2030\u2039\u203a\u2044\u20ac\u2122\u2212]*$/,
  Geist: /^[ -~\u00a0-\u00ac\u00ae-\u0113\u0116-\u012b\u012e-\u0137\u0139-\u013e\u0141-\u0148\u014a-\u014d\u0150-\u017e\u0218-\u021b\u1e80-\u1e85\u1e9e\u1ea0-\u1ef9\u2013\u2014\u2018-\u201a\u201c-\u201e\u2020-\u2022\u2026\u2030\u2032\u2033\u2039\u203a\u2044\u20ac\u2122\u2191\u2193\u2212]*$/,
  "IBM Plex Sans": /^[ -~\u00a0-\u017f\u0218-\u021b\u02bb\u02bc\u02c6\u02c7\u02da\u02dc\u0300-\u0304\u0306-\u030c\u0384-\u038a\u038c\u038e-\u03a1\u03a3-\u03ce\u0400-\u045f\u0490-\u04c2\u04cf-\u04d9\u1e80-\u1e85\u1e9e\u1ea0-\u1ef9\u2010-\u2015\u2018-\u201a\u201c-\u201e\u2020-\u2022\u2026\u2030\u2032\u2033\u2039\u203a\u2044\u20ac\u2116\u2122\u2190-\u2193\u2212\u2215]*$/,
};

interface Face {
  family: string;
  weight: number;
  scale: number;
  tracking: number;
}

/** Has Latin Extended and Cyrillic, which AW lacks. */
const PLEX_DISPLAY: Face = { family: "IBM Plex Sans", weight: 700, scale: 1.08, tracking: -0.01 };
const PLEX_TEXT: Face = { family: "IBM Plex Sans", weight: 600, scale: 1, tracking: 0 };

/** Each Theme's text weight on the card: one, because the card's small text is all labels. */
const TEXT_WEIGHTS: Record<string, number> = { "Zen Maru Gothic": 700, "IBM Plex Sans": 600, Geist: 600 };

export type AwFace = "AW Wide 800" | "AW Wide 700" | "AW Wide 600" | "AW Text 600" | "AW Text 500";

/**
 * SVG font attributes for `text`. Classic: the AW face. A Theme: the first of its own font, AW and IBM Plex
 * Sans that has every character, and AW when none has. AW Wide 800 stands for the display font.
 */
export const fontAttrs = (look: Look, text: string, aw: AwFace, size: number | string, spacing?: number): string => {
  const attrs = (family: string, px: number | string, tracking: number | undefined, weight = "") =>
    `font-family="${family}"${weight} font-size="${px}"${tracking ? ` letter-spacing="${tracking}"` : ""}`;
  const display = aw === "AW Wide 800";
  const own: Face = display
    ? { family: look.fontDisplay, weight: look.displayWeight, scale: look.displayScale, tracking: look.displayTracking ?? 0 }
    : { family: look.fontText, weight: TEXT_WEIGHTS[look.fontText] ?? 600, scale: 1, tracking: 0 };
  const has = (family: string) => CHARS[family]?.test(text) ?? false;
  const plex = display ? PLEX_DISPLAY : PLEX_TEXT;
  const face = look === CLASSIC ? null : has(own.family) ? own : has("AW") ? null : has(plex.family) ? plex : null;
  if (!face) return attrs(aw, size, spacing);
  const px = +(Number(size) * face.scale).toFixed(2);
  return attrs(face.family, px, spacing ?? +(px * face.tracking).toFixed(2), ` font-weight="${face.weight}"`);
};

const loaded = new Map<string, Promise<Uint8Array>>();
const load = (file: string): Promise<Uint8Array> => {
  let bytes = loaded.get(file);
  if (!bytes) loaded.set(file, (bytes = Bun.file(join(FONT_DIR, file)).bytes()));
  return bytes;
};

/** The font files an SVG from cardSvg needs. Attribute quotes in user text are escaped, so it cannot name one. */
export const fontsFor = (svg: string): Promise<Uint8Array[]> => {
  const named = new Set([...svg.matchAll(/ font-family="([^"]+)" font-weight="(\d+)"/g)].map(([, family, weight]) => THEME_FILES[`${family} ${weight}`]));
  return Promise.all([...CLASSIC_FILES, ...[...named].filter((file) => file !== undefined)].map(load));
};
