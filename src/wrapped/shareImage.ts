// Renders the shareable summary image (1200x630, also used as the link preview).
// Shader still in the background, wide display type on a dark card.

import type { SharePayload } from "@shared/shareData";
import { CARD_FIELDS, cardColors, cardInk } from "@shared/cardStyle";
import { alpha } from "@shared/contrast";
import { textureBlend, textureTile } from "@shared/texture";
import { CLASSIC, lookOf, type Look } from "@shared/themes";
import { STORY_PALETTES, storyPaletteOf } from "./palettes";
import { renderShaderStill, seedFromString } from "./shader";
import { SOURCE_LABELS } from "./lib/constants";
import { formatNumber, formatTokens } from "./lib/formatters";

export const IMAGE_WIDTH = 1200;
export const IMAGE_HEIGHT = 630;
const FAMILY = '"Archivo Wrapped", "Helvetica Neue", Arial, sans-serif';

type Ctx = CanvasRenderingContext2D & { fontStretch?: string; letterSpacing?: string };

const usd = (value: number): string =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    notation: value >= 10_000 ? "compact" : "standard",
    maximumFractionDigits: value >= 100 ? 0 : 2,
  }).format(Math.max(0, value));

const rangeTitle = (range: string): [string, string] => {
  if (range.startsWith("year:")) return [range.slice(5), "Wrapped"];
  const map: Record<string, [string, string]> = {
    last7: ["My week", "in AI"],
    last30: ["My month", "in AI"],
    last90: ["My quarter", "in AI"],
    last365: ["My year", "in AI"],
  };
  return map[range] ?? ["My AI", "Wrapped"];
};

/** Weight of a Theme's text font: the labels are small, and every Theme has a face near it. */
const THEMED_TEXT = 600;

/** Classic's face as given; a Theme's display font for the 800 weight, its text font for the rest. */
const setFont = (ctx: Ctx, look: Look, weight: number, size: number, stretch: "normal" | "expanded" | "ultra-expanded", italic = false) => {
  if (look !== CLASSIC) {
    const display = weight === 800;
    const px = display ? size * look.displayScale : size;
    ctx.font = `${display ? look.displayWeight : THEMED_TEXT} ${px}px "${display ? look.fontDisplay : look.fontText}", ${FAMILY}`;
    if ("letterSpacing" in ctx) ctx.letterSpacing = display ? `${(look.displayTracking ?? 0) * px}px` : "0px";
    return;
  }
  ctx.font = `${italic ? "italic " : ""}${weight} ${size}px ${FAMILY}`;
  if ("fontStretch" in ctx) ctx.fontStretch = stretch;
};

const roundRect = (ctx: Ctx, x: number, y: number, w: number, h: number, r: number) => {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
};

const fitText = (ctx: Ctx, text: string, maxWidth: number): string => {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let out = text;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) out = out.slice(0, -1);
  return `${out}…`;
};

/** The Look's texture over what is drawn so far. */
const drawTexture = async (ctx: Ctx, look: Look, scale: number) => {
  const texture = textureTile(look);
  if (!texture) return;
  try {
    const image = new Image();
    image.src = texture.href;
    await image.decode();
    // Drawn at the canvas's own resolution: a pattern would enlarge the image's pixels.
    const tile = document.createElement("canvas");
    tile.width = tile.height = texture.size * scale;
    const tileCtx = tile.getContext("2d");
    tileCtx?.drawImage(image, 0, 0, tile.width, tile.height);
    // Throws in a browser that would then refuse to save the picture.
    tileCtx?.getImageData(0, 0, 1, 1);
    const pattern = ctx.createPattern(tile, "repeat");
    if (!pattern) return;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const blend = textureBlend(look);
    ctx.globalCompositeOperation = blend === "normal" ? "source-over" : blend;
    ctx.fillStyle = pattern;
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.restore();
  } catch {
    // The picture is fine without it.
  }
};

const shortDate = (value: string): string => {
  const parsed = Date.parse(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed)) return value;
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(parsed);
};

export const renderSummaryCanvas = async (data: SharePayload): Promise<HTMLCanvasElement> => {
  const look = lookOf(data.theme, data.variant);
  const classic = look === CLASSIC;
  // Without the text only the Latin file loads, not Latin Extended.
  const names = `A${[...data.agentBreakdown, ...data.modelBreakdown].map((row) => ("model" in row ? row.model : row.label)).join("")}`;
  try {
    await Promise.all([
      document.fonts.load(`800 64px "Archivo Wrapped"`),
      document.fonts.load(`600 20px "Archivo Wrapped"`),
      ...(classic
        ? []
        : [
            document.fonts.load(`${look.displayWeight} 64px "${look.fontDisplay}"`, names),
            document.fonts.load(`${THEMED_TEXT} 20px "${look.fontText}"`),
          ]),
    ]);
  } catch {
    // Fallback fonts are fine.
  }

  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = IMAGE_WIDTH * scale;
  canvas.height = IMAGE_HEIGHT * scale;
  const ctx = canvas.getContext("2d") as Ctx | null;
  if (!ctx) throw new Error("Canvas is not available");
  ctx.scale(scale, scale);

  const { card } = look;
  const { frame, title } = cardColors(data, look);
  const dim = (opacity: number) => cardInk(look, opacity);
  const linear = (x0: number, y0: number, x1: number, y1: number, colors: readonly string[]) => {
    const gradient = ctx.createLinearGradient(x0, y0, x1, y1);
    colors.forEach((color, i) => gradient.addColorStop(i / (colors.length - 1), color));
    return gradient;
  };

  const storyPalette = look.palettes?.[0] ? storyPaletteOf(look.palettes[0], look) : STORY_PALETTES.prism;
  const seed = seedFromString(`${data.dateFrom}:${data.dateTo}:${Math.round(data.totalTokens)}`);
  // The shader shades towards black, which turns light paper a murky grey: light looks get the preview card's fields.
  const light = look.variant === "light";
  const field = light ? null : renderShaderStill(IMAGE_WIDTH, IMAGE_HEIGHT, storyPalette.palette, seed, 18);
  if (!classic) {
    ctx.fillStyle = look.base;
    ctx.fillRect(0, 0, IMAGE_WIDTH, IMAGE_HEIGHT);
    ctx.globalAlpha = look.intensity;
  }
  if (light) {
    CARD_FIELDS.forEach(([x, y, r], i) => {
      ctx.save();
      ctx.scale(IMAGE_WIDTH / 100, IMAGE_HEIGHT / 100);
      const gradient = ctx.createRadialGradient(x, y, 0, x, y, r);
      gradient.addColorStop(0, storyPalette.hex[i]);
      gradient.addColorStop(1, `${storyPalette.hex[i]}00`);
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, 100, 100);
      ctx.restore();
    });
  } else if (field) {
    ctx.drawImage(field, 0, 0, IMAGE_WIDTH, IMAGE_HEIGHT);
  } else if (!classic) {
    ctx.fillStyle = linear(0, 0, IMAGE_WIDTH, IMAGE_HEIGHT, storyPalette.hex);
    ctx.fillRect(0, 0, IMAGE_WIDTH, IMAGE_HEIGHT);
  } else {
    const g = ctx.createLinearGradient(0, 0, IMAGE_WIDTH, IMAGE_HEIGHT);
    g.addColorStop(0, "#ff6b5e");
    g.addColorStop(0.45, "#9d8bff");
    g.addColorStop(1, "#39c6c9");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, IMAGE_WIDTH, IMAGE_HEIGHT);
  }

  ctx.globalAlpha = 1;
  await drawTexture(ctx, look, scale);

  // Card
  const pad = 40;
  const cardX = pad;
  const cardY = pad;
  const cardW = IMAGE_WIDTH - pad * 2;
  const cardH = IMAGE_HEIGHT - pad * 2;
  roundRect(ctx, cardX, cardY, cardW, cardH, classic ? 32 : look.radiusPanel);
  ctx.fillStyle = classic ? "rgba(12, 11, 16, 0.86)" : alpha(card.face, card.faceAlpha);
  ctx.fill();
  ctx.strokeStyle = classic ? "rgba(255,255,255,0.12)" : linear(cardX, cardY, cardX + cardW, cardY + cardH, frame);
  ctx.lineWidth = classic ? 1 : 3;
  ctx.stroke();

  const inner = cardX + 48;
  const right = cardX + cardW - 48;

  // Title
  const [line1, line2] = rangeTitle(data.range);
  ctx.fillStyle = card.strong;
  ctx.textBaseline = "alphabetic";
  setFont(ctx, look, 800, 76, "ultra-expanded");
  ctx.fillText(line1, inner, cardY + 120);
  const line1Width = ctx.measureText(`${line1} `).width;
  setFont(ctx, look, 800, 76, "ultra-expanded", true);
  ctx.fillStyle = linear(inner + line1Width, 0, inner + line1Width + 420, 0, classic ? ["#ff9a85", "#7cf0a8", "#7fa8ff"] : title);
  ctx.fillText(fitText(ctx, line2, right - inner - line1Width), inner + line1Width, cardY + 120);

  setFont(ctx, look, 600, 16, "expanded");
  ctx.fillStyle = dim(0.55);
  ctx.fillText(`${shortDate(data.dateFrom)} – ${shortDate(data.dateTo)}`.toUpperCase(), inner, cardY + 158);

  // Stats row
  const stats: Array<[string, string]> = [
    ["SESSIONS", formatNumber(data.totalSessions)],
    ["TOKENS", formatTokens(data.totalTokens)],
    ["SPEND", usd(data.totalCostUsd)],
    ["ACTIVE DAYS", formatNumber(data.activeDays)],
  ];
  const colW = (right - inner) / stats.length;
  stats.forEach(([label, value], i) => {
    const x = inner + i * colW;
    setFont(ctx, look, 600, 13, "expanded");
    ctx.fillStyle = dim(0.5);
    ctx.fillText(label, x, cardY + 236);
    setFont(ctx, look, 800, 44, "ultra-expanded");
    ctx.fillStyle = card.strong;
    ctx.fillText(fitText(ctx, value, colW - 16), x, cardY + 288);
  });

  // Divider
  ctx.fillStyle = alpha(card.line, card.lineAlpha);
  ctx.fillRect(inner, cardY + 324, right - inner, 1);

  // Top agents
  const totalAgentTokens = data.agentBreakdown.reduce((sum, row) => sum + row.tokens, 0);
  const agents = [...data.agentBreakdown].sort((a, b) => b.tokens - a.tokens).slice(0, 3);
  setFont(ctx, look, 600, 13, "expanded");
  ctx.fillStyle = dim(0.5);
  ctx.fillText("TOP AGENTS", inner, cardY + 368);
  agents.forEach((row, i) => {
    const y = cardY + 408 + i * 38;
    setFont(ctx, look, 500, 18, "normal");
    ctx.fillStyle = card.accent;
    ctx.fillText(String(i + 1), inner, y);
    setFont(ctx, look, 800, 24, "expanded");
    ctx.fillStyle = card.strong;
    ctx.fillText(fitText(ctx, row.label || SOURCE_LABELS[row.source], 300), inner + 30, y);
    setFont(ctx, look, 600, 18, "normal");
    ctx.fillStyle = dim(0.7);
    const pct = totalAgentTokens > 0 ? `${((row.tokens / totalAgentTokens) * 100).toFixed(0)}%` : "";
    ctx.textAlign = "right";
    ctx.fillText(pct, inner + 440, y);
    ctx.textAlign = "left";
  });

  // Top model + streak
  const topModel = [...data.modelBreakdown].sort((a, b) => b.tokens - a.tokens)[0];
  const colX = inner + 540;
  setFont(ctx, look, 600, 13, "expanded");
  ctx.fillStyle = dim(0.5);
  ctx.fillText("TOP MODEL", colX, cardY + 368);
  setFont(ctx, look, 800, 24, "expanded");
  ctx.fillStyle = card.strong;
  ctx.fillText(fitText(ctx, topModel?.model ?? "—", right - colX), colX, cardY + 408);
  setFont(ctx, look, 600, 13, "expanded");
  ctx.fillStyle = dim(0.5);
  ctx.fillText("CURRENT STREAK", colX, cardY + 452);
  setFont(ctx, look, 800, 24, "expanded");
  ctx.fillStyle = card.strong;
  ctx.fillText(`${formatNumber(data.currentStreakDays)} ${data.currentStreakDays === 1 ? "day" : "days"}`, colX, cardY + 488);

  setFont(ctx, look, 700, 14, "expanded");
  ctx.fillStyle = dim(0.6);
  ctx.textAlign = "right";
  ctx.fillText("AI-WRAPPED.COM", right, cardY + cardH - 30);
  ctx.textAlign = "left";

  return canvas;
};


/** Small JPEG (1200x630) for link previews; grain makes PNGs several MB. */
export const canvasToPreviewJpegBase64 = (canvas: HTMLCanvasElement): string => {
  const small = document.createElement("canvas");
  small.width = IMAGE_WIDTH;
  small.height = IMAGE_HEIGHT;
  small.getContext("2d")?.drawImage(canvas, 0, 0, IMAGE_WIDTH, IMAGE_HEIGHT);
  return small.toDataURL("image/jpeg", 0.86).replace(/^data:image\/jpeg;base64,/, "");
};
