import { expect, test } from "bun:test";
import { CLASSIC } from "@shared/themes";
import { LOOKS } from "@shared/themes.generated";
import { applyLook, lookVars } from "./look";
import { storyPaletteOf } from "./palettes";
import { paletteVars } from "./primitives";

const css = await Bun.file(new URL("./wrapped.css", import.meta.url)).text();
const declared = [...css.slice(css.indexOf(":root {"), css.indexOf("\n}", css.indexOf(":root {"))).matchAll(/^\s*(--w-[\w-]+):/gm)].map((match) => match[1]!);
/** Not a Theme's business: motion, and the panel fill made from two other variables. */
const KEPT = ["--w-panel", "--w-ease", "--w-ease-spring"];

/** An <html> stand-in that records inline styles and attributes. */
const fakeRoot = (style: Record<string, string> = {}, attributes: Record<string, string> = {}) => ({
  state: { style, attributes },
  getAttribute: (name: string) => attributes[name] ?? null,
  setAttribute: (name: string, value: string) => void (attributes[name] = value),
  removeAttribute: (name: string) => void delete attributes[name],
  style: {
    getPropertyValue: (name: string) => style[name] ?? "",
    setProperty: (name: string, value: string | null) => void (style[name] = value ?? ""),
    removeProperty: (name: string) => {
      const before = style[name] ?? "";
      delete style[name];
      return before;
    },
  },
});

test("Classic sets nothing", () => {
  expect(lookVars(CLASSIC)).toEqual({});
  const root = fakeRoot();
  const meta = { content: "#0c0b10" };
  applyLook(CLASSIC, root, meta)();
  expect(root.state).toEqual({ style: {}, attributes: {} });
  expect(meta.content).toBe("#0c0b10");
});

test("every other look sets every variable of :root", () => {
  expect(declared.length).toBeGreaterThan(35);
  for (const look of LOOKS) {
    const vars = lookVars(look);
    expect(declared.filter((name) => !KEPT.includes(name) && !(name in vars))).toEqual([]);
    for (const [name, value] of Object.entries(vars)) {
      expect(value).not.toMatch(/oklch|var\(|undefined|NaN/);
      if (name.endsWith("-rgb")) expect(value).toMatch(/^\d+, \d+, \d+$/);
    }
  }
});

test("leaving the shell puts the page back as it was", () => {
  // The share server sets --w-base itself.
  const before = { style: { "--w-base": "#f5f3ef" }, attributes: { "data-theme": "x" } };
  for (const look of LOOKS) {
    const root = fakeRoot({ ...before.style }, { ...before.attributes });
    const meta = { content: "#0c0b10" };
    const undo = applyLook(look, root, meta);
    expect(root.state.attributes).toEqual({ "data-theme": look.theme, "data-variant": look.variant });
    expect(root.state.style).toMatchObject({ "color-scheme": look.variant, "--w-base": look.base });
    expect(meta.content).toBe(look.base);
    undo();
    expect(root.state).toEqual(before);
    expect(meta.content).toBe("#0c0b10");
  }
});

test("a themed story sets its own label colour; a Classic one leaves it to the page", () => {
  for (const look of LOOKS) {
    for (const palette of look.palettes ?? []) {
      const story = storyPaletteOf(palette, look);
      expect(story.fallback.endsWith(look.base)).toBe(true);
      expect([look.text, look.base]).toContain((paletteVars(story) as Record<string, string>)["--w-on-accent"]!);
    }
  }
});

test("tracking and grid blending are set for themes only", () => {
  // Fallbacks in wrapped.css keep Classic's own values.
  expect(css.slice(css.indexOf(":root {"), css.indexOf("\n}"))).not.toContain("--w-tracking");
  for (const look of LOOKS) {
    const vars = lookVars(look);
    expect(vars["--w-tracking"]).toBe(look.theme === "pigrabb" ? "0.03em" : "-0.01em");
    expect(vars["--w-texture-blend"] ?? "").toBe(look.texture !== "grid" ? "" : look.variant === "light" ? "darken" : "lighten");
  }
});
