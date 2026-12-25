// Derives the themed looks (Theme x Variant) from the token snapshots.
import { contrast } from "../../src/shared/contrast";
import type { Hex4, Look, LookPalette, ThemeId, Variant } from "../../src/shared/themes";
import { parseCss, resolve, scopeOf, toHex } from "./tokens";

type PerVariant = Record<Variant, number>;

interface Source {
  theme: ThemeId;
  name: string;
  /** Selectors that hold the dark values. */
  dark: string[];
  hues: [string, string, string];
  fontDisplay: string;
  fontText: string;
  displayWeight: number;
  displayScale: number;
  /** em. -0.01 is the approved artboards' value; Fredoka's round digits touch each other without extra room. */
  displayTracking: number;
  texture: Look["texture"];
  /** Approved values: the strongest backdrop and most see-through panel that pass the contrast gate. */
  intensity: PerVariant;
  panelAlpha: PerVariant;
  /** Accents the Design System does not define, by variant and hue. */
  extras?: Partial<Record<Variant, Record<string, string>>>;
}

const SOURCES: Source[] = [
  {
    theme: "bensiriz",
    name: "BenSiriZ",
    dark: [":root", '[data-theme="dark"]'],
    hues: ["primary", "secondary", "accent"],
    fontDisplay: "Zen Maru Gothic",
    fontText: "Zen Maru Gothic",
    displayWeight: 900,
    displayScale: 1.04,
    displayTracking: -0.01,
    texture: "grain",
    intensity: { light: 0.55, dark: 0.45 },
    panelAlpha: { light: 0.65, dark: 0.7 },
  },
  {
    theme: "bentsu",
    name: "Bentsu",
    dark: [":root"],
    hues: ["sky", "pink", "cyan"],
    fontDisplay: "IBM Plex Sans",
    fontText: "IBM Plex Sans",
    displayWeight: 700,
    displayScale: 1.08,
    displayTracking: -0.01,
    texture: "grid",
    intensity: { light: 0.7, dark: 0.45 },
    panelAlpha: { light: 0.5, dark: 0.75 },
  },
  {
    theme: "pigrabb",
    name: "PigRabb",
    dark: [":root", '[data-theme="dark"]'],
    hues: ["pink", "rose", "violet"],
    fontDisplay: "Fredoka",
    fontText: "Geist",
    displayWeight: 700,
    displayScale: 1.08,
    displayTracking: 0.03,
    texture: "none",
    intensity: { light: 0.3, dark: 0.45 },
    panelAlpha: { light: 0.5, dark: 0.95 },
    // pink-700 (#c1558a) is below 3:1 on its backdrop.
    extras: { light: { pink: "#b3487e" } },
  },
];

const fromSource = (src: Source, variant: Variant): Look => {
  const blocks = parseCss(`${import.meta.dir}/../../design-tokens/${src.theme}.css`);
  const scope = scopeOf(blocks, variant === "dark" ? src.dark : [":root"]);
  const raw = (name: string) => resolve(`--${name}`, scope, variant);
  const hex = (name: string) => toHex(raw(name));

  const base = hex("bg-page");
  const surface = hex("bg-surface");
  const raised = hex("bg-elevated");
  const line = hex("border-subtle");
  const text = hex("text-primary");
  const muted = hex("text-secondary");

  /** One step of a hue, or undefined where the Design System has none. */
  const step = (hue: string, n: 300 | 500 | 700) => (scope.has(`--color-${hue}-${n}`) ? hex(`color-${hue}-${n}`) : undefined);
  const h500 = (hue: string) => hex(`color-${hue}-500`);
  const h300 = (hue: string) => step(hue, 300) ?? h500(hue);
  /** The step that reads best on the base. */
  const accentOf = (hue: string) =>
    src.extras?.[variant]?.[hue] ??
    ([step(hue, 300), step(hue, 500), step(hue, 700)]
      .filter((c) => c !== undefined)
      .sort((a, b) => contrast(b, base) - contrast(a, base))[0] as string);
  /** The 300 or 700 step, whichever reads better on the base; else the accent, else muted text. */
  const softOf = (hue: string, accent: string) => {
    const [best] = [step(hue, 300), step(hue, 700)].filter((c) => c !== undefined).sort((a, b) => contrast(b, base) - contrast(a, base));
    return [best, accent].find((c) => c !== undefined && contrast(c, base) >= 4.5) ?? muted;
  };

  const palettes = src.hues.map((hue, i): LookPalette => {
    const second = src.hues[(i + 1) % 3] as string;
    const third = src.hues[(i + 2) % 3] as string;
    const colors: Hex4 = [h500(hue), h300(second), h300(third), h300(hue)];
    const accent = accentOf(hue);
    return { id: hue, accent, soft: softOf(hue, accent), colors };
  }) as [LookPalette, LookPalette, LookPalette];

  const gridLine = (angle: string) => `linear-gradient(${angle}${hex("grid-line")} 1px, transparent 1px) 0 0 / ${raw("grid-size")} ${raw("grid-size")}`;
  const texture = { none: () => "", grain: () => raw("paper-grain"), grid: () => `${gridLine("")}, ${gridLine("90deg, ")}` };

  return {
    theme: src.theme,
    name: src.name,
    variant,
    base,
    surface,
    raised,
    line,
    lineStrong: hex("border-strong"),
    text,
    muted,
    faint: hex("text-tertiary"),
    intensity: src.intensity[variant],
    panelAlpha: src.panelAlpha[variant],
    fontDisplay: src.fontDisplay,
    fontText: src.fontText,
    displayWeight: src.displayWeight,
    displayScale: src.displayScale,
    displayTracking: src.displayTracking,
    radiusPanel: parseFloat(raw("radius-lg")),
    radiusControl: parseFloat(raw("radius-md")),
    texture: src.texture,
    textureValue: texture[src.texture](),
    palettes,
    frame: [h500(src.hues[0]), h500(src.hues[1]), h500(src.hues[2])],
    titleGradient: [palettes[0].accent, palettes[1].accent],
    // The approved card is opaque: raised face, subtle line.
    card: { base, face: raised, faceAlpha: 1, strong: text, text, line, lineAlpha: 1, accent: palettes[0].accent },
  };
};

export const buildLooks = (): Look[] => SOURCES.flatMap((src) => [fromSource(src, "light"), fromSource(src, "dark")]);
