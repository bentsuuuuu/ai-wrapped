// Several Machines in one wrapped: writes this Machine's Snapshot and keeps the
// ones merged from others in ~/.ai-wrapped/machines.json, apart from the
// sessions of this Machine's own logs. Terms: GLOSSARY.md. Why: docs/adr/0002.

import { mkdirSync } from "node:fs";
import { rename, stat } from "node:fs/promises";
import { hostname } from "node:os";
import { basename, join } from "node:path";
import { SESSION_SOURCES, type TokenUsage } from "../shared/schema";
import type { CountedSession } from "./aggregator";
import { logName } from "./log-name";
import type { Session } from "./session-schema";
import { paths, readSessionCache } from "./store";

const KIND = "ai-wrapped-snapshot";
const VERSION = 1;
const MACHINES_PATH = join(paths.dataDir, "machines.json");

/** What a Snapshot holds per session: the numbers, and what recognises a copied log. No paths. */
export interface SnapshotSession extends CountedSession {
  id: string;
  /** Log name used to match sessions across Snapshots. */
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
  file: logName(session.source, session.filePath),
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
  JSON.stringify([session.source, logName(session.source, session.file), session.id, session.startTime]);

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
const finiteNumber = (value: unknown): number => {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("not a number");
  return value;
};
const count = (value: unknown): number => {
  const number = finiteNumber(value);
  if (number < 0) throw new Error("not a count");
  return number;
};
const orNull = <T>(value: unknown, read: (value: unknown) => T): T | null => (value === null ? null : read(value));

const readTokens = (value: unknown): TokenUsage => {
  const tokens = record(value);
  return {
    inputTokens: finiteNumber(tokens.inputTokens),
    outputTokens: finiteNumber(tokens.outputTokens),
    cacheReadTokens: finiteNumber(tokens.cacheReadTokens),
    cacheWriteTokens: finiteNumber(tokens.cacheWriteTokens),
    reasoningTokens: finiteNumber(tokens.reasoningTokens),
  };
};

const readSession = (value: unknown): SnapshotSession => {
  const session = record(value);
  const agent = text(session.source);
  const source = SESSION_SOURCES.find((known) => known === agent);
  if (!source) {
    // JSON.stringify leaves DEL and C1 controls literal.
    const quoted = JSON.stringify(agent).replace(/[\u007f-\u009f]/g, (char) => `\\u00${char.charCodeAt(0).toString(16)}`);
    throw new Error(`unknown agent ${quoted}`);
  }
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
    totalCostUsd: orNull(session.totalCostUsd, finiteNumber),
    modelUsage: list(session.modelUsage).map((item) => {
      const usage = record(item);
      return {
        model: label(usage.model),
        messageCount: count(usage.messageCount),
        toolCallCount: count(usage.toolCallCount),
        tokens: readTokens(usage.tokens),
        costUsd: finiteNumber(usage.costUsd),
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
  const key = (session: SnapshotSession) => JSON.stringify([session.source, logName(session.source, session.file), session.id]);
  for (const session of after) left.set(key(session), (left.get(key(session)) ?? 0) + 1);
  const seenDeepSeek = new Set<string>();
  let lost = 0;
  for (const session of before) {
    // Older Snapshots could record the same DeepSeek session under several log generations.
    if (session.source === "deepseek") {
      const fullKey = sessionKey(session);
      if (seenDeepSeek.has(fullKey)) continue;
      seenDeepSeek.add(fullKey);
    }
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
    if (Date.parse(exportedAt) < Date.parse(old.exportedAt)) {
      throw new Error(`The file from "${machine}" was exported before the one merged here. To go back to it, merge with --replace.`);
    }
    const lost = countLost(old.sessions, sessions);
    if (lost > 0) {
      throw new Error(
        `The new file lacks ${lost} of the ${old.sessions.length} sessions "${machine}" has here. ` +
          "Is it another machine with the same name, was it set up again, or were logs deleted there? " +
          "To keep both, export again with another --name. To drop the old sessions, merge with --replace.",
      );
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

const exportedModel = (model: string): string =>
  /^(?:[\\/]|~[\\/]|[a-z]:[\\/]|file:)/i.test(model)
    ? basename(model.replace(/^file:/i, "").replaceAll("\\", "/"))
    : model;

/** This Machine's Snapshot, from the sessions of its last scan. */
export const createSnapshot = async (name?: string): Promise<Snapshot> => {
  const cache = await readSessionCache();
  const sessions = Object.values(cache?.files ?? {}).flatMap((entry) => entry.sessions);
  if (sessions.length === 0) throw new Error("No sessions to export.");
  const data = await readMachinesFile();
  const machine = machineName(name ?? data.name ?? hostname().replace(/\.local$/, ""));
  if (machine !== data.name) await writeMachinesFile({ ...data, name: machine });
  return {
    kind: KIND,
    version: VERSION,
    machine,
    exportedAt: new Date().toISOString(),
    sessions: sessions.map((session) => ({
      ...toSnapshotSession(session),
      model: session.model === null ? null : exportedModel(session.model),
      modelUsage: session.modelUsage.map((usage) => ({ ...usage, model: exportedModel(usage.model) })),
    })),
  };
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
