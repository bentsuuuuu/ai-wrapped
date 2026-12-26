// Browser checks for the agent workflows (run: bun run test:e2e).
// Needs `bun run build:web` and a Chromium for Playwright (`bunx playwright install chromium`).
//
//  1. Import link (#z=) from a partial ChatGPT history, on a phone: renders the
//     real stories, plays music after the start screen, hides unknown numbers,
//     taps move between stories, publishes only after confirming, deletes.
//  2. The offline HTML file from the bundle's generator, opened from file://
//     with the network blocked: renders, animates, plays music, makes no requests.
//  3. The theme picker on the import page: the pick reaches the page, the link, its
//     preview image and the saved HTML file; an earlier link keeps its theme, and
//     nobody who opens a link or a file gets a picker. Every link made on the page
//     keeps its delete button, and a pick survives Edit and Preview.
//  4. Without WebGL the last story, which is all backdrop, still shows its text.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, devices, type Locator, type Page } from "playwright";
import { compressedImportLink } from "../src/shared/wrappedInput";
import { localChromium } from "./shots";

const root = join(import.meta.dir, "..");
const results: Array<{ name: string; ok: boolean; detail?: string }> = [];
const check = (name: string, ok: boolean, detail?: string) => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "✓" : "✗"} ${name}${detail ? ` (${detail})` : ""}`);
};

const tmp = mkdtempSync(join(tmpdir(), "aiw-e2e-"));
const port = 21_000 + Math.floor(Math.random() * 9000);
const origin = `http://127.0.0.1:${port}`;
const server = Bun.spawn(["bun", join(root, "server/index.ts")], {
  env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", DATA_DIR: tmp, PUBLIC_ORIGIN: origin, STATIC_DIR: join(root, "dist-site"), RATE_LIMIT_PER_HOUR: "1000" },
  stdout: "ignore",
  stderr: "ignore",
});
for (let i = 0; i < 100 && !(await fetch(`${origin}/healthz`).then((r) => r.ok).catch(() => false)); i += 1) await Bun.sleep(100);

// SwiftShader (software rendering) blocks the page's main thread for so long that the checks time out, so a Mac
// uses its GPU. Other systems keep SwiftShader, which also works on a machine without a GPU.
const angle = process.platform === "darwin" ? ["--use-angle=metal", "--enable-gpu"] : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"];
const browser = await chromium.launch({
  executablePath: localChromium(),
  args: [...angle, "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required"],
});

const startWithSound = async (page: Page) => {
  await page.locator(".w-gate .w-pill-solid").click();
  await page.waitForFunction(() => document.querySelector("[data-sound-button]")?.getAttribute("data-playing") === "true", null, { timeout: 15_000 });
};
const storyCount = (page: Page) => page.locator(".w-progress > *").count();
const activeIndex = (page: Page) =>
  page.evaluate(() => [...document.querySelectorAll(".w-progress > *")].findIndex((n) => n.getAttribute("data-state") === "active"));
/** Software rendering (no GPU) is slow: wait for the story instead of a fixed time. */
const waitActive = (page: Page, index: number) =>
  page
    .waitForFunction(
      (i) => [...document.querySelectorAll(".w-progress > *")].findIndex((n) => n.getAttribute("data-state") === "active") === i,
      index,
      { timeout: 20_000 },
    )
    .then(() => true)
    .catch(() => false);

const PICKER = ".w-theme-button";

try {
  /* ---------- 1. import link on a phone ---------- */
  const input = await Bun.file(join(root, "src/site/public/examples/chatgpt-partial.json")).json();
  const link = (await compressedImportLink(input, origin)).replace("https://ai-wrapped.com", origin);
  check("import link fits in a chat message", link.length < 8000, `${link.length} chars`);

  const phone = await browser.newContext({ ...devices["iPhone 13"], hasTouch: true });
  const page = await phone.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const posts: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST") posts.push(request.url());
  });
  await page.goto(link, { waitUntil: "networkidle" });
  await page.waitForSelector(".w-gate", { timeout: 15_000 });
  await startWithSound(page);
  check("music plays after the start screen (phone)", true);

  const stories = await storyCount(page);
  // intro, topics, models, cloud (ChatGPT), activity (months), highlights, archetype, outro
  check("only stories with data are shown", stories === 8, `${stories} stories`);
  await page.waitForFunction(() => document.body.innerText.includes("214"), null, { timeout: 15_000 }).catch(() => undefined);
  const intro = await page.locator("body").innerText();
  check("unknown numbers aren't shown as zero", !/\b0 tokens\b|\$0(\.00)?\b/.test(intro));
  check("intro shows the known conversations", intro.includes("214"));
  check("nothing was uploaded before publishing", posts.length === 0, posts.join(", "));

  // Tap the right half to move on, left half to go back.
  const box = page.viewportSize() ?? { width: 390, height: 844 };
  await page.touchscreen.tap(box.width * 0.8, box.height * 0.6);
  check("tapping the right half moves forward", await waitActive(page, 1), `active ${await activeIndex(page)}`);
  await page.touchscreen.tap(box.width * 0.2, box.height * 0.6);
  check("tapping the left half goes back", await waitActive(page, 0), `active ${await activeIndex(page)}`);

  const canvases = await page.locator("canvas").count();
  check("animated backgrounds render", canvases > 0, `${canvases} canvas`);

  // Publish: confirm dialog, then a link that works, then delete it.
  await page.getByRole("button", { name: "Publish" }).first().click();
  await page.waitForSelector(".w-dialog");
  check("publishing asks first", posts.length === 0);
  await page.locator(".w-import-select").selectOption("7");
  await page.locator(".w-dialog .w-pill-solid").click();
  await page.keyboard.press("End");
  await waitActive(page, stories - 1);
  const linkLocator = page.locator(".w-import-link");
  await linkLocator.waitFor({ timeout: 15_000 });
  const shareUrl = (await linkLocator.textContent()) ?? "";
  const id = shareUrl.split("/s/")[1] ?? "";
  const published = await fetch(`${origin}/api/share/${id}`);
  check("publish gives a working public link", published.status === 200, shareUrl);
  const sharePage = await (await fetch(shareUrl)).text();
  check("the share page describes only known numbers", sharePage.includes("214 conversations") && !sharePage.includes("0 tokens"));
  await page.getByRole("button", { name: "Delete link" }).click();
  await page.waitForTimeout(1000);
  check("delete removes the link", (await fetch(`${origin}/api/share/${id}`)).status === 404);
  // German has the longest words on the bar's buttons.
  const german = await phone.newPage();
  await german.goto((await compressedImportLink({ ...input, lang: "de" }, origin)).replace("https://ai-wrapped.com", origin));
  await german.waitForSelector(".w-gate", { timeout: 20_000 });
  for (const width of [390, 360]) {
    await german.setViewportSize({ width, height: 800 });
    const over = await german.locator(".w-topbar-inner").evaluate(
      (bar) => Math.max(...[...bar.querySelectorAll("button, select")].map((n) => n.getBoundingClientRect().right)) - bar.getBoundingClientRect().right,
    );
    check(`the top bar's buttons stay inside it (${width}px, German)`, over <= 0, `${over.toFixed(1)}px`);
  }
  check("no page errors (phone)", errors.length === 0, errors.join(" | "));
  await phone.close();

  /* ---------- 2. offline HTML from the bundle ---------- */
  const html = join(tmp, "ai-wrapped.html");
  const generated = Bun.spawnSync(["python3", join(root, "scripts/bundle/generate.py"), join(root, "src/site/public/examples/full.json"), "-o", html], {
    cwd: join(root, "dist-site"),
  });
  // generate.py reads wrapped.html next to itself; run the bundled copy instead.
  if (generated.exitCode !== 0) {
    const dir = join(tmp, "bundle");
    Bun.spawnSync(["mkdir", "-p", dir]);
    Bun.spawnSync(["tar", "-xzf", join(root, "dist-site/bundle.tar.gz"), "-C", dir]);
    const again = Bun.spawnSync(["python3", join(dir, "ai-wrapped/generate.py"), join(root, "src/site/public/examples/full.json"), "-o", html]);
    check("bundle generator writes the HTML file", again.exitCode === 0, again.stderr.toString().trim());
  } else check("bundle generator writes the HTML file", true);

  const offline = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const requests: string[] = [];
  await offline.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("file:") || url.startsWith("data:") || url.startsWith("blob:")) return route.continue();
    requests.push(url);
    return route.abort();
  });
  const off = await offline.newPage();
  const offErrors: string[] = [];
  off.on("pageerror", (error) => offErrors.push(error.message));
  await off.goto(`file://${html}`);
  await off.waitForSelector(".w-gate", { timeout: 20_000 });
  await startWithSound(off);
  check("offline file plays music", true);
  const offStories = await storyCount(off);
  check("offline file shows the full wrapped", offStories >= 10, `${offStories} stories`);
  // Headlines split into letters for the animation; the full text is in aria-label.
  const ruTitle = await off.locator('[aria-label="Год, когда код писал себя сам"]').count();
  const ruLabel = (await off.locator("body").innerText()).toLowerCase().includes("сессии");
  check("Russian text and locale render", ruTitle > 0 && ruLabel);
  await off.keyboard.press("ArrowRight");
  check("keys move between stories offline", await waitActive(off, 1));
  check("offline file makes no network requests", requests.length === 0, requests.slice(0, 3).join(", "));
  check("no page errors (offline)", offErrors.length === 0, offErrors.join(" | "));
  check("no theme picker in the offline file", (await off.locator(PICKER).count()) === 0);
  await offline.close();

  /* ---------- 3. theme picker ---------- */
  const desktop = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
  const maker = await desktop.newPage();
  const makerErrors: string[] = [];
  maker.on("pageerror", (error) => makerErrors.push(error.message));
  const themeOf = (target: Page) => target.evaluate(() => `${document.documentElement.dataset.theme}-${document.documentElement.dataset.variant}`);
  const publishTheme = async (days = "0") => {
    await maker.locator(".w-topbar .w-pill-solid").click();
    await maker.locator(".w-import-select").selectOption(days);
    await maker.locator(".w-dialog .w-pill-solid").click();
    await maker.locator(".w-dialog").waitFor({ state: "detached" });
    return (await maker.locator(".w-import-link").textContent()) ?? "";
  };
  /** The theme a visitor sees, and whether they are offered another. */
  const visit = async (url: string) => {
    const visitor = await desktop.newPage();
    await visitor.goto(url);
    await visitor.waitForSelector(".w-gate", { timeout: 20_000 });
    const seen = { theme: await themeOf(visitor), pickers: await visitor.locator(PICKER).count() };
    await visitor.close();
    return seen;
  };

  await maker.goto(link);
  await maker.locator(".w-gate .w-gate-quiet").click();
  await maker.keyboard.press("ArrowRight");
  await waitActive(maker, 1);
  await maker.locator(PICKER).click();
  const radios = maker.getByRole("dialog", { name: "Theme" }).getByRole("radiogroup").getByRole("radio");
  check("the picker offers seven looks, Classic chosen", (await radios.count()) === 7 && (await radios.first().getAttribute("aria-checked")) === "true");
  for (let i = 0; i < 4; i += 1) await maker.keyboard.press("ArrowDown");
  await maker.keyboard.press("Enter");
  check("arrows and Enter pick Bentsu dark", (await themeOf(maker)) === "bentsu-dark", await themeOf(maker));
  check("the arrows and the pick leave the story as it is", (await activeIndex(maker)) === 1);
  await maker.keyboard.press("Escape");
  const returned = await maker.evaluate((picker) => document.activeElement?.matches(picker), PICKER);
  check("Escape closes the picker and returns the focus", returned === true && (await maker.getByRole("radiogroup").count()) === 0);

  const first = await publishTheme();
  const firstSeen = await visit(first);
  check("a visitor sees the theme and no picker", firstSeen.theme === "bentsu-dark" && firstSeen.pickers === 0, JSON.stringify(firstSeen));
  const preview = await fetch(`${origin}/og/${first.split("/s/")[1]}.png`);
  check("the themed preview image renders", preview.status === 200 && preview.headers.get("content-type") === "image/png");

  await maker.keyboard.press("End");
  await waitActive(maker, (await storyCount(maker)) - 1);
  const saved = maker.waitForEvent("download");
  await maker.getByRole("button", { name: "Download HTML" }).click();
  const savedFile = join(tmp, "themed.html");
  await (await saved).saveAs(savedFile);
  const savedSeen = await visit(`file://${savedFile}`);
  check("the saved file has the theme and no picker", savedSeen.theme === "bentsu-dark" && savedSeen.pickers === 0, JSON.stringify(savedSeen));

  await maker.locator(PICKER).focus();
  await maker.keyboard.press("Space");
  await radios.nth(5).click();
  check("PigRabb light replaces it", (await themeOf(maker)) === "pigrabb-light", await themeOf(maker));
  check("the old link is no longer offered for the new theme", (await maker.locator(".w-import-link").count()) === 0);
  await maker.keyboard.press("Escape");
  const second = await publishTheme();
  check("publishing again gives a new link", second !== first && second.includes("/s/"), second);
  check("each link keeps its own theme", (await visit(second)).theme === "pigrabb-light" && (await visit(first)).theme === "bentsu-dark");

  // Every link made on this page can still be deleted, one at a time.
  const earlier = maker.locator("[data-links] li");
  const deletable = (row: Locator) => row.getByRole("button", { name: "Delete link" }).count();
  const rowOf = (url: string) => earlier.filter({ hasText: url });
  const tokens = () => maker.evaluate(() => Object.keys(JSON.parse(localStorage.getItem("aiw-delete-tokens") ?? "{}")).sort());
  const idOf = (url: string) => url.split("/s/")[1] ?? "";
  const statusOf = async (url: string) => (await fetch(`${origin}/api/share/${idOf(url)}`)).status;
  const pick = async (index: number) => {
    await maker.locator(PICKER).click();
    await radios.nth(index).click();
    await maker.keyboard.press("Escape");
  };
  await maker.keyboard.press("End");
  await waitActive(maker, (await storyCount(maker)) - 1);
  check("the first link keeps its delete button", (await earlier.count()) === 1 && (await deletable(rowOf(first))) === 1);
  await pick(4);
  check("after another pick both links keep theirs", (await earlier.count()) === 2 && (await deletable(rowOf(first))) === 1 && (await deletable(rowOf(second))) === 1);
  const again = await publishTheme();
  check("publishing the first look again returns its link, with a delete button", again === first && (await maker.locator(".w-import-link ~ div").getByRole("button", { name: "Delete link" }).count()) === 1, again);
  await maker.getByRole("button", { name: "Edit", exact: true }).click();
  check("the edit screen lists the link just published too", (await earlier.count()) === 2 && (await deletable(rowOf(first))) === 1);
  await maker.getByRole("button", { name: "Preview" }).click();
  await maker.locator(".w-gate .w-gate-quiet").click();
  await maker.keyboard.press("End");
  await waitActive(maker, (await storyCount(maker)) - 1);
  await pick(0);
  const expiring = await publishTheme("7");
  await pick(5);
  check("a link with an expiry date keeps its delete button", (await earlier.count()) === 3 && (await deletable(rowOf(expiring))) === 1);
  await rowOf(expiring).getByRole("button", { name: "Delete link" }).click();
  await rowOf(expiring).waitFor({ state: "detached" });
  check("deleting one link leaves the others", (await statusOf(expiring)) === 404 && (await statusOf(first)) === 200 && (await statusOf(second)) === 200 && (await earlier.count()) === 2);
  check("the deleted link's token is forgotten, the others are kept", JSON.stringify(await tokens()) === JSON.stringify([idOf(first), idOf(second)].sort()));

  // The text follows the look, and what the user edits is kept with it.
  await maker.getByRole("button", { name: "Edit", exact: true }).click();
  const text = maker.locator(".w-import-text");
  check("the links stay on the edit screen", (await earlier.count()) === 2);
  await text.fill(JSON.stringify({ ...JSON.parse(await text.inputValue()), title: "Edited by hand" }));
  await maker.getByRole("button", { name: "Preview" }).click();
  await maker.locator(".w-gate").waitFor({ timeout: 20_000 });
  check("Edit, then Preview keeps the picked look", (await themeOf(maker)) === "pigrabb-light", await themeOf(maker));
  await maker.locator(".w-gate .w-gate-quiet").click();
  await pick(4);
  await maker.getByRole("button", { name: "Edit", exact: true }).click();
  const kept = JSON.parse(await text.inputValue()) as Record<string, unknown>;
  check("a pick keeps the edited text", kept.title === "Edited by hand" && kept.theme === "bentsu" && kept.variant === "dark", JSON.stringify([kept.title, kept.theme, kept.variant]));
  // Deleted elsewhere first: the page gets a 404 and still drops the link.
  await maker.evaluate(async (id) => {
    const token = JSON.parse(localStorage.getItem("aiw-delete-tokens") ?? "{}")[id];
    await fetch(`/api/share/${id}`, { method: "DELETE", headers: { "x-delete-token": token } });
  }, idOf(second));
  await rowOf(second).getByRole("button", { name: "Delete link" }).click();
  await rowOf(second).waitFor({ state: "detached" });
  check("a link that is already gone leaves the list, and its token too", JSON.stringify(await tokens()) === JSON.stringify([idOf(first)]));
  check("no page errors (theme picker)", makerErrors.length === 0, makerErrors.join(" | "));
  await desktop.close();

  /* ---------- 4. no WebGL ---------- */
  const flat = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await flat.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, ...args: unknown[]) => unknown;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: unknown[]) {
      return String(args[0]).startsWith("webgl") ? null : getContext.apply(this, args);
    } as typeof HTMLCanvasElement.prototype.getContext;
  });
  const plain = await flat.newPage();
  const plainErrors: string[] = [];
  plain.on("pageerror", (error) => plainErrors.push(error.message));
  await plain.goto(link);
  await plain.locator(".w-gate .w-gate-quiet").click();
  await plain.keyboard.press("End");
  check("the last story shows without WebGL", (await waitActive(plain, stories - 1)) && (await plain.locator("body").innerText()).trim().length > 0);
  check("no page errors (no WebGL)", plainErrors.length === 0, plainErrors.join(" | "));
  await flat.close();
} catch (error) {
  check("e2e run", false, error instanceof Error ? error.message : String(error));
} finally {
  await browser.close();
  server.kill();
  rmSync(tmp, { recursive: true, force: true });
}

const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`);
process.exit(failed.length > 0 ? 1 : 0);
