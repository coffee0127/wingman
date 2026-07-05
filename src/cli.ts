/**
 * Wingman CLI entry point.
 *
 * Subcommands:
 *   run      Run the server in the foreground (default)
 *   start    Run the server as a background daemon
 *   stop     Stop the background daemon
 *   restart  Restart the background daemon
 *   status   Show daemon status + health
 *   logs     Tail the daemon log file
 */

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isSea } from "node:sea";
import { getHost, getPort, loadEnvFiles, RUNTIME_DIR } from "./env.js";
import { startServer } from "./server.js";

const PID_FILE = path.join(RUNTIME_DIR, "wingman.pid");
const LOG_FILE = path.join(RUNTIME_DIR, "wingman.log");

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

function runningPid(): number | undefined {
  if (!existsSync(PID_FILE)) {
    return undefined;
  }
  const pid = Number(readFileSync(PID_FILE, "utf8").trim());
  if (!Number.isInteger(pid) || pid <= 0) {
    rmSync(PID_FILE, { force: true });
    return undefined;
  }
  try {
    process.kill(pid, 0);
    return pid;
  } catch {
    rmSync(PID_FILE, { force: true });
    return undefined;
  }
}

async function healthCheck(): Promise<boolean> {
  try {
    const response = await fetch(`http://${getHost()}:${getPort()}/health`, {
      signal: AbortSignal.timeout(3000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function commandStart(): Promise<void> {
  const existing = runningPid();
  if (existing) {
    console.log(`wingman already running (pid ${existing}, port ${getPort()})`);
    return;
  }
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
  writeFileSync(PID_FILE, String(child.pid));

  for (let attempt = 0; attempt < 30; attempt++) {
    await sleep(500);
    if (await healthCheck()) {
      console.log(`wingman started (pid ${child.pid}) on http://${getHost()}:${getPort()}/v1`);
      console.log(`logs: ${LOG_FILE}`);
      return;
    }
    if (runningPid() === undefined) {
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

async function commandStop(): Promise<void> {
  const pid = runningPid();
  if (!pid) {
    console.log("wingman is not running");
    return;
  }
  process.kill(pid, "SIGTERM");
  for (let attempt = 0; attempt < 20; attempt++) {
    await sleep(500);
    if (runningPid() === undefined) {
      console.log(`wingman stopped (pid ${pid})`);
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
  console.log(`wingman stopped (pid ${pid})`);
}

async function commandStatus(): Promise<void> {
  const pid = runningPid();
  if (!pid) {
    console.log("wingman is not running");
    process.exitCode = 1;
    return;
  }
  const healthy = await healthCheck();
  console.log(`wingman is running (pid ${pid}, port ${getPort()}, health: ${healthy ? "ok" : "unreachable"})`);
  if (!healthy) {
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

function printHelp(): void {
  console.log(
    [
      "Usage: wingman [command]",
      "",
      "Commands:",
      "  run      Run the server in the foreground (default)",
      "  start    Run the server as a background daemon",
      "  stop     Stop the background daemon",
      "  restart  Restart the background daemon",
      "  status   Show daemon status",
      "  logs     Tail the daemon log file",
      "  help     Show this help",
      "",
      `Config: WINGMAN_PORT env var, ./.env, or ${path.join(RUNTIME_DIR, ".env")}`,
    ].join("\n"),
  );
}

async function main(): Promise<void> {
  loadEnvFiles();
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
      await commandStart();
      break;
    case "status":
      await commandStatus();
      break;
    case "logs":
      commandLogs();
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
