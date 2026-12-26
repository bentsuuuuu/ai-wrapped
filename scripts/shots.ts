// Deterministic screenshots of every story, backdrop and page, to prove a refactor changes no pixel.
// Needs `bun run build:web` and a Chromium for Playwright (`bunx playwright install chromium`).
//
//   bun scripts/shots.ts .shots/<name>                   capture (SHOTS=<regex> only matching pages, for quick checks)
//   LOOK=bentsu-dark bun scripts/shots.ts .shots/<name>  only the pages that follow a theme, in that look, into .shots/<name>/bentsu-dark
//   bun scripts/shots.ts --noise .shots/a .shots/b ...   classify each capture from runs of the same code
//   bun scripts/shots.ts --compare .shots/a .shots/b     exit 1 if b differs from a by more than that noise

import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, relative, resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { decodeShareData, encodeShareData, SCENE_BACKGROUNDS, type SharePayload } from "../src/shared/shareData";
import { CLASSIC, lookOf } from "../src/shared/themes";
import { compressedImportLink, convertInput } from "../src/shared/wrappedInput";
import { storyDefs, type StoryDef } from "../src/wrapped/WrappedStories";

const root = join(import.meta.dir, "..");
const shotsDir = join(root, ".shots");
const noiseFile = join(shotsDir, "noise.json");
export const T0 = Date.parse("2026-01-15T12:00:00Z");
export const VIEWPORTS = { desktop: { width: 1440, height: 900 }, phone: { width: 390, height: 844 } };
/** Pages captured at once. More is not faster on an M2: the GPU is the limit. */
const WORKERS = 4;
const MAX_LOADS = 6;
/** Differences above this are visible, so they are never accepted as noise. */
const MAX_CHANNEL = 4;
/** Real noise is a few pixels. More means the captures came from different code. */
const MAX_PIXELS = 50;

interface Diff {
  pixels: number;
  channel: number;
}
type Noise = Record<string, { class: "exact" | "noisy" | "unstable" } & Diff>;

/* ---- cleanup, also on Ctrl-C and on errors ---- */

const cleanups: Array<() => unknown> = [];
let cleaning: Promise<void> | undefined;
/** Safe to call twice (Ctrl-C while already finishing): both callers wait for the same work. */
export const cleanup = () =>
  (cleaning ??= (async () => {
    for (let undo = cleanups.pop(); undo; undo = cleanups.pop()) {
      try {
        await undo();
      } catch (error) {
        console.error(`cleanup: ${error instanceof Error ? error.message : error}`);
      }
    }
  })());
for (const [signal, code] of [["SIGHUP", 129], ["SIGINT", 130], ["SIGTERM", 143]] as const) {
  process.on(signal, () => void cleanup().finally(() => process.exit(code)));
}

/**
 * Playwright's headless Chromium, copied once to the system temp folder. Every page starts processes
 * from that binary, and page loads time out when PLAYWRIGHT_BROWSERS_PATH is on a slow disk.
 */
export const localChromium = (): string | undefined => {
  const installed = chromium.executablePath().match(/^(.*)[\\/]chromium-(\d+)[\\/]/);
  if (!installed) return undefined;
  const source = join(installed[1], `chromium_headless_shell-${installed[2]}`);
  // Undefined lets Playwright report the missing browser and how to install it.
  if (!existsSync(source)) return undefined;
  const copy = join(tmpdir(), `aiw-chromium-${installed[2]}`);
  if (!existsSync(copy)) {
    const partial = mkdtempSync(`${copy}-`);
    cleanups.push(() => rmSync(partial, { recursive: true, force: true }));
    cpSync(source, partial, { recursive: true, verbatimSymlinks: true });
    renameSync(partial, copy);
  }
  // The name is predictable, and in a shared temp folder another user could have put a program there.
  const uid = process.getuid?.();
  if (uid !== undefined && lstatSync(copy).uid !== uid) throw new Error(`${copy} belongs to another user, so its browser is not run: remove it or set TMPDIR to a private folder`);
  const [binary] = new Bun.Glob("*/{chrome-headless-shell,headless_shell}{,.exe}").scanSync(copy);
  return binary && join(copy, binary);
};

export const launch = async (): Promise<Browser> => {
  const browser = await chromium.launch({
    executablePath: localChromium(),
    args: [...(process.platform === "darwin" ? ["--use-angle=metal"] : []), "--enable-gpu", "--ignore-gpu-blocklist", "--disable-gpu-vsync", "--disable-frame-rate-limit"],
    handleSIGHUP: false,
    handleSIGINT: false,
    handleSIGTERM: false,
  });
  cleanups.push(() => browser.close());
  return browser;
};

/* ---- capture ---- */

export const listLazyChunks = (): string[] =>
  readdirSync(join(root, "src/wrapped/rb"))
    .filter((file) => file.endsWith(".tsx"))
    .concat("BotAvatar.tsx")
    .flatMap((file) => [...new Bun.Glob(`assets/${basename(file, ".tsx")}-*.js`).scanSync(join(root, "dist-site"))])
    .map((file) => `/${file}`);

export const startServer = async (): Promise<string> => {
  const site = join(root, "dist-site/index.html");
  const built = existsSync(site) ? statSync(site).mtimeMs : 0;
  for (const file of [...new Bun.Glob("src/**/*").scanSync(root), "vite.site.config.ts", "package.json", "bun.lock"]) {
    if (!file.includes(".test.") && statSync(join(root, file)).mtimeMs > built) throw new Error(`dist-site is older than ${file}: run bun run build:web`);
  }

  const tmp = mkdtempSync(join(tmpdir(), "aiw-shots-"));
  cleanups.push(() => rmSync(tmp, { recursive: true, force: true }));
  // Serve a copy: a rebuild during the run cannot mix two builds, and the repo may be on a slow disk.
  cpSync(join(root, "dist-site"), join(tmp, "site"), { recursive: true });

  // Another process can take the free port before the server does, so try more than one.
  let error = "";
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const probe = Bun.serve({ port: 0, fetch: () => new Response() });
    const port = probe.port;
    await probe.stop(true);
    const origin = `http://127.0.0.1:${port}`;
    const server = Bun.spawn(["bun", join(root, "server/index.ts")], {
      env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", DATA_DIR: tmp, PUBLIC_ORIGIN: origin, STATIC_DIR: join(tmp, "site"), RATE_LIMIT_PER_HOUR: "1000" },
      stdout: "ignore",
      stderr: Bun.file(join(tmp, "server.log")),
    });
    cleanups.push(async () => {
      server.kill();
      await server.exited;
    });
    for (let i = 0; i < 200 && server.exitCode === null; i += 1) {
      if (await fetch(`${origin}/healthz`).then((r) => r.ok).catch(() => false)) return origin;
      await Bun.sleep(100);
    }
    error = await Bun.file(join(tmp, "server.log")).text();
    console.log(`the server did not start on port ${port}`);
  }
  throw new Error(`the server did not start:\n${error}`);
};

/** Runs in the page before any script: fixed randomness and clock, and a record of the WebGL contexts. */
const freeze = (t0: number) => {
  let seed = 1;
  Math.random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  performance.now = () => Date.now() - t0;
  // Playwright's frame timestamps start 1-2 ms apart from page to page, which moves every animation.
  const nextFrame = window.requestAnimationFrame;
  window.requestAnimationFrame = (callback) => nextFrame(() => callback(performance.now()));
  window.print = () => {};
  // The music fills its noise buffers from Math.random, one call per sample, so the rate of the audio
  // output in use would decide which numbers the backdrops get next.
  const Audio = window.AudioContext;
  window.AudioContext = class extends Audio {
    constructor() {
      super({ sampleRate: 44_100 });
    }
  };
  const contexts: WebGLRenderingContext[] = [];
  let refused = 0;
  const getContext = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, ...args: unknown[]) => unknown;
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: unknown[]) {
    const context = getContext.apply(this, args);
    if (String(args[0]).startsWith("webgl")) {
      if (context) contexts.push(context as WebGLRenderingContext);
      else refused += 1;
    }
    return context;
  } as typeof HTMLCanvasElement.prototype.getContext;
  Object.assign(window, {
    __webgl: () => {
      const shown = contexts.filter((gl) => (gl.canvas as HTMLCanvasElement).isConnected);
      return { live: shown.filter((gl) => !gl.isContextLost()).length, broken: refused + shown.filter((gl) => gl.isContextLost()).length };
    },
  });
};

export interface ShotPage {
  page: Page;
  /** Moves the frozen clock in 100 ms jumps, letting the real browser catch up after each one. */
  step: (ms: number) => Promise<void>;
  open: (url: string) => Promise<void>;
  scrollTo: (top: number) => Promise<void>;
  click: (selector: string, index?: number) => Promise<void>;
}

export const openPage = async (browser: Browser, viewport: { width: number; height: number }, lazyChunks: string[]): Promise<ShotPage> => {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1, colorScheme: "dark", reducedMotion: "no-preference", locale: "en-US", timezoneId: "UTC" });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  let loading = 0;
  page.on("request", () => (loading += 1));
  page.on("requestfinished", () => (loading -= 1));
  page.on("requestfailed", () => (loading -= 1));

  // Keep the browser's own frame callback; clock.install replaces the global one.
  await page.addInitScript(() => Object.assign(window, { __frame: window.requestAnimationFrame.bind(window) }));
  await page.clock.install({ time: T0 });
  await page.clock.pauseAt(T0 + 1000);
  await page.addInitScript(freeze, T0);
  // CSS animations and transitions run on the browser's clock, and the shell measures elements while
  // they move. Stop that clock too; step() moves each animation along.
  const devtools = await context.newCDPSession(page);
  await devtools.send("Animation.enable");
  await devtools.send("Animation.setPlaybackRate", { playbackRate: 0 });

  // Backdrops count frames since they mounted, and mount after their chunk arrives and an
  // IntersectionObserver fires. Both happen in real time, so the clock waits for them.
  const settle = async () => {
    for (const deadline = Date.now() + 20_000; Date.now() < deadline; await Bun.sleep(10)) {
      if (loading > 0) continue;
      await page.evaluate(async () => {
        const frame = (window as unknown as { __frame: typeof requestAnimationFrame }).__frame;
        for (let i = 0; i < 4; i += 1) await new Promise((done) => frame(done));
      });
      if (loading === 0) return;
    }
    throw new Error("the page did not settle");
  };
  const step = async (ms: number) => {
    for (let t = 0; t < ms; t += 100) {
      await page.evaluate(() => {
        for (const animation of document.getAnimations()) {
          if (animation.timeline !== document.timeline || animation.playState !== "running") continue;
          const next = Number(animation.currentTime ?? 0) + 100;
          if (next >= Number(animation.effect?.getComputedTiming().endTime)) animation.finish();
          else animation.currentTime = next;
        }
      });
      await page.clock.fastForward(100);
      await settle();
    }
  };
  return {
    page,
    step,
    open: async (url) => {
      await page.goto(url, { waitUntil: "networkidle" });
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      // With every lazy component loaded, a scene mounts in the same step on every run.
      await page.evaluate((urls) => Promise.all(urls.map((url) => import(url))).then(() => undefined), lazyChunks);
      await settle();
      await step(500);
    },
    scrollTo: async (top) => {
      await page.evaluate((y) => window.scrollTo({ top: y, behavior: "instant" }), top);
      await settle();
    },
    // locator.click() waits for frames that never come while the clock is frozen.
    click: async (selector, index = 0) => {
      await page.evaluate(
        ([css, i]) => {
          const node = document.querySelectorAll<HTMLElement>(css)[i];
          if (!node) throw new Error(`nothing matches ${css} [${i}]`);
          node.click();
        },
        [selector, index] as const,
      );
      await settle();
    },
  };
};

/** The theme fields for LOOK=<theme>-<variant>; none for Classic. */
const lookFromEnv = (): { theme?: string; variant?: string } => {
  if (!process.env.LOOK) return {};
  const [theme, variant] = process.env.LOOK.split("-");
  const look = lookOf(theme, variant);
  // An unknown look renders Classic, which would pass for a themed capture.
  if (look === CLASSIC || process.env.LOOK !== `${look.theme}-${look.variant}`) throw new Error(`LOOK=${process.env.LOOK} is not a look, use for example bentsu-dark`);
  return { theme: look.theme, variant: look.variant };
};

interface Shot {
  name: string;
  /** Capture every screen of a long page. Full-page screenshots are re-tiled while they are taken, which is not repeatable. */
  scroll?: boolean;
  /** The blueprint backdrop is CSS only. */
  noWebgl?: boolean;
  /** Always Classic, so left out when LOOK is set. */
  classicOnly?: boolean;
  prepare: (shot: ShotPage) => Promise<void>;
}

const planShots = async (origin: string): Promise<Shot[]> => {
  const look = lookFromEnv();
  const input = { ...(await Bun.file(join(root, "src/site/public/examples/full.json")).json()), ...look };
  const { payload } = convertInput(input, new Date(T0));
  if (!payload) throw new Error("examples/full.json does not convert");
  const stories = storyDefs(payload, CLASSIC);
  const link = await compressedImportLink(input, origin);

  // The only wrapped with the cost, repos, hours and portrait stories.
  const demo = decodeShareData((await Bun.file(join(root, "src/site/public/demo.txt")).text()).trim());
  if (!demo) throw new Error("demo.txt does not decode");
  const demoStories = storyDefs(demo, CLASSIC);

  const publish = async (data: SharePayload): Promise<string> => {
    const response = await fetch(`${origin}/api/share`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ payload: encodeShareData(data) }),
    });
    const { url } = (await response.json()) as { url?: string };
    if (!url) throw new Error(`publishing failed: HTTP ${response.status}`);
    return url;
  };
  const shareUrl = await publish(payload);
  const demoUrl = await publish({ ...demo, ...look } as SharePayload);

  const start = async ({ step, open, click }: ShotPage, url: string) => {
    await open(url);
    await click(".w-gate .w-gate-quiet");
    await step(200);
  };
  const story = (id: string, url: string, defs: StoryDef[] = stories) => async (shot: ShotPage) => {
    await start(shot, url);
    const index = defs.findIndex((def) => def.id === id);
    await shot.click(".w-progress > button", index);
    await shot.step(2700);
    const active = await shot.page.evaluate(() => [...document.querySelectorAll(".w-progress > *")].findIndex((n) => n.getAttribute("data-state") === "active"));
    if (active !== index) throw new Error(`story ${active} is open instead of ${index} (${id})`);
  };

  return [
    ...stories.map((def): Shot => ({ name: `story-${def.id}`, prepare: story(def.id, link) })),
    ...demoStories.map((def): Shot => ({ name: `demo-${def.id}`, prepare: story(def.id, demoUrl, demoStories) })),
    ...(await Promise.all(
      SCENE_BACKGROUNDS.map(async (background): Promise<Shot> => {
        const highlights = { ...input.slides?.highlights, background };
        const url = await compressedImportLink({ ...input, slides: { ...input.slides, highlights } }, origin);
        return { name: `bg-${background}`, noWebgl: background === "blueprint", prepare: story("highlights", url) };
      }),
    )),
    { name: "gate", prepare: ({ open }) => open(link) },
    {
      name: "share-page",
      prepare: async (shot) => {
        await start(shot, shareUrl);
        await shot.step(2500);
      },
    },
    {
      name: "share-print",
      scroll: true,
      prepare: async ({ page, step, open }) => {
        await open(`${shareUrl}?download=pdf`);
        // Navigation drops the emulated medium, so set it now; ?download=pdf already chose the print layout.
        await page.emulateMedia({ media: "print" });
        if (!(await page.evaluate(() => matchMedia("print").matches))) throw new Error("the page is not in print mode");
        await step(2500);
      },
    },
    {
      name: "landing",
      classicOnly: true,
      scroll: true,
      prepare: async ({ page, step, open, scrollTo }) => {
        await open(`${origin}/`);
        // Sections appear when they scroll into view.
        const height = await page.evaluate(() => document.documentElement.scrollHeight);
        for (let y = 0; y < height; y += 400) {
          await scrollTo(y);
          await step(100);
        }
        await scrollTo(0);
        await step(2500);
      },
    },
    {
      name: "import-form",
      classicOnly: true,
      prepare: async ({ open, step }) => {
        await open(`${origin}/import`);
        await step(2500);
      },
    },
    {
      name: "publish-dialog",
      prepare: async (shot) => {
        await start(shot, link);
        await shot.step(2500);
        await shot.click(".w-topbar .w-pill-solid");
        await shot.step(500);
        if ((await shot.page.locator(".w-dialog").count()) !== 1) throw new Error("the publish dialog did not open");
      },
    },
  ];
};

const capture = async (dir: string) => {
  lookFromEnv();
  const outDir = join(dir, process.env.LOOK ?? "");
  // The folder is emptied first, so only accept one that belongs to this script.
  if (relative(shotsDir, outDir).startsWith("..") || outDir === shotsDir) throw new Error("the output folder must be inside .shots/");
  const started = Date.now();
  const origin = await startServer();
  const lazyChunks = listLazyChunks();
  const browser = await launch();

  const probe = await browser.newPage();
  const renderer = await probe.evaluate(() => {
    const gl = document.createElement("canvas").getContext("webgl2");
    return gl ? String(gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info")?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)) : null;
  });
  await probe.close();
  if (!renderer || /swiftshader/i.test(renderer)) throw new Error(`no GPU rendering (${renderer ?? "no WebGL"})`);
  console.log(renderer);

  const only = new RegExp(process.env.SHOTS ?? "");
  // --compare refuses folders with different file names, so a themed capture never passes for a Classic one.
  const prefix = process.env.LOOK ? `${process.env.LOOK}-` : "";
  const queue = (await planShots(origin))
    .filter((shot) => !process.env.LOOK || !shot.classicOnly)
    .flatMap((shot) => Object.entries(VIEWPORTS).map(([size, viewport]) => ({ ...shot, viewport, name: `${shot.name}@${size}` })))
    .filter((shot) => only.test(shot.name));
  const total = queue.length;
  if (total === 0) throw new Error("SHOTS matches no page");
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  /** One fresh load of a page: file name to PNG. */
  const load = async (shot: (typeof queue)[number]): Promise<Map<string, Buffer>> => {
    const opened = await openPage(browser, shot.viewport, lazyChunks);
    try {
      await shot.prepare(opened);
      const empty = await opened.page.evaluate(() => [...document.querySelectorAll(".w-scene > .absolute")].filter((scene) => scene.childElementCount === 0).length);
      if (empty > 0) throw new Error(`${empty} backdrops are not mounted`);
      const webgl = await opened.page.evaluate(() => (window as unknown as { __webgl: () => { live: number; broken: number } }).__webgl());
      if (webgl.broken > 0 || (webgl.live === 0 && !shot.noWebgl)) throw new Error(`WebGL is missing (${webgl.live} live, ${webgl.broken} broken contexts)`);

      const images = new Map<string, Buffer>();
      const height = shot.viewport.height;
      const screens = shot.scroll ? Math.ceil((await opened.page.evaluate(() => document.documentElement.scrollHeight)) / height) : 1;
      for (let i = 0; i < screens; i += 1) {
        if (i > 0) {
          await opened.scrollTo(i * height);
          await opened.step(500);
        }
        const file = `${prefix}${shot.name}${shot.scroll ? `-${String(i + 1).padStart(2, "0")}` : ""}`;
        images.set(file, await opened.page.screenshot({ animations: "disabled" }));
      }
      return images;
    } finally {
      await opened.page.context().close();
    }
  };

  // Now and then the GPU rounds a few pixels of a page one level differently. Any page can be hit,
  // so keep an image only once two separate loads agree on every byte of it.
  const failed: string[] = [];
  let saved = 0;
  const work = async () => {
    for (let shot = queue.shift(); shot; shot = queue.shift()) {
      try {
        const loads = [await load(shot), await load(shot)];
        const agreed = (file: string) => loads.map((images) => images.get(file)).find((image, i, all) => image && all.some((other, k) => k > i && other?.equals(image)));
        const files = [...loads[0].keys()];
        while (files.some((file) => !agreed(file))) {
          if (loads.length === MAX_LOADS) throw new Error(`no two of ${MAX_LOADS} loads are identical`);
          loads.push(await load(shot));
        }
        if (loads.length > 2) console.log(`  ${shot.name}: ${loads.length} loads`);
        for (const file of files) await Bun.write(join(outDir, `${file}.png`), agreed(file)!);
        saved += files.length;
      } catch (error) {
        failed.push(shot.name);
        console.log(`✗ ${shot.name}: ${String(error instanceof Error ? error.message : error).split("\n")[0]}`);
      }
    }
  };
  await Promise.all(Array.from({ length: WORKERS }, work));
  console.log(`${saved} captures of ${total - failed.length}/${total} pages in ${relative(root, outDir)}, ${((Date.now() - started) / 1000).toFixed(1)} s`);
  if (failed.length > 0) process.exitCode = 1;
};

/* ---- compare ---- */

const listShots = (dir: string): string[] => {
  const names = readdirSync(dir).filter((file) => file.endsWith(".png")).map((file) => basename(file, ".png"));
  if (names.length === 0) throw new Error(`no captures in ${dir}`);
  return names.sort();
};

/** Null when the files are byte-identical. */
const diffShots = async (page: Page, name: string, a: string, b: string): Promise<Diff | null> => {
  const files = await Promise.all([a, b].map(async (dir) => Buffer.from(await Bun.file(join(dir, `${name}.png`)).arrayBuffer())));
  if (files[0].equals(files[1])) return null;
  return page.evaluate(
    async (sources) => {
      const [x, y] = await Promise.all(
        sources.map(async (source) => {
          const image = new Image();
          image.src = `data:image/png;base64,${source}`;
          await image.decode();
          const canvas = new OffscreenCanvas(image.width, image.height);
          const context = canvas.getContext("2d")!;
          context.drawImage(image, 0, 0);
          return context.getImageData(0, 0, image.width, image.height);
        }),
      );
      if (x.width !== y.width || x.height !== y.height) return { pixels: Math.max(x.width * x.height, y.width * y.height), channel: 255 };
      let pixels = 0;
      let channel = 0;
      for (let i = 0; i < x.data.length; i += 4) {
        let worst = 0;
        for (let c = 0; c < 4; c += 1) worst = Math.max(worst, Math.abs(x.data[i + c] - y.data[i + c]));
        if (worst > 0) pixels += 1;
        channel = Math.max(channel, worst);
      }
      return { pixels, channel };
    },
    files.map((file) => file.toString("base64")),
  );
};

const requireSameNames = (dirs: string[]): string[] => {
  const lists = dirs.map(listShots);
  const all = [...new Set(lists.flat())].sort();
  const missing = dirs.flatMap((dir, i) => all.filter((name) => !lists[i].includes(name)).map((name) => `${name} is missing in ${dir}`));
  if (missing.length > 0) throw new Error(missing.join("\n"));
  return all;
};

const measureNoise = async (dirs: string[]) => {
  const names = requireSameNames(dirs);
  const page = await (await launch()).newPage();
  const noise: Noise = {};
  for (const name of names) {
    const worst: Diff = { pixels: 0, channel: 0 };
    let identical = true;
    for (let i = 0; i < dirs.length; i += 1) {
      for (let j = i + 1; j < dirs.length; j += 1) {
        const diff = await diffShots(page, name, dirs[i], dirs[j]);
        if (!diff) continue;
        identical = false;
        worst.pixels = Math.max(worst.pixels, diff.pixels);
        worst.channel = Math.max(worst.channel, diff.channel);
      }
    }
    noise[name] = { class: identical ? "exact" : worst.channel <= MAX_CHANNEL && worst.pixels <= MAX_PIXELS ? "noisy" : "unstable", ...worst };
    if (!identical) console.log(`${noise[name].class} ${name}: ${worst.pixels} px, channel ${worst.channel}`);
  }
  await Bun.write(noiseFile, `${JSON.stringify(noise, null, 2)}\n`);
  const count = (kind: string) => Object.values(noise).filter((entry) => entry.class === kind).length;
  console.log(`${count("exact")} exact, ${count("noisy")} noisy, ${count("unstable")} unstable`);
  if (count("unstable") > 0) process.exitCode = 1;
};

const compare = async (a: string, b: string) => {
  const names = requireSameNames([a, b]);
  if (!existsSync(noiseFile)) throw new Error("no .shots/noise.json: capture unchanged code three times, then run --noise");
  const noise = (await Bun.file(noiseFile).json()) as Noise;
  const page = await (await launch()).newPage();
  let failures = 0;
  for (const name of names) {
    const diff = await diffShots(page, name, a, b);
    if (!diff) continue;
    // A capture that was never measured, or is unstable, gets no allowance.
    const allowed = noise[name]?.class === "noisy" ? { ...noise[name], pixels: Math.min(noise[name].pixels, MAX_PIXELS) } : { pixels: 0, channel: 0 };
    const ok = noise[name]?.class === "noisy" && diff.pixels <= allowed.pixels && diff.channel <= Math.min(allowed.channel, MAX_CHANNEL);
    if (!ok) failures += 1;
    console.log(`${ok ? "~" : "✗"} ${name}: ${diff.pixels} px, channel ${diff.channel} (allowed ${allowed.pixels} px, channel ${allowed.channel})`);
  }
  console.log(failures === 0 ? `✓ ${names.length} captures match` : `✗ ${failures} of ${names.length} captures differ`);
  if (failures > 0) process.exitCode = 1;
};

if (import.meta.main) {
  const args = process.argv.slice(2);
  const dirs = args.filter((arg) => !arg.startsWith("--")).map((arg) => resolve(arg));
  try {
    if (args[0] === "--compare" && dirs.length === 2) await compare(dirs[0], dirs[1]);
    else if (args[0] === "--noise" && dirs.length >= 2) await measureNoise(dirs);
    else if (args.length === 1 && dirs.length === 1) await capture(dirs[0]);
    else throw new Error("usage: shots.ts <out-dir> | --noise <dir> <dir> [...] | --compare <a> <b>");
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  } finally {
    await cleanup();
  }
}
