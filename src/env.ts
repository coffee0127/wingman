/** Loads .env files (cwd, then ~/.wingman) without overriding existing env vars. */

import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

function applyEnvFile(filePath: string): void {
  if (!existsSync(filePath)) {
    return;
  }
  const lines = readFileSync(filePath, "utf8").split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const separator = line.indexOf("=");
    if (separator <= 0) {
      continue;
    }
    const key = line.slice(0, separator).trim();
    if (!key || process.env[key] !== undefined) {
      continue;
    }
    const value = line
      .slice(separator + 1)
      .trim()
      .replace(/^['"]|['"]$/g, "");
    process.env[key] = value;
  }
}

export const RUNTIME_DIR = path.join(os.homedir(), ".wingman");

/** Precedence: real env vars > ./.env > ~/.wingman/.env */
export function loadEnvFiles(): void {
  applyEnvFile(path.join(process.cwd(), ".env"));
  applyEnvFile(path.join(RUNTIME_DIR, ".env"));
}

export function getPort(): number {
  return Number(process.env.WINGMAN_PORT ?? 11434);
}

export function getHost(): string {
  return process.env.HOST ?? "127.0.0.1";
}

export function getCopilotHome(): string {
  return process.env.WINGMAN_COPILOT_HOME ?? path.join(RUNTIME_DIR, "copilot-home");
}
