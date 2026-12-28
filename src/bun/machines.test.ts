import { describe, expect, test } from "bun:test";
import { EMPTY_TOKEN_USAGE } from "../shared/schema";
import { combineMachines, machineName, mergeSnapshots, parseSnapshot, snapshotFileName, toSnapshotSession, type Snapshot, type SnapshotSession } from "./machines";
import type { Session } from "./session-schema";

const own: Session = {
  id: "s1",
  source: "claude",
  filePath: "/Users/someone/.claude/projects/-Users-someone-secret/s1.jsonl",
  fileSizeBytes: 100,
  startTime: "2026-02-21T10:00:00.000Z",
  endTime: "2026-02-21T10:01:00.000Z",
  durationMs: 60_000,
  title: null,
  model: "claude-opus-5-6",
  cwd: "/Users/someone/secret",
  repoName: "app",
  gitBranch: "secret-branch",
  cliVersion: "1.0.0",
  eventCount: 4,
  messageCount: 2,
  totalTokens: { ...EMPTY_TOKEN_USAGE, inputTokens: 10 },
  totalCostUsd: 0.5,
  modelUsage: [{ model: "claude-opus-5-6", messageCount: 2, toolCallCount: 1, tokens: { ...EMPTY_TOKEN_USAGE, inputTokens: 10 }, costUsd: 0.5 }],
  toolCallCount: 1,
  prompts: { count: 1, words: 3, longest: 3 },
  isHousekeeping: false,
  parsedAt: "2026-02-21T10:02:00.000Z",
};
const session = (overrides: Partial<SnapshotSession> = {}): SnapshotSession => ({ ...toSnapshotSession(own), ...overrides });
const snapshot = (machine: string, sessions: SnapshotSession[]): Snapshot => ({
  kind: "ai-wrapped-snapshot",
  version: 1,
  machine,
  exportedAt: "2026-03-01T00:00:00.000Z",
  sessions,
});
const now = "2026-03-02T00:00:00.000Z";

describe("toSnapshotSession", () => {
  test("keeps the log's name but no folder, branch or working directory", () => {
    const json = JSON.stringify(toSnapshotSession(own));
    expect(json).toContain('"file":"s1.jsonl"');
    expect(json).toContain('"repoName":"app"');
    expect(json).not.toContain("someone");
    expect(json).not.toContain("secret");
  });

  test("hides an id made of folder names, the same way every time", () => {
    const [first, second] = [1, 2].map(() => toSnapshotSession({ ...own, id: "secret/chats/1" }).id);
    expect(first).not.toContain("secret");
    expect(first).toBe(second);
  });
});

describe("combineMachines", () => {
  test("counts a log copied to another machine once, where it is longest", () => {
    const short = session({ messageCount: 2 });
    const long = session({ messageCount: 5 });
    expect(combineMachines([[short], [long]])).toEqual([long]);
    expect(combineMachines([[long], [short]])).toEqual([long]);
  });

  test("keeps Hermes sessions of two machines apart although both files are state.db", () => {
    const a = session({ source: "hermes", file: "state.db", id: "a" });
    const b = session({ source: "hermes", file: "state.db", id: "b" });
    expect(combineMachines([[a], [b]])).toHaveLength(2);
  });

  test("keeps Kimi sessions of two machines with different start times", () => {
    const first = session({ source: "kimi", file: "wire.jsonl", id: "wire" });
    const second = { ...first, startTime: "2026-02-22T10:00:00.000Z" };
    expect(combineMachines([[first], [second]])).toEqual([first, second]);
  });

  test("keeps the first machine's copy when message counts are equal", () => {
    const first = session({ repoName: "main" });
    const second = session({ repoName: "laptop" });
    expect(combineMachines([[first], [second]])).toEqual([first]);
  });

  test("never drops sessions of one machine against each other", () => {
    const wire = session({ source: "kimi", file: "wire.jsonl", id: "wire" });
    expect(combineMachines([[wire, wire]])).toHaveLength(2);
  });
});

describe("parseSnapshot", () => {
  test("reads back what export writes", () => {
    const value = snapshot("laptop", [session(), session({ id: "s2", startTime: null, model: null, repoName: null, totalCostUsd: null })]);
    expect(parseSnapshot(JSON.stringify(value))).toEqual(value);
  });

  test("drops fields it doesn't know", () => {
    const value = snapshot("laptop", [{ ...session(), cwd: "/secret" } as SnapshotSession]);
    expect(parseSnapshot(JSON.stringify(value))).toEqual(snapshot("laptop", [session()]));
  });

  test("refuses other files, other versions and broken sessions", () => {
    const good = snapshot("laptop", [session()]);
    const read = (value: unknown) => () => parseSnapshot(JSON.stringify(value));
    expect(() => parseSnapshot("{")).toThrow("not a Snapshot");
    expect(read({ aiw: 1 })).toThrow("not a Snapshot");
    expect(read({ ...good, version: 2 })).toThrow("another version");
    expect(read({ ...good, sessions: [session(), { ...session(), messageCount: -1 }] })).toThrow("session 2 can't be read");
    expect(read({ ...good, sessions: [{ ...session(), source: "someday" }] })).toThrow('unknown agent "someday"');
  });

  test("escapes control characters in an unknown agent", () => {
    const value = { ...snapshot("laptop", []), sessions: [{ ...session(), source: "\x1b[31m\u009b0m" }] };
    expect(() => parseSnapshot(JSON.stringify(value))).toThrow('unknown agent "\\u001b[31m\\u009b0m"');
  });

  test("keeps negative tokens and costs in a Snapshot", () => {
    const tokens = { ...EMPTY_TOKEN_USAGE, inputTokens: -10 };
    const value = snapshot("laptop", [session({
      totalTokens: tokens,
      totalCostUsd: -0.5,
      modelUsage: own.modelUsage.map((usage) => ({ ...usage, tokens, costUsd: -0.5 })),
    })]);
    expect(parseSnapshot(JSON.stringify(value))).toEqual(value);
  });
});

describe("mergeSnapshots", () => {
  const first = mergeSnapshots([], [snapshot("laptop", [session()])], { now });

  test("a new Snapshot takes the place of the machine's old one", () => {
    const grown = [session({ messageCount: 9 }), session({ id: "s2" })];
    const merged = mergeSnapshots(first, [snapshot("laptop", grown)], { now });
    expect(merged).toHaveLength(1);
    expect(merged[0]?.sessions).toEqual(grown);
  });

  test("accepts a new Snapshot after a DeepSeek log changes generation", () => {
    const deepseek = { ...own, source: "deepseek" as const };
    const before = toSnapshotSession({ ...deepseek, filePath: "/logs/s1/session.jsonl" });
    const after = toSnapshotSession({ ...deepseek, filePath: "/logs/s1/session.v2.jsonl.zstd", messageCount: 3 });
    const merged = mergeSnapshots([], [snapshot("laptop", [before])], { now });
    expect(mergeSnapshots(merged, [snapshot("laptop", [after])], { now })[0]?.sessions).toEqual([after]);
    expect(after.file).toBe("session.jsonl");
  });

  test("replaces a Snapshot that recorded two generations of one DeepSeek session", () => {
    const before = session({ source: "deepseek", file: "session.v2.jsonl.zstd" });
    const after = session({ source: "deepseek", file: "session.jsonl", messageCount: 3 });
    const merged = mergeSnapshots([], [snapshot("laptop", [before, { ...before, file: "session.jsonl" }])], { now });
    expect(mergeSnapshots(merged, [snapshot("laptop", [after])], { now })[0]?.sessions).toEqual([after]);
  });

  test("other machines stay", () => {
    expect(mergeSnapshots(first, [snapshot("desktop", [session()])], { now }).map((entry) => entry.name)).toEqual(["laptop", "desktop"]);
  });

  test("refuses to lose sessions unless told to replace", () => {
    const two = mergeSnapshots([], [snapshot("laptop", [session(), session({ id: "s2" })])], { now });
    const smaller = [snapshot("laptop", [session()])];
    expect(() => mergeSnapshots(two, smaller, { now })).toThrow('lacks 1 of the 2 sessions "laptop" has here');
    expect(() => mergeSnapshots(two, smaller, { now })).toThrow("or were logs deleted there?");
    expect(mergeSnapshots(two, smaller, { now, replace: true })[0]?.sessions).toHaveLength(1);
  });

  test("new sessions don't hide a lost one", () => {
    const two = mergeSnapshots([], [snapshot("laptop", [session({ id: "a" }), session({ id: "b" })])], { now });
    const next = ["b", "c", "d"].map((id) => session({ id }));
    expect(() => mergeSnapshots(two, [snapshot("laptop", next)], { now })).toThrow("lacks 1 of the 2 sessions");
  });

  test("refuses another machine that has the same name", () => {
    expect(() => mergeSnapshots(first, [snapshot("laptop", [session({ id: "x" }), session({ id: "y" })])], { now })).toThrow("lacks 1 of the 1 sessions");
  });

  test("a Cursor session whose start moved, and Kimi sessions that share an id, are not lost", () => {
    const wire = (startTime: string) => session({ source: "kimi", file: "wire.jsonl", id: "wire", startTime });
    const cursor = (startTime: string) => session({ source: "cursor", file: "c.jsonl", id: "cursor-c", startTime });
    const [one, two, three] = ["2026-01-01T00:00:00.000Z", "2026-01-02T00:00:00.000Z", "2026-01-03T00:00:00.000Z"];
    const before = mergeSnapshots([], [snapshot("laptop", [wire(one), wire(two), cursor(one)])], { now });
    const after = [wire(one), wire(two), wire(three), cursor(two)];
    expect(mergeSnapshots(before, [snapshot("laptop", after)], { now })[0]?.sessions).toEqual(after);
    expect(() => mergeSnapshots(before, [snapshot("laptop", [wire(one), cursor(two)])], { now })).toThrow("lacks 1 of the 3 sessions");
    const copies = mergeSnapshots([], [snapshot("laptop", [wire(one), wire(one)])], { now });
    expect(() => mergeSnapshots(copies, [snapshot("laptop", [wire(one)])], { now })).toThrow("lacks 1 of the 2 sessions");
  });

  test("refuses a file older than the merged one unless told to replace", () => {
    const older = [{ ...snapshot("laptop", [session()]), exportedAt: "2026-02-28T00:00:00.000Z" }];
    expect(() => mergeSnapshots(first, older, { now })).toThrow('exported before the one merged here');
    expect(mergeSnapshots(first, older, { now, replace: true })[0]?.exportedAt).toBe("2026-02-28T00:00:00.000Z");
  });

  test("reports an older Snapshot before its missing sessions", () => {
    const older = [{ ...snapshot("laptop", []), exportedAt: "2026-02-28T00:00:00.000Z" }];
    expect(() => mergeSnapshots(first, older, { now })).toThrow("exported before the one merged here");
  });

  test("refuses two files of one machine", () => {
    expect(() => mergeSnapshots([], [snapshot("a", [session()]), snapshot("a", [session()])], { now })).toThrow('Two of the files are from "a"');
  });
});

test("machine names are one short line, and safe in a file name", () => {
  expect(machineName("  เครื่องที่บ้าน ")).toBe("เครื่องที่บ้าน");
  for (const bad of ["", " ", "a\nb", "x".repeat(65)]) expect(() => machineName(bad)).toThrow("1 to 64");
  expect(snapshotFileName("my mac/../x")).toBe("ai-wrapped-my-mac-..-x.json");
});
