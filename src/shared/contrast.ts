// WCAG contrast and flat mixing on #rrggbb colours.
type Rgb = [number, number, number];

const hexToRgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;

const lum = (hex: string) => {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export const contrast = (a: string, b: string): number => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

/** `fg` at `alpha` over `bg`, as an opaque hex. */
export const mix = (fg: string, bg: string, alpha: number): string => {
  const f = hexToRgb(fg);
  const b = hexToRgb(bg);
  return `#${f.map((v, i) => Math.round(v * alpha + (b[i] as number) * (1 - alpha)).toString(16).padStart(2, "0")).join("")}`;
};

/** The label colour on a fill: whichever of the two reads better. */
export const inkOn = (fill: string, { text, base }: { text: string; base: string }): string => (contrast(text, fill) > contrast(base, fill) ? text : base);

/** Near-white, grey or black: HSV saturation under 0.12. */
export const isGrey = (hex: string): boolean => {
  const rgb = hexToRgb(hex);
  const max = Math.max(...rgb);
  return max === 0 || (max - Math.min(...rgb)) / max < 0.12;
};

/** `#rrggbb` at an opacity, for canvas and SVG. */
export const alpha = (hex: string, a: number): string => `rgba(${hexToRgb(hex).join(",")},${a})`;

/** A data colour that reads on `base`: unchanged when it already does. */
export const readable = (color: string, base: string, ink: string, min = 3): string => {
  if (contrast(color, base) >= min) return color;
  if (isGrey(color)) return ink;
  for (let s = 0.1; s < 1; s += 0.1) {
    const next = mix(ink, color, s);
    if (contrast(next, base) >= min) return next;
  }
  return ink;
};
