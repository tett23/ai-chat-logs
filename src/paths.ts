import { join } from "node:path";

type Env = Record<string, string | undefined>;

const home = (env: Env): string => {
  if (!env.HOME) throw new Error("HOME is not set");
  return env.HOME;
};

export const claudeConfigDir = (env: Env): string => env.CLAUDE_CONFIG_DIR || join(home(env), ".claude");

export const desktopAppDir = (env: Env): string =>
  env.AI_CHAT_LOGS_CLAUDE_DESKTOP_DIR || join(home(env), "Library/Application Support/Claude");

const dataHome = (env: Env): string => env.XDG_DATA_HOME || join(home(env), ".local/share");

export const defaultDatabasePath = (env: Env): string => env.AI_CHAT_LOGS_DB || join(dataHome(env), "ai-chat-logs/logs.sqlite");

// docs/adr/0006: where claude-ai-export-convert keeps exports and converted messages.
export const claudeAiDir = (env: Env): string => env.AI_CHAT_LOGS_CLAUDE_AI_DIR || join(dataHome(env), "ai-chat-logs/claude-ai");

// docs/adr/0010: where claude-ai-export-scan looks for downloaded exports.
export const claudeAiInbox = (env: Env): string => env.AI_CHAT_LOGS_CLAUDE_AI_INBOX || join(home(env), "Downloads");

// docs/adr/0032, docs/adr/0034: Codex input and immutable local snapshots.
export const codexDir = (env: Env): string => env.AI_CHAT_LOGS_CODEX_DIR || join(home(env), ".codex");
export const codexStore = (env: Env): string => env.AI_CHAT_LOGS_CODEX_STORE || join(dataHome(env), "ai-chat-logs/codex");


// docs/adr/0049: Gemini CLI and Antigravity App use different roots.
export const geminiCliDir = (env: Env): string => env.AI_CHAT_LOGS_GEMINI_CLI_DIR || join(env.GEMINI_CLI_HOME || home(env), ".gemini");
export const antigravityDir = (env: Env): string => env.AI_CHAT_LOGS_ANTIGRAVITY_DIR || join(home(env), ".gemini/antigravity");
