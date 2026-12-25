# Multi-theme Implementation Plan

> **For the coordinator:** run one task at a time with an Orca worker (see "Who does what"), and check its result before starting the next task.

**Goal:** Let the creator of a wrapped pick one of four Themes (Classic, BenSiriZ, Bentsu, PigRabb), have it travel with the share link, and have the stories, summary card, share image and link preview all follow it.

**Architecture:** A `Look` (Theme × Variant) is plain sRGB data in `src/shared`, because shaders, canvas and resvg cannot read CSS variables. The page turns a `Look` into CSS variables and passes its colours to the backdrops; the server reads the same module for the OG card. Classic is the set of defaults already in `wrapped.css` and `palettes.ts`, so a payload without a theme renders exactly as today.

**Tech Stack:** Bun, TypeScript, React, Vite, Tailwind, WebGL shaders, `@resvg/resvg-wasm`, Playwright, ajv.

**Read first:** `GLOSSARY.md` (Theme, Variant, Look, Story Palette, Extra, Contrast gate), `docs/adr/0001-theme-travels-with-the-share-link.md`, `docs/design/theme-artboards.html` (the approved look).

**Status:** reviewed by Fable 5.2, findings applied. Approved by the owner on 2026-12-22, with decisions A–F as assumed.

---

## Scope

In: stories, summary card, saved image, OG card, share page (print included), Theme picker, input schema, CLI flags.
Out: landing page, import page's own form and dialogs, desktop dashboard. They stay Classic.

Delivered as two PRs:

| PR | Branch | Content | Visible change | Commit types |
|---|---|---|---|---|
| 1 | `refactor/theme-layer` | Hard-coded colours, fonts and radii move behind variables and a `Look` | None, proven by Tasks 1.1 and 1.2 | `test:`, `refactor:`, `docs:` (no release) |
| 2 | `feat/multi-theme` | Three Themes, picker, payload fields, OG card, contrast gate | Yes | `feat:` (minor release on merge to `main`) |

PR 2 starts after PR 1 is merged. Merging PR 2 releases to npm and production, so the merge itself needs the owner's go-ahead.

## Rules that hold in every task

1. A payload with no `theme` produces the same payload string, the same digest and the same pixels as before.
2. Nothing rejects a payload because of its theme. Unknown id, unknown variant, or a Variant the Theme lacks renders Classic.
3. Colours reach shaders, canvas and SVG as `#rrggbb`. No `oklch()`, no `light-dark()`. Classic's lines and muted text keep their alpha as `#rrggbbaa`; no shader reads those.
4. User text never enters CSS or SVG through the theme fields: only ids from the fixed list survive `normalizeSharePayload`.
5. Layout, motion and which backdrop a story uses do not depend on the Theme.
6. Run `bun run typecheck` and `bun test` before each commit. CI runs only on pushes to `main` (build, tests, release), so nothing checks a pull request for us, and typecheck, screenshots, e2e and the pixel contrast script never run in CI.

## Facts that shaped the plan

- **Light Variants need new drawing code in four places:** the `halo` and `lanes` shaders in `sceneShader.ts`, the `.w-blueprint` CSS, and the summary card sheen (`mix-blend-mode: screen`). Twelve of the React Bits backdrops already take `lightMode`; `Heatwave`, `Threads` and `Iridescence` composite over the base colour. The artifact's Read-me sheet names sliced-waves instead of these; the sheet is wrong.
- **Any story can use any of the 18 backdrops**, because an agent can choose one per slide. The artifact showed 3. Task 2.9 measures all 18.
- **The top bar has no "···" menu.** What looks like one is the sound button. The picker gets its own button.
- **resvg drops text it has no glyphs for.** With the Latin TTFs, Cyrillic text in Zen Maru Gothic and Fredoka rendered as nothing, even with the AW fonts loaded. The OG card must pick a font per string.
- **Several brand logos are near white** (`openai #e8e8e8`, `cursor`, `x`, `ollama`, `cline` `#f0f0f0`) and vanish on a light card.

## Decisions confirmed by the owner

These go beyond what was agreed in the design rounds. The owner chose the left column for all six.

| # | Decided | Rejected alternative |
|---|---|---|
| A | `theme` without `variant` means light | Treat as incomplete, render Classic |
| B | Near-white logos are drawn in the text colour on light Variants. Other logo colours stay | Keep every logo colour and put a dark chip behind it |
| C | Series colours (models, agents) are darkened on light Variants until they reach 3:1 | Keep the exact colours |
| D | Theme fonts cover Latin and Latin Extended (Turkish, Polish and so on), on the page and in the OG card alike. OG card text in any other script uses the current AW font | Basic Latin only: smaller files, Turkish mixes two fonts |
| E | Themed shares made from the local app use the server's OG card as preview instead of uploading a canvas JPEG | Theme both renderers and keep them in step |
| F | No picker in the downloaded HTML file. It keeps the theme it was saved with | Add one; the choice would be lost when the file is closed |

Note on D (2026-12-25): the original Zen Maru Gothic and Fredoka fonts have almost no Latin Extended letters (no ğ ş ż ő; Fredoka has ł and ž). Geist and IBM Plex Sans have them. Missing letters fall back to Archivo, one by one on the page. The AW fonts of the OG card hold Latin-1 only: no Turkish or Polish letters, no Cyrillic, no Japanese (Classic draws empty boxes for them). So in the OG card a themed look draws the whole string in the first font that has all its characters, in the order Theme font, AW, IBM Plex Sans, and in AW when none has them. Classic keeps AW only.

---

# PR 1: theme layer, no visual change

```bash
git switch -c refactor/theme-layer
```

`.codegraph/` is a local index. Keep it out of the commit with `echo .codegraph/ >> .git/info/exclude`. Do not commit `docs/design/generator/`; it holds absolute local paths and Task 2.1 replaces it.

### Task 1.1: Screenshot baseline

**Files:**
- Create: `scripts/shots.ts`
- Modify: `package.json` (script `"shots": "bun scripts/shots.ts"`), `.gitignore` (`.shots/`)

**Step 1: Write the harness.** Copy the server start-up from `scripts/e2e.ts` (spawn `server/index.ts` on a free port with a temporary `DATA_DIR`, poll `/healthz`, kill on exit). Usage: `bun scripts/shots.ts <out-dir>` captures, `bun scripts/shots.ts --compare <a> <b>` compares.

Start Chromium with GPU rendering (`--use-angle=metal --enable-gpu --ignore-gpu-blocklist` on macOS). `e2e.ts` uses SwiftShader; in a trial on this app, stepping the clock under SwiftShader took over 20 seconds per page. Fail if a page has no WebGL context, or the CSS fallback would be compared instead.

Playwright's own Chromium must be installed first: `bunx playwright install chromium`. It is missing on the planning machine; the trial used an older cached build through `executablePath`.

Freeze the clock before navigation and move it by hand. The app ignores `prefers-reduced-motion`, and `animations: "disabled"` stops neither rAF nor WebGL.

```ts
const T0 = Date.parse("2026-01-15T12:00:00Z");
await page.clock.install({ time: T0 });
await page.clock.pauseAt(T0 + 1000);
await page.addInitScript((t0) => {
  let seed = 1;
  Math.random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  performance.now = () => Date.now() - t0;
}, T0);
/** runFor() fires every timer and is far too slow here; 100 ms jumps are enough. */
const step = async (ms: number) => {
  for (let t = 0; t < ms; t += 100) await page.clock.fastForward(100);
};
await page.goto(url, { waitUntil: "networkidle" });
await page.evaluate(() => document.fonts.ready);
await step(500);
// locator.click() waits for frames that never come while the clock is frozen
await page.evaluate(() => ([...document.querySelectorAll(".w-gate button")].at(-1) as HTMLElement).click());
await step(200);
// go to the story through .w-progress, wait for its lazy backdrop chunk, then:
await step(2500);
await page.screenshot({ path, animations: "disabled" });
```

Captures, at 1440×900 and 390×844:

| Name | How |
|---|---|
| `story-<id>` for every story | `compressedImportLink` of `src/site/public/examples/full.json`, jump with the progress bar, after leaving the start screen |
| `gate` | Same link before the start gate is dismissed |
| `bg-<background>` for all 18 | Same input with `slides.highlights.background` set to each value of `SCENE_BACKGROUNDS` |
| `share-page`, `share-print` | Publish through `/api/share`, open the link; print uses `page.emulateMedia({ media: "print" })` |
| `landing`, `import-form`, `publish-dialog` | `/`, `/import`, the publish button |

Compare by bytes first. For files that differ, load both into a page, draw them to a canvas and print the count of differing pixels and the largest channel difference.

**Step 2: Measure the noise on unchanged code**

```bash
bunx playwright install chromium && bun run build:web
bun scripts/shots.ts .shots/a && bun scripts/shots.ts .shots/b && bun scripts/shots.ts .shots/c
```

What the trial showed (one viewport, two backdrops, two runs each): `halo` was byte-identical. `aurora` differed in bytes but not visibly, probably because it counts time from its own mount. The other 16 backdrops were not tried.

So each capture gets a class, written to `.shots/noise.json`:

- **exact**: the three runs are identical. `--compare` allows no difference.
- **noisy**: they differ. Record the largest channel difference and pixel count between runs. `--compare` fails above that, never above a channel difference of 4.
- **unstable**: noisier than that. First try waiting for the canvas before stepping. If it stays unstable, hide the canvas for the capture, print "canvas not compared", and compare that backdrop by eye.

In this plan, "screenshots match" means `--compare` exits 0 under these rules. List the noisy and unstable captures in the PR.

**Step 3: Record the baseline and commit**

```bash
bun scripts/shots.ts .shots/baseline
git add scripts/shots.ts package.json .gitignore
git commit -m "test: deterministic screenshots of every story, backdrop and page"
```

### Task 1.2: Lock the OG card and the payload

**Files:**
- Create: `server/ogCard.test.ts`
- Modify: `src/shared/shareData.test.ts` (create if it does not exist)

**Step 1: Write tests that pass on today's code**

```ts
import { expect, test } from "bun:test";
import { convertInput } from "../src/shared/wrappedInput";
import { cardSvg } from "./ogCard";

const input = await Bun.file(new URL("../src/site/public/examples/full.json", import.meta.url)).json();
const payload = convertInput(input).payload!;

test("the Classic card does not change", () => {
  expect(cardSvg(payload, 500)).toMatchSnapshot();
});
```

Do the same for `src/site/public/examples/chatgpt-partial.json`, which takes another branch of `cardSvg`. In `shareData.test.ts`, snapshot `encodeShareData(payload)` for both. Pass a fixed `now` as `convertInput`'s second argument.

**Step 2: Run** `bun test server/ogCard.test.ts src/shared/shareData.test.ts`. Expected: PASS, snapshots written.

**Step 3: Commit** `test: snapshot the Classic card and the encoded payload`

### Task 1.3: Rename StoryTheme to Story Palette

**Files:** `src/wrapped/palettes.ts`, `WrappedStories.tsx`, `WrappedShell.tsx`, `primitives.tsx`, `scenes.tsx`, `shareImage.ts`, `src/site/landing.ts`

**Step 1: Rename** with the language server, not with search and replace:

| Old | New |
|---|---|
| `StoryTheme` | `StoryPalette` |
| `MOOD_LOOKS` (a Look now means Theme × Variant) | `MOOD_SCENES` |
| `ThemeId` | `StoryPaletteId` |
| `THEMES` | `STORY_PALETTES` |
| `theme()` helper in `palettes.ts` | `storyPalette()` |
| `themeVars(theme: ThemeId)` | `paletteVars(palette: StoryPalette)` |

**Step 2: Pass the resolved palette instead of an id.** `StoryDef.theme: ThemeId` becomes `StoryDef.palette: StoryPalette`. `BASE_DEFS` and `MOOD_LOOKS` keep naming palettes by id; `storyDefs` resolves the id once at the end. `<Story theme>` becomes `<Story palette>`, `scenePalette` takes a `StoryPalette`, and the shell's fallback is `current?.palette ?? STORY_PALETTES.prism`.

**Step 3: Verify**

```bash
bun run typecheck && bun test
grep -rnE "\b(StoryTheme|ThemeId|THEMES|themeVars|MOOD_LOOKS)\b" src --include='*.ts' --include='*.tsx'   # expected: no output
```

After this, `docs/design/generator/looks.ts` and `build.ts` no longer run, because they import `THEMES`. That is expected: Task 2.1 moves the code and drops that import.

Add to `GLOSSARY.md`, under Theme: avoid confusing it with `AppSettings.theme` (`system`/`light`/`dark`), an unused setting the picker must not be wired to.

**Step 4: Commit** `refactor: call per-story colours Story Palettes`

### Task 1.4: Colours in wrapped.css behind variables

**Files:** `src/wrapped/wrapped.css`

The `-rgb` variables hold comma triples used as `rgba(var(--w-x-rgb), a)`. Do not switch to `rgb(r g b / a)`: Chromium rounds the alpha of the first form to 8 bits but not that of the second, which changed 90 of 102 captures. The equality script cannot see this; the screenshots can.

**Step 1: Add these to `:root`,** each with today's value:

```css
--w-ink-rgb: 255, 255, 255;        /* hairlines, tracks, tints */
--w-strong: #fff;                /* brightest text, focus rings */
--w-solid: #fff;                 /* primary button */
--w-on-solid: #0c0b10;
--w-on-accent: #0c0b10;
--w-tint: #fff;                  /* what pearl fills and card text mix with */
--w-scene-base: #0d0b10;
--w-panel-rgb: 14, 13, 19;
--w-panel-alpha: 0.52;
--w-scrim-rgb: 12, 11, 16;
--w-chip-rgb: 14, 12, 18;
--w-raised-rgb: 20, 18, 25;
--w-dialog-rgb: 16, 14, 22;
--w-dim-rgb: 8, 7, 11;
--w-dim-2-rgb: 6, 5, 9;
--w-card-from-rgb: 18, 16, 24;
--w-card-to-rgb: 10, 9, 14;
--w-shadow-strength: 1;
--w-warn: #ff9a85;
--w-good: #c6e84b;
```

**Step 2: Replace the literals**

| Literal | Lines today | Becomes |
|---|---|---|
| `rgba(255, 255, 255, a)` | 20 lines | `rgba(var(--w-ink-rgb), a)` |
| `rgba(14, 13, 19, .52)` | 18 | `rgba(var(--w-panel-rgb), var(--w-panel-alpha))` |
| `rgba(14, 13, 19, .6)` | 407, 461, 493 | `rgba(var(--w-panel-rgb), max(0.6, var(--w-panel-alpha)))` |
| `rgba(12, 11, 16, a)` | 83, 539, 1090, 1212, 1836, 1865 | `rgba(var(--w-scrim-rgb), a)` |
| `rgba(14, 12, 18, a)` | 1396, 1397, 1460 | `rgba(var(--w-chip-rgb), a)` |
| `rgba(20, 18, 25, a)` | 615, 666, 724, 1887 | `rgba(var(--w-raised-rgb), a)` |
| `rgba(16, 14, 22, a)` | 1791 | `rgba(var(--w-dialog-rgb), a)` |
| `rgba(8, 7, 11, a)` | 1705, 1781 | `rgba(var(--w-dim-rgb), a)` |
| `rgba(6, 5, 9, a)` | 1879 | `rgba(var(--w-dim-2-rgb), a)` |
| `rgba(18, 16, 24, .94)`, `rgba(10, 9, 14, .97)` | 1916 | `--w-card-from-rgb`, `--w-card-to-rgb` |
| `#0d0b10` | 1186, 1233 | `var(--w-scene-base)` |
| `#fff` background and border of the solid pill | 438, 440 | `var(--w-solid)` |
| `#0c0b10` on the solid pill | 439 | `var(--w-on-solid)` |
| `#0c0b10` on an accent background | 446, 482 | `var(--w-on-accent)` |
| `#fff` text, progress fill, focus ring | 586, 710, 1256, 1287, 1316 | `var(--w-strong)` |
| `#fff` as the default of `--w-agent` | 1320, 1355, 1356, 1394, 1396 | `var(--w-strong)` |
| `#fff` / `white` inside `color-mix` | 1059–1061, 1972, 1980, 1998 | `var(--w-tint)` |
| `rgba(0, 0, 0, a)` shadows | all | `rgba(0, 0, 0, calc(a * var(--w-shadow-strength)))` |
| `#ffffff`, `#f1eeff` in the pearl gradient | 1062 | `var(--w-tint)` and a new `--w-pearl: #f1eeff` |
| `accent-color: #ffffff` | 1813 | `var(--w-strong)` |
| `#c6e84b`, `#ff9a85` | 685, 1845 | `var(--w-good)`, `var(--w-warn)` |

`--w-accent` (25) and `--w-panel-solid` (19) are already variables. Keep their defaults; Task 2.4 sets them.

Line numbers are from commit `9ecec8a`. Leave `mask-image` black and white alone: masks use alpha, not colour.

**Step 3: Prove equality without a browser.** Screenshots do not cover hover, toast or menu states, so also compare the resolved text. This is a throwaway script; do not commit it:

```ts
// bun /tmp/css-equal.ts: old file with literals === new file with :root values filled in
import { $ } from "bun";
const oldCss = await $`git show main:src/wrapped/wrapped.css`.text();
const newCss = await Bun.file("src/wrapped/wrapped.css").text();
const vars = new Map([...newCss.matchAll(/^\s*(--w-[\w-]+):\s*([^;]+);/gm)].map((m) => [m[1], m[2].trim()] as const));
const added = [...vars.keys()].filter((k) => !oldCss.includes(`${k}:`));
let css = newCss;
for (let i = 0; i < 4; i += 1) for (const k of added) css = css.replaceAll(`var(${k})`, vars.get(k)!);
const norm = (s: string) =>
  s.replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/rgba?\((\d+)[ ,]+(\d+)[ ,]+(\d+)\s*[,/]\s*/g, "rgb($1 $2 $3 / ")
    .replace(/calc\(([\d.]+)(px)? \* 1\)/g, "$1$2")
    .replace(/max\(0\.6, 0\.52\)/g, "0.6")
    .replace(/\bwhite\b/g, "#fff")
    .split("\n").map((l) => l.trim()).filter((l) => l && !added.some((k) => l.startsWith(`${k}:`)));
const [a, b] = [norm(oldCss), norm(css)];
let bad = 0;
for (let i = 0; i < Math.max(a.length, b.length); i += 1) if (a[i] !== b[i]) { bad += 1; console.log(`- ${a[i]}\n+ ${b[i]}`); }
console.log(bad ? `${bad} lines differ` : "equal");
```

Expected: `equal`. Any other output is a mistake in Step 2.

**Step 4: Screenshots**

```bash
bun run build:web && bun scripts/shots.ts .shots/now && bun scripts/shots.ts --compare .shots/baseline .shots/now
```

Expected: screenshots match.

**Step 5: Commit** `refactor: name every colour in the story styles`

### Task 1.5: Fonts and radii behind variables

**Files:** `src/wrapped/wrapped.css`

**Step 1: Add to `:root`**

```css
--w-font-display: var(--w-font);
--w-display-scale: 1;
--w-radius-scale: 1;
--w-radius-pill: 999px;
```

- `.w-display` and the other heading and number rules use `font-family: var(--w-font-display)`.
- The `clamp()` sizes at lines 97–110 become `calc(clamp(…) * var(--w-display-scale))`.
- Panel, card and dialog radii (14, 16, 18, 20, 22, 24 px) become `calc(Npx * var(--w-radius-scale))`. `--w-radius: 28px` stays as it is.
- `999px` becomes `var(--w-radius-pill)` on buttons, segments, selects and chips only. Progress bars, tracks and dots keep `999px`.
- Leave 2 px, 3 px, 50% and `inherit`.

**Step 2: Verify** with the script from Task 1.4 (extend `norm` to unwrap `calc(clamp(…) * 1)`), then the screenshots. Expected: `equal`, screenshots match.

**Step 3: Commit** `refactor: name the story fonts and radii`

### Task 1.6: Colours in TSX

**Files:** `WrappedStories.tsx` (286, 338, 607, 622, 954, 1024, 1160, 1333, 1456, 1512), `charts.tsx` (74, 220, 251), `src/wrapped/numbers.tsx` (49–50), `src/site/share/SharePage.tsx:161`

**Step 1:** Replace UI literals with the variables: `text-white` → `text-[color:var(--w-strong)]`, `#d9d4ff` → `var(--w-soft)` only where the surrounding story sets it to that value, otherwise a new `--w-lilac: #d9d4ff`; `#8f8a9e` → new `--w-neutral: #8f8a9e`; `bg-[rgba(12,11,16,0.7)]` → `bg-[rgba(var(--w-scrim-rgb),0.7)]`.

Also: the hover outline at `charts.tsx:336` → `var(--w-strong)`; the split-flap tile in `numbers.tsx:49-50` → `rgba(var(--w-scrim-rgb), 0.86)` and `var(--w-strong)`. If the split-flap component needs a real colour rather than a CSS string, leave it and pass it from the Look in Task 1.7.

The `rounded-*` classes in story markup (six in `WrappedStories.tsx`, one each in `charts.tsx` and `SharePage.tsx`) become `rounded-[calc(<today's px> * var(--w-radius-scale))]`, except on circles. `landing.ts` is out of scope.

Leave `MODEL_COLORS`, `SOURCE_COLORS` and `BRAND_COLORS`: they are data. Task 2.6 handles them on light Variants.

**Step 2: Verify** with typecheck, `bun test` and the screenshots. **Step 3: Commit** `refactor: use the style variables in story markup`

### Task 1.7: The Look type and Classic

**Files:**
- Create: `src/shared/themes.ts`, `src/shared/themes.test.ts`
- Modify: `src/wrapped/scenes.tsx`, `WrappedShell.tsx`, `WrappedStories.tsx`, `server/ogCard.ts`

**Step 1: Write the failing test**

```ts
import { expect, test } from "bun:test";
import { CLASSIC, lookOf } from "./themes";

test("anything unknown is Classic", () => {
  for (const [theme, variant] of [[undefined, undefined], ["classic", "light"], ["nope", "dark"], [7, {}], ["__proto__", "light"]]) {
    expect(lookOf(theme, variant)).toBe(CLASSIC);
  }
});
```

`lookOf` has only one answer in PR 1; this test starts to bite in Task 2.3.

**Step 2: Run** `bun test src/shared/themes.test.ts`. Expected: FAIL, module not found.

**Step 3: Implement**

```ts
// Theme x Variant as plain sRGB data. Shaders, canvas and the server's SVG
// card can't read CSS variables, so this module is the source for all of them.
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

/** The complete type. Later tasks fill it in; they do not add fields. */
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
  fontDisplay: "Archivo Wrapped", fontText: "Archivo Wrapped", displayWeight: 800, displayScale: 1,
  radiusPanel: 28, radiusControl: 999,
  texture: "none", textureValue: "",
  palettes: null, frame: null, titleGradient: null,
  card: {
    base: "#0d0b10", face: "#0c0b10", faceAlpha: 0.88, strong: "#ffffff",
    text: "#f6f4fb", line: "#ffffff", lineAlpha: 0.14, accent: "#b6a8ff",
  },
};

export const lookOf = (_theme: unknown, _variant: unknown): Look => CLASSIC;
```

The card face today is `rgba(12,11,16,0.88)`, which is `#0c0b10`.

**Step 4: Use it.**
- `scenes.tsx`: drop the `BASE` constant. `SceneBackdrop` and `ShaderScene` take `look: Look` and use `look.base`. `CrystalBall` and `IdleBackdrop` keep their Classic values.
- `WrappedShell`: `const look = CLASSIC` for now, passed to `storyDefs(data, only, look)` and `SceneBackdrop`.
- `ogCard.ts`: `cardSvg` reads `look.card` through a helper `const ink = (hex: string, a: number) => \`rgba(${r},${g},${b},${a})\`` that prints the exact strings used today, so the snapshot from Task 1.2 stays byte-equal.

**Step 5: Verify the whole PR**

```bash
bun run typecheck && bun run build:web && bun test
bun scripts/shots.ts .shots/now && bun scripts/shots.ts --compare .shots/baseline .shots/now
bun run test:e2e
```

Expected: typecheck clean, all tests pass with no snapshot rewritten, screenshots match, e2e passes. `bun run test:e2e` has not been run on this checkout yet, so run it on `main` first to know its starting state.

**Step 6: Commit** `refactor: draw backdrops and the link preview from a Look`

### Task 1.8: Docs and PR

Commit `GLOSSARY.md`, `docs/adr/0001-…md`, `docs/plans/multi-theme.md` and `docs/design/theme-artboards.html` as `docs: glossary, theme decision record, plan and approved artboards`. Fix the artifact's Read-me sheet first (see "Facts that shaped the plan").

Open the PR with `gh pr create --repo bentsuuuuu/ai-wrapped --base main`. The repository is a fork, and without `--repo` the command may target the upstream project. In the body, list what the screenshots covered and any capture marked "canvas not compared". Code review: Opus 5.6, xhigh.

---

# PR 2: three Themes

```bash
git switch main && git pull && git switch -c feat/multi-theme
```

### Task 2.1: Font licences, token snapshots and the generator

**Files:**
- Create: `design-tokens/bensiriz.css`, `design-tokens/bentsu.css`, `design-tokens/pigrabb.css`, `scripts/themes/tokens.ts`, `scripts/themes/looks.ts`, `scripts/build-themes.ts`, `src/shared/themes.generated.ts` (output), `scripts/themes/themes.test.ts`
- Modify: `package.json` (`"build:themes": "bun scripts/build-themes.ts"`)
- Delete locally: `docs/design/generator/` (never committed)

**Step 1: Licences (checked on 2026-12-25).** All four fonts are under SIL OFL 1.1. Zen Maru Gothic, Fredoka and Geist declare no Reserved Font Name, so a subset may keep its name. IBM Plex reserves the name "Plex": ship only IBM's own files from the `IBM/plex` repository, byte for byte, and never subset, convert or rename them.

**Step 2: Snapshots.** Copy the three token files. First line of each: a comment with the source repository name, the source commit and the copy date. Do not write local paths.

| Snapshot | Source |
|---|---|
| `bensiriz.css` | `bensiriz-blog`, `src/styles/benz-art/tokens.css` |
| `bentsu.css` | `bentsu-blog`, `src/styles/bentsu-tokens.css` |
| `pigrabb.css` | `my-theme`, `tokens/colors_and_type.css` |

**Step 3: Move the generator.** `tokens.ts` moves unchanged. In `looks.ts`: delete the Classic branch, the `THEMES`/`CARD_COLORS` imports and the `GH` constant; read `design-tokens/<id>.css` relative to `import.meta.dir`; export `buildLooks(): Look[]` (the type from Task 1.7; the generator's `sources`, `gates` and similar fields are not written out). The derivation rules stay as approved:

- Roles: base `--bg-page`, surface `--bg-surface`, raised `--bg-elevated`, line `--border-subtle`, strong line `--border-strong`, text `--text-primary/secondary/tertiary`, radii `--radius-lg` and `--radius-md`.
- Story Palette for hue i: `[hue-500, next hue-300, third hue-300, hue-300]`. The accent is whichever of the hue's 300, 500 and 700 steps contrasts most with the base. Card frame: the three hues' 500 steps.
- Intensity and panel opacity: the values the approved artifact shows. The search picks the strongest backdrop that still passes the gate.

| Theme | Hues | Display font | Text font | Radius panel/control | Texture | Intensity L/D | Panel opacity L/D |
|---|---|---|---|---|---|---|---|
| bensiriz | primary, secondary, accent | Zen Maru Gothic 900 ×1.04 | Zen Maru Gothic | 24/16 | grain | .55/.45 | .65/.70 |
| bentsu | sky, pink, cyan | IBM Plex Sans 700 ×1.08 | IBM Plex Sans | 6/4 | grid | .70/.45 | .50/.75 |
| pigrabb | pink, rose, violet | Fredoka 700 ×1.08 | Geist | 20/12 | none | .30/.45 | .50/.95 |

Two parts of the type are not in the old generator, so add them to it:

- `LookPalette.colors` is the generator's `raw`, not `drawn`: the page applies the intensity itself. `soft` is whichever of the hue's 300 and 700 steps contrasts more with the base (BenSiriZ and Bentsu invert the scale in dark). If that fails 4.5:1 it is the accent, and if the accent fails too, `--text-secondary`.
- `card`, as the artifact draws it: base from base, an opaque face from raised, `strong` and `text` from text, an opaque `line` from the subtle line, `accent` from the first palette.

One Extra: PigRabb light's pink accent moves from `#c1558a` to `#b3487e`, or it fails the gate.

`build-themes.ts` writes `themes.generated.ts`: a header saying it is generated and by which command, then `export const LOOKS: readonly Look[] = […]`, in the order of `THEME_IDS`, light before dark, with fields in the order of the type so output is stable. Import the type with `import type`, because `themes.ts` imports this file. `LOOKS` never contains Classic.

**Step 4: Test**

```ts
test("the committed looks match the token snapshots", async () => {
  const file = await Bun.file(new URL("../../src/shared/themes.generated.ts", import.meta.url)).text();
  expect(render(buildLooks())).toBe(file);
});

test("generated colours are plain hex", async () => {
  // walk LOOKS; every string under a colour key matches /^#[0-9a-f]{6}$/
});
```

Compare the generated values with the artifact's token table by eye, once.

**Step 5: Commit** `feat: BenSiriZ, Bentsu and PigRabb looks from their token files`

### Task 2.2: Contrast gate

**Files:** Create `src/shared/contrast.ts` (move `contrast`, `mix` from the generator's `tokens.ts`; the generator imports them from here), `src/shared/contrastGate.test.ts`

One test per look, over the committed data, not over the generator's own result:

| Pair | Minimum |
|---|---|
| text on base; text on each palette colour mixed into base at `intensity` | 4.5 |
| text and muted text on the panel, over the worst backdrop colour | 4.5 |
| accent on base and on each mixed backdrop colour | 3 |
| `onSolid` on `solid`, `onAccent` on each accent | 4.5 |
| root `--w-accent` and `--w-soft` on base; warning and success colours on the panel | 4.5 |
| card strong text and both title gradient ends on the card face | 4.5 and 3 |

The warning and success row waits for `readable()`: add it to the gate in Task 2.4.

Classic is exempt by decision; assert that `CLASSIC` is not in `LOOKS` so the exemption is explicit. Confirm the test can fail: set one accent to the base colour, see it fail, and revert.

Commit `test: contrast gate for every themed look`.

### Task 2.3: Theme in the payload

**Files:** `src/shared/themes.ts`, `src/shared/shareData.ts` (414, ~829–875), `src/shared/wrappedInput.ts` (37, 158, 383), `src/site/public/schema.json`, tests beside them

**Step 1: Write the failing tests**

```ts
test("theme and variant survive a round trip", () => {
  const back = decodeShareData(encodeShareData({ ...payload, theme: "bentsu", variant: "dark" }))!;
  expect([back.theme, back.variant]).toEqual(["bentsu", "dark"]);
});

test("theme alone is light", () => {
  expect(decodeShareData(encodeShareData({ ...payload, theme: "bentsu" }))).toMatchObject({ theme: "bentsu", variant: "light" });
});

test("bad or Classic themes leave no trace in the payload", () => {
  for (const bad of [{ theme: "classic" }, { theme: "nope", variant: "dark" }, { theme: "bentsu", variant: "sepia" }, { theme: "<script>" }, { variant: "dark" }]) {
    const back = decodeShareData(encodeShareData({ ...payload, ...bad } as SharePayload))!;
    expect("theme" in back || "variant" in back).toBe(false);
  }
});

test("input with an unknown theme warns and still converts", () => {
  const result = convertInput({ ...input, theme: "nope" });
  expect(result.payload).toBeTruthy();
  expect(result.warnings.some((w) => w.startsWith("theme:"))).toBe(true);
});
```

**Step 2: Run**, expect FAIL. **Step 3: Implement**

```ts
// themes.ts
export const lookOf = (theme: unknown, variant: unknown): Look =>
  LOOKS.find((look) => look.theme === theme && look.variant === (variant ?? "light")) ?? CLASSIC;

/** What goes into a payload: nothing for Classic, so old and new payloads match. */
export const lookFields = (look: Look): { theme?: ThemeId; variant?: Variant } =>
  look === CLASSIC ? {} : { theme: look.theme, variant: look.variant };
```

`LOOKS` is the generated list. A list search cannot hit `__proto__`, unlike an object lookup.

In `normalizeSharePayload`, add `theme: rawTheme, variant: rawVariant` to the destructuring and spread `...lookFields(lookOf(rawTheme, rawVariant))` into the result. Without the destructuring, `...rest` would pass unknown values through.

In `convertInput`, copy both fields onto the draft and add a warning next to the `lang` one when `theme` is set but not in `THEME_IDS`, or `variant` is set but does not exist for that Theme.

In `schema.json`, add two optional properties with `enum`. The converter stays more lenient than the schema on purpose.

**Step 4: Run** `bun test`. Expected: PASS, and the payload snapshot from Task 1.2 unchanged. **Step 5: Commit** `feat: a wrapped can carry a theme and variant`

### Task 2.4: Apply a Look to the page

**Files:**
- Create: `src/wrapped/look.ts`, `src/wrapped/look.test.ts`, `src/wrapped/fonts/*.woff2`, `src/wrapped/fonts/OFL-*.txt`
- Modify: `src/wrapped/wrapped.css`, `WrappedShell.tsx`, `src/wrapped/primitives.tsx`, `src/wrapped/palettes.ts`, `src/site/share/SharePage.tsx`, `server/index.ts` (`renderShare`), `scripts/build-bundle.ts` (39, 63), and the inline background in `src/site/share/index.html`, `src/site/import/index.html`, `src/standalone/wrapped.html`, `src/mainview/index.html`

**Step 1: Fonts.** Download the Latin and Latin Extended woff2 files from Fontsource into an empty directory, check they are woff2 (`file *.woff2`), then copy: Zen Maru Gothic 500/700/900, Fredoka 600/700, Geist 400/600. IBM Plex Sans 400/600/700 does not come from Fontsource: use IBM's own split files, unmodified (`packages/plex-sans/fonts/split/woff2/IBMPlexSans-<weight>-Latin1|Latin2|Latin3.woff2`), with a `unicode-range` that matches what each file contains. Add `@font-face` rules with Fontsource's `unicode-range` and `font-display: swap`, so a page downloads only what it uses and other scripts fall through. Stacks end in today's stack: `"Zen Maru Gothic", "Archivo Wrapped", …`.

Measure `dist-site`'s standalone `wrapped.html` before and after (1,171,382 bytes today). It inlines fonts, so expect growth of a few hundred KB. Above 1.6 MB, drop Latin Extended from the standalone build and note it in the PR.

**Step 2: `lookVars(look)`** returns `{}` for Classic and otherwise the variables from Tasks 1.4 and 1.5:

| Variables | From |
|---|---|
| `--w-base`, `--w-scene-base`, `--w-scrim-rgb`, `--w-dim-rgb`, `--w-dim-2-rgb` | base |
| `--w-panel-rgb`, `--w-chip-rgb`, `--w-card-from-rgb`, `--w-card-to-rgb` | surface |
| `--w-raised-rgb`, `--w-dialog-rgb`, `--w-panel-solid` | raised |
| `--w-panel-alpha` | panel opacity |
| `--w-ink-rgb`, `--w-text`, `--w-strong`, `--w-tint` | text |
| `--w-text-2`, `--w-text-3`, `--w-line`, `--w-line-strong` | muted, faint, line, strong line |
| `--w-solid`, `--w-on-solid` | text, base |
| `--w-accent`, `--w-soft`, `--w-on-accent` | the first Story Palette's accent and soft; text or base, whichever contrasts more with that accent. Used outside stories: toasts, the published link, selection |
| `--w-lilac`, `--w-pearl` | the first palette's soft colour, surface |
| `--w-neutral` | muted |
| `--w-good`, `--w-warn` | Classic's colours passed through `readable()` against the panel (Task 2.6; create it here) |
| `--w-font`, `--w-font-display`, `--w-display-scale` | fonts |
| `--w-radius`, `--w-radius-scale`, `--w-radius-pill` | panel radius, panel radius / 28, control radius |
| `--w-shadow-strength` | 0.35 light, 1 dark |

`paletteVars` also sets `--w-on-accent` per story, because the three palettes have different accents.

Notes from the PR 1 review:

- `displayWeight` has no reader yet. Emit it as `--w-display-weight`, and let the rules that use `--w-font-display` read `font-weight: var(--w-display-weight, <today's value>)`. Classic does not set the variable.
- The repository names (`RepoName`) are drawn on a canvas in `look.card.strong` with `look.fontDisplay`, so `card.strong` must also be readable on the page's panels, and the font must be loaded before the canvas draws.
- The example data has no cost, repos, hours or portrait story, and the screenshots miss them. Capture `src/site/public/demo.txt` as well.

Test: Classic gives `{}`; every other look sets every `--w-*` colour variable declared in `:root` of `wrapped.css`, read from the file, minus a short allow-list written in the test; no value contains `oklch`, `var(` or `undefined`.

**Step 3: `useLook(look)`** in a `useLayoutEffect`: set the variables, `data-theme`, `data-variant` and `color-scheme` on `document.documentElement`, and `<meta name="theme-color">` if present. The cleanup restores the previous values. The dashboard and import page share the document with the shell, so leaving variables behind would theme them too.

`WrappedShell` uses `const look = lookOf(data.theme, data.variant)`. `instant` (print) uses the same path.

**Step 4: Story Palettes.** Add `storyPaletteOf(palette: LookPalette, base: string): StoryPalette` to `palettes.ts`. It builds the parts a `LookPalette` lacks: the CSS `fallback` over `base` and the shader `palette`, reusing `storyPalette()` with the base as a parameter. In `storyDefs`, when `look.palettes` is set, story i gets `look.palettes[i % look.palettes.length]`, mood-driven portrait included. The CSS `fallback` ends in `look.base` instead of `#0c0b10`.

**Step 5: Texture.** `[data-theme="bensiriz"]` grain and `[data-theme="bentsu"]` grid sit in one pseudo-element above the backdrop and below the text, with `pointer-events: none`. Classic's own grain rule stays as it is.

**Step 6: Page background.** Each HTML shell has an inline `html,body{background:#0c0b10}` that beats the layered rule in `wrapped.css`, so `<body>` would stay dark on light looks. In the four shells use `html{background:var(--w-base,#0c0b10)}body{background:transparent;margin:0}`.

The share page is also dark until JavaScript runs. `renderShare` already rewrites the HTML, so have it add `style="--w-base:<base>"` to `<html>` for themed shares. The value comes from `lookOf`, never from the payload. Links that carry the data in the hash and the downloaded file still start dark for a moment. Add a test that a light share's `<body>` is not dark, and check overscroll and print by eye.

**Step 7: Verify** `bun test && bun run typecheck`, Classic screenshots screenshots match. Commit `feat: apply a theme's colours, fonts and radii to the stories`

### Task 2.5: Backdrops on light paper

**Files:** `src/wrapped/scenes.tsx`, `src/wrapped/sceneShader.ts`, `src/wrapped/wrapped.css`, `WrappedShell.tsx`

**Step 1: Intensity.** Wrap each backdrop in `<div className="w-scene-ink" style={{ opacity: look.intensity }}>` over the base colour. Do not put the opacity on `.w-scene`; deck transitions animate that. This matches the gate's mixing model for every backdrop. For Classic, render no wrapper.

**Step 2: Light switches.** Pass `lightMode={look.variant === "light"}` to Aurora, DarkVeil, FaultyTerminal, Galaxy, LetterGlitch, LightTunnel, LineSpiral, Plasma, Prism, SideRays, SlicedWaves and Strands; `theme={look.variant}` to CrystalizedBall and GlowCursor. For themed looks the ball colour is the palette's first colour instead of `#5ba1f2`.

**Step 3: `halo` and `lanes`.** Both add light to `uBase` and then tone-map, which turns a light base grey or white. Add `uniform float uLight` and mix ink into the paper instead:

```glsl
// halo, before the dark path's additions
if (uLight > .5) {
  float ink = clamp(glow * .55 + rim, 0., 1.);
  vec3 paper = mix(uBase, uC2, .10 * exp(-length(p - vec2(.75, .45)) * 2.2));
  if (r < R) return mix(uBase, rc, .08 * smoothstep(R - .12, R, r) + .6 * rim);
  return mix(paper, rc, ink);
}

// lanes, before the dark path's col
if (uLight > .5) {
  float ink = (.12 + .75 * sheen) * mix(.7, 1., gap) * exp(-d * .12);
  return mix(uBase, c, clamp(ink, 0., 1.));
}
```

In `TAIL`, make the vignette `col *= 1. - .3 * (1. - uLight) * smoothstep(…)`. With `uLight` 0 every expression equals today's.

Add the base colour and `uLight` to the dependencies of `ShaderScene`'s effect (`scenes.tsx:40`), or the picker will not redraw these two. The snippets have not been compiled.

**Step 4: Blueprint and card sheen.** Blueprint's grid already uses `--w-ink-rgb` after Task 1.4, which gives dark lines on light paper; check that they read. For the sheen, `[data-variant="light"] .w-holo-card` uses `mix-blend-mode: multiply` with the frame colours at reduced opacity.

**Step 5: Verify.** `bg-*` screenshots for Classic: screenshots match. Look at all 18 backdrops on the three light looks. Commit `feat: backdrops and card sheen on light themes`

### Task 2.6: Logos and series colours on light looks

**Files:** `src/shared/contrast.ts`, `src/wrapped/brandIcons.tsx`, callers of `BRAND_COLORS`, `MODEL_COLORS` and `SOURCE_COLORS`

```ts
/** A data colour that reads on `base`: unchanged when it already does. */
export const readable = (color: string, base: string, ink: string, min = 3): string => {
  if (contrast(color, base) >= min) return color;
  if (saturation(color) < 0.12) return ink;          // near-white and grey marks
  for (let s = 0.1; s < 1; s += 0.1) {
    const next = mix(ink, color, s);
    if (contrast(next, base) >= min) return next;
  }
  return ink;
};
```

`saturation` does not exist yet: `(max − min) / max` over the RGB channels. Callers of `BRAND_COLORS` include `server/ogCard.ts:10`.

For `BRAND_COLORS` use only the near-white rule, so coloured logos keep their exact colour (decision B). Series colours use the whole function (decision C).

Apply it only when `look.variant === "light"`, against the panel colour. Dark looks and Classic keep the exact colours. Test: every series colour reaches 3:1 on each light look; a coloured logo is unchanged; list coloured logos under 3:1 in the PR; `#e8e8e8` becomes the ink; a saturated colour keeps its hue within a few degrees; Classic returns the input unchanged.

Commit `feat: keep logos and chart colours readable on light themes`

### Task 2.7: Summary card, saved image and OG card

**Files:** `WrappedStories.tsx` (from 1488), `src/wrapped/shareImage.ts`, `server/ogCard.ts`, `server/fonts/*.ttf`, `server/fonts/OFL-*.txt`, `Dashboard.tsx` (97–140)

**Step 1: Card frame.** A themed look sets `--c1..--c3` to `look.frame`. The card type stays visible through its badge; rarity is unchanged. One helper, `cardColors(data, look)`, in `src/shared/cardStyle.ts`, used by the page and the server.

**Step 2: Canvas.** `renderSummaryCanvas(data)` reads the look from the payload: base, palette, inks, title gradient, frame, fonts. Await `document.fonts.load(…)` for the Theme's faces before drawing, or the canvas silently uses a fallback.

**Step 3: OG card fonts.** Add TTFs to `server/fonts` with licences, one file per weight covering Latin and Latin Extended together, because resvg does not combine two files. Fontsource ships the two ranges separately, so subset the upstream TTF with `pyftsubset` and record the command in `server/fonts/README.md`. IBM Plex Sans is the exception (reserved name): ship IBM's complete TTFs unmodified (`packages/plex-sans/fonts/complete/ttf`, about 208 KB per weight). Page and server ship the same weights: Zen Maru Gothic 500/700/900, IBM Plex Sans 400/500/600/700, Fredoka 600/700, Geist 400/500/600. Remove any weight that nothing asks for. resvg needs `font-weight` as well as `font-family` for these. Load a Theme's fonts only when a card needs them.

Pick the family per string, because resvg drops text it has no glyphs for:

```ts
/** Characters in the subset we ship (illustrative). Anything else goes to the next font in the order. */
const LATIN = /^[\u0000-\u024f\u1e00-\u1eff\u02bb-\u02dc\u2000-\u206f\u20ac\u2122\u2191\u2193\u2212\u2215]*$/;
const face = (text: string, themed: Face, classic: Face): Face => (LATIN.test(text) ? themed : classic);
```

Take the characters from each shipped font file, not from this snippet: they differ per font (see the note on decision D). Test that each font has a glyph for every character the check lets through. A name with ğ or ş, or in Cyrillic, therefore uses IBM Plex Sans on every themed look.

**Step 4: Widths.** `wideWidth`, `typeWidth` and `rarityWidth` are tuned to AW Wide. For themed looks measure with resvg, as `measureTitle` already does.

**Step 5: Tests**

- The Classic snapshot from Task 1.2 is unchanged.
- Each of the 6 looks renders a PNG 1200 px wide.
- For each look, a card with a Russian, a Japanese and a Turkish name: rendering with the name and with an empty name gives different bytes, so the name was drawn. For Turkish and Russian, also assert that the SVG names IBM Plex Sans in all six looks. No shipped font has Japanese, so assert the AW font there, the same empty boxes as Classic.
- No text runs past the card edge for the longest type and rarity labels.

**Step 6: Local app.** In `runShare`, skip the JPEG when the look is not Classic (`image` stays undefined). The server then renders `/og/<id>.png`. The "save image" action still uses the canvas.

**Step 7: Commit** `feat: summary card, saved image and link preview follow the theme`

### Task 2.8: Theme picker

**Files:**
- Create: `src/wrapped/ThemePicker.tsx`
- Modify: `WrappedShell.tsx` (props, top bar at 607), `src/site/import/ImportPage.tsx`, `Dashboard.tsx`, `src/wrapped/i18n/*.ts` (all 12)

`WrappedShell` gets an optional `onLook?: (look: Look) => void`. The picker button shows only when it is set, next to the sound button. `SharePage` never passes it, so viewers get no picker.

The picker is a `role="dialog"` popover with a `radiogroup` of the 7 looks. Each option shows the Theme name, the Variant, and a swatch of base, text and three palette colours. Arrow keys move, Enter picks, Escape closes and returns focus. It carries the `.w-menu` class so taps inside do not turn the page, and stories pause while it is open. Theme names are not translated; add `theme.open`, `theme.title`, `theme.light` and `theme.dark` to every locale.

What each surface does on a change:

| Surface | On change |
|---|---|
| Import page | Update **both** `view.payload` and `view.input` (when set), and clear `published`. Saving the HTML file uses `input`, publishing uses `payload`; a published link keeps its old theme, so the button must offer publishing again. The delete token is already stored |
| Dashboard | Merge the fields into the payload it renders and shares; remember the choice in `localStorage` as `aiw-local-theme`, following `SHOW_REPOS_KEY` |

One helper avoids three versions of the patch:

```ts
/** `value` with the look's fields set, and none left over for Classic. */
export const withLook = <T extends object>(value: T, look: Look): T => {
  const { theme: _t, variant: _v, ...rest } = value as T & { theme?: unknown; variant?: unknown };
  return { ...rest, ...lookFields(look) } as T;
};
```

Tests: `withLook` sets, replaces and removes the fields; `i18n.test.ts` passes for the new keys.

Extend `scripts/e2e.ts`: open an import link → pick Bentsu dark → `data-theme` is `bentsu` → publish → the share page has `data-theme="bentsu"` and no picker → `/og/<id>.png` returns 200 → change to PigRabb light → the publish button offers a new link → the first link is still Bentsu.

Commit `feat: pick a theme before sharing`

### Task 2.9: Measure contrast on real pixels

**Files:** Create `scripts/contrast-shots.ts`; modify `src/shared/themes.ts` if a backdrop needs dimming

The gate in Task 2.2 checks a colour model. This checks what the browser draws. Reuse the harness from Task 1.1: for each of the 6 looks and 18 backdrops, and for each of the 3 palettes, hide the text layer, capture at three points in time, and compute the contrast of the text and accent colours against every pixel in the area text can occupy.

Report the 1st percentile per look and backdrop. Pass: text ≥ 4.5 and accent ≥ 3. For a backdrop that fails, add a factor in one table, `BACKDROP_DIM: Partial<Record<SceneBackground, number>>`, multiplied into the intensity for light or dark looks, and run again. Do not change the approved base intensity for the other backdrops.

All combinations are 6 × 18 × 3 × 3 = 972 captures. Use one page per look and switch backdrop and palette inside it instead of reloading, and capture at half size. Run one palette per look first, then all three for any backdrop within 20% of a limit. Time the first look before running the rest. It is a script, not part of `bun test`: CI has no browser. Paste the result table into the PR.

Commit `test: measure contrast on rendered backdrops`

### Task 2.10: CLI flags and docs

**Files:** `bin/cli.ts` (flags), `src/bun/headless.ts` (57, 222, 228: builds the payload), `src/site/public/agents.md`, `skills/ai-wrapped/SKILL.md`, `README.md`, `scripts/bundle/README.md`, `src/site/public/examples/full.json` only if the example should show a theme

Add `--theme <id>` and `--variant <light|dark>` to `share` and `view`. The flags win over `theme` in the notes file. `encodeShareData` does not normalise, so write `lookFields(lookOf(theme, variant))` into the payload, not the raw flags. An unknown value prints the valid ids and exits 1: a person typing a flag wants to know, unlike a payload that must always render.

Docs state the ids, that `variant` defaults to light, that Classic is dark only, and that a published link cannot change its theme. Agents should offer a theme only when the user asks about looks. If `full.json` changes, the snapshots from Task 1.2 change too, so use a separate example for the theme.

`schemaDocs.test.ts` must pass. Docs: Sonnet 5.6, high. Commit `feat: --theme and --variant for share and view` and `docs: themes for people and agents`

### Task 2.11: Final check and PR

```bash
bun run typecheck && bun run build:themes && git diff --exit-code src/shared/themes.generated.ts
bun run build:web && bun test && bun run test:e2e
bun scripts/shots.ts .shots/now && bun scripts/shots.ts --compare .shots/baseline .shots/now
bun scripts/contrast-shots.ts
docker build -t ai-wrapped-theme-check .
```

Regenerate `.shots/baseline` from `main` first. The only allowed Classic difference is the new picker button on creator surfaces; list those captures by name.

Then compare the 7 looks with the artboards by eye, in BrowserOS neo: intro, a chart story, the summary card, the OG image, on desktop and mobile widths, and one print preview.

Open the PR, again with `--repo bentsuuuuu/ai-wrapped --base main`. Security review covers one point in particular: the theme fields are the only new untrusted input, and they reach HTML and SVG only as ids matched against a fixed list. Code review and security review: Opus 5.6, xhigh.

---

## Risks

| Risk | Handling |
|---|---|
| WebGL captures are not fully repeatable | Task 1.1 Step 2 measures the noise first and compares within it; unstable canvases are named and checked by eye. A colour drift smaller than the noise could pass, so Task 1.4 also compares the CSS text |
| The model passes the gate but real backdrops do not | Task 2.9 measures pixels; per-backdrop dimming |
| Standalone file grows | Measured in Task 2.4, with a limit and a fallback |
| Old server, new client during a deploy | An older server passes unknown fields through and renders the Classic preview. That preview is stored and does not repair itself; deploy the server before publishing the npm package if the pipeline allows it |
| Old share links | No `theme` field means Classic, covered by snapshots and screenshots |

## Rollback

PR 1 has no data effect; revert it. After PR 2, reverting leaves shares whose payload has theme fields: the old code ignores them and renders Classic. The link preview does not follow: its PNG is stored in `shares.card` and served as immutable for a year. On rollback, clear `shares.card` for themed shares (ask the owner before touching the production database). Copies already cached by the CDN or by chat apps stay themed.

## Who does what

| Work | Model | Effort |
|---|---|---|
| Code tasks | Opus 5.6 | medium |
| Task 2.10 docs | Sonnet 5.6 | high |
| Commits and PRs | Haiku 5.5 | high |
| Code and security review | Opus 5.6 | xhigh |

Tasks run in order within a PR, one worker at a time: most of them touch `wrapped.css`, `WrappedShell.tsx` or `themes.ts`. In PR 2, Task 2.10 can run beside 2.9.
