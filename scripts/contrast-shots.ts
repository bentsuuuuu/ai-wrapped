// Contrast of the rendered backdrops: what the browser draws, where contrastGate.test.ts checks a colour model.
// Needs `bun run build:web` and Playwright's Chromium, like shots.ts. Exits 1 when a value is under its limit.
//
//   bun scripts/contrast-shots.ts                                        6 looks x 18 backdrops x 3 palettes
//   LOOK=bentsu-dark SHOTS='^(halo|prism)$' bun scripts/contrast-shots.ts  only that look and those backdrops
//   SAVE=/tmp/x bun scripts/contrast-shots.ts                            also keep one capture of each case

import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { convertInput, compressedImportLink } from "../src/shared/wrappedInput";
import { decodeShareData, encodeShareData, SCENE_BACKGROUNDS, type SceneBackground, type SharePayload } from "../src/shared/shareData";
import { lookFields, type Look } from "../src/shared/themes";
import { LOOKS } from "../src/shared/themes.generated";
import { storyDefs } from "../src/wrapped/WrappedStories";
import { cleanup, launch, listLazyChunks, openPage, startServer, T0, VIEWPORTS, type ShotPage } from "./shots";

const root = join(import.meta.dir, "..");
/** Pages open at once. */
const WORKERS = 14;
/** Stories used per page. Every 3 in a row show the look's 3 palettes, so 9 divide evenly. */
const STORIES = 9;
const TIMES = 3;
const BODY = 4.5;
const LARGE = 3;

type Size = keyof typeof VIEWPORTS;
type Surface = "backdrop" | "panel";
type Box = [x: number, y: number, width: number, height: number];
type Boxes = Record<Surface, Box[]>;
/** `quiet` is the text on the backdrop in the muted or faint colour, which is too weak there. */
type Found = Boxes & { quiet: string[] };
type Ink = "text" | "muted" | "faint" | "accent";
/** The same pairs as the contrast gate. Muted and faint text may only sit on a panel: textBoxes finds any on the backdrop. */
const CHECKS: Array<[surface: Surface, ink: Ink, min: number]> = [
  ["backdrop", "text", BODY],
  ["backdrop", "accent", LARGE],
  ["panel", "text", BODY],
  ["panel", "muted", BODY],
  ["panel", "faint", BODY],
  ["panel", "accent", LARGE],
];

interface Row {
  look: string;
  background: SceneBackground;
  palette: string;
  size: Size;
  /** 1st percentile of the contrast per check, the lowest of the points in time. */
  values: number[];
}

/** The page with only the backdrop, or the backdrop under one panel that covers the screen. */
const STYLE = `
  html[data-measure] body * { visibility: hidden !important; }
  html[data-measure] .w-scenes, html[data-measure] .w-scenes *, html[data-measure="panel"] #measure-panel { visibility: visible !important; }
  html[data-measure="empty"] .w-scene * { visibility: hidden !important; }
  #measure-panel { position: fixed; inset: -40px; z-index: 9999; visibility: hidden; border: 0; border-radius: 0; pointer-events: none; }
`;

const start = async (shot: ShotPage, url: string) => {
  await shot.open(url);
  await shot.click(".w-gate .w-gate-quiet");
  // Autoplay would turn the page during a measurement.
  await shot.click(".w-autoplay");
  await shot.step(200);
};

/**
 * Moves the clock like step(), in half its jumps and a quarter of its waits. Backdrops fade in over up to
 * 3.4 s and count at most 50 ms per frame, so in step()'s jumps they would need twice that.
 */
const play = async (page: Page, ms: number) => {
  for (let t = 0; t < ms; t += 50) {
    await page.clock.fastForward(50);
    await page.evaluate(() => new Promise((done) => (window as unknown as { __frame: typeof requestAnimationFrame }).__frame(() => done(undefined))));
  }
};

const checkStory = async ({ page }: ShotPage, index: number) => {
  const active = await page.evaluate(() => [...document.querySelectorAll(".w-progress > *")].findIndex((node) => node.getAttribute("data-state") === "active"));
  if (active !== index) throw new Error(`story ${active} is open instead of ${index}`);
};

/** `ms` is enough for the move between stories; text that fades in needs more. */
const openStory = async (shot: ShotPage, index: number, ms: number) => {
  await shot.click(".w-progress > button", index);
  await shot.step(ms);
  await checkStory(shot, index);
};

const publish = async (origin: string, data: SharePayload): Promise<string> => {
  const response = await fetch(`${origin}/api/share`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ payload: encodeShareData(data) }) });
  const { url } = (await response.json()) as { url?: string };
  if (!url) throw new Error(`publishing failed: HTTP ${response.status}`);
  return url;
};

/**
 * Where text can be: the box of every block that holds visible text. The block, not the glyphs, because
 * other data and other languages fill more of the same block. On a panel when anything between the text
 * and the page paints a background.
 */
const textBoxes = (page: Page, look: Look): Promise<Found> =>
  page.evaluate((quietInks) => {
    const boxes: Found = { backdrop: [], panel: [], quiet: [] };
    const rgb = (hex: string) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;
    const quietColors = quietInks.map(rgb);
    const seen = new Set<Element>();
    const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const own = texts.currentNode.parentElement;
      let block = own;
      if (!texts.currentNode.textContent?.trim() || !own || !block?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      while (block.parentElement && (block instanceof SVGElement || getComputedStyle(block).display.startsWith("inline"))) block = block.parentElement;
      const { left, top, right, bottom } = block.getBoundingClientRect();
      const x = Math.max(0, Math.floor(left));
      const y = Math.max(0, Math.floor(top));
      const width = Math.min(innerWidth, Math.ceil(right)) - x;
      const height = Math.min(innerHeight, Math.ceil(bottom)) - y;
      if (width <= 0 || height <= 0) continue;
      let surface: Surface = "backdrop";
      for (let node: Element | null = block; node && node !== document.body; node = node.parentElement) {
        const style = getComputedStyle(node);
        const painted = !/^(transparent|rgba\(.*, 0\))$/.test(style.backgroundColor) || (style.backgroundImage !== "none" && style.backgroundClip !== "text");
        if (painted) surface = "panel";
      }
      const style = getComputedStyle(own);
      if (surface === "backdrop" && quietColors.includes(own instanceof SVGElement ? style.fill : style.color)) boxes.quiet.push(texts.currentNode.textContent.trim());
      if (seen.has(block)) continue;
      seen.add(block);
      boxes[surface].push([x, y, width, height]);
    }
    return boxes;
  }, [look.muted, look.faint]);

/** 1st percentile, over the pixels inside the boxes, of the contrast between each ink and the pixel. */
const percentiles = (decoder: Page, image: Buffer, boxes: Box[], inks: string[]): Promise<number[]> =>
  decoder.evaluate(
    async ([source, boxes, inks]) => {
      const image = new Image();
      image.src = `data:image/png;base64,${source}`;
      await image.decode();
      const { width, height } = image;
      const context = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true })!;
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, width, height);
      const inside = new Uint8Array(width * height);
      for (const [x, y, w, h] of boxes) for (let row = y; row < y + h; row += 1) inside.fill(1, row * width + x, row * width + x + w);
      const linear = Float64Array.from({ length: 256 }, (_, i) => (i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4));
      const lum = (r: number, g: number, b: number) => 0.2126 * linear[r] + 0.7152 * linear[g] + 0.0722 * linear[b];
      // Counted in fine steps of luminance: sorting every pixel for every ink takes seconds per backdrop.
      const STEPS = 50_000;
      const counts = new Uint32Array(STEPS + 1);
      let total = 0;
      for (let i = 0; i < inside.length; i += 1) {
        if (!inside[i]) continue;
        counts[Math.round(lum(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]) * STEPS)] += 1;
        total += 1;
      }
      const levels = [...counts.keys()].filter((level) => counts[level] > 0);
      return inks.map((ink) => {
        const own = lum(...([1, 3, 5].map((i) => parseInt(ink.slice(i, i + 2), 16)) as [number, number, number]));
        const ratio = (level: number) => (Math.max(own, level / STEPS) + 0.05) / (Math.min(own, level / STEPS) + 0.05);
        let left = total / 100;
        for (const level of [...levels].sort((a, b) => ratio(a) - ratio(b))) if ((left -= counts[level]) < 0) return ratio(level);
        return NaN;
      });
    },
    [image.toString("base64"), boxes, inks] as const,
  );

const failed: string[] = [];

/** Runs jobs on WORKERS pages at a time: a page mostly waits for frames, so this is far quicker than one after another. */
const inParallel = async <T>(jobs: Array<() => Promise<T>>): Promise<T[]> => {
  const results: T[] = [];
  const queue = [...jobs.entries()];
  await Promise.all(
    Array.from({ length: WORKERS }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) results[next[0]] = await next[1]();
    }),
  );
  return results;
};

const measure = async (browser: Browser, origin: string, looks: Look[], only: RegExp): Promise<Row[]> => {
  const example = await Bun.file(join(root, "src/site/public/examples/full.json")).json();
  const demo = decodeShareData((await Bun.file(join(root, "src/site/public/demo.txt")).text()).trim());
  if (!demo) throw new Error("demo.txt does not decode");
  const lazyChunks = listLazyChunks();
  const sizes = Object.keys(VIEWPORTS) as Size[];
  const cases = looks.flatMap((look) => sizes.map((size) => ({ look, size, name: `${look.theme}-${look.variant}`, input: { ...example, ...lookFields(look) }, boxes: { backdrop: [], panel: [] } as Boxes })));
  const defsOf = (input: unknown, look: Look) => {
    const { payload } = convertInput(input, new Date(T0));
    if (!payload) throw new Error("examples/full.json does not convert");
    return storyDefs(payload, look);
  };

  const quiet = new Set<string>();
  // Any story can have any backdrop, so the text of every story counts for all of them.
  await inParallel(
    cases.flatMap(({ look, size, input, boxes }) =>
      ["example", "demo"].flatMap((source) =>
        // Two pages per wrapped, for the odd and the even stories.
        [0, 1].map((half) => async () => {
          const data = { ...demo, ...lookFields(look) } as SharePayload;
          const url = source === "example" ? await compressedImportLink(input, origin) : await publish(origin, data);
          const count = source === "example" ? defsOf(input, look).length : storyDefs(data, look).length;
          const shot = await openPage(browser, VIEWPORTS[size], lazyChunks);
          await start(shot, url);
          for (let i = half; i < count; i += 2) {
            await openStory(shot, i, 2700);
            const found = await textBoxes(shot.page, look);
            boxes.backdrop.push(...found.backdrop);
            boxes.panel.push(...found.panel);
            for (const text of found.quiet) quiet.add(`${look.theme}-${look.variant} (${source}, story ${i + 1}, ${size}): "${text}" is muted or faint on the backdrop, needs the text colour`);
          }
          await shot.page.context().close();
        }),
      ),
    ),
  );

  failed.push(...quiet);

  // 18 backdrops on 9 stories take 2 pages; moving them along by one story twice gives each its other palettes.
  const jobs = cases.flatMap(({ look, size, name, input, boxes }) => {
    if (boxes.backdrop.length === 0 || boxes.panel.length === 0) throw new Error(`${name}, ${size}: no text found`);
    const defs = defsOf(input, look);
    return Array.from({ length: 6 }, (_, sheet) => async (): Promise<Row[]> => {
      const backgrounds = Array.from({ length: STORIES }, (_, i) => SCENE_BACKGROUNDS[(sheet % 2) * STORIES + ((i + (sheet >> 1)) % STORIES)]);
      if (!backgrounds.some((background) => only.test(background))) return [];
      const slides = Object.fromEntries(backgrounds.map((background, i) => [defs[i].id, { ...input.slides?.[defs[i].id], background }]));
      const url = await compressedImportLink({ ...input, slides: { ...input.slides, ...slides } }, origin);
      const shot = await openPage(browser, VIEWPORTS[size], lazyChunks);
      const { page } = shot;
      const decoder = await browser.newPage();
      await start(shot, url);
      await page.addStyleTag({ content: STYLE });
      await page.evaluate(() => document.body.append(Object.assign(document.createElement("div"), { id: "measure-panel", className: "w-panel" })));
      const rows: Row[] = [];
      for (const [i, background] of backgrounds.entries()) {
        if (!only.test(background)) continue;
        await openStory(shot, i, 1200);
        await play(page, 3500);
        const { accent, id: palette } = defs[i].palette;
        const inks = { text: look.text, muted: look.muted, faint: look.faint, accent };
        const shoot = async (value: Surface | "empty") => {
          await page.evaluate((value) => document.documentElement.setAttribute("data-measure", value), value);
          return page.screenshot({ animations: "disabled" });
        };
        const values = CHECKS.map(() => Infinity);
        for (let time = 0; time < TIMES; time += 1) {
          if (time > 0) await play(page, 1500);
          for (const surface of ["backdrop", "panel"] as const) {
            const image = await shoot(surface);
            // A backdrop that draws nothing would pass every check.
            if (time === 0 && surface === "backdrop" && image.equals(await shoot("empty"))) failed.push(`${name} ${background} (${palette}, ${size}): the backdrop is empty`);
            const checks = CHECKS.flatMap((check, at) => (check[0] === surface ? [{ at, ink: inks[check[1]] }] : []));
            const found = await percentiles(decoder, image, boxes[surface], checks.map(({ ink }) => ink));
            checks.forEach(({ at }, k) => (values[at] = Math.min(values[at], found[k])));
            if (process.env.SAVE && time === TIMES - 1) await Bun.write(join(process.env.SAVE, `${name}-${background}-${palette}-${size}-${surface}.png`), image);
          }
          await page.evaluate(() => document.documentElement.removeAttribute("data-measure"));
        }
        await checkStory(shot, i);
        const webgl = await page.evaluate(() => (window as unknown as { __webgl: () => { live: number; broken: number } }).__webgl());
        if (webgl.broken > 0 || (webgl.live === 0 && background !== "blueprint")) throw new Error(`${name} ${background}: WebGL is missing`);
        rows.push({ look: name, background, palette, size, values });
        CHECKS.forEach(([surface, ink, min], at) => {
          // Not `value < min`: NaN must fail too.
          if (!(values[at] >= min)) failed.push(`${name} ${background} (${palette}, ${size}): ${ink} on ${surface} is ${values[at].toFixed(2)}, needs ${min}`);
        });
      }
      await decoder.close();
      await page.context().close();
      return rows;
    });
  });
  return (await inParallel(jobs)).flat();
};

const report = (rows: Row[]) => {
  for (const look of new Set(rows.map((row) => row.look))) {
    console.log(`\n### ${look}\n\n| Backdrop | ${CHECKS.map(([surface, ink, min]) => `${ink} on ${surface} (${min})`).join(" | ")} |\n|---|${CHECKS.map(() => "---|").join("")}`);
    for (const background of SCENE_BACKGROUNDS) {
      const own = rows.filter((row) => row.look === look && row.background === background);
      if (own.length > 0) console.log(`| ${background} | ${CHECKS.map((_, at) => Math.min(...own.map((row) => row.values[at])).toFixed(2)).join(" | ")} |`);
    }
  }
};

try {
  const started = Date.now();
  const looks = LOOKS.filter((look) => !process.env.LOOK || process.env.LOOK === `${look.theme}-${look.variant}`);
  const only = new RegExp(process.env.SHOTS ?? "");
  const expected = looks.length * SCENE_BACKGROUNDS.filter((background) => only.test(background)).length * 3 * Object.keys(VIEWPORTS).length;
  if (expected === 0) throw new Error("LOOK or SHOTS matches nothing");
  const origin = await startServer();
  const browser = await launch();
  const rows = await measure(browser, origin, looks, only);
  report(rows);
  if (rows.length !== expected) failed.push(`${rows.length} of ${expected} combinations were measured`);
  for (const line of failed) console.log(`✗ ${line}`);
  console.log(`\n${failed.length === 0 ? "✓" : "✗"} ${rows.length} combinations, ${failed.length} failures, ${((Date.now() - started) / 1000).toFixed(0)} s`);
  if (failed.length > 0) process.exitCode = 1;
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await cleanup();
}
