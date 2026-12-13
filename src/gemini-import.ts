// docs/adr/0049: archive successful inputs and replace a session's searchable projection atomically.
import type { Database } from "bun:sqlite";
import { type BigIntStats, closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { parseGeminiSnapshot, type ConversationSnapshot } from "./gemini.ts";
import type { GeminiKind } from "./kinds.ts";
import { takePayloadsAfter } from "./payloads.ts";
import { indexTextsAfter, maxRecordRowid, rebuildSessions } from "./summaries.ts";

const sameFile = (a: BigIntStats, b: BigIntStats): boolean =>
  a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;

export const readGeminiFile = (path: string): { content: Uint8Array; size: number; mtimeMs: number } => {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = fstatSync(fd, { bigint: true });
    if (!before.isFile()) throw new Error("expected a regular file");
    const content = readFileSync(fd);
    const after = lstatSync(path, { bigint: true });
    if (before.size !== BigInt(content.length) || !sameFile(before, after)) {
      throw new Error("file changed while being read");
    }
    return { content, size: content.length, mtimeMs: Number(before.mtimeMs) };
  } finally {
    closeSync(fd);
  }
};

const geminiCwd = (path: string): string | null => {
  const marker = join(dirname(dirname(path)), ".project_root");
  try {
    if (!lstatSync(marker).isFile()) return null;
    const { content } = readGeminiFile(marker);
    const text = new TextDecoder().decode(content).replace(/\r?\n$/, "");
    return isAbsolute(text) && !/[\r\n\0]/.test(text) ? text : null;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ELOOP") return null;
    throw error;
  }
};

type Version = { source_id: number; path: string; sha256: string; session_id: string; cwd: string | null };

const sameVersion = (a: Version | null, b: Version | null): boolean =>
  a?.source_id === b?.source_id && a?.sha256 === b?.sha256 && a?.cwd === b?.cwd;

const selection = (db: Database, kind: GeminiKind, sessionId: string): Version | null =>
  db.query<Version, [string, GeminiKind]>(
    `SELECT v.source_id, s.path, v.sha256, v.session_id, v.cwd
     FROM gemini_source_versions v JOIN sources s ON s.id = v.source_id
     WHERE v.session_id = ? AND s.kind = ?
     ORDER BY v.priority DESC, v.last_updated DESC NULLS LAST, s.path ASC
     LIMIT 1`,
  ).get(sessionId, kind);

const removeRecords = (db: Database, sourceId: number): void => {
  db.query("DELETE FROM record_texts WHERE rowid IN (SELECT rowid FROM records WHERE source_id = ?)").run(sourceId);
  db.query("DELETE FROM record_tool_texts WHERE rowid IN (SELECT rowid FROM records WHERE source_id = ?)").run(sourceId);
  db.query("DELETE FROM records WHERE source_id = ?").run(sourceId);
};

const projectRecords = (db: Database, version: Version, snapshot: ConversationSnapshot, now: string): number => {
  const rowidBefore = maxRecordRowid(db);
  const insert = db.query(
    `INSERT INTO records (source_id, line_no, raw, imported_at, type, uuid, session_id, timestamp)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  snapshot.messages.forEach(({ uuid, role, timestamp, model, content }, index) => {
    const raw = JSON.stringify({
      uuid, sessionId: snapshot.sessionId, type: role, timestamp, cwd: version.cwd,
      message: { role, model, content },
    });
    insert.run(version.source_id, index + 1, raw, now, role, uuid, snapshot.sessionId, timestamp);
  });
  indexTextsAfter(db, rowidBefore);
  takePayloadsAfter(db, rowidBefore);
  return snapshot.messages.length;
};

const snapshotFromBlob = (db: Database, kind: GeminiKind, version: Version): ConversationSnapshot => {
  const blob = db.query<{ content: Uint8Array }, [string]>("SELECT content FROM blobs WHERE sha256 = ?").get(version.sha256);
  if (blob === null) throw new Error("missing archived conversation snapshot");
  return parseGeminiSnapshot(kind, version.path, blob.content);
};

// Called within the import transaction, which also stores the input bytes in blobs and file_versions.
export const updateGeminiSnapshot = (
  db: Database,
  kind: GeminiKind,
  path: string,
  sourceId: number,
  sha256: string,
  content: Uint8Array,
  now: string,
): number => {
  const prior = db.query<Pick<Version, "sha256" | "session_id" | "cwd">, [number]>(
    "SELECT sha256, session_id, cwd FROM gemini_source_versions WHERE source_id = ?",
  ).get(sourceId);
  const cwd = kind === "gemini-cli/session" ? geminiCwd(path) : null;
  if (prior?.sha256 === sha256 && prior.cwd === cwd) return 0;

  const snapshot = parseGeminiSnapshot(kind, path, content);
  const affected = [...new Set([prior?.session_id ?? snapshot.sessionId, snapshot.sessionId])];
  const before = affected.map((sessionId) => selection(db, kind, sessionId));
  db.query(
    `INSERT INTO gemini_source_versions (source_id, sha256, session_id, priority, last_updated, cwd)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (source_id) DO UPDATE SET sha256 = excluded.sha256, session_id = excluded.session_id,
       priority = excluded.priority, last_updated = excluded.last_updated, cwd = excluded.cwd`,
  ).run(sourceId, sha256, snapshot.sessionId, snapshot.priority, snapshot.lastUpdated, cwd);

  let added = 0;
  affected.forEach((sessionId, index) => {
    const old = before[index] ?? null;
    const selected = selection(db, kind, sessionId);
    if (sameVersion(old, selected)) return;
    if (old !== null) removeRecords(db, old.source_id);
    if (selected !== null) {
      const data = selected.source_id === sourceId ? snapshot : snapshotFromBlob(db, kind, selected);
      added += projectRecords(db, selected, data, now);
    }
    const provider = kind === "gemini-cli/session" ? "gemini-cli" : "antigravity";
    rebuildSessions(db, [{ provider, sessionId }]);
  });
  return added;
};
