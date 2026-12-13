import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { symlinkSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { isolatedEnv, jsonl, repoRoot, tempDir, writeFile } from "./helpers.ts";

const time = "2026-12-13T00:00:00Z";
const cliId = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
const appId = "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb";
const cliHeader = { sessionId: cliId, projectHash: "project", lastUpdated: time };
const cliMessage = (id: string, type: string, content: unknown) => ({ id, type, content, timestamp: time });
const appStep = (step_index: number, type: string, content: string) => ({ step_index, type, created_at: time, content });

const fixture = () => {
  const home = tempDir();
  const cli = join(home, ".gemini/tmp/project");
  const app = join(home, ".gemini/antigravity/brain", appId, ".system_generated/logs");
  const dbPath = join(home, "logs.sqlite");
  const env = isolatedEnv({ HOME: home, AI_CHAT_LOGS_DB: dbPath });
  const sync = (runEnv = env) => Bun.spawnSync(["/bin/sh", join(repoRoot, "bin/sync")], { env: runEnv });
  const run = (...args: string[]) => Bun.spawnSync(["bun", "--no-env-file", join(repoRoot, "src/cli/chat-log.ts"), ...args], { env });
  const show = (id: string) => run("show", id, "--json").stdout.toString().trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const exportText = (id: string) => run("export", id).stdout.toString();
  const hits = (term: string, ...options: string[]) => run("search", term, "--json", ...options).stdout.toString().trim().split("\n").filter(Boolean).length;
  const query = (sql: string) => {
    const db = new Database(dbPath, { readonly: true });
    try {
      return db.query(sql).all();
    } finally {
      db.close();
    }
  };
  return { home, cli, app, env, sync, run, show, exportText, hits, query };
};

test("ADR 0049 I1, A1: full source sync lists and imports both providers once", () => {
  const f = fixture();
  expect(f.sync().exitCode).toBe(0);
  expect(f.query("SELECT count(*) n FROM file_versions")).toEqual([{ n: 0 }]);
  writeFile(join(f.cli, ".project_root"), "/work/project\n");
  writeFile(join(f.cli, "chats/session-1.jsonl"), jsonl(cliHeader, cliMessage("message-1", "user", [{ text: "Gemini" }, " fixture"])));
  writeFile(join(f.app, "transcript_full.jsonl"), jsonl(appStep(0, "USER_INPUT", "Antigravity fixture")));
  writeFile(join(f.home, ".claude/projects/p/session.jsonl"), jsonl({ type: "user", sessionId: "claude-fixture", message: { role: "user", content: "Claude fixture" } }));
  expect(f.sync().exitCode).toBe(0);
  const sessions = "SELECT provider, cwd, title, message_count FROM session_summaries ORDER BY provider";
  const totals = "SELECT (SELECT count(*) FROM file_versions) versions, (SELECT count(*) FROM records) messages";
  expect(f.query(sessions)).toEqual([
    { provider: "antigravity", cwd: null, title: "Antigravity fixture", message_count: 1 },
    { provider: "claude-code", cwd: null, title: "Claude fixture", message_count: 1 },
    { provider: "gemini-cli", cwd: "/work/project", title: "Gemini fixture", message_count: 1 },
  ]);
  expect(f.query(totals)).toEqual([{ versions: 2, messages: 3 }]);
  expect(f.hits("fixture")).toBe(3);
  expect(f.exportText(cliId)).toContain("Gemini fixture");
  expect(f.run("show", cliId, "--message", "message-1", "--range", "0").stdout.toString()).toContain("Gemini fixture");
  expect(f.exportText(appId)).toContain("Antigravity fixture");
  expect(f.sync().exitCode).toBe(0);
  expect(f.query(totals)).toEqual([{ versions: 2, messages: 3 }]);
  expect(f.hits("fixture")).toBe(3);
  writeFile(join(f.cli, ".project_root"), "/work/updated\n");
  expect(f.sync().exitCode).toBe(0);
  expect(f.query(sessions).at(-1)).toMatchObject({ cwd: "/work/updated" });
  expect(f.query(totals)).toEqual([{ versions: 2, messages: 3 }]);
});

test("ADR 0049 I1, I2, A2: Gemini CLI replays edits and rewind while replacing legacy display", () => {
  const f = fixture();
  const legacy = { ...cliHeader, messages: [cliMessage("legacy-01", "user", "legacy version")] };
  writeFile(join(f.cli, "chats/session-1.json"), JSON.stringify(legacy));
  expect(f.sync().exitCode).toBe(0);
  expect(f.hits("legacy version")).toBe(1);
  const replaced = cliMessage("modified-1", "user", "revised prompt");
  writeFile(join(f.cli, "chats/session-1.jsonl"), jsonl(
    cliHeader,
    cliMessage("original-1", "user", "original prompt"),
    { $set: { messages: [cliMessage("modified-1", "user", "initial prompt")] } },
    cliMessage("rewound-01", "gemini", "rewound response"),
    { $rewindTo: "rewound-01" },
    cliMessage("answer-001", "gemini", "final answer"),
    replaced,
  ));
  expect(f.sync().exitCode).toBe(0);
  expect(f.show(cliId).map((m) => m.uuid)).toEqual(["modified-1", "answer-001"]);
  expect(f.exportText(cliId)).toContain("revised prompt");
  for (const term of ["legacy version", "original prompt", "initial prompt", "rewound response"]) expect(f.hits(term)).toBe(0);
  expect(f.hits("final answer")).toBe(1);
  expect(f.query("SELECT count(*) n FROM file_versions")).toEqual([{ n: 2 }]);
  expect(f.sync().exitCode).toBe(0);
  expect(f.hits("final answer")).toBe(1);
});

test("ADR 0049 I3, I4, A2: Antigravity selects the complete transcript and preserves it on failure or deletion", () => {
  const f = fixture();
  const short = join(f.app, "transcript.jsonl");
  const full = join(f.app, "transcript_full.jsonl");
  const original = jsonl(appStep(0, "USER_INPUT", "complete prompt"), {
    ...appStep(1, "PLANNER_RESPONSE", "complete answer"), model: "model",
    thinking: "recorded thought", tool_calls: [{ name: "read_file", args: { path: "known-input" } }],
  });
  writeFile(short, jsonl(appStep(0, "USER_INPUT", "short preview")));
  expect(f.sync().exitCode).toBe(0);
  const first = f.show(appId)[0]?.uuid;
  expect(f.hits("short preview")).toBe(1);
  writeFile(full, original);
  expect(f.sync().exitCode).toBe(0);
  expect(f.hits("short preview")).toBe(0);
  expect(f.hits("complete")).toBe(2);
  expect(f.hits("recorded thought")).toBe(1);
  expect(f.hits("known-input", "--tools")).toBe(1);
  expect(f.show(appId)[0]?.uuid).toBe(first);
  writeFile(full, original + '{"incomplete"');
  writeFile(join(f.cli, "chats/session-2.jsonl"), jsonl(cliHeader, cliMessage("parallel-1", "user", "other input")));
  expect(f.sync().exitCode).toBe(1);
  expect(f.hits("complete")).toBe(2);
  expect(f.hits("other input")).toBe(1);
  writeFile(full, jsonl(appStep(0, "USER_INPUT", "replaced example")));
  expect(f.sync().exitCode).toBe(0);
  expect(f.hits("complete")).toBe(0);
  expect(f.hits("replaced example")).toBe(1);
  writeFile(full, original);
  expect(f.sync().exitCode).toBe(0);
  expect(f.hits("replaced example")).toBe(0);
  expect(f.hits("complete")).toBe(2);
  unlinkSync(full);
  expect(f.sync().exitCode).toBe(0);
  expect(f.hits("complete")).toBe(2);
  expect(f.hits("short preview")).toBe(0);
  expect(f.query("SELECT count(*) n FROM file_versions")).toEqual([{ n: 4 }]);
});

test("ADR 0049 A1: Gemini listing honors both overrides and skips symlinks", () => {
  const f = fixture();
  const run = (env: Record<string, string | undefined>, ...args: string[]) =>
    Bun.spawnSync(["bun", "--no-env-file", join(repoRoot, "src/cli/gemini-log-sources.ts"), ...args], { env });
  const geminiHome = join(f.home, "gemini-home");
  const cli = writeFile(join(geminiHome, ".gemini/tmp/p/chats/session-1.jsonl"), "");
  const app = writeFile(join(f.app, "transcript.jsonl"), jsonl(appStep(0, "USER_INPUT", "ok")));
  symlinkSync(cli, join(geminiHome, ".gemini/tmp/p/chats/session-link.jsonl"));
  writeFile(join(geminiHome, ".gemini/tmp/p/chats/sub/session-2.json"), "{}");
  const result = run({ ...f.env, GEMINI_CLI_HOME: geminiHome });
  expect(result.exitCode).toBe(0);
  expect(result.stdout.toString().trim().split("\n")).toEqual([
    `antigravity/transcript\t${app}`, `gemini-cli/session\t${cli}`,
  ]);
  const override = writeFile(join(f.home, "chosen-cli/tmp/p/chats/session-1.json"), "{}");
  const appOverride = writeFile(join(f.home, "app-root/brain", appId, ".system_generated/logs/transcript_full.jsonl"), "");
  expect(run({ ...f.env, GEMINI_CLI_HOME: geminiHome, AI_CHAT_LOGS_GEMINI_CLI_DIR: join(f.home, "chosen-cli"), AI_CHAT_LOGS_ANTIGRAVITY_DIR: join(f.home, "app-root") }).stdout.toString()).toBe(
    `antigravity/transcript\t${appOverride}\ngemini-cli/session\t${override}\n`,
  );
  expect(run(f.env, "--help").stdout.toString()).toContain("gemini-log-sources [-h|--help]");
  expect(f.sync().exitCode).toBe(0);
  writeFile(join(f.home, "bad-cli/tmp"), "not a directory");
  expect(f.sync({ ...f.env, AI_CHAT_LOGS_GEMINI_CLI_DIR: join(f.home, "bad-cli"), AI_CHAT_LOGS_ANTIGRAVITY_DIR: join(f.home, "absent") }).exitCode).not.toBe(0);
  expect(f.query("SELECT DISTINCT missing_since FROM sources")).toEqual([{ missing_since: null }]);
});

test("ADR 0049 I2, A2: copies select the newest snapshot and keep linked Gemini tool results", () => {
  const f = fixture();
  const user = cliMessage("prompt-001", "user", "sameprompt");
  const answer = (content: string) => ({
    ...cliMessage("answer-001", "gemini", content),
    thoughts: [{ subject: "Review", description: "plan text" }],
    toolCalls: [{
      id: "call-001", name: "read_file", args: { path: "target" },
      result: [{ functionResponse: { name: "read_file", response: { output: "inspected tool result" } } }],
    }],
  });
  writeFile(join(f.cli, "chats/session-a.jsonl"), jsonl(cliHeader, user, answer("old choice")));
  const latest = join(f.cli, "chats/session-z.jsonl");
  writeFile(latest, jsonl(cliHeader, user, answer("new choice"), { $set: { lastUpdated: "2026-12-13T01:00:00Z" } }));
  expect(f.sync().exitCode).toBe(0);
  expect(f.hits("sameprompt")).toBe(1);
  expect(f.hits("new choice")).toBe(1);
  expect(f.hits("old choice")).toBe(0);
  expect(f.hits("inspected tool result", "--tools")).toBe(1);
  expect(f.exportText(cliId)).toContain("plan text");
  expect(f.exportText(cliId)).toContain("inspected tool result");

  // When the current source changes to an older version, the other archived candidate is selected.
  writeFile(latest, jsonl(cliHeader, user, answer("tie loses")));
  expect(f.sync().exitCode).toBe(0);
  expect(f.hits("old choice")).toBe(1);
  expect(f.hits("new choice")).toBe(0);
  expect(f.hits("tie loses")).toBe(0);

  // The last displayed version survives an invalid timestamp in its replacement.
  writeFile(join(f.cli, "chats/session-a.jsonl"), jsonl(cliHeader, { ...user, timestamp: "2026-02-30T00:00:00Z" }));
  expect(f.sync().exitCode).toBe(1);
  expect(f.hits("old choice")).toBe(1);
});

test("ADR 0049 I1, A2: overlapping imports index each source version once", async () => {
  const f = fixture();
  const source = writeFile(join(f.cli, "chats/session-1.jsonl"), jsonl(cliHeader, cliMessage("message-1", "user", "initial parallel fixture")));
  expect(f.sync().exitCode).toBe(0);
  writeFile(source, jsonl(cliHeader, cliMessage("message-1", "user", "updated parallel fixture")));
  const imports = [0, 1].map(() => Bun.spawn(["/bin/sh", join(repoRoot, "bin/sync")], { env: f.env, stdout: "ignore", stderr: "pipe" }));
  expect(await Promise.all(imports.map((process) => process.exited))).toEqual([0, 0]);
  expect(f.hits("updated parallel fixture")).toBe(1);
  expect(f.hits("initial parallel fixture")).toBe(0);
  expect(f.query("SELECT count(*) n FROM file_versions")).toEqual([{ n: 2 }]);
});
