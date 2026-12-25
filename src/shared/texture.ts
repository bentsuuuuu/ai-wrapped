import type { Look } from "./themes";

export interface TextureTile {
  /** One tile as an SVG data URL, for the renderers that cannot draw a CSS background. */
  href: string;
  /** Side of the square tile, px. */
  size: number;
}

/** How a texture mixes with the backdrop. Grid lines only show where the backdrop is close to the
 *  paper, never as light lines on a dark colour or dark lines on a light one. */
export const textureBlend = (look: Look): "normal" | "darken" | "lighten" =>
  look.texture !== "grid" ? "normal" : look.variant === "light" ? "darken" : "lighten";

/** The Look's CSS texture as a tile, or null when it has none. */
export const textureTile = (look: Look): TextureTile | null => {
  const value = look.textureValue;
  if (look.texture === "grain") {
    const [, href, size] = /^url\("(data:image\/svg\+xml,[^"]*? width='(\d+)'[^"]*)"\)$/.exec(value) ?? [];
    return href ? { href, size: Number(size) } : null;
  }
  if (look.texture === "grid") {
    const [, color, size] = /^linear-gradient\((#[0-9a-f]{6}) 1px, transparent 1px\) 0 0 \/ (\d+)px /.exec(value) ?? [];
    if (!color) return null;
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${size}' height='${size}'><path d='M0 0H${size}V1H1V${size}H0Z' fill='${color}'/></svg>`;
    return { href: `data:image/svg+xml,${encodeURIComponent(svg)}`, size: Number(size) };
  }
  return null;
};
