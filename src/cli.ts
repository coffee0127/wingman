/**
 * Wingman CLI entry point.
 *
 * Subcommands:
 *   run       Run the server in the foreground (default)
 *   start     Run the server as a background daemon (replaces stale daemons)
 *   stop      Stop the background daemon
 *   restart   Restart the background daemon
 *   status    Show daemon status + health
 *   logs      Tail the daemon log file
 *   settings  Print effective settings JSON (--default for built-in defaults)
 */

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isSea } from "node:sea";
import {
  ANNOTATED_SETTINGS_TEMPLATE,
  ensureSettingsFile,
  getHost,
  getPort,
  getSettings,
  RUNTIME_DIR,
  SETTINGS_FILE,
} from "./config.js";
import { startServer } from "./server.js";
import { VERSION } from "./version.js";

const PID_FILE = path.join(RUNTIME_DIR, "wingman.pid");
const LOG_FILE = path.join(RUNTIME_DIR, "wingman.log");

interface DaemonHealth {
  status?: string;
  version?: string;
  pid?: number;
  execPath?: string;
  startedAt?: number;
}

function selfCommand(extraArgs: string[]): { command: string; args: string[] } {
  if (isSea()) {
    return { command: process.execPath, args: extraArgs };
  }
  const script = process.argv[1] ?? "";
  if (script.endsWith(".ts")) {
    // Dev mode via tsx: plain node cannot execute TypeScript.
    const tsxBin = path.join(path.dirname(script), "..", "node_modules", ".bin", "tsx");
    return { command: tsxBin, args: [script, ...extraArgs] };
  }
  return { command: process.execPath, args: [script, ...extraArgs] };
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function runningPid(): number | undefined {
  if (!existsSync(PID_FILE)) {
    return undefined;
  }
  const pid = Number(readFileSync(PID_FILE, "utf8").trim());
  if (!Number.isInteger(pid) || pid <= 0) {
    rmSync(PID_FILE, { force: true });
    return undefined;
  }
  if (isAlive(pid)) {
    return pid;
  }
  rmSync(PID_FILE, { force: true });
  return undefined;
}

function writePidFile(pid: number): void {
  mkdirSync(RUNTIME_DIR, { recursive: true });
  writeFileSync(PID_FILE, String(pid));
}

async function fetchHealth(): Promise<DaemonHealth | undefined> {
  try {
    const response = await fetch(`http://${getHost()}:${getPort()}/health`, {
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) {
      return undefined;
    }
    const payload = (await response.json()) as DaemonHealth;
    return payload.status === "ok" ? payload : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A daemon is stale when its version differs from this CLI, or when the
 * binary it was started from has been replaced on disk since it booted
 * (e.g. a rebuilt Wingman.app at the same path).
 */
function isStaleDaemon(health: DaemonHealth): boolean {
  if (health.version !== VERSION) {
    return true;
  }
  if (health.execPath && typeof health.startedAt === "number") {
    try {
      if (statSync(health.execPath).mtimeMs > health.startedAt) {
        return true;
      }
    } catch {
      // binary gone; treat as stale
      return true;
    }
  }
  return false;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function stopPid(pid: number): Promise<void> {
  try {
    process.kill(pid, "SIGTERM");
  } catch {
    rmSync(PID_FILE, { force: true });
    return;
  }
  for (let attempt = 0; attempt < 20; attempt++) {
    await sleep(500);
    if (!isAlive(pid)) {
      rmSync(PID_FILE, { force: true });
      return;
    }
  }
  console.log("graceful stop timed out, sending SIGKILL");
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // already gone
  }
  rmSync(PID_FILE, { force: true });
}

async function spawnDaemon(): Promise<void> {
  mkdirSync(RUNTIME_DIR, { recursive: true });
  const logFd = openSync(LOG_FILE, "a");
  const { command, args } = selfCommand(["run"]);
  const child = spawn(command, args, {
    detached: true,
    stdio: ["ignore", logFd, logFd],
    env: process.env,
  });
  child.unref();
  if (child.pid === undefined) {
    console.error("failed to spawn wingman daemon");
    process.exitCode = 1;
    return;
  }
  writePidFile(child.pid);

  for (let attempt = 0; attempt < 30; attempt++) {
    await sleep(500);
    const health = await fetchHealth();
    if (health) {
      console.log(`wingman v${VERSION} started (pid ${child.pid}) on http://${getHost()}:${getPort()}/v1`);
      console.log(`logs: ${LOG_FILE}`);
      return;
    }
    if (!isAlive(child.pid)) {
      break;
    }
  }
  console.error("wingman failed to start; last log lines:");
  try {
    const lines = readFileSync(LOG_FILE, "utf8").trimEnd().split("\n");
    console.error(lines.slice(-5).join("\n"));
  } catch {
    // no log available
  }
  process.exitCode = 1;
}

async function commandStart(): Promise<void> {
  const health = await fetchHealth();
  if (health) {
    if (!isStaleDaemon(health)) {
      if (typeof health.pid === "number") {
        writePidFile(health.pid);
      }
      console.log(`wingman already running (pid ${health.pid ?? "?"}, port ${getPort()}, v${health.version})`);
      return;
    }
    const stalePid = health.pid ?? runningPid();
    if (stalePid) {
      console.log(`replacing stale wingman daemon (pid ${stalePid}, v${health.version ?? "unknown"})`);
      await stopPid(stalePid);
    }
  } else {
    const pid = runningPid();
    if (pid) {
      console.log(`replacing unresponsive wingman daemon (pid ${pid})`);
      await stopPid(pid);
    }
  }
  await spawnDaemon();
}

async function commandStop(): Promise<void> {
  const pid = runningPid() ?? (await fetchHealth())?.pid;
  if (!pid) {
    console.log("wingman is not running");
    return;
  }
  await stopPid(pid);
  console.log(`wingman stopped (pid ${pid})`);
}

async function commandStatus(): Promise<void> {
  const health = await fetchHealth();
  const pid = runningPid() ?? health?.pid;
  if (!pid && !health) {
    console.log("wingman is not running");
    process.exitCode = 1;
    return;
  }
  const staleNote = health && isStaleDaemon(health) ? ", stale binary — run `wingman start` to replace" : "";
  console.log(
    `wingman is running (pid ${pid ?? "?"}, port ${getPort()}, health: ${health ? "ok" : "unreachable"}` +
      `${health?.version ? `, v${health.version}` : ""}${staleNote})`,
  );
  if (!health) {
    process.exitCode = 1;
  }
}

function commandLogs(): void {
  if (!existsSync(LOG_FILE)) {
    console.log(`no log file yet at ${LOG_FILE}`);
    return;
  }
  const tail = spawn("tail", ["-f", LOG_FILE], { stdio: "inherit" });
  tail.on("exit", (code) => {
    process.exitCode = code ?? 0;
  });
}

function commandSettings(): void {
  const useDefault = process.argv[3] === "--default";
  const payload = useDefault ? ANNOTATED_SETTINGS_TEMPLATE : getSettings();
  console.log(JSON.stringify(payload, null, 2));
}

function printHelp(): void {
  console.log(
    [
      `Usage: wingman [command]   (v${VERSION})`,
      "",
      "Commands:",
      "  run       Run the server in the foreground (default)",
      "  start     Run the server as a background daemon (replaces stale daemons)",
      "  stop      Stop the background daemon",
      "  restart   Restart the background daemon",
      "  status    Show daemon status",
      "  logs      Tail the daemon log file",
      "  settings  Print effective settings (add --default for built-in defaults)",
      "  help      Show this help",
      "",
      `Config: ${SETTINGS_FILE} (partial overrides merge over defaults;`,
      '"*.desc" keys are documentation and ignored).',
    ].join("\n"),
  );
}

async function main(): Promise<void> {
  ensureSettingsFile();
  const command = process.argv[2] ?? "run";

  switch (command) {
    case "run":
      await startServer();
      break;
    case "start":
      await commandStart();
      break;
    case "stop":
      await commandStop();
      break;
    case "restart":
      await commandStop();
      await spawnDaemon();
      break;
    case "status":
      await commandStatus();
      break;
    case "logs":
      commandLogs();
      break;
    case "settings":
      commandSettings();
      break;
    case "help":
    case "--help":
    case "-h":
      printHelp();
      break;
    default:
      console.error(`Unknown command: ${command}\n`);
      printHelp();
      process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
