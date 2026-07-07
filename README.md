# Wingman

Wingman is a local OpenAI-compatible API server backed by the [GitHub Copilot SDK](https://github.com/github/copilot-sdk).
It routes requests through your Copilot CLI quota, giving any OpenAI client access to
Copilot models (GPT, Claude Sonnet/Haiku, Gemini, ...). Listens on Ollama's default
port (11434), so Ollama-aware tooling pointed at `/v1` works out of the box.

```
OpenAI client ──HTTP──▶ wingman ──JSON-RPC──▶ Copilot CLI ──▶ Copilot models
```

## Quick Start (end users)

No Node.js or npm required — just a standalone binary plus the Copilot CLI:

1. Install the [Copilot CLI](https://github.com/features/copilot/cli) and log in
   (run `copilot` once and follow `/login`)
2. Download the `wingman` binary (or build it yourself, see below)
3. Run it:

```bash
./wingman start      # background daemon
./wingman status
./wingman logs
./wingman stop
```

Or `./wingman` alone to run in the foreground. Runtime files (pid, logs,
`settings.json` config) live in `~/.wingman/`.

### Building the standalone binary

```bash
npm install
npm run package      # -> release/wingman (Node SEA single executable)
```

The binary embeds the Node runtime and app code. It spawns the system-installed
`copilot` CLI (from PATH, or set `copilotPath` in `~/.wingman/settings.json`).

### Building the macOS menu bar app

Build files live in `macos/` (`macos/WingmanAppIconBuilder/` holds the icon
source: `render-icon.swift` regenerates `icon.png`, the `.icns` source):

```bash
npm install
npm run app:mac      # -> release/Wingman.app
open release/Wingman.app
```

The menu bar app includes:
- version
- open `~/.wingman/`
- toggle launch at login
- quit

The app bundles a compatible Copilot runtime (`@github/copilot` + platform package)
and uses it by default, avoiding protocol mismatches with an older system-installed
`copilot` CLI.

## Development

Prerequisites: Node.js >= 22.12. In dev mode the Copilot CLI is bundled with the
SDK — no separate install needed.

```bash
npm install
npm run dev          # foreground with tsx
npx tsx src/cli.ts start   # same subcommands as the packaged binary, via tsx
```

Formatting / linting:

```bash
npm run format
npm run lint
```

Server listens on `http://127.0.0.1:11434/v1` by default.

### Endpoints

| Endpoint | Description |
| --- | --- |
| `GET /v1/models` | List models available through Copilot |
| `POST /v1/chat/completions` | Chat completions, streaming and non-streaming |
| `POST /v1/responses` | Responses API, streaming and non-streaming |
| `GET /health` | Health check |

### Examples

```bash
# List models
curl http://127.0.0.1:11434/v1/models

# Chat (non-streaming)
curl http://127.0.0.1:11434/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{"model":"claude-haiku-4.5","messages":[{"role":"user","content":"Hello"}]}'

# Chat (streaming SSE)
curl -N http://127.0.0.1:11434/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{"model":"gpt-5-mini","messages":[{"role":"user","content":"Hello"}],"stream":true}'

# Responses API
curl http://127.0.0.1:11434/v1/responses \
  -H "Content-Type: application/json" \
  -d '{"model":"gpt-5-mini","input":"Hello"}'
```

With the official OpenAI SDK:

```ts
import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "http://127.0.0.1:11434/v1",
  apiKey: "not-needed", // auth comes from your Copilot CLI login
});

const completion = await client.chat.completions.create({
  model: "claude-sonnet-4.5",
  messages: [{ role: "user", content: "Hi" }],
});
```

### Configuration

All configuration lives in `~/.wingman/settings.json`, auto-created with an
annotated template on first run (see `settings.example.json`). Override only
the keys you need — missing keys fall back to built-in defaults, and `*.desc`
keys are documentation, ignored by the parser.

| Key | Default | Description |
| --- | --- | --- |
| `port` | `11434` | Listen port |
| `host` | `127.0.0.1` | Bind address |
| `requestTimeoutMs` | `300000` | Per-request timeout |
| `copilot.home` | `~/.wingman/copilot-home` | Copilot runtime state dir (isolates Wingman sessions from your normal `~/.copilot` history) |
| `copilot.path` | `null` (auto) | Copilot CLI path override |
| `copilot.githubToken` | `null` | GitHub token for Copilot auth; `null` follows the logged-in copilot/gh CLI user (beware: that follows `gh auth switch`) |

Inspect the effective config with `wingman settings` (or `--default` for the
annotated template).

`wingman start` detects stale daemons (version mismatch, or the binary was
replaced on disk after the daemon started) and force-replaces them.

## Supported request fields

- `model` — exact Copilot model id, or a prefix (e.g. `gpt-5` matches `gpt-5-mini` if exact id absent)
- `messages` — `system`/`developer` messages become the session system prompt;
  multi-turn history is serialized into the prompt (the OpenAI API is stateless,
  Copilot sessions are per-request)
- `stream`, `stream_options.include_usage`
- `reasoning_effort` — for models that support it; reasoning output is exposed as
  `reasoning_content` (DeepSeek-style convention)
- `tools` (OpenAI function tools) — returns `tool_calls` with
  `finish_reason: "tool_calls"` when tool invocation is needed

Not supported: image inputs, `n > 1`.

## Notes

- Each request counts against your Copilot usage allowance, same as Copilot CLI prompts.
- Sessions are created per-request with all agent tools disabled — this is a pure
  chat proxy; the model cannot touch your filesystem.
- The server binds to localhost only by default and has no authentication — do not
  expose it to untrusted networks.
- Style tooling uses **Biome** (formatter + linter in one tool), chosen as a modern
  mainstream frontend/TypeScript setup with simpler config and high performance.
