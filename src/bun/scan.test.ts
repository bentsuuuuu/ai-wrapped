import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { SessionCache } from "./store";

// Runs real scans in a child process with its own HOME, so the user's
// ~/.ai-wrapped and agent logs are never touched.
const SCRIPT = `
// Remote pricing is unrelated to the usage totals these fixtures assert.
globalThis.fetch = async () => new Response(null, { status: 503 });
const { runScan } = await import(${JSON.stringify(join(import.meta.dir, "scan.ts"))});
const { readDailyStore } = await import(${JSON.stringify(join(import.meta.dir, "store.ts"))});
await runScan({ timeZone: "UTC" });
const daily = await readDailyStore();
const sum = (key) => Object.values(daily).reduce((total, day) => total + (day.totals?.[key] ?? 0), 0);
console.log(JSON.stringify({ input: sum("inputTokens"), output: sum("outputTokens"), sessions: sum("sessions") }));
`;

const scanIn = async (home: string) => {
  const proc = Bun.spawn([process.execPath, "--no-env-file", "-e", SCRIPT], {
    cwd: home,
    env: { HOME: home, USERPROFILE: home },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (exitCode !== 0) throw new Error(`Scan exited with ${exitCode}: ${err}`);
  return JSON.parse(out.trim().split("\n").pop() ?? "{}") as { input: number; output: number; sessions: number };
};

const assistant = (id: string, at: string, input: number, output: number, block: string) => ({
  type: "assistant",
  uuid: `${id}-${block}`,
  sessionId: "x",
  timestamp: at,
  requestId: `req-${id}`,
  message: { id, role: "assistant", model: "claude-sonnet-4-5", content: [{ type: block }], usage: { input_tokens: input, output_tokens: output } },
});
const user = (uuid: string, at: string, text: string) => ({ type: "user", uuid, sessionId: "x", timestamp: at, message: { role: "user", content: text } });
const write = (path: string, lines: unknown[]) => writeFileSync(path, lines.map((line) => JSON.stringify(line)).join("\n") + "\n");

const withHome = async (testScan: (home: string) => Promise<void>) => {
  const home = mkdtempSync(join(tmpdir(), "aiw-scan-"));
  try {
    await testScan(home);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
};

test("a message logged on several lines, and copied into a fork, counts once; later scans keep other sessions", async () => {
  const home = mkdtempSync(join(tmpdir(), "aiw-scan-"));
  try {
    const project = join(home, ".claude", "projects", "-work-app");
    mkdirSync(project, { recursive: true });
    const first = [
      user("u1", "2026-03-01T10:00:00Z", "hello there"),
      // One message, three lines (thinking, text, tool call); output grows while streaming.
      assistant("msg_a", "2026-03-01T10:00:05Z", 1000, 10, "thinking"),
      assistant("msg_a", "2026-03-01T10:00:06Z", 1000, 50, "text"),
      assistant("msg_a", "2026-03-01T10:00:07Z", 1000, 80, "tool_use"),
    ];
    write(join(project, "b-original.jsonl"), first);
    expect(await scanIn(home)).toEqual({ input: 1000, output: 80, sessions: 1 });

    // A fork copies the history and goes on; the copy sorts first by path.
    write(join(project, "a-fork.jsonl"), [...first, user("u2", "2026-03-01T11:00:00Z", "and now"), assistant("msg_b", "2026-03-01T11:00:05Z", 2000, 20, "text")]);
    expect(await scanIn(home)).toEqual({ input: 3000, output: 100, sessions: 2 });

    // Another session on the same day; the earlier ones must stay counted.
    write(join(project, "c-other.jsonl"), [user("u3", "2026-03-01T12:00:00Z", "hi"), assistant("msg_c", "2026-03-01T12:00:05Z", 500, 5, "text")]);
    expect(await scanIn(home)).toEqual({ input: 3500, output: 105, sessions: 3 });

    // T3 Code remembers a deleted log: its copy of msg_a is already counted,
    // msg_old is new. A row for a file we can still read is ignored.
    const t3 = join(home, ".t3", "userdata");
    mkdirSync(t3, { recursive: true });
    const row = (at: string, input: number, output: number, id: string) => [Date.parse(at), 0, 0, input, 0, 0, output, 0, id, null, 0, null];
    writeFileSync(
      join(t3, "usage-scan-cache-v17.json"),
      JSON.stringify({
        version: 17,
        models: ["claude-sonnet-4-5"],
        files: {
          [join(project, "b-original.jsonl")]: { p: "claude", r: [row("2026-03-01T10:00:07Z", 1000, 80, "msg_a:req-msg_a")] },
          [join(project, "z-deleted.jsonl")]: {
            p: "claude",
            r: [row("2026-02-01T09:00:00Z", 1000, 80, "msg_a:req-msg_a"), row("2026-02-01T09:05:00Z", 700, 7, "msg_old:req-old")],
          },
        },
      }),
    );
    expect(await scanIn(home)).toEqual({ input: 4200, output: 112, sessions: 4 });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}, 60_000);

const dshDir = (home: string, id: string) => join(home, ".dsh", "sessions", "project", id);
const dshLog = (id: string, at: string, input: number) => [
  { type: "session", version: 4, id, cwd: "/work/app" },
  { type: "assistant/message", time: Date.parse(at), data: { turn: 1, step: 1, usage: { inputTokens: input, outputTokens: 5 } } },
];
const firstStart = "2026-03-01T10:00:00Z";
const secondStart = "2026-03-01T11:00:00Z";
const kimiUsage = (at: string, input: number) => ({
  type: "usage.record", usage_scope: "turn", time: Date.parse(at), model: "kimi-code/k2", usage: { input_other: input, output: 5 },
});

const sharedNameLogs = {
  Grok: (home: string, id: string, at: string, input: number) => {
    const path = join(home, ".grok", "sessions", "project", id, "updates.jsonl");
    mkdirSync(dirname(path), { recursive: true });
    write(path, [{ params: { _meta: { agentTimestampMs: Date.parse(at), usage: { inputTokens: input, outputTokens: 5, totalTokens: input + 5 } } } }]);
    return path;
  },
  Kimi: (home: string, id: string, at: string, input: number) => {
    const path = join(home, ".kimi", "sessions", "project", id, "wire.jsonl");
    mkdirSync(dirname(path), { recursive: true });
    write(path, [kimiUsage(at, input)]);
    return path;
  },
  Codebuff: (home: string, id: string, at: string, input: number) => {
    const path = join(home, ".config", "manicode", "projects", "project", "chats", id, "chat-messages.json");
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify([{
      id: "message", role: "assistant", timestamp: at,
      metadata: { model: "claude-sonnet-4-5", usage: { inputTokens: input, outputTokens: 5 } },
    }]));
    return path;
  },
  Antigravity: (home: string, id: string, at: string, input: number) => {
    const path = join(home, ".gemini", "antigravity-cli", "brain", id, ".system_generated", "logs", "transcript_full.jsonl");
    mkdirSync(dirname(path), { recursive: true });
    write(path, [{ type: "PLANNER_RESPONSE", created_at: at, input_tokens: input, output_tokens: 5 }]);
    return path;
  },
  DeepSeek: (home: string, id: string, at: string, input: number) => {
    const dir = dshDir(home, id);
    mkdirSync(dir, { recursive: true });
    const path = join(dir, "session.jsonl");
    write(path, dshLog(id, at, input));
    return path;
  },
};

test.each(Object.entries(sharedNameLogs))("%s keeps sessions from a deleted log that shares its name", async (_agent, writeLog) => {
  await withHome(async (home) => {
    const deleted = writeLog(home, "first", firstStart, 10);
    writeLog(home, "second", secondStart, 20);
    const totals = { input: 30, output: 10, sessions: 2 };
    expect(await scanIn(home)).toEqual(totals);
    rmSync(deleted);
    expect(await scanIn(home)).toEqual(totals);
    expect(await scanIn(home)).toEqual(totals);
  });
});

test("keeps a deleted Grok session with the same start as another", async () => {
  await withHome(async (home) => {
    const deleted = sharedNameLogs.Grok(home, "first", firstStart, 10);
    sharedNameLogs.Grok(home, "second", firstStart, 20);
    expect((await scanIn(home)).input).toBe(30);
    rmSync(deleted);
    expect(await scanIn(home)).toEqual({ input: 30, output: 10, sessions: 2 });
  });
});

test("counts a Cursor transcript once after it moves and grows", async () => {
  await withHome(async (home) => {
    const transcript = (project: string) =>
      join(home, ".cursor", "projects", project, "agent-transcripts", "abc", "abc.jsonl");
    const before = transcript("before");
    const after = transcript("after");
    const first = { role: "user", message: { content: [{ type: "text", text: "hello" }] } };
    mkdirSync(dirname(before), { recursive: true });
    mkdirSync(dirname(after), { recursive: true });
    write(before, [first]);
    utimesSync(before, new Date(firstStart), new Date(firstStart));
    expect((await scanIn(home)).sessions).toBe(1);

    renameSync(before, after);
    write(after, [first, { role: "assistant", message: { content: [{ type: "text", text: "reply" }] } }]);
    utimesSync(after, new Date(secondStart), new Date(secondStart));
    expect((await scanIn(home)).sessions).toBe(1);
  });
});

test("counts a Codebuff chat once after its project folder is renamed", async () => {
  await withHome(async (home) => {
    sharedNameLogs.Codebuff(home, "chat", firstStart, 10);
    const projects = join(home, ".config", "manicode", "projects");
    const totals = { input: 10, output: 5, sessions: 1 };
    expect(await scanIn(home)).toEqual(totals);
    renameSync(join(projects, "project"), join(projects, "renamed"));
    expect(await scanIn(home)).toEqual(totals);
  });
});

test("keeps a deleted Kimi log when a fork shares its first turn", async () => {
  await withHome(async (home) => {
    const original = sharedNameLogs.Kimi(home, "first", firstStart, 10);
    const fork = join(dirname(original), "agents", "fork", "wire.jsonl");
    mkdirSync(dirname(fork), { recursive: true });
    write(original, [kimiUsage(firstStart, 10), kimiUsage(secondStart, 100)]);
    write(fork, [kimiUsage(firstStart, 10), kimiUsage(secondStart, 20)]);
    const totals = { input: 140, output: 20, sessions: 2 };
    expect(await scanIn(home)).toEqual(totals);
    rmSync(original);
    expect(await scanIn(home)).toEqual(totals);
  });
});

test("rebuilds totals when one copy of a Kimi log disappears from its two roots", async () => {
  await withHome(async (home) => {
    const original = sharedNameLogs.Kimi(home, "first", firstStart, 10);
    const copy = join(home, ".kimi-code", "sessions", "other-project", "first", "wire.jsonl");
    mkdirSync(dirname(copy), { recursive: true });
    write(copy, [kimiUsage(firstStart, 10)]);
    expect((await scanIn(home)).sessions).toBe(2);
    rmSync(original);
    expect(await scanIn(home)).toEqual({ input: 10, output: 5, sessions: 1 });
  });
});

test("keeps a missing session from a Goose database that moved", async () => {
  await withHome(async (home) => {
    const original = join(home, ".local", "share", "goose", "sessions", "sessions.db");
    const moved = join(home, "Library", "Application Support", "goose", "sessions", "sessions.db");
    mkdirSync(dirname(original), { recursive: true });
    mkdirSync(dirname(moved), { recursive: true });
    const db = new Database(original);
    try {
      db.run(`CREATE TABLE sessions (
        id TEXT, model_config_json TEXT, created_at TEXT,
        input_tokens INTEGER, output_tokens INTEGER, total_tokens INTEGER,
        accumulated_input_tokens INTEGER, accumulated_output_tokens INTEGER, accumulated_total_tokens INTEGER
      )`);
      const insert = db.query("INSERT INTO sessions VALUES (?, ?, ?, ?, 5, NULL, NULL, NULL, NULL)");
      const model = '{"model_name":"gpt-5"}';
      insert.run("stays", model, firstStart, 10);
      insert.run("gone", model, secondStart, 20);
    } finally {
      db.close();
    }
    const totals = { input: 30, output: 10, sessions: 2 };
    expect(await scanIn(home)).toEqual(totals);
    renameSync(original, moved);
    const movedDb = new Database(moved);
    try {
      movedDb.run("DELETE FROM sessions WHERE id = 'gone'");
    } finally {
      movedDb.close();
    }
    expect(await scanIn(home)).toEqual(totals);
  });
});

test.each([0, 1])("counts an archived Codex rollout once with %i new usage events", async (growth) => {
  await withHome(async (home) => {
    const live = join(home, ".codex", "sessions", "2026", "03", "01");
    const archived = join(home, ".codex", "archived_sessions");
    mkdirSync(live, { recursive: true });
    mkdirSync(archived, { recursive: true });
    const name = "rollout-2026-03-01T10-00-00-test.jsonl";
    const usage = (timestamp: string, input: number, output: number) => ({
      type: "event_msg", timestamp,
      payload: { type: "token_count", info: { total_token_usage: { input_tokens: input, output_tokens: output } } },
    });
    const log = [
      { type: "session_meta", timestamp: firstStart, payload: { id: "rollout-test", cwd: "/work/app", model_provider: "openai" } },
      usage("2026-03-01T10:00:05Z", 10, 5),
    ];
    write(join(live, name), log);
    expect(await scanIn(home)).toEqual({ input: 10, output: 5, sessions: 1 });

    renameSync(join(live, name), join(archived, name));
    if (growth) write(join(archived, name), [...log, usage("2026-03-01T10:01:00Z", 30, 15)]);
    const totals = { input: growth ? 30 : 10, output: growth ? 15 : 5, sessions: 1 };
    expect(await scanIn(home)).toEqual(totals);
    expect(await scanIn(home)).toEqual(totals);
  });
});

test.each([
  { otherSession: false, keepOld: false },
  { otherSession: true, keepOld: false },
  { otherSession: false, keepOld: true },
  { otherSession: true, keepOld: true },
])("counts the newest DeepSeek generation once ($otherSession other session, $keepOld old file kept)", async ({ otherSession, keepOld }) => {
  await withHome(async (home) => {
    const old = sharedNameLogs.DeepSeek(home, "first", firstStart, 10);
    if (otherSession) sharedNameLogs.DeepSeek(home, "second", secondStart, 20);
    const initial = otherSession ? { input: 30, output: 10, sessions: 2 } : { input: 10, output: 5, sessions: 1 };
    expect(await scanIn(home)).toEqual(initial);

    if (!keepOld) rmSync(old);
    write(join(dirname(old), "session.v2.jsonl"), dshLog("first", firstStart, 30));
    const totals = { ...initial, input: initial.input + 20 };
    expect(await scanIn(home)).toEqual(totals);
    expect(await scanIn(home)).toEqual(totals);
  });
});

test("keeps a deleted Claude session when a fork still has copies of its messages", async () => {
  await withHome(async (home) => {
    const project = join(home, ".claude", "projects", "-work-app");
    mkdirSync(project, { recursive: true });
    const original = join(project, "a-original.jsonl");
    const first = [user("u1", firstStart, "hello"), assistant("msg_a", firstStart, 10, 5, "text")];
    write(original, first);
    write(join(project, "b-fork.jsonl"), [...first, user("u2", secondStart, "next"), assistant("msg_b", secondStart, 20, 5, "text")]);
    const totals = { input: 30, output: 10, sessions: 2 };
    expect(await scanIn(home)).toEqual(totals);
    rmSync(original);
    expect(await scanIn(home)).toEqual(totals);
    expect(await scanIn(home)).toEqual(totals);
  });
});

test("keeps the usage owned by a Claude log that moved to a later path", async () => {
  await withHome(async (home) => {
    const projects = join(home, ".claude", "projects");
    const from = join(projects, "a-project");
    const to = join(projects, "b-project");
    mkdirSync(from, { recursive: true });
    mkdirSync(to, { recursive: true });
    write(join(from, "original.jsonl"), [user("u1", firstStart, "hello"), assistant("msg_a", firstStart, 10, 5, "text")]);
    const totals = { input: 10, output: 5, sessions: 1 };
    expect(await scanIn(home)).toEqual(totals);
    renameSync(join(from, "original.jsonl"), join(to, "original.jsonl"));
    expect(await scanIn(home)).toEqual(totals);
    expect(await scanIn(home)).toEqual(totals);
  });
});

test("counts Claude usage when the owning copy disappears and the live copy is unchanged", async () => {
  await withHome(async (home) => {
    const projects = join(home, ".claude", "projects");
    const from = join(projects, "a-project");
    const to = join(projects, "b-project");
    mkdirSync(from, { recursive: true });
    mkdirSync(to, { recursive: true });
    const log = [user("u1", firstStart, "hello"), assistant("msg_a", firstStart, 10, 5, "text")];
    const original = join(from, "original.jsonl");
    write(original, log);
    write(join(to, "original.jsonl"), log);
    expect((await scanIn(home)).input).toBe(10);
    rmSync(original);
    expect(await scanIn(home)).toEqual({ input: 10, output: 5, sessions: 1 });
  });
});

test("a deleted Claude log keeps ownership when a new fork sorts before it", async () => {
  await withHome(async (home) => {
    const project = join(home, ".claude", "projects", "project");
    mkdirSync(project, { recursive: true });
    const original = join(project, "b-original.jsonl");
    const shared = assistant("msg_a", firstStart, 10, 5, "text");
    write(original, [shared]);
    expect((await scanIn(home)).input).toBe(10);
    rmSync(original);
    write(join(project, "a-fork.jsonl"), [shared, assistant("msg_b", secondStart, 1100, 5, "text")]);
    expect((await scanIn(home)).input).toBe(1110);
  });
});

test("a deleted Claude fork cannot claim usage that it skipped", async () => {
  await withHome(async (home) => {
    const projects = join(home, ".claude", "projects");
    const from = join(projects, "a-project");
    const to = join(projects, "b-project");
    mkdirSync(from, { recursive: true });
    mkdirSync(to, { recursive: true });
    const original = join(from, "a-original.jsonl");
    const fork = join(from, "b-fork.jsonl");
    const shared = assistant("msg_a", firstStart, 10, 5, "text");
    write(original, [shared]);
    write(fork, [shared, assistant("msg_b", secondStart, 100, 5, "text")]);
    expect((await scanIn(home)).input).toBe(110);
    rmSync(fork);
    renameSync(original, join(to, "a-original.jsonl"));
    expect((await scanIn(home)).input).toBe(110);
  });
});

test("repairs skipped Claude usage on an unchanged scan, then leaves the cache alone", async () => {
  await withHome(async (home) => {
    const project = join(home, ".claude", "projects", "project");
    mkdirSync(project, { recursive: true });
    const owner = join(project, "a-owner.jsonl");
    const log = [assistant("msg_a", firstStart, 10, 5, "text")];
    write(owner, log);
    write(join(project, "b-copy.jsonl"), log);
    expect((await scanIn(home)).input).toBe(10);

    // Simulate an older scan that dropped the owner without reassigning its usage.
    rmSync(owner);
    const cachePath = join(home, ".ai-wrapped", "sessions.json");
    const dailyPath = join(home, ".ai-wrapped", "daily.json");
    const cache = JSON.parse(readFileSync(cachePath, "utf8")) as SessionCache;
    cache.files = Object.fromEntries(Object.entries(cache.files).filter(([path]) => path.endsWith("/b-copy.jsonl")));
    expect(Object.values(cache.files)[0]?.skipped).toHaveLength(1);
    writeFileSync(cachePath, JSON.stringify(cache));
    writeFileSync(dailyPath, "{}");
    const totals = { input: 10, output: 5, sessions: 1 };
    expect(await scanIn(home)).toEqual(totals);

    const stamp = new Date(firstStart);
    utimesSync(cachePath, stamp, stamp);
    utimesSync(dailyPath, stamp, stamp);
    expect(await scanIn(home)).toEqual(totals);
    expect(statSync(cachePath).mtimeMs).toBe(stamp.getTime());
    expect(statSync(dailyPath).mtimeMs).toBe(stamp.getTime());
  });
});
