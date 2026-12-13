// docs/adr/0049: decode source snapshots into the blocks shared by the CLI and GUI.
import { basename, dirname, extname } from "node:path";
import { isConversationId } from "./gemini-sources.ts";
import type { GeminiKind } from "./kinds.ts";

type Json = Record<string, unknown>;
type Role = "user" | "assistant";
type Block =
  | { type: "text"; text: string }
  | { type: "thinking"; thinking: string }
  | { type: "tool_use"; id: string; name: string; input: unknown }
  | { type: "tool_result"; tool_use_id: string; content: string; is_error?: boolean };

export type SnapshotMessage = {
  uuid: string;
  timestamp: string;
  role: Role;
  model: string | null;
  content: Block[];
};
export type ConversationSnapshot = {
  sessionId: string;
  lastUpdated: string | null;
  priority: number;
  messages: SnapshotMessage[];
};

const object = (value: unknown): Json | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Json : null;

const record = (value: unknown): Json => {
  const row = object(value);
  if (row === null) throw new Error("expected a JSON object");
  return row;
};

const string = (value: unknown): string | null => typeof value === "string" ? value : null;
const id = (value: unknown): string | null => typeof value === "string" && value.trim() !== "" ? value : null;
const array = (value: unknown): unknown[] => Array.isArray(value) ? value : [];

const iso = (value: unknown): string | null => {
  const text = string(value);
  if (text === null || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(text)) return null;
  const day = text.slice(0, 10);
  const dayStart = Date.parse(`${day}T00:00:00.000Z`);
  const millis = Date.parse(text);
  if (!Number.isFinite(millis) || !Number.isFinite(dayStart) || !new Date(dayStart).toISOString().startsWith(day)) return null;
  return new Date(millis).toISOString();
};

const messageTimestamp = (value: unknown): string => {
  const timestamp = iso(value);
  if (timestamp === null) throw new Error("invalid message timestamp");
  return timestamp;
};

function* readJsonLines(text: string): IterableIterator<Json> {
  if (text !== "" && !text.endsWith("\n")) throw new Error("incomplete JSONL line");
  for (const [index, line] of text.split("\n").entries()) {
    if (line.trim() === "") continue;
    try {
      yield record(JSON.parse(line));
    } catch {
      throw new Error(`invalid JSONL at line ${index + 1}`);
    }
  }
}

const textParts = (value: unknown): unknown[] => Array.isArray(value) ? value : [value];

const textBlock = (text: unknown, thought = false): Block[] => {
  if (typeof text !== "string" || text === "") return [];
  return thought ? [{ type: "thinking", thinking: text }] : [{ type: "text", text }];
};

const combineText = (blocks: readonly Block[]): Block[] => {
  const combined: Block[] = [];
  for (const block of blocks) {
    const previous = combined.at(-1);
    if (block.type === "text" && previous?.type === "text") previous.text += block.text;
    else combined.push(block);
  }
  return combined;
};

const toolUse = (call: Json, fallbackId: string): Block[] => {
  const name = id(call.name);
  return name === null ? [] : [{ type: "tool_use", id: id(call.id) ?? fallbackId, name, input: call.args ?? {} }];
};

const toolOutput = (value: unknown): string => {
  if (typeof value === "string") return value;
  const result = object(value);
  if (result === null) return JSON.stringify(value) ?? "";
  if (typeof result.output === "string") return result.output;
  if (typeof result.error === "string") return result.error;
  return JSON.stringify(result);
};

const toolResult = (tool_use_id: string, value: unknown, isError = false): Block =>
  ({ type: "tool_result", tool_use_id, content: toolOutput(value), ...(isError ? { is_error: true } : {}) });

const geminiPart = (value: unknown, fallbackId: string): Block[] => {
  if (typeof value === "string") return textBlock(value);
  const part = object(value);
  if (part === null) return [];
  const call = object(part.functionCall);
  if (call !== null) return toolUse(call, fallbackId);
  const response = object(part.functionResponse);
  if (response !== null && response.response !== undefined) {
    const responseId = id(response.id) ?? id(response.name) ?? fallbackId;
    return [toolResult(responseId, response.response, object(response.response)?.error !== undefined)];
  }
  return textBlock(part.text, part.thought === true);
};

const geminiThought = (value: unknown): Block[] => {
  const thought = object(value);
  if (thought === null || typeof thought.description !== "string") return [];
  const subject = string(thought.subject);
  return textBlock(subject ? `**${subject}** ${thought.description}` : thought.description, true);
};

const geminiToolResults = (call: Json, fallbackId: string): Block[] => {
  if (call.result === undefined || call.result === null) return [];
  const callId = id(call.id) ?? fallbackId;
  if (!Array.isArray(call.result)) return [toolResult(callId, call.result, call.status === "error")];
  return call.result.flatMap((part) => {
    const response = object(object(part)?.functionResponse);
    if (response !== null) {
      return [toolResult(id(response.id) ?? callId, response.response, object(response.response)?.error !== undefined)];
    }
    const text = string(part) ?? string(object(part)?.text);
    return text === null ? [] : [toolResult(callId, text, call.status === "error")];
  });
};

const geminiBlocks = (row: Json, uuid: string): Block[] => {
  const parts = textParts(row.content);
  const content = combineText(parts.flatMap((part, i) => geminiPart(part, `${uuid}:part:${i}`)));
  const thoughts = content.some((block) => block.type === "thinking") ? [] : array(row.thoughts).flatMap(geminiThought);
  const inlineCalls = content.filter((block) => block.type === "tool_use");
  const calls = array(row.toolCalls).flatMap((value, i) => {
    const call = object(value);
    if (call === null) return [];
    const fallbackId = `${uuid}:call:${i}`;
    const use = inlineCalls.some((block) => block.id === call.id) ? [] : toolUse(call, fallbackId);
    return [...use, ...geminiToolResults(call, fallbackId)];
  });
  return [...thoughts, ...content, ...calls];
};

const geminiMessage = (row: Json): SnapshotMessage[] => {
  if (row.type !== "user" && row.type !== "gemini") return [];
  const uuid = id(row.id);
  if (uuid === null) throw new Error("missing message ID");
  return [{
    uuid, timestamp: messageTimestamp(row.timestamp), role: row.type === "user" ? "user" : "assistant",
    model: string(row.model), content: geminiBlocks(row, uuid),
  }];
};

const geminiSnapshot = (path: string, text: string): ConversationSnapshot => {
  const legacy = extname(path) === ".json";
  const rows = legacy ? [record(JSON.parse(text))] : readJsonLines(text);
  const messages = new Map<string, Json>();
  let metadata: Json = {};
  const save = (value: unknown): void => {
    const message = record(value);
    const key = id(message.id);
    if (key !== null) messages.set(key, message);
    else if (message.type === "user" || message.type === "gemini") throw new Error("missing message ID");
  };
  for (const row of rows) {
    if (typeof row.$rewindTo === "string") {
      if (!messages.has(row.$rewindTo)) messages.clear();
      else {
        let remove = false;
        for (const key of messages.keys()) {
          if (key === row.$rewindTo) remove = true;
          if (remove) messages.delete(key);
        }
      }
    } else if (typeof row.id === "string" || row.type === "user" || row.type === "gemini") {
      save(row);
    } else {
      const update = object(row.$set);
      if (update !== null) {
        metadata = { ...metadata, ...update };
        if (Array.isArray(update.messages)) {
          messages.clear();
          update.messages.forEach(save);
        }
      } else if (typeof row.sessionId === "string") {
        metadata = { ...metadata, ...row };
        array(row.messages).forEach(save);
      }
    }
  }
  const sessionId = id(metadata.sessionId);
  if (sessionId === null) throw new Error("missing Gemini CLI sessionId");
  return { sessionId, lastUpdated: iso(metadata.lastUpdated), priority: legacy ? 0 : 1, messages: [...messages.values()].flatMap(geminiMessage) };
};

const antigravitySnapshot = (path: string, text: string): ConversationSnapshot => {
  const sessionId = basename(dirname(dirname(dirname(path))));
  if (!isConversationId(sessionId)) throw new Error("missing Antigravity conversation UUID in path");
  const messages = new Map<string, SnapshotMessage>();
  for (const row of readJsonLines(text)) {
    if (row.type !== "USER_INPUT" && row.type !== "PLANNER_RESPONSE") continue;
    if (!Number.isSafeInteger(row.step_index)) throw new Error("invalid Antigravity step_index");
    const timestamp = messageTimestamp(row.created_at);
    const identity = JSON.stringify([sessionId, row.step_index, row.type, row.created_at]);
    const uuid = new Bun.CryptoHasher("sha256").update(identity).digest("hex");
    const content = [
      ...textBlock(row.content),
      ...textBlock(row.thinking, true),
      ...array(row.tool_calls).flatMap((value, i) => {
        const call = object(value);
        return call === null ? [] : toolUse(call, `${uuid}:call:${i}`);
      }),
    ];
    // For a repeated step, preserve the position of the row that supplied the value.
    messages.delete(uuid);
    messages.set(uuid, { uuid, timestamp, role: row.type === "USER_INPUT" ? "user" : "assistant", model: string(row.model), content });
  }
  return { sessionId, lastUpdated: null, priority: basename(path) === "transcript_full.jsonl" ? 1 : 0, messages: [...messages.values()] };
};

const decoder = new TextDecoder("utf-8", { fatal: true });
export const parseGeminiSnapshot = (kind: GeminiKind, path: string, bytes: Uint8Array): ConversationSnapshot => {
  const text = decoder.decode(bytes);
  return kind === "gemini-cli/session" ? geminiSnapshot(path, text) : antigravitySnapshot(path, text);
};
