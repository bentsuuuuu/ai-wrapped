# Merge several Machines: implementation plan

**Goal:** `ai-wrapped export` writes a Machine's sessions to a file, and `ai-wrapped merge` counts them on another Machine, in every number the wrapped shows.

**Architecture:** One new module, `src/bun/machines.ts`, owns the Snapshot format, its checks and `~/.ai-wrapped/machines.json`, where merged sessions stay apart from `sessions.json`. A scan adds them when it rebuilds `daily.json`. The dashboard, `stats`, `view` and `share` all read `daily.json`, so none of them changes.

**Tech stack:** Bun, TypeScript, `bun test`. No new dependency.

Terms: `GLOSSARY.md` (Machine, Snapshot, Merge). Why a Snapshot replaces the old one: `docs/adr/0002-a-snapshot-replaces-its-machine.md`.

## Decided with the owner (2026-12-28)

| Topic | Decision |
|---|---|
| Where | One main Machine merges files the user moves by hand. No server, no automatic sync. |
| Unit | Sessions, put into days again in the main Machine's time zone. |
| Lifetime | A merge persists until `machines remove` or `--uninstall`. |
| File contents | Numbers, models, repository names (the last folder of the working directory, whatever it is), log file names, session ids. No paths, branch or prompt text. Ids made of folder names (Codebuff) are hashed. |
| Merge again | The new Snapshot replaces that Machine's old one. Refused if it lacks any session the old one had, unless `--replace`. |
| Copied logs | Counted once between Machines (agent, file name, id and start time all match); the copy with more messages counts, the main Machine's if equal. Never applied within one Machine. |
| Identity | The Machine's name: the hostname at first, `--name` changes it. |
| Scope of a Snapshot | The Machine's own sessions only, not merged ones. |
| Several files | All or none: every file is checked before anything is written. |
| Costs | As the exporting Machine computed them. |
| Claude log gap notice | Looks only at the main Machine's own sessions. |
| Interface | CLI only. No per-Machine figures, no dashboard buttons. |

Added while drafting, for the owner to check:

- The refusal looks at **which** sessions are missing, not at how many there are. Comparing totals, as first agreed, would miss a lost session whenever new ones make up for it. The same check stops a second laptop that is also called "MacBook-Pro" from replacing the first.
- A damaged `machines.json` stops every scan with an error. Carrying on would drop the other Machines from the totals without a word.

Added after the plan review (Fable 5.2, 2026-12-28):

- A file exported before the one already merged is refused, unless `--replace`. Otherwise merging an old download last would quietly shrink the numbers.
- The scan state is written last. Before, a scan that failed halfway left a merge or a removal uncounted until some log changed.
- `.gitignore` covers `ai-wrapped-*.json`: `export` writes to the current folder, which here can be a public repository.
- Accepted: two of these commands running at the same moment can undo each other, because `machines.json` has no lock. The README says to run one at a time.

Changed after the code review (Opus 5.6, 2026-12-28); the code blocks below are from before it:

- Merge checks for an older Snapshot before checking for missing sessions.
- Unknown agent names are quoted and their control characters escaped in errors.
- Snapshot tokens and costs may be negative, but they still have to be finite.
- Export keeps only the file name when a model name is an absolute path. Local totals keep the original name.
- `machines` accepts only listing or removing one name, `export` rejects bare arguments, and `--help` and `-h` take priority over every command.

## Checks

The code below was tried on a copy of the repository: typecheck passes and so does every test. On a copy of real stats (2,692 sessions), merging the Machine's own Snapshot under another name left sessions, tokens, cost and active hours unchanged. The Snapshot was 149 KB gzipped.

Run all tests in parallel parts. One `bun test` takes about 97 s, this about 30 s, with the same tests:

```bash
bun test src/bun & bun test src/shared src/mainview & bun test src/wrapped & bun test server scripts & bun test bin & bun run typecheck & wait
```

Read every part's result: `wait` does not return their exit codes. `server` tests need both `bun run build:site` and `bun run build:standalone` first. Without the new tests there are 250.

---

## Task 1: Snapshot format, checks and storage

**Files:** create `src/bun/machines.ts` and `src/bun/machines.test.ts`; modify `src/bun/aggregator.ts`.

**Step 1.** Write the tests, `src/bun/machines.test.ts`:

````ts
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
});

describe("mergeSnapshots", () => {
  const first = mergeSnapshots([], [snapshot("laptop", [session()])], { now });

  test("a new Snapshot takes the place of the machine's old one", () => {
    const grown = [session({ messageCount: 9 }), session({ id: "s2" })];
    const merged = mergeSnapshots(first, [snapshot("laptop", grown)], { now });
    expect(merged).toHaveLength(1);
    expect(merged[0]?.sessions).toEqual(grown);
  });

  test("other machines stay", () => {
    expect(mergeSnapshots(first, [snapshot("desktop", [session()])], { now }).map((entry) => entry.name)).toEqual(["laptop", "desktop"]);
  });

  test("refuses to lose sessions unless told to replace", () => {
    const two = mergeSnapshots([], [snapshot("laptop", [session(), session({ id: "s2" })])], { now });
    const smaller = [snapshot("laptop", [session()])];
    expect(() => mergeSnapshots(two, smaller, { now })).toThrow('lacks 1 of the 2 sessions "laptop" has here');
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
  });

  test("refuses a file older than the merged one unless told to replace", () => {
    const older = [{ ...snapshot("laptop", [session()]), exportedAt: "2026-02-28T00:00:00.000Z" }];
    expect(() => mergeSnapshots(first, older, { now })).toThrow('exported before the one merged here');
    expect(mergeSnapshots(first, older, { now, replace: true })[0]?.exportedAt).toBe("2026-02-28T00:00:00.000Z");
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
````

**Step 2.** Run `bun test src/bun/machines.test.ts`. Expected: fails, `./machines` can't be found.

**Step 3.** Let the aggregator take any session that has the counted fields:

````diff
diff --git a/src/bun/aggregator.ts b/src/bun/aggregator.ts
--- a/src/bun/aggregator.ts
+++ b/src/bun/aggregator.ts
@@ -10,6 +10,23 @@ import {
 
 const DEFAULT_TIME_ZONE = "UTC";
 
+/** The part of a session the daily totals are made of. */
+export type CountedSession = Pick<
+  Session,
+  | "source"
+  | "startTime"
+  | "parsedAt"
+  | "durationMs"
+  | "model"
+  | "repoName"
+  | "messageCount"
+  | "toolCallCount"
+  | "totalTokens"
+  | "totalCostUsd"
+  | "modelUsage"
+  | "prompts"
+>;
+
 const addStats = (target: DayStats, source: DayStats): void => {
   target.sessions += source.sessions;
   target.messages += source.messages;
@@ -23,7 +40,7 @@ const addStats = (target: DayStats, source: DayStats): void => {
   target.durationMs += source.durationMs;
 };
 
-const parseSessionTimestamp = (session: Session): Date | null => {
+const parseSessionTimestamp = (session: CountedSession): Date | null => {
   const timestamp = session.startTime ?? session.parsedAt;
   if (typeof timestamp !== "string" || timestamp.length < 10) {
     return null;
@@ -78,7 +95,7 @@ const formatHourKey = (date: Date, formatter: Intl.DateTimeFormat): string | nul
   return String(hourNum).padStart(2, "0");
 };
 
-const toDayKey = (session: Session, dateFormatter: Intl.DateTimeFormat): string => {
+const toDayKey = (session: CountedSession, dateFormatter: Intl.DateTimeFormat): string => {
   const parsed = parseSessionTimestamp(session);
   if (parsed) {
     return formatDateKey(parsed, dateFormatter);
@@ -92,14 +109,14 @@ const toDayKey = (session: Session, dateFormatter: Intl.DateTimeFormat): string
   return formatDateKey(new Date(), dateFormatter);
 };
 
-const toHourKey = (session: Session, hourFormatter: Intl.DateTimeFormat): string | null => {
+const toHourKey = (session: CountedSession, hourFormatter: Intl.DateTimeFormat): string | null => {
   const parsed = parseSessionTimestamp(session);
   if (!parsed) return null;
 
   return formatHourKey(parsed, hourFormatter);
 };
 
-const toSessionStats = (session: Session): DayStats => ({
+const toSessionStats = (session: CountedSession): DayStats => ({
   sessions: 1,
   messages: session.messageCount,
   toolCalls: session.toolCallCount,
@@ -194,7 +211,7 @@ export const resolveAggregationTimeZone = (timeZone?: string): string =>
   resolveFormatterTimeZone(timeZone);
 
 export const aggregateSessionsByDate = (
-  sessions: Session[],
+  sessions: CountedSession[],
   options: AggregateSessionsOptions = {},
 ): DailyStore => {
   const timeZone = resolveFormatterTimeZone(options.timeZone);
````

**Step 4.** Write `src/bun/machines.ts`:

````ts
// Several Machines in one wrapped: writes this Machine's Snapshot and keeps the
// ones merged from others in ~/.ai-wrapped/machines.json, apart from the
// sessions of this Machine's own logs. Terms: GLOSSARY.md. Why: docs/adr/0002.

import { mkdirSync } from "node:fs";
import { rename, stat } from "node:fs/promises";
import { hostname } from "node:os";
import { basename, join } from "node:path";
import { SESSION_SOURCES, type TokenUsage } from "../shared/schema";
import type { CountedSession } from "./aggregator";
import type { Session } from "./session-schema";
import { paths, readSessionCache } from "./store";

const KIND = "ai-wrapped-snapshot";
const VERSION = 1;
const MACHINES_PATH = join(paths.dataDir, "machines.json");

/** What a Snapshot holds per session: the numbers, and what recognises a copied log. No paths. */
export interface SnapshotSession extends CountedSession {
  id: string;
  /** Name of the log file, without its folder. */
  file: string;
}

export interface Snapshot {
  kind: typeof KIND;
  version: typeof VERSION;
  machine: string;
  exportedAt: string;
  sessions: SnapshotSession[];
}

export interface MergedMachine {
  name: string;
  exportedAt: string;
  mergedAt: string;
  sessions: SnapshotSession[];
}

interface MachinesFile {
  version: typeof VERSION;
  /** This Machine's own name, fixed by its first export. */
  name: string | null;
  machines: MergedMachine[];
}

/* ---------------- sessions ---------------- */

export const toSnapshotSession = (session: Session): SnapshotSession => ({
  // Some agents' ids are made of folder names (Codebuff): keep those unreadable.
  id: /[\\/]/.test(session.id) ? new Bun.CryptoHasher("sha256").update(session.id).digest("hex") : session.id,
  file: basename(session.filePath),
  source: session.source,
  startTime: session.startTime,
  parsedAt: session.parsedAt,
  durationMs: session.durationMs,
  model: session.model,
  repoName: session.repoName,
  messageCount: session.messageCount,
  toolCallCount: session.toolCallCount,
  totalTokens: session.totalTokens,
  totalCostUsd: session.totalCostUsd,
  modelUsage: session.modelUsage,
  ...(session.prompts ? { prompts: session.prompts } : {}),
});

const sessionKey = (session: SnapshotSession) =>
  JSON.stringify([session.source, session.file, session.id, session.startTime]);

/**
 * All Machines' sessions, with a log that was copied between Machines counted
 * once, where it has the most messages (the first Machine's if equal). Sessions of one Machine are never
 * dropped against each other: its own scan already settled those.
 */
export const combineMachines = (machines: SnapshotSession[][]): SnapshotSession[] => {
  const owner = new Map<string, { machine: number; messages: number }>();
  machines.forEach((sessions, machine) => {
    for (const session of sessions) {
      const key = sessionKey(session);
      const current = owner.get(key);
      if (!current || session.messageCount > current.messages) owner.set(key, { machine, messages: session.messageCount });
    }
  });
  return machines.flatMap((sessions, machine) =>
    sessions.filter((session) => owner.get(sessionKey(session))?.machine === machine),
  );
};

/* ---------------- reading a Snapshot ---------------- */

const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("not an object");
  return value as Record<string, unknown>;
};
const list = (value: unknown): unknown[] => {
  if (!Array.isArray(value)) throw new Error("not a list");
  return value;
};
const text = (value: unknown): string => {
  if (typeof value !== "string" || value.length === 0) throw new Error("missing text");
  return value;
};
const label = (value: unknown): string => {
  if (typeof value !== "string") throw new Error("not text");
  return value;
};
const time = (value: unknown): string => {
  const at = text(value);
  if (Number.isNaN(Date.parse(at))) throw new Error("not a time");
  return at;
};
const count = (value: unknown): number => {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new Error("not a count");
  return value;
};
const orNull = <T>(value: unknown, read: (value: unknown) => T): T | null => (value === null ? null : read(value));

const readTokens = (value: unknown): TokenUsage => {
  const tokens = record(value);
  return {
    inputTokens: count(tokens.inputTokens),
    outputTokens: count(tokens.outputTokens),
    cacheReadTokens: count(tokens.cacheReadTokens),
    cacheWriteTokens: count(tokens.cacheWriteTokens),
    reasoningTokens: count(tokens.reasoningTokens),
  };
};

const readSession = (value: unknown): SnapshotSession => {
  const session = record(value);
  const agent = text(session.source);
  const source = SESSION_SOURCES.find((known) => known === agent);
  if (!source) throw new Error(`unknown agent "${agent}"`);
  const prompts = session.prompts === undefined ? null : record(session.prompts);
  return {
    id: text(session.id),
    file: text(session.file),
    source,
    startTime: orNull(session.startTime, time),
    parsedAt: time(session.parsedAt),
    durationMs: orNull(session.durationMs, count),
    model: orNull(session.model, label),
    repoName: orNull(session.repoName, label),
    messageCount: count(session.messageCount),
    toolCallCount: count(session.toolCallCount),
    totalTokens: readTokens(session.totalTokens),
    totalCostUsd: orNull(session.totalCostUsd, count),
    modelUsage: list(session.modelUsage).map((item) => {
      const usage = record(item);
      return {
        model: label(usage.model),
        messageCount: count(usage.messageCount),
        toolCallCount: count(usage.toolCallCount),
        tokens: readTokens(usage.tokens),
        costUsd: count(usage.costUsd),
      };
    }),
    ...(prompts
      ? { prompts: { count: count(prompts.count), words: count(prompts.words), longest: count(prompts.longest) } }
      : {}),
  };
};

export const machineName = (value: string): string => {
  const name = value.trim();
  if (name.length === 0 || name.length > 64 || /\p{Cc}/u.test(name)) {
    throw new Error("A machine name needs 1 to 64 characters on one line.");
  }
  return name;
};

/** Checks a Snapshot and keeps only the fields it should have. */
export const parseSnapshot = (json: string): Snapshot => {
  let raw: Record<string, unknown>;
  try {
    raw = record(JSON.parse(json));
  } catch {
    throw new Error("not a Snapshot (make one with `ai-wrapped export`)");
  }
  if (raw.kind !== KIND) throw new Error("not a Snapshot (make one with `ai-wrapped export`)");
  if (raw.version !== VERSION) throw new Error("made by another version of ai-wrapped; update both machines and export again");
  return {
    kind: KIND,
    version: VERSION,
    machine: machineName(text(raw.machine)),
    exportedAt: time(raw.exportedAt),
    sessions: list(raw.sessions).map((session, index) => {
      try {
        return readSession(session);
      } catch (error) {
        throw new Error(`session ${index + 1} can't be read: ${(error as Error).message}`);
      }
    }),
  };
};

/* ---------------- merging ---------------- */

/**
 * How many sessions of `before` are gone from `after`. Goes by how often each
 * log and id appears, not by start time: Cursor's can move between two exports,
 * and Kimi gives every session the same id.
 */
const countLost = (before: SnapshotSession[], after: SnapshotSession[]): number => {
  const left = new Map<string, number>();
  const key = (session: SnapshotSession) => JSON.stringify([session.source, session.file, session.id]);
  for (const session of after) left.set(key(session), (left.get(key(session)) ?? 0) + 1);
  let lost = 0;
  for (const session of before) {
    const remaining = left.get(key(session)) ?? 0;
    if (remaining > 0) left.set(key(session), remaining - 1);
    else lost += 1;
  }
  return lost;
};

/** Each Snapshot takes the place of what its Machine had. Throws before changing anything. */
export const mergeSnapshots = (
  current: MergedMachine[],
  snapshots: Snapshot[],
  options: { replace?: boolean; now: string },
): MergedMachine[] => {
  const names = snapshots.map((snapshot) => snapshot.machine);
  const twice = names.find((name, index) => names.indexOf(name) !== index);
  if (twice) throw new Error(`Two of the files are from "${twice}". Merge only its newest, or export one with another --name.`);

  for (const { machine, exportedAt, sessions } of options.replace ? [] : snapshots) {
    const old = current.find((entry) => entry.name === machine);
    if (!old) continue;
    const lost = countLost(old.sessions, sessions);
    if (lost > 0) {
      throw new Error(
        `The new file lacks ${lost} of the ${old.sessions.length} sessions "${machine}" has here. ` +
          "Is it another machine with the same name, was it set up again, or were logs deleted there? " +
          "To keep both, export again with another --name. To drop the old sessions, merge with --replace.",
      );
    }
    if (Date.parse(exportedAt) < Date.parse(old.exportedAt)) {
      throw new Error(`The file from "${machine}" was exported before the one merged here. To go back to it, merge with --replace.`);
    }
  }

  return [
    ...current.filter((entry) => !names.includes(entry.name)),
    ...snapshots.map(({ machine, exportedAt, sessions }) => ({ name: machine, exportedAt, mergedAt: options.now, sessions })),
  ];
};

/* ---------------- storage ---------------- */

/** Fails on a damaged file: carrying on would drop the other Machines from every total. */
const readMachinesFile = async (): Promise<MachinesFile> => {
  const file = Bun.file(MACHINES_PATH);
  if (!(await file.exists())) return { version: VERSION, name: null, machines: [] };
  let data: MachinesFile | null = null;
  try {
    data = (await file.json()) as MachinesFile;
  } catch {
    // Reported below.
  }
  if (data?.version !== VERSION || !Array.isArray(data.machines) || !data.machines.every((entry) => Array.isArray(entry?.sessions))) {
    throw new Error(`Can't read ${MACHINES_PATH}. Move it away and merge your Snapshots again.`);
  }
  return data;
};

/** Through a temporary file, so a crash can't leave half of it. */
const writeMachinesFile = async (data: MachinesFile): Promise<void> => {
  mkdirSync(paths.dataDir, { recursive: true });
  const temporary = `${MACHINES_PATH}.${process.pid}.tmp`;
  await Bun.write(temporary, JSON.stringify(data));
  await rename(temporary, MACHINES_PATH);
};

export const readMergedMachines = async (): Promise<MergedMachine[]> => (await readMachinesFile()).machines;

/** Size and time of the file, so a scan can tell that a merge or removal happened. */
export const machinesFileState = async (): Promise<{ mtimeMs: number; size: number } | null> => {
  try {
    const { mtimeMs, size } = await stat(MACHINES_PATH);
    return { mtimeMs, size };
  } catch {
    return null;
  }
};

/* ---------------- commands ---------------- */

/** This Machine's Snapshot, from the sessions of its last scan. */
export const createSnapshot = async (name?: string): Promise<Snapshot> => {
  const cache = await readSessionCache();
  const sessions = Object.values(cache?.files ?? {}).flatMap((entry) => entry.sessions);
  if (sessions.length === 0) throw new Error("No sessions to export.");
  const data = await readMachinesFile();
  const machine = machineName(name ?? data.name ?? hostname().replace(/\.local$/, ""));
  if (machine !== data.name) await writeMachinesFile({ ...data, name: machine });
  return { kind: KIND, version: VERSION, machine, exportedAt: new Date().toISOString(), sessions: sessions.map(toSnapshotSession) };
};

export const snapshotFileName = (machine: string): string =>
  `ai-wrapped-${machine.replace(/[\s\\/:*?"<>|]+/g, "-")}.json`;

export const mergeFiles = async (files: string[], options: { replace?: boolean } = {}): Promise<Snapshot[]> => {
  const snapshots = await Promise.all(
    files.map(async (path) => {
      const file = Bun.file(path);
      if (!(await file.exists())) throw new Error(`${path}: no such file`);
      try {
        return parseSnapshot(await file.text());
      } catch (error) {
        throw new Error(`${path}: ${(error as Error).message}`);
      }
    }),
  );
  const data = await readMachinesFile();
  await writeMachinesFile({
    ...data,
    machines: mergeSnapshots(data.machines, snapshots, { ...options, now: new Date().toISOString() }),
  });
  return snapshots;
};

export const removeMachine = async (name: string): Promise<void> => {
  const data = await readMachinesFile();
  if (!data.machines.some((entry) => entry.name === name)) {
    const known = data.machines.map((entry) => `"${entry.name}"`).join(", ");
    throw new Error(`No merged machine named "${name}". ${known ? `Merged here: ${known}.` : "Nothing is merged here."}`);
  }
  await writeMachinesFile({ ...data, machines: data.machines.filter((entry) => entry.name !== name) });
};
````

**Step 5.** Run `bun test src/bun & bun run typecheck & wait`. Expected: all pass, 17 of them new.

**Step 6.** Commit: `feat: Snapshot format for merging several machines`

---

## Task 2: Count merged sessions, and the commands

**Files:** modify `src/bun/scan.ts`, `bin/cli.ts`, `.gitignore`; test in `bin/cli.test.ts`.

The scan remembers the size and time of `machines.json` in `scan-state.json`, the way it already does for T3's cache. A merge or removal therefore rebuilds the totals even when no log changed, and also in a dashboard that is already running, at its next rescan.

**Step 1.** Add `chmodSync` to the `node:fs` import of `bin/cli.test.ts`, and this to its end:

````ts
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
````

**Step 2.** Run `bun test bin -t 'machine|merge'`. Expected: 4 fail (`Unknown command "export"`, and the damaged file is ignored).

**Step 3.** Change the scan:

````diff
diff --git a/src/bun/scan.ts b/src/bun/scan.ts
--- a/src/bun/scan.ts
+++ b/src/bun/scan.ts
@@ -1,6 +1,7 @@
 import type { SessionSource } from "../shared/schema";
 import { aggregateSessionsByDate, resolveAggregationTimeZone } from "./aggregator";
 import { discoverAll } from "./discovery";
+import { combineMachines, machinesFileState, readMergedMachines, toSnapshotSession } from "./machines";
 import { normalizeSession } from "./normalizer";
 import { parseFile } from "./parsers";
 import type { RawParsedSession } from "./parsers/types";
@@ -31,6 +32,7 @@ export interface ScanResult {
 
 type CacheEntry = SessionCacheEntry;
 const T3_STATE_KEY = "t3:usage-cache";
+const MACHINES_STATE_KEY = "machines:file";
 type Candidate = Awaited<ReturnType<typeof discoverAll>>[number];
 
 /** Message ids that carry usage in a parsed Claude file. */
@@ -87,6 +89,10 @@ const parseEntry = async (candidate: Candidate, skip: (ids: string[]) => string[
 };
 
 export const runScan = async (options: ScanOptions = {}): Promise<ScanResult> => {
+  // First: a damaged file stops the scan before it writes anything. The state
+  // before the content, so a merge in between shows up in the next scan.
+  const machines = await machinesFileState();
+  const merged = await readMergedMachines();
   await prefetchPricing();
   const aggregationTimeZone = resolveAggregationTimeZone(options.timeZone);
   const cache = await readSessionCache();
@@ -165,7 +171,14 @@ export const runScan = async (options: ScanOptions = {}): Promise<ScanResult> =>
   const t3Changed = t3
     ? !t3State || t3State.mtimeMs !== t3.mtimeMs || t3State.fileSize !== t3.size
     : Object.keys(entries).some((path) => path.startsWith(T3_KEY_PREFIX));
-  const rebuild = shouldFullScan || changed.length > 0 || reassigned > 0 || moved > 0 || t3Changed;
+  // Another Machine was merged or removed since the last scan.
+  const machinesState = scanState[MACHINES_STATE_KEY];
+  const machinesChanged = machinesState?.mtimeMs !== machines?.mtimeMs || machinesState?.fileSize !== machines?.size;
+  if (machines) {
+    scanState[MACHINES_STATE_KEY] = { source: "claude", fileSize: machines.size, mtimeMs: machines.mtimeMs, parsedAt: new Date().toISOString() };
+  } else delete scanState[MACHINES_STATE_KEY];
+
+  const rebuild = shouldFullScan || changed.length > 0 || reassigned > 0 || moved > 0 || t3Changed || machinesChanged;
   if (rebuild) {
     for (const path of Object.keys(entries)) if (path.startsWith(T3_KEY_PREFIX)) delete entries[path];
     if (t3) Object.assign(entries, await readT3History(t3, entries, livePaths));
@@ -174,18 +187,21 @@ export const runScan = async (options: ScanOptions = {}): Promise<ScanResult> =>
     } else delete scanState[T3_STATE_KEY];
   }
 
-  await writeScanState(scanState);
-
   if (rebuild) {
     await writeSessionCache(entries);
     await writeDailyStore(
       aggregateSessionsByDate(
-        Object.values(entries).flatMap((entry) => entry.sessions),
+        combineMachines([
+          Object.values(entries).flatMap((entry) => entry.sessions).map(toSnapshotSession),
+          ...merged.map((machine) => machine.sessions),
+        ]),
         { timeZone: aggregationTimeZone },
       ),
     );
     await writeAggregationMeta(aggregationTimeZone);
   }
+  // Last: a scan that fails before the totals are written must look unfinished to the next one.
+  await writeScanState(scanState);
 
   return {
     scanned,
````

**Step 4.** Add the commands, their help and the `--uninstall` notice:

````diff
diff --git a/bin/cli.ts b/bin/cli.ts
--- a/bin/cli.ts
+++ b/bin/cli.ts
@@ -113,6 +113,51 @@ async function runHeadless(command: string): Promise<boolean> {
     return true;
   }
 
+  if (command === "export") {
+    const { createSnapshot, machineName, snapshotFileName } = await import("../src/bun/machines");
+    const name = flag("name");
+    if (name !== undefined) machineName(name);
+    if (!has("no-scan")) await (await import("../src/bun/scan")).runScan();
+    const snapshot = await createSnapshot(name);
+    const out = flag("out") || snapshotFileName(snapshot.machine);
+    await Bun.write(out, JSON.stringify(snapshot));
+    console.log(out);
+    console.error(`  ${snapshot.sessions.length} sessions of "${snapshot.machine}". The file has log file names and the name of the folder each session ran in, but no prompts or paths.`);
+    console.error("  Copy it to your main machine, then run there: ai-wrapped merge <file>");
+    return true;
+  }
+
+  if (command === "merge") {
+    const files = process.argv.slice(3).filter((arg) => !arg.startsWith("--"));
+    if (files.length === 0) throw new Error("Name the files to merge: ai-wrapped merge <file...>");
+    const { mergeFiles } = await import("../src/bun/machines");
+    const snapshots = await mergeFiles(files, { replace: has("replace") });
+    await (await import("../src/bun/scan")).runScan();
+    for (const { machine, sessions } of snapshots) console.log(`  Merged ${sessions.length} sessions of "${machine}".`);
+    console.log("  Every command here now counts them. If your wrapped is open, start it again to see them.");
+    return true;
+  }
+
+  if (command === "machines") {
+    const { readMergedMachines, removeMachine } = await import("../src/bun/machines");
+    if (process.argv[3] === "remove") {
+      const name = process.argv[4];
+      if (!name) throw new Error("Name the machine to remove: ai-wrapped machines remove <name>");
+      await removeMachine(name);
+      await (await import("../src/bun/scan")).runScan();
+      console.log(`  Removed "${name}".`);
+      return true;
+    }
+    const { isoDay } = await import("../src/shared/buildPayload");
+    const machines = await readMergedMachines();
+    if (machines.length === 0) console.log("  No other machines are merged here.");
+    for (const { name, sessions, mergedAt } of machines) {
+      const days = sessions.map((session) => isoDay(new Date(session.startTime ?? session.parsedAt))).sort();
+      console.log(`  ${name}: ${sessions.length} sessions, ${days[0] ?? "-"} to ${days.at(-1) ?? "-"}, merged ${isoDay(new Date(mergedAt))}`);
+    }
+    return true;
+  }
+
   if (command === "skill") {
     const sub = process.argv[3];
     const skillFile = join(SKILL_DIR, "SKILL.md");
@@ -165,6 +210,11 @@ async function main() {
     console.log("    prompts --consent [--range R] [--limit 300] [--max-chars 500]");
     console.log("                           Print your typed prompts (JSON lines) for your agent's portrait; only with your OK");
     console.log("                           Publish a share link, optionally with your agent's notes");
+    console.log("    export [--name N] [--out file]");
+    console.log("                           Write this machine's sessions to a file, to merge on your main machine");
+    console.log("    merge <file...> [--replace]");
+    console.log("                           Count other machines' exported sessions here too");
+    console.log("    machines [remove N]    List the merged machines, or remove one");
     console.log("    skill [install]        Print or install the agent skill (SKILL.md)");
     console.log("  Common: --no-scan (use cached stats), --show-repos (show repository names; hidden by default), --no-repos (leave repositories out),");
     console.log("          --cloud file (add usage from chat apps or APIs as totals; see ai-wrapped.com/agents.md)");
@@ -183,6 +233,9 @@ async function main() {
   }
 
   if (process.argv.includes("--uninstall")) {
+    const { readMergedMachines } = await import("../src/bun/machines");
+    const merged = await readMergedMachines().catch(() => []);
+    if (merged.length > 0) console.log(`  This also removes the sessions merged from: ${merged.map((machine) => machine.name).join(", ")}`);
     console.log("  Removing ~/.ai-wrapped...");
     const { rm } = await import("node:fs/promises");
     await rm(join(HOME, ".ai-wrapped"), { recursive: true, force: true });
````

**Step 5.** Add to the end of `.gitignore`:

```
# files from `ai-wrapped export`
ai-wrapped-*.json
```

**Step 6.** Run `bun test bin & bun test src/bun & bun run typecheck & wait`. Expected: all pass.

**Step 7.** Commit: `feat: export, merge and machines commands`

---

## Task 3: Keep the Claude log gap notice about this Machine

**Files:** modify `src/bun/headless.ts`; test in `bin/cli.test.ts`.

`loadPayload` takes the first Claude day from `daily.json`, which now includes other Machines. Their older sessions would hide the notice that this Machine's own logs were deleted.

**Step 1.** Add to the end of `bin/cli.test.ts`:

````ts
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
````

**Step 2.** Run `bun test bin -t 'log gap'`. Expected: fails, `gaps` is missing.

**Step 3.** Use this Machine's own sessions:

````diff
diff --git a/src/bun/headless.ts b/src/bun/headless.ts
--- a/src/bun/headless.ts
+++ b/src/bun/headless.ts
@@ -5,6 +5,7 @@ import { SESSION_SOURCES } from "../shared/schema";
 import {
   buildSharePayload,
   codingStatus,
+  isoDay,
   isWrappedRange,
   modelKeys,
   resolveDateRange,
@@ -16,7 +17,7 @@ import { getDailyTimelineFromStore, getDashboardSummaryFromStore } from "./queri
 import { runScan } from "./scan";
 import { createShareLink, SHARE_ORIGIN } from "./share";
 import { findLogGaps } from "./coverage";
-import { dailyStoreMissingActiveDimension, dailyStoreMissingHourDimension, dailyStoreMissingRepoDimension, readDailyStore } from "./store";
+import { dailyStoreMissingActiveDimension, dailyStoreMissingHourDimension, dailyStoreMissingRepoDimension, readSessionCache } from "./store";
 
 export const parseRange = (value: string | undefined): WrappedRange => {
   if (!value) return `year:${new Date().getFullYear()}`;
@@ -29,12 +30,15 @@ export const parseRange = (value: string | undefined): WrappedRange => {
 
 export const loadPayload = async (range: WrappedRange, options: { scan?: boolean } = {}): Promise<SharePayload> => {
   const payload = await buildPayloadFromStore(range, options);
-  const daily = await readDailyStore();
-  const claudeFrom =
-    Object.keys(daily)
-      .filter((day) => (daily[day]?.bySource.claude?.sessions ?? 0) > 0)
-      .sort()[0] ?? null;
-  const gaps = await findLogGaps(payload, new Date(), claudeFrom);
+  // Only this Machine's own logs: older sessions merged from another one don't fill its gap.
+  const cache = await readSessionCache();
+  const claudeDays = Object.values(cache?.files ?? {})
+    .flatMap((entry) => entry.sessions)
+    .filter((session) => session.source === "claude")
+    .map((session) => isoDay(new Date(session.startTime ?? session.parsedAt)))
+    .sort();
+  if (!claudeDays.some((day) => day >= payload.dateFrom && day <= payload.dateTo)) return payload;
+  const gaps = await findLogGaps(payload, new Date(), claudeDays[0]);
   return gaps.length > 0 ? { ...payload, gaps } : payload;
 };
 
````

**Step 4.** Run `bun test bin & bun test src/bun & bun run typecheck & wait`. Expected: all pass.

**Step 5.** Commit: `fix: judge the Claude log gap by this machine's own sessions`

---

## Task 4: README

**Files:** modify `README.md`, before `## For agents: the AI Wrapped skill`.

**Step 1.** Add:

````markdown
## Several machines

To count several computers in one wrapped, export on each and merge on your main one:

```bash
# on the other machine
ai-wrapped export                    # writes ai-wrapped-<name>.json; --name and --out change the name and the file

# on your main machine, after copying the file over
ai-wrapped merge ai-wrapped-laptop.json
ai-wrapped machines                  # what is merged here
ai-wrapped machines remove laptop
```

From then on every command on the main machine counts both, `share` included. To update, export and merge again: the new file replaces that machine's old one. If the new file is older or lacks sessions the old one had, `merge` stops and says what to do. Run one of these commands at a time.

The file has numbers, model names, log file names, session ids and the name of the folder each session ran in, which the wrapped shows as the repository. It has no prompts, full paths or branches. Nothing is uploaded; you move the file yourself. If you rename a machine with `--name`, remove its old name on the main machine.
````

**Step 2.** Commit: `docs: merging several machines`

---

## Task 5: Verify

1. Run all tests as described under Checks. Expected: 250 earlier tests and 22 new ones pass.
2. With a temporary `HOME` that has a copy of `~/.ai-wrapped`, export with `--no-scan --name other`, merge that file and compare `stats --no-scan` before and after. Expected: the same numbers. Delete the copy.
3. Search the exported file for `/Users/`. Expected: nothing.
4. On a second real Machine: export, copy, merge, open the dashboard. Only the owner can do this one.

## Not in this plan

- Figures per Machine. Each merged session stays under its Machine's name, so this can come later without a new file format.
- An existing bug: when a log of Grok, Kimi, Codebuff, Antigravity or DeepSeek Harness (`session.jsonl`) is deleted while another one is still there, its session disappears from the stats. The "file that moved" cleanup in `src/bun/scan.ts` compares file names, and these agents give every log the same one. On a Machine that uses them, the next merge is then refused as lacking a session; the message names deleted logs as a cause. It needs its own fix and pull request.
