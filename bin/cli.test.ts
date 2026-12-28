import { afterAll, beforeAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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

const cli = (...args: string[]) => cliIn(home, ...args);
const cliIn = async (home: string, ...args: string[]) => {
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

test("repository names stay hidden in view and share, with a theme too", async () => {
  // A home folder with one made-up Claude Code session.
  const used = mkdtempSync(join(tmpdir(), "aiw-cli-used-"));
  try {
    const project = join(used, ".claude", "projects", "-work-secret-repo");
    mkdirSync(project, { recursive: true });
    const at = new Date().toISOString();
    const usage = { input_tokens: 1000, output_tokens: 50 };
    const message = { id: "m1", role: "assistant", model: "claude-sonnet-4-5", content: [{ type: "text" }], usage };
    writeFileSync(join(project, "s1.jsonl"), `${JSON.stringify({ type: "assistant", uuid: "u1", sessionId: "s1", cwd: "/work/secret-repo", timestamp: at, requestId: "r1", message })}\n`);

    const repos = (encoded: string | undefined) => decodeShareData(encoded ?? "")!.topRepos.map((row) => row.repo);
    const run = async (...args: string[]) => {
      const { out, err, code } = await cliIn(used, ...args);
      expect(code, err).toBe(0);
      return out.trim();
    };
    // The first run scans; the others read its saved stats.
    const view = await run("view", "--no-open", "--theme", "bentsu");
    const [hidden] = repos(view.split("#")[1]);
    expect(hidden).toMatch(/^[0-9a-f]{4}-[0-9a-f]+$/);
    const shown = await run("view", "--no-open", "--no-scan", "--theme", "bentsu", "--show-repos");
    expect(repos(shown.split("#")[1])).toEqual(["secret-repo"]);
    posted.length = 0;
    await run("share", "--no-scan", "--theme", "bentsu");
    expect(posted.map(repos)).toEqual([[hidden!]]);
  } finally {
    rmSync(used, { recursive: true, force: true });
  }
}, 30_000);

test("share --dry-run prints a chosen theme, and nothing new for Classic", async () => {
  const dryRun = async (...args: string[]) => JSON.parse((await cli("share", "--dry-run", "--no-scan", ...args)).out) as Record<string, unknown>;
  const [themed, classic, plain] = await Promise.all([dryRun("--theme", "pigrabb", "--variant", "dark"), dryRun("--theme", "classic"), dryRun()]);
  expect(themed).toMatchObject({ theme: "pigrabb", variant: "dark" });
  expect(Object.keys(classic!)).toEqual(["notes", "recap", "stories"]);
  expect(classic).toEqual(plain!);
}, 20_000);

/* ---------------- several machines ---------------- */

const machineHome = (id: string, messages: string[], daysAgo = 0) => {
  const dir = mkdtempSync(join(tmpdir(), "aiw-machine-"));
  const project = join(dir, ".claude", "projects", "-work-app");
  mkdirSync(project, { recursive: true });
  const at = new Date(Date.now() - daysAgo * 86_400_000).toISOString();
  writeFileSync(
    join(project, `${id}.jsonl`),
    messages
      .map((message) =>
        JSON.stringify({
          type: "assistant",
          uuid: message,
          sessionId: id,
          timestamp: at,
          message: { id: message, role: "assistant", model: "claude-sonnet-4-5", content: [{ type: "text" }], usage: { input_tokens: 100, output_tokens: 1 } },
        }),
      )
      .join("\n") + "\n",
  );
  return dir;
};
const sessionsIn = async (dir: string) => JSON.parse((await cliIn(dir, "stats", "--range", "last7", "--no-scan")).out).totals.sessions as number;

test("export on one machine, merge on another, merge again, then remove", async () => {
  const main = machineHome("main", ["m1"]);
  const laptop = machineHome("laptop", ["l1"]);
  try {
    const file = join(laptop, "out.json");
    const exported = await cliIn(laptop, "export", "--name", "laptop", "--out", file);
    expect(exported).toMatchObject({ code: 0, out: `${file}\n` });

    expect(await cliIn(main, "merge", file)).toMatchObject({ code: 0 });
    expect(await sessionsIn(main)).toBe(2);
    expect(await cliIn(main, "merge", file)).toMatchObject({ code: 0 });
    expect(await sessionsIn(main)).toBe(2);

    // This machine's own Snapshot has only its own sessions.
    const own = join(main, "own.json");
    await cliIn(main, "export", "--name", "main", "--out", own);
    expect((await Bun.file(own).json()).sessions).toHaveLength(1);

    expect((await cliIn(main, "machines")).out).toContain("laptop: 1 sessions");
    expect((await cliIn(main, "machines", "remove", "desktop")).err).toContain('Merged here: "laptop"');
    expect(await cliIn(main, "machines", "remove", "laptop")).toMatchObject({ code: 0 });
    expect(await sessionsIn(main)).toBe(1);
  } finally {
    for (const dir of [main, laptop]) rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);

test("one bad file stops the whole merge", async () => {
  const main = machineHome("main", ["m1"]);
  const laptop = machineHome("laptop", ["l1"]);
  try {
    const good = join(laptop, "good.json");
    const bad = join(laptop, "bad.json");
    await cliIn(laptop, "export", "--name", "laptop", "--out", good);
    writeFileSync(bad, "{}");
    const result = await cliIn(main, "merge", good, bad);
    expect(result.code).toBe(1);
    expect(result.err).toContain("bad.json: not a Snapshot");
    expect(existsSync(join(main, ".ai-wrapped", "machines.json"))).toBe(false);
  } finally {
    for (const dir of [main, laptop]) rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);

test("a damaged machines.json stops the scan instead of dropping the other machines", async () => {
  const main = machineHome("main", ["m1"]);
  try {
    mkdirSync(join(main, ".ai-wrapped"), { recursive: true });
    for (const damaged of ["{", '{"version":1,"name":null,"machines":[{"name":"x"}]}']) {
      writeFileSync(join(main, ".ai-wrapped", "machines.json"), damaged);
      const result = await cliIn(main, "stats");
      expect(result.code).toBe(1);
      expect(result.err).toContain("Can't read");
    }
  } finally {
    rmSync(main, { recursive: true, force: true });
  }
}, 60_000);

test("a merge whose scan failed is counted by the next scan", async () => {
  const main = machineHome("main", ["m1"]);
  const laptop = machineHome("laptop", ["l1"]);
  try {
    const file = join(laptop, "out.json");
    const daily = join(main, ".ai-wrapped", "daily.json");
    await cliIn(laptop, "export", "--name", "laptop", "--out", file);
    await cliIn(main, "stats");
    chmodSync(daily, 0o444);
    expect(await cliIn(main, "merge", file)).toMatchObject({ code: 1 });
    chmodSync(daily, 0o644);
    await cliIn(main, "stats");
    expect(await sessionsIn(main)).toBe(2);
  } finally {
    for (const dir of [main, laptop]) rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);

test("older Claude sessions from another machine don't hide this machine's log gap", async () => {
  const main = machineHome("main", ["m1"]);
  const laptop = machineHome("laptop", ["l1"], 60);
  try {
    const file = join(laptop, "out.json");
    const full = join(main, "full.json");
    await cliIn(laptop, "export", "--name", "laptop", "--out", file);
    await cliIn(main, "merge", file);
    await cliIn(main, "stats", "--range", "last90", "--no-scan", "--out", full);
    const payload = await Bun.file(full).json();
    expect(payload.totalSessions).toBe(2);
    expect(payload.gaps).toMatchObject([{ source: "claude", retentionDays: 30 }]);
  } finally {
    for (const dir of [main, laptop]) rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);
