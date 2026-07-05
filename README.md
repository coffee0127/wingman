# Wingman

Wingman is a local OpenAI-compatible API server backed by the [GitHub Copilot SDK](https://github.com/github/copilot-sdk).
It routes requests through your Copilot CLI quota, giving any OpenAI client access to
Copilot models (GPT, Claude Sonnet/Haiku, Gemini, ...). Listens on Ollama's default
port (11434), so Ollama-aware tooling pointed at `/v1` works out of the box.

```
OpenAI client ──HTTP──▶ wingman ──JSON-RPC──▶ Copilot CLI ──▶ Copilot models
```

## Prerequisites

- Node.js >= 22.12
- A GitHub Copilot subscription, logged in via `copilot` CLI (the CLI binary itself
  is bundled with the SDK — no separate install needed)

## Usage

```bash
npm install
npm run dev          # run in foreground with tsx
# or
npm run build && npm start
```

For background daemon-style control, use the bundled script:

```bash
bin/wingman start     # build if needed, run in background
bin/wingman stop
bin/wingman restart
bin/wingman status    # shows pid + health check
bin/wingman logs      # tail -f wingman.log
```

Tip: symlink it into your PATH for a global command:

```bash
ln -s "$(pwd)/bin/wingman" /usr/local/bin/wingman
```

Formatting / linting:

```bash
npm run format
npm run lint
```

Server listens on `http://127.0.0.1:11434/v1` by default.

You can override runtime defaults with a local `.env` file (see `.env.example`).

### Endpoints

| Endpoint | Description |
| --- | --- |
| `GET /v1/models` | List models available through Copilot |
| `POST /v1/chat/completions` | Chat completions, streaming and non-streaming |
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

| Env var | Default | Description |
| --- | --- | --- |
| `WINGMAN_PORT` | `11434` | Listen port |
| `HOST` | `127.0.0.1` | Bind address |
| `REQUEST_TIMEOUT_MS` | `300000` | Per-request timeout |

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
