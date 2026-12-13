#!/usr/bin/env -S bun --no-env-file
import { loadEnvFile } from "../env.ts";
import { listGeminiSources } from "../gemini-sources.ts";

const help = `gemini-log-sources [-h|--help]
  Gemini CLI と Antigravity App の取り込み対象を、種類と絶対パスの順で1行ずつ出力する。
  AI_CHAT_LOGS_GEMINI_CLI_DIR と AI_CHAT_LOGS_ANTIGRAVITY_DIR で入力ディレクトリを指定する。`;

const args = process.argv.slice(2);
if (args.length === 1 && (args[0] === "-h" || args[0] === "--help")) {
  console.log(help);
} else if (args.length !== 0) {
  console.error(help);
  process.exitCode = 2;
} else {
  try {
    loadEnvFile();
    process.stdout.write(listGeminiSources(process.env).map(({ kind, path }) => `${kind}\t${path}\n`).join(""));
  } catch (error) {
    console.error(`gemini-log-sources: ${String(error)}`);
    process.exitCode = 1;
  }
}
