/**
 * Wingman configuration.
 *
 * Single source of user config: ~/.wingman/settings.json.
 * Partial overrides are allowed — missing keys fall back to built-in
 * defaults. Unknown keys and "*.desc" annotation keys are ignored.
 * An annotated template (see settings.example.json) is written to
 * ~/.wingman/settings.json on first run.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export const RUNTIME_DIR = path.join(os.homedir(), ".wingman");
export const SETTINGS_FILE = path.join(RUNTIME_DIR, "settings.json");

export interface WingmanSettings {
  port: number;
  host: string;
  copilotHome: string;
  copilotPath: string | null;
  requestTimeoutMs: number;
}

export const DEFAULT_SETTINGS: WingmanSettings = {
  port: 11434,
  host: "127.0.0.1",
  copilotHome: "~/.wingman/copilot-home",
  copilotPath: null,
  requestTimeoutMs: 300_000,
};

/** Annotated defaults template; kept in sync with settings.example.json. */
export const ANNOTATED_SETTINGS_TEMPLATE: Record<string, unknown> = {
  "port.desc": "Wingman listening port",
  port: DEFAULT_SETTINGS.port,
  "host.desc": "Bind address; keep 127.0.0.1 to stay local-only",
  host: DEFAULT_SETTINGS.host,
  "copilotHome.desc": "Copilot runtime state directory; keeps Wingman sessions out of your ~/.copilot history",
  copilotHome: DEFAULT_SETTINGS.copilotHome,
  "copilotPath.desc":
    "Copilot CLI executable path; null lets Wingman auto-resolve (bundled runtime in Wingman.app, PATH lookup for the standalone binary)",
  copilotPath: DEFAULT_SETTINGS.copilotPath,
  "requestTimeoutMs.desc": "Per-request timeout in milliseconds",
  requestTimeoutMs: DEFAULT_SETTINGS.requestTimeoutMs,
};

function expandTilde(filePath: string): string {
  if (filePath === "~") {
    return os.homedir();
  }
  if (filePath.startsWith("~/")) {
    return path.join(os.homedir(), filePath.slice(2));
  }
  return filePath;
}

function readUserSettings(): Partial<WingmanSettings> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(SETTINGS_FILE, "utf8"));
  } catch {
    return {};
  }
  if (typeof parsed !== "object" || parsed === null) {
    return {};
  }
  const candidate = parsed as Record<string, unknown>;
  const overrides: Partial<WingmanSettings> = {};
  if (typeof candidate.port === "number" && Number.isInteger(candidate.port)) {
    overrides.port = candidate.port;
  }
  if (typeof candidate.host === "string" && candidate.host.length > 0) {
    overrides.host = candidate.host;
  }
  if (typeof candidate.copilotHome === "string" && candidate.copilotHome.length > 0) {
    overrides.copilotHome = candidate.copilotHome;
  }
  if (typeof candidate.copilotPath === "string" && candidate.copilotPath.length > 0) {
    overrides.copilotPath = candidate.copilotPath;
  }
  if (typeof candidate.requestTimeoutMs === "number" && candidate.requestTimeoutMs > 0) {
    overrides.requestTimeoutMs = candidate.requestTimeoutMs;
  }
  return overrides;
}

let cachedSettings: WingmanSettings | undefined;

export function getSettings(): WingmanSettings {
  if (!cachedSettings) {
    cachedSettings = { ...DEFAULT_SETTINGS, ...readUserSettings() };
  }
  return cachedSettings;
}

/** Writes the annotated settings.json template if the user has none yet. */
export function ensureSettingsFile(): void {
  mkdirSync(RUNTIME_DIR, { recursive: true });
  if (!existsSync(SETTINGS_FILE)) {
    writeFileSync(SETTINGS_FILE, `${JSON.stringify(ANNOTATED_SETTINGS_TEMPLATE, null, 2)}\n`);
  }
}

export function getPort(): number {
  return getSettings().port;
}

export function getHost(): string {
  return getSettings().host;
}

export function getCopilotHome(): string {
  return expandTilde(getSettings().copilotHome);
}

/**
 * Copilot CLI path resolution: settings.copilotPath, else the internal
 * WINGMAN_COPILOT_PATH_FALLBACK set by the macOS menu bar app pointing at
 * its bundled runtime (kept as an env var so a user settings.json still wins).
 */
export function getCopilotPath(): string | null {
  const configured = getSettings().copilotPath ?? process.env.WINGMAN_COPILOT_PATH_FALLBACK ?? null;
  return configured ? expandTilde(configured) : null;
}

export function getRequestTimeoutMs(): number {
  return getSettings().requestTimeoutMs;
}
