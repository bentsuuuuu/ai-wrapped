import { basename } from "node:path";
import type { SessionSource } from "../shared/schema";

// DeepSeek writes each generation of a session to a different file.
export const logName = (source: SessionSource, path: string) =>
  source === "deepseek" ? "session.jsonl" : basename(path);
