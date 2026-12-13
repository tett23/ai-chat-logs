import { type Dirent, lstatSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import type { GeminiKind } from "./kinds.ts";
import { antigravityDir, geminiCliDir } from "./paths.ts";

type GeminiSource = { kind: GeminiKind; path: string };

export const isConversationId = (name: string): boolean =>
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(name);

const entries = (path: string): Dirent[] => {
  try {
    if (lstatSync(path).isSymbolicLink()) return [];
    return readdirSync(path, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
};

const directories = (path: string): string[] =>
  entries(path).filter((entry) => entry.isDirectory()).map((entry) => entry.name);

const selectFiles = (dir: string, kind: GeminiKind, matches: (name: string) => boolean): GeminiSource[] =>
  entries(dir).filter((entry) => entry.isFile() && matches(entry.name)).map((entry) => ({ kind, path: join(dir, entry.name) }));

// Fixed directory names may be missing, but errors from non-directory entries must surface.
const hasChild = (dir: string, name: string): boolean =>
  entries(dir).some((entry) => entry.name === name && !entry.isSymbolicLink());

const geminiCliSources = (root: string): GeminiSource[] => {
  if (!hasChild(root, "tmp")) return [];
  const tmp = join(root, "tmp");
  return directories(tmp).flatMap((project) =>
    selectFiles(join(tmp, project, "chats"), "gemini-cli/session", (name) => /^session-.*\.jsonl?$/.test(name)),
  );
};

const antigravitySources = (root: string): GeminiSource[] => {
  if (!hasChild(root, "brain")) return [];
  const brain = join(root, "brain");
  return directories(brain).filter(isConversationId).flatMap((session) => {
    const base = join(brain, session);
    if (!hasChild(base, ".system_generated")) return [];
    return selectFiles(join(base, ".system_generated/logs"), "antigravity/transcript", (name) =>
      name === "transcript_full.jsonl" || name === "transcript.jsonl");
  });
};

export const listGeminiSources = (env: Record<string, string | undefined>): GeminiSource[] =>
  [...geminiCliSources(resolve(geminiCliDir(env))), ...antigravitySources(resolve(antigravityDir(env)))].sort(
    (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
  );
