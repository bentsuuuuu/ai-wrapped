// Theme x Variant as plain sRGB data. Shaders, canvas and the server's SVG
// card can't read CSS variables, so this module is the source for all of them.
import type { SceneBackground } from "./shareData";
import { LOOKS } from "./themes.generated";

export const THEME_IDS = ["classic", "bensiriz", "bentsu", "pigrabb"] as const;
export type ThemeId = (typeof THEME_IDS)[number];
export type Variant = "light" | "dark";
export type Hex4 = readonly [string, string, string, string];

export interface LookPalette {
  id: string;
  accent: string;
  soft: string;
  colors: Hex4;
}

export interface CardInk {
  /** Page behind the card. */
  base: string;
  /** Card face and its opacity over the glow. */
  face: string;
  faceAlpha: number;
  strong: string;
  text: string;
  line: string;
  lineAlpha: number;
  accent: string;
}

export interface Look {
  theme: ThemeId;
  name: string;
  variant: Variant;
  /** Colour under every backdrop. */
  base: string;
  surface: string;
  raised: string;
  line: string;
  lineStrong: string;
  text: string;
  muted: string;
  faint: string;
  /** How strongly backdrops show over the base, 0 to 1. */
  intensity: number;
  panelAlpha: number;
  /** Family names only, no fallback list. */
  fontDisplay: string;
  fontText: string;
  displayWeight: number;
  displayScale: number;
  /** em; null: each renderer keeps the tracking it has today (Classic). */
  displayTracking: number | null;
  /** px */
  radiusPanel: number;
  radiusControl: number;
  texture: "none" | "grain" | "grid";
  /** CSS background for the texture; empty for "none". */
  textureValue: string;
  /** null: each story keeps its own named Story Palette (Classic). */
  palettes: readonly LookPalette[] | null;
  /** Card frame colours; null: from the card type (Classic). */
  frame: readonly [string, string, string] | null;
  /** null: the renderers keep the three-stop gradients they have today (Classic). */
  titleGradient: readonly [string, string] | null;
  card: CardInk;
}

/** The page takes Classic's text, font and radius values from wrapped.css; the
 *  copies here serve the canvas and the server card. */
export const CLASSIC: Look = {
  theme: "classic", name: "Classic", variant: "dark",
  base: "#0d0b10", surface: "#0e0d13", raised: "#141219",
  line: "#ffffff1a", lineStrong: "#ffffff38",
  text: "#f6f4fb", muted: "#f6f4fbb8", faint: "#f6f4fb80",
  intensity: 1, panelAlpha: 0.52,
  fontDisplay: "Archivo Wrapped", fontText: "Archivo Wrapped", displayWeight: 800, displayScale: 1, displayTracking: null,
  radiusPanel: 28, radiusControl: 999,
  texture: "none", textureValue: "",
  palettes: null, frame: null, titleGradient: null,
  card: {
    base: "#0d0b10", face: "#0c0b10", faceAlpha: 0.88, strong: "#ffffff",
    text: "#f6f4fb", line: "#ffffff", lineAlpha: 0.14, accent: "#b6a8ff",
  },
};

/** The share of its intensity a backdrop keeps on a Look, for the pairs that fail scripts/contrast-shots.ts at full
 *  intensity: the highest step of 0.05 that passes with 0.05 to spare. */
const BACKDROP_DIM: Partial<Record<`${ThemeId}-${Variant}`, Partial<Record<SceneBackground, number>>>> = {
  "bensiriz-light": { heatwave: 0.65, "light-tunnel": 0.9, prism: 0.55 },
  "bensiriz-dark": { strands: 0.95, heatwave: 0.85, "sliced-waves": 0.75, plasma: 0.85, prism: 0.6 },
  "bentsu-light": { heatwave: 0.5, "light-tunnel": 0.8, "line-spiral": 0.65, plasma: 0.85, prism: 0.45, "dark-veil": 0.85 },
  "bentsu-dark": { "sliced-waves": 0.95, prism: 0.75 },
  "pigrabb-light": { "light-tunnel": 0.85, prism: 0.9 },
  "pigrabb-dark": { "sliced-waves": 0.95, prism: 0.8 },
};

/** Backdrops of thin lines or small dots, which almost vanish at a Look's own intensity. */
const BACKDROP_MIN: Partial<Record<SceneBackground, number>> = { galaxy: 1, "letter-glitch": 1, "light-tunnel": 0.7 };

/** How strongly a backdrop shows over the base. */
export const backdropIntensity = (look: Look, background: SceneBackground): number =>
  Math.max(look.intensity, BACKDROP_MIN[background] ?? 0) * (BACKDROP_DIM[`${look.theme}-${look.variant}`]?.[background] ?? 1);

/** The look for a theme and variant from any source; anything unknown is Classic. */
export const lookOf = (theme: unknown, variant: unknown): Look =>
  LOOKS.find((look) => look.theme === theme && look.variant === (variant ?? "light")) ?? CLASSIC;

/** What goes into a payload: nothing for Classic, so old and new payloads match. */
export const lookFields = (look: Look): { theme?: ThemeId; variant?: Variant } =>
  look === CLASSIC ? {} : { theme: look.theme, variant: look.variant };

/** `value` with the look's fields set, and none left over for Classic. */
export const withLook = <T extends object>(value: T, look: Look): T => {
  const { theme: _theme, variant: _variant, ...rest } = value as T & { theme?: unknown; variant?: unknown };
  return { ...rest, ...lookFields(look) } as T;
};
