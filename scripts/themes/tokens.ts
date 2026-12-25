// Resolves design-system token files into sRGB hex per Variant.
import { readFileSync } from "node:fs";

export type Mode = "light" | "dark";
type Decls = Map<string, string>;

const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "");

/** Splits `s` on `sep` at paren depth 0, outside quotes. */
const splitTop = (s: string, sep: string): string[] => {
  const out: string[] = [];
  let depth = 0;
  let quote = "";
  let cur = "";
  for (const ch of s) {
    if (quote) {
      if (ch === quote) quote = "";
      cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "(") depth++;
    else if (ch === ")") depth--;
    if (ch === sep && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
};

export interface Block {
  selector: string;
  decls: Decls;
}

export const parseCss = (path: string): Block[] => {
  const css = stripComments(readFileSync(path, "utf8"));
  const blocks: Block[] = [];
  const walk = (src: string, prefix: string) => {
    let i = 0;
    let start = 0;
    let quote = "";
    while (i < src.length) {
      const ch = src[i] as string;
      if (quote) {
        if (ch === quote) quote = "";
        i++;
        continue;
      }
      if (ch === '"' || ch === "'") quote = ch;
      else if (ch === ";") start = i + 1;
      else if (ch === "{") {
        const selector = src.slice(start, i).trim().replace(/\s+/g, " ");
        let depth = 1;
        let j = i + 1;
        let q = "";
        while (j < src.length && depth > 0) {
          const c = src[j] as string;
          if (q) {
            if (c === q) q = "";
          } else if (c === '"' || c === "'") q = c;
          else if (c === "{") depth++;
          else if (c === "}") depth--;
          j++;
        }
        const body = src.slice(i + 1, j - 1);
        if (/^@(media|supports|layer)/.test(selector)) walk(body, `${prefix}${selector} > `);
        else if (!selector.startsWith("@")) {
          const decls: Decls = new Map();
          for (const part of splitTop(body, ";")) {
            const m = part.match(/^\s*(--[\w-]+)\s*:\s*([\s\S]+?)\s*$/);
            if (m) decls.set(m[1] as string, (m[2] as string).replace(/\s+/g, " "));
          }
          blocks.push({ selector: prefix + selector, decls });
        }
        i = j;
        start = j;
        continue;
      }
      i++;
    }
  };
  walk(css, "");
  return blocks;
};

export const scopeOf = (blocks: Block[], selectors: string[]): Decls => {
  const scope: Decls = new Map();
  for (const sel of selectors)
    for (const b of blocks) if (b.selector === sel || b.selector.split(", ").includes(sel)) for (const [k, v] of b.decls) scope.set(k, v);
  return scope;
};

const replaceFn = (value: string, fn: string, pick: (args: string[]) => string): string => {
  let out = value;
  for (let guard = 0; guard < 50; guard++) {
    const at = out.indexOf(`${fn}(`);
    if (at < 0) return out;
    let depth = 0;
    let end = at + fn.length;
    for (; end < out.length; end++) {
      if (out[end] === "(") depth++;
      else if (out[end] === ")" && --depth === 0) break;
    }
    const args = splitTop(out.slice(at + fn.length + 1, end), ",").map((a) => a.trim());
    out = out.slice(0, at) + pick(args) + out.slice(end + 1);
  }
  return out;
};

export const resolve = (name: string, scope: Decls, mode: Mode, depth = 0): string => {
  const raw = scope.get(name);
  if (raw === undefined) throw new Error(`missing token ${name}`);
  return resolveValue(raw, scope, mode, depth);
};

export const resolveValue = (raw: string, scope: Decls, mode: Mode, depth = 0): string => {
  if (depth > 20) throw new Error(`cycle resolving ${raw}`);
  let v = replaceFn(raw, "light-dark", (a) => (mode === "light" ? a[0] : a[1]) as string);
  v = replaceFn(v, "var", (a) => {
    const ref = a[0] as string;
    if (scope.has(ref)) return resolve(ref, scope, mode, depth + 1);
    if (a.length > 1) return resolveValue(a.slice(1).join(","), scope, mode, depth + 1);
    throw new Error(`missing token ${ref}`);
  });
  return v;
};

// --- colour ---------------------------------------------------------------

type Rgb = [number, number, number];

const oklchToLinear = (l: number, c: number, h: number): Rgb => {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ];
};

const inGamut = (rgb: Rgb) => rgb.every((v) => v >= -0.0005 && v <= 1.0005);
const gamma = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

/** oklch -> sRGB hex; out-of-gamut colours lose chroma, never hue or lightness. */
export const oklchToHex = (l: number, c: number, h: number): string => {
  let lin = oklchToLinear(l, c, h);
  if (!inGamut(lin)) {
    let lo = 0;
    let hi = c;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(oklchToLinear(l, mid, h))) lo = mid;
      else hi = mid;
    }
    lin = oklchToLinear(l, lo, h);
  }
  return `#${lin
    .map((v) =>
      Math.round(Math.min(1, Math.max(0, gamma(Math.min(1, Math.max(0, v))))) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
};

export const parseOklch = (v: string): { l: number; c: number; h: number; alpha: number } | null => {
  const m = v.trim().match(/^oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)(?:deg)?\s*(?:\/\s*([\d.]+)(%?))?\s*\)$/);
  if (!m) return null;
  const l = Number(m[1]) / (m[2] ? 100 : 1);
  const alpha = m[5] === undefined ? 1 : Number(m[5]) / (m[6] ? 100 : 1);
  return { l, c: Number(m[3]), h: Number(m[4]), alpha };
};

export const toHex = (v: string): string => {
  const o = parseOklch(v);
  if (o) return oklchToHex(o.l, o.c, o.h);
  if (/^#[0-9a-f]{6}$/i.test(v.trim())) return v.trim().toLowerCase();
  throw new Error(`not a colour: ${v}`);
};
