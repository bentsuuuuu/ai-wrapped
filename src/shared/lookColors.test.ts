import { expect, test } from "bun:test";
import { MODEL_COLORS, SOURCE_COLORS } from "../wrapped/lib/constants";
import { BRAND_COLORS, type BrandId } from "./brands";
import { contrast } from "./contrast";
import { logoColor, seriesColor, worstPanel } from "./lookColors";
import { CLASSIC } from "./themes";
import { LOOKS } from "./themes.generated";

const SERIES = [...Object.values(SOURCE_COLORS), ...MODEL_COLORS];
const BRANDS = Object.keys(BRAND_COLORS) as BrandId[];
const LIGHT = LOOKS.filter((look) => look.variant === "light");

const hue = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
  return (Math.atan2(Math.sqrt(3) * (g - b), 2 * r - g - b) * 180) / Math.PI;
};

test("series colours reach 3:1 on the panels of every light look", () => {
  expect(LIGHT).toHaveLength(3);
  for (const look of LIGHT) for (const color of SERIES) expect(contrast(seriesColor(color, look), worstPanel(look))).toBeGreaterThanOrEqual(3);
});

// The podium draws logos on --w-panel-rgb because the backdrop itself can be under 3:1.
test("agent logos reach 3:1 on the podium's tile in every look", () => {
  for (const look of LOOKS) for (const color of Object.values(SOURCE_COLORS)) expect(contrast(seriesColor(color, look), look.surface)).toBeGreaterThanOrEqual(3);
});

test("a darkened colour keeps its hue", () => {
  for (const look of LIGHT) {
    const turn = Math.abs(hue(seriesColor("#f97316", look)) - hue("#f97316"));
    expect(Math.min(turn, 360 - turn)).toBeLessThan(6);
  }
});

test("only grey logos change, to the text colour, and only on light looks", () => {
  const grey: BrandId[] = ["openai", "copilot", "cursor", "kimi", "moonshot", "x", "opencode", "ollama", "cline"];
  for (const look of LIGHT) expect(BRANDS.filter((brand) => logoColor(brand, look) !== BRAND_COLORS[brand])).toEqual(grey);
  for (const look of LIGHT) for (const brand of grey) expect(logoColor(brand, look)).toBe(look.text);
});

test("Classic and the dark looks keep every colour", () => {
  for (const look of [CLASSIC, ...LOOKS.filter((l) => l.variant === "dark")]) {
    expect(SERIES.map((color) => seriesColor(color, look))).toEqual(SERIES);
    expect(BRANDS.map((brand) => logoColor(brand, look))).toEqual(BRANDS.map((brand) => BRAND_COLORS[brand]));
  }
});
