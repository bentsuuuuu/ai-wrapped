import { expect, setDefaultTimeout, test } from "bun:test";
import { Resvg } from "@resvg/resvg-wasm";
import { decodeShareData, type SharePayload } from "../src/shared/shareData";
import type { Look } from "../src/shared/themes";
import { LOOKS } from "../src/shared/themes.generated";
import { convertInput } from "../src/shared/wrappedInput";
import { CHARS, CLASSIC_FILES, fontsFor, THEME_FILES } from "./cardFonts";
import { cardSvg, renderCard } from "./ogCard";

// The cards take 1 to 2 s each to draw, and several times that on a busy machine.
setDefaultTimeout(30_000);

const NOW = new Date("2026-01-15T12:00:00Z");

// chatgpt-partial has no token counts, so it takes the "known numbers only" branch.
for (const example of ["full", "chatgpt-partial"]) {
  test(`the Classic card does not change: ${example}`, async () => {
    const input = await Bun.file(new URL(`../src/site/public/examples/${example}.json`, import.meta.url)).json();
    expect(cardSvg(convertInput(input, NOW).payload!, 500)).toMatchSnapshot();
  });
}

// The examples only name brands with a logo; an unknown one gets a letter badge.
test("the Classic card does not change: letter badges", () => {
  const input = {
    aiw: 1,
    period: { year: 2025 },
    usage: { sessions: 120, tokens: 5_000_000 },
    apps: [{ name: "Zebra CLI", kind: "agent", sessions: 120, tokens: 5_000_000 }],
    models: [{ name: "Quokka 1", tokens: 5_000_000 }],
  };
  const svg = cardSvg(convertInput(input, NOW).payload!, 500);
  expect(svg).toContain(">Z</text>");
  expect(svg).toContain(">Q</text>");
  expect(svg).toMatchSnapshot();
});

const decoded = decodeShareData((await Bun.file(new URL("../src/site/public/demo.txt", import.meta.url)).text()).trim())!;

/** The longest type and rarity labels, and `name` as the card's name. */
const longest = (name: string, look?: Look): SharePayload => ({
  ...decoded,
  ...(look && { theme: look.theme, variant: look.variant }),
  totalTokens: 2e10,
  hourlyBreakdown: decoded.hourlyBreakdown.map((row) => ({ ...row, tokens: row.hour === 15 ? 9 : 0 })),
  recap: { ...decoded.recap, portrait: undefined, archetype: { name } } as SharePayload["recap"],
});

test("long date text is cut like the other text", () => {
  const long = "W".repeat(20_000);
  const svg = cardSvg({ ...decoded, range: `year:${long}`, dateFrom: long, dateTo: long });
  expect(svg).toContain(`>${"W".repeat(11)}…</text>`);
  expect(svg).toContain(`>${"W".repeat(39)}…</text>`);
  expect(svg).not.toContain("W".repeat(40));
});

const NAMES = { turkish: "Sabırlı Çağdaş Işık", russian: "Терпеливый Архитектор", japanese: "忍耐強い建築家" };
const familyOf = (svg: string, text: string) => svg.match(new RegExp(`font-family="([^"]+)"[^>]*>${text}<`))?.[1];

/** The characters of a TrueType file, from its cmap table (formats 4 and 12). */
const charsOf = async (file: string): Promise<Set<number>> => {
  const view = new DataView(await Bun.file(new URL(`./fonts/${file}`, import.meta.url)).arrayBuffer());
  const u16 = (at: number) => view.getUint16(at);
  const u32 = (at: number) => view.getUint32(at);
  const record = Array.from({ length: u16(4) }, (_, i) => 12 + i * 16).find((at) => u32(at) === 0x636d6170)!; // "cmap"
  const cmap = u32(record + 8);
  const chars = new Set<number>();
  for (let i = 0; i < u16(cmap + 2); i += 1) {
    const table = cmap + u32(cmap + 4 + i * 8 + 4);
    if (u16(table) === 4) {
      const size = u16(table + 6);
      for (let at = table + 14; at < table + 14 + size; at += 2) {
        const [end, start, delta, offset] = [u16(at), u16(at + size + 2), u16(at + 2 * size + 2), u16(at + 3 * size + 2)];
        for (let c = start; c <= end && c < 0xffff; c += 1) {
          const glyph = offset ? u16(at + 3 * size + 2 + offset + (c - start) * 2) : c;
          if (offset ? glyph : (glyph + delta) & 0xffff) chars.add(c);
        }
      }
    } else if (u16(table) === 12) {
      for (let g = 0; g < u32(table + 12); g += 1) for (let c = u32(table + 16 + g * 12); c <= u32(table + 20 + g * 12); c += 1) chars.add(c);
    }
  }
  return chars;
};

test("every shipped font has each character its check lets through", async () => {
  const files: Array<[string, string]> = [
    ...CLASSIC_FILES.map((file): [string, string] => ["AW", file]),
    ...Object.entries(THEME_FILES).map(([face, file]): [string, string] => [face.replace(/ \d+$/, ""), file]),
  ];
  for (const [family, file] of files) {
    const chars = await charsOf(file);
    const allowed = Array.from({ length: 0xffff }, (_, c) => c).filter((c) => CHARS[family]!.test(String.fromCharCode(c)));
    expect(allowed.length).toBeGreaterThan(200);
    expect({ file, missing: allowed.filter((c) => !chars.has(c)) }).toEqual({ file, missing: [] });
  }
});

for (const look of LOOKS) {
  test(`${look.name} ${look.variant}: names use a font that has their letters`, () => {
    const svg = (name: string) => cardSvg(longest(name, look));
    expect(familyOf(svg("Night Owl"), "Night Owl")).toBe(look.fontDisplay);
    expect(familyOf(svg(NAMES.turkish), NAMES.turkish)).toBe("IBM Plex Sans");
    expect(familyOf(svg(NAMES.russian), NAMES.russian)).toBe("IBM Plex Sans");
    expect(familyOf(svg(NAMES.japanese), NAMES.japanese)).toBe("AW Wide 800");
    if (look.theme === "bensiriz") expect(familyOf(svg("Ŵyn"), "Ŵyn")).toBe("Zen Maru Gothic");
    // In AW and not in Fredoka.
    if (look.theme === "pigrabb") expect(familyOf(svg("Model 2′"), "Model 2′")).toBe("AW Wide 800");
  });

  test(`${look.name} ${look.variant}: every name is drawn`, async () => {
    await renderCard(longest("A")); // starts resvg
    // Without the blurred glow, which takes most of the time.
    const draw = async (name: string) => {
      const svg = cardSvg(longest(name, look));
      const font = { fontBuffers: await fontsFor(svg), loadSystemFonts: false };
      return Bun.hash(new Resvg(svg.replace(' filter="url(#glow)"', ""), { font }).render().asPng());
    };
    const images = await Promise.all(["", ...Object.values(NAMES)].map(draw));
    expect(new Set(images).size).toBe(4);
  });

  test(`${look.name} ${look.variant}: the texture is behind the card, not on it`, async () => {
    const svg = cardSvg(longest(NAMES.turkish, look));
    const plain = svg.replace(/<pattern id="texture".*?<\/pattern><rect [^>]*>/, "");
    expect(plain === svg).toBe(look.texture === "none");
    if (plain === svg) return;
    await renderCard(longest(NAMES.turkish, look));
    const [a, b] = [svg, plain].map((source) => new Resvg(source, { font: { loadSystemFonts: false } }).render().pixels);
    let around = 0;
    let onCard = 0;
    for (let i = 0; i < a!.length; i += 4) {
      const step = [0, 1, 2].map((c) => a![i + c]! - b![i + c]!);
      if (step.every((d) => d === 0)) continue;
      const [x, y] = [(i / 4) % 1200, Math.floor(i / 4 / 1200)];
      if (x > 70 && x < 1130 && y > 70 && y < 560) onCard += 1;
      else around += 1;
      // The grid never lightens a light backdrop or darkens a dark one.
      if (look.texture === "grid" && step.some((d) => (look.variant === "light" ? d > 0 : d < 0))) throw new Error(`wrong way at ${x},${y}`);
    }
    expect(onCard).toBe(0);
    expect(around).toBeGreaterThan(1000);
  });

  test(`${look.name} ${look.variant}: the card renders and its text stays inside`, async () => {
    const data = longest(NAMES.turkish, look);
    const png = await renderCard(data);
    expect(new DataView(png.buffer, png.byteOffset).getUint32(16)).toBe(1200);

    const draft = cardSvg(data);
    const fontBuffers = await fontsFor(draft);
    const measure = (text: string) => {
      const box = new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">${text}</svg>`, { font: { fontBuffers, loadSystemFonts: false } }).getBBox()!;
      return { left: box.x, right: box.x + box.width };
    };
    const svg = cardSvg(data, undefined, (attrs, text) => measure(`<text x="0" y="120" ${attrs}>${text}</text>`).right);
    const texts = [...svg.replace(/<g .*?<\/g>/g, "").matchAll(/<text .*?<\/text>/g)].map(([text]) => ({ text, ...measure(text.replace("url(#t)", "#000")) }));
    expect(texts.length).toBeGreaterThan(20);
    expect(texts.filter(({ left, right }) => left < 86 || right > 1114)).toEqual([]);

    // The type label sits in its badge with the same room on both sides.
    const badge = Number(svg.match(/width="([\d.]+)" height="30"/)?.[1]);
    const type = texts.find(({ text }) => text.includes("AFTERNOON BUILDER"))!;
    expect(Math.abs(88 + badge - type.right - 14)).toBeLessThan(4);
  });
}

test("each Theme font file is found by the family and weight the card names", async () => {
  await renderCard(longest("A")); // starts resvg
  const attrs = Object.keys(THEME_FILES).map((face) => face.replace(/^(.*) (\d+)$/, 'font-family="$1" font-weight="$2"'));
  const fontBuffers = await fontsFor(attrs.map((a) => ` ${a}`).join());
  // The last one draws nothing: a face that is not found would match it.
  const images = [...attrs.map((a) => [a, "Rag 25"]), ["", ""]].map(([a, text]) => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="60"><text x="5" y="40" ${a} font-size="40">${text}</text></svg>`;
    return Bun.hash(new Resvg(svg, { font: { fontBuffers, loadSystemFonts: false } }).render().asPng());
  });
  expect(new Set(images).size).toBe(attrs.length + 1);
});

test("a card loads only the fonts it draws with", async () => {
  const pigrabb = LOOKS.find((look) => look.theme === "pigrabb")!;
  expect(await fontsFor(cardSvg(longest(NAMES.russian)))).toHaveLength(CLASSIC_FILES.length);
  expect(await fontsFor(cardSvg(longest("Night Owl", pigrabb)))).toHaveLength(CLASSIC_FILES.length + 2);
  expect(await fontsFor(cardSvg(longest(NAMES.russian, pigrabb)))).toHaveLength(CLASSIC_FILES.length + 3);
});

test("payload text cannot leave its element or name a font", async () => {
  const svg = cardSvg(longest(`" font-family="Geist" font-weight="600"><script>`, LOOKS[0]));
  expect(svg).not.toContain("<script>");
  expect(svg).not.toContain('font-family="Geist"');
});
