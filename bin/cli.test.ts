import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeShareData } from "../src/shared/shareData";

// The real CLI with an empty home folder. `share` can only reach the stub below.
const home = mkdtempSync(join(tmpdir(), "aiw-cli-"));
const posted: string[] = [];
let stub: ReturnType<typeof Bun.serve>;
beforeAll(() => {
  stub = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request) => {
      posted.push(((await request.json()) as { payload: string }).payload);
      return Response.json({ url: `${stub.url.origin}/s/test` });
    },
  });
});
afterAll(async () => {
  await stub.stop(true);
  rmSync(home, { recursive: true, force: true });
});

const cli = async (...args: string[]) => {
  const child = Bun.spawn([process.execPath, join(import.meta.dir, "cli.ts"), ...args], {
    env: { PATH: Bun.env.PATH, HOME: home, USERPROFILE: home, AI_WRAPPED_SHARE_ORIGIN: stub.url.origin },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  return { out, err, code };
};
const notes = (theme: Record<string, unknown>) => {
  const file = join(home, "notes.json");
  writeFileSync(file, JSON.stringify({ author: "Test", stories: { intro: "Hi." }, ...theme }));
  return file;
};
const lookIn = (encoded: string | undefined) => {
  const data = decodeShareData(encoded ?? "");
  if (!data) throw new Error("no payload");
  // The empty home folder is in use, not the real one.
  expect(data.totalSessions).toBe(0);
  return [data.theme, data.variant];
};

test("a wrong flag stops share, view and the dashboard before anything is read or sent", async () => {
  const runs = await Promise.all([
    cli("share", "--theme", "nope", "--notes", "/does/not/exist"),
    cli("view", "--theme=bentsu", "--variant", "sepia"),
    cli("view", "--variant", "dark"),
    cli("--theme", "classic", "--variant", "light"),
    cli("--variant", "dark", "--notes", "ignored-here"),
  ]);
  expect(runs.map((run) => run.code)).toEqual([1, 1, 1, 1, 1]);
  expect(runs[0]!.err).toContain("classic, bensiriz, bentsu, pigrabb");
  expect(runs[1]!.err).toContain("light, dark");
  expect(runs[2]!.err).toContain("--variant needs a theme");
  expect(runs[3]!.err).toContain("dark only");
  expect(runs[4]!.err).toContain("--variant needs a theme");
  expect(posted).toEqual([]);
  expect(existsSync(join(home, ".ai-wrapped"))).toBe(false);
}, 20_000);

test("view and share put the checked look in the payload", async () => {
  const file = notes({ theme: "bentsu", variant: "dark" });
  const view = async (...args: string[]) => {
    const { out, err, code } = await cli("view", "--no-open", "--no-scan", "--notes", file, ...args);
    expect(code, err).toBe(0);
    return lookIn(out.trim().split("#")[1]);
  };
  const [fromNotes, flagged, variantOnly, classic] = await Promise.all([view(), view("--theme", "pigrabb"), view("--variant", "light"), view("--theme", "classic")]);
  expect(fromNotes).toEqual(["bentsu", "dark"]);
  expect(flagged).toEqual(["pigrabb", "light"]);
  expect(variantOnly).toEqual(["bentsu", "light"]);
  expect(classic).toEqual([undefined, undefined]);

  const shared = await cli("share", "--no-scan", "--notes", file, "--theme", "bensiriz", "--variant", "dark");
  expect(shared.code, shared.err).toBe(0);
  expect(shared.out.trim()).toBe(`${stub.url.origin}/s/test`);
  expect(posted.map(lookIn)).toEqual([["bensiriz", "dark"]]);
}, 30_000);

test("--variant with a notes file that has no theme fails without a link", async () => {
  const file = join(home, "plain.json");
  writeFileSync(file, JSON.stringify({ author: "Test", stories: { intro: "Hi." } }));
  const { out, err, code } = await cli("view", "--no-open", "--no-scan", "--notes", file, "--variant", "dark");
  expect([code, out]).toEqual([1, ""]);
  expect(err).toContain("--variant needs a theme");
}, 20_000);

test("the help lists the flags and the theme ids", async () => {
  const { out } = await cli("--help");
  expect(out).toContain("--theme classic|bensiriz|bentsu|pigrabb, --variant light|dark");
});
