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

export interface CopilotSettings {
  home: string;
  path: string | null;
  githubToken: string | null;
}

export interface WingmanSettings {
  port: number;
  host: string;
  requestTimeoutMs: number;
  copilot: CopilotSettings;
}

export const DEFAULT_SETTINGS: WingmanSettings = {
  port: 11434,
  host: "127.0.0.1",
  requestTimeoutMs: 300_000,
  copilot: {
    home: "~/.wingman/copilot-home",
    path: null,
    githubToken: null,
  },
};

/** Annotated defaults template; kept in sync with settings.example.json. */
export const ANNOTATED_SETTINGS_TEMPLATE: Record<string, unknown> = {
  "port.desc": "Wingman listening port",
  port: DEFAULT_SETTINGS.port,
  "host.desc": "Bind address; keep 127.0.0.1 to stay local-only",
  host: DEFAULT_SETTINGS.host,
  "requestTimeoutMs.desc": "Per-request timeout in milliseconds",
  requestTimeoutMs: DEFAULT_SETTINGS.requestTimeoutMs,
  copilot: {
    "home.desc": "Copilot runtime state directory; keeps Wingman sessions out of your ~/.copilot history",
    home: DEFAULT_SETTINGS.copilot.home,
    "path.desc":
      "Copilot CLI executable path; null lets Wingman auto-resolve (bundled runtime in Wingman.app, PATH lookup for the standalone binary)",
    path: DEFAULT_SETTINGS.copilot.path,
    "githubToken.desc":
      "GitHub token (with Copilot access) used for authentication; null falls back to the logged-in copilot/gh CLI user, which follows `gh auth switch`",
    githubToken: DEFAULT_SETTINGS.copilot.githubToken,
  },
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

function parseCopilotSettings(candidate: Record<string, unknown>): Partial<CopilotSettings> {
  const overrides: Partial<CopilotSettings> = {};
  if (typeof candidate.home === "string" && candidate.home.length > 0) {
    overrides.home = candidate.home;
  }
  if (typeof candidate.path === "string" && candidate.path.length > 0) {
    overrides.path = candidate.path;
  }
  if (typeof candidate.githubToken === "string" && candidate.githubToken.length > 0) {
    overrides.githubToken = candidate.githubToken;
  }
  return overrides;
}

function readUserSettings(): { root: Partial<Omit<WingmanSettings, "copilot">>; copilot: Partial<CopilotSettings> } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(SETTINGS_FILE, "utf8"));
  } catch {
    return { root: {}, copilot: {} };
  }
  if (typeof parsed !== "object" || parsed === null) {
    return { root: {}, copilot: {} };
  }
  const candidate = parsed as Record<string, unknown>;
  const root: Partial<Omit<WingmanSettings, "copilot">> = {};
  if (typeof candidate.port === "number" && Number.isInteger(candidate.port)) {
    root.port = candidate.port;
  }
  if (typeof candidate.host === "string" && candidate.host.length > 0) {
    root.host = candidate.host;
  }
  if (typeof candidate.requestTimeoutMs === "number" && candidate.requestTimeoutMs > 0) {
    root.requestTimeoutMs = candidate.requestTimeoutMs;
  }
  const copilot =
    typeof candidate.copilot === "object" && candidate.copilot !== null
      ? parseCopilotSettings(candidate.copilot as Record<string, unknown>)
      : {};
  return { root, copilot };
}

let cachedSettings: WingmanSettings | undefined;

export function getSettings(): WingmanSettings {
  if (!cachedSettings) {
    const user = readUserSettings();
    cachedSettings = {
      ...DEFAULT_SETTINGS,
      ...user.root,
      copilot: { ...DEFAULT_SETTINGS.copilot, ...user.copilot },
    };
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

export function getRequestTimeoutMs(): number {
  return getSettings().requestTimeoutMs;
}

export function getCopilotHome(): string {
  return expandTilde(getSettings().copilot.home);
}

/**
 * Copilot CLI path resolution: settings copilot.path, else the internal
 * WINGMAN_COPILOT_PATH_FALLBACK set by the macOS menu bar app pointing at
 * its bundled runtime (kept as an env var so a user settings.json still wins).
 */
export function getCopilotPath(): string | null {
  const configured = getSettings().copilot.path ?? process.env.WINGMAN_COPILOT_PATH_FALLBACK ?? null;
  return configured ? expandTilde(configured) : null;
}

/**
 * Explicit GitHub token for Copilot auth. When null, the SDK falls back to
 * the logged-in copilot/gh CLI user — note that follows `gh auth switch`.
 */
export function getCopilotGitHubToken(): string | null {
  return getSettings().copilot.githubToken;
}
