/**
 * Local OpenAI-compatible server backed by the GitHub Copilot SDK.
 *
 * Endpoints:
 *   GET  /v1/models
 *   POST /v1/chat/completions  (stream and non-stream)
 *   GET  /health
 */

import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { AbortError, listModels, runChat, stopClient } from "./bridge.js";
import { translateMessages, translateMessagesWithTools, validateRequest, validateTools } from "./translate.js";
import type { AssistantToolCall, OpenAIError, Usage } from "./types.js";

function loadDotEnvFile(): void {
  const envPath = path.join(process.cwd(), ".env");
  if (!existsSync(envPath)) {
    return;
  }
  const lines = readFileSync(envPath, "utf8").split(/\r?\n/);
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

loadDotEnvFile();

const PORT = Number(process.env.WINGMAN_PORT ?? 11434);
const HOST = process.env.HOST ?? "127.0.0.1";
const REQUEST_TIMEOUT_MS = Number(process.env.REQUEST_TIMEOUT_MS ?? 300_000);

function openAIError(message: string, type: string, code: string | null): OpenAIError {
  return { error: { message, type, param: null, code } };
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

async function readBody(req: http.IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** Resolve the requested model id against Copilot's model list (exact, then prefix). */
async function resolveModel(requested: string): Promise<string | undefined> {
  const models = await listModels();
  if (models.some((model) => model.id === requested)) {
    return requested;
  }
  const prefixMatch = models.find((model) => model.id.startsWith(requested));
  return prefixMatch?.id;
}

function mapFinishReason(finishReason: string): string {
  const known = ["stop", "length", "tool_calls", "content_filter"];
  if (known.includes(finishReason)) {
    return finishReason;
  }
  return "stop";
}

function maybeExtractJson(content: string): unknown {
  const trimmed = content.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1));
      } catch {
        return undefined;
      }
    }
    return undefined;
  }
}

function parseToolModeResponse(content: string): { finalContent?: string; toolCalls?: AssistantToolCall[] } {
  const parsed = maybeExtractJson(content);
  if (typeof parsed !== "object" || parsed === null) {
    return { finalContent: content };
  }
  const candidate = parsed as { type?: unknown; content?: unknown; tool_calls?: unknown[] };
  if (candidate.type === "final" && typeof candidate.content === "string") {
    return { finalContent: candidate.content };
  }
  if (candidate.type !== "tool_call" || !Array.isArray(candidate.tool_calls)) {
    return { finalContent: content };
  }

  const normalized: AssistantToolCall[] = [];
  for (const entry of candidate.tool_calls) {
    if (typeof entry !== "object" || entry === null) {
      continue;
    }
    const tool = entry as { name?: unknown; arguments?: unknown };
    if (typeof tool.name !== "string" || tool.name.length === 0) {
      continue;
    }
    const args =
      typeof tool.arguments === "object" && tool.arguments !== null
        ? JSON.stringify(tool.arguments)
        : typeof tool.arguments === "string"
          ? tool.arguments
          : "{}";
    normalized.push({
      id: `call_${randomUUID().replaceAll("-", "")}`,
      type: "function",
      function: {
        name: tool.name,
        arguments: args,
      },
    });
  }
  if (normalized.length === 0) {
    return { finalContent: content };
  }
  return { toolCalls: normalized };
}

async function handleModels(res: http.ServerResponse): Promise<void> {
  const models = await listModels();
  sendJson(res, 200, {
    object: "list",
    data: models.map((model) => ({
      id: model.id,
      object: "model",
      created: 0,
      owned_by: "github-copilot",
    })),
  });
}

async function handleChatCompletions(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readBody(req));
  } catch {
    sendJson(res, 400, openAIError("Invalid JSON in request body", "invalid_request_error", null));
    return;
  }

  const validated = validateRequest(parsed);
  if ("errorMessage" in validated) {
    sendJson(res, 400, openAIError(validated.errorMessage, "invalid_request_error", null));
    return;
  }
  const request = validated.request;
  const validatedTools = validateTools(request.tools);
  if ("errorMessage" in validatedTools) {
    sendJson(res, 400, openAIError(validatedTools.errorMessage, "invalid_request_error", "invalid_tools"));
    return;
  }
  const requestedTools = validatedTools.tools;

  const model = await resolveModel(request.model);
  if (!model) {
    sendJson(
      res,
      404,
      openAIError(
        `The model '${request.model}' does not exist or is not available`,
        "invalid_request_error",
        "model_not_found",
      ),
    );
    return;
  }

  const translated =
    requestedTools.length > 0
      ? translateMessagesWithTools(request.messages, requestedTools)
      : translateMessages(request.messages);
  const { systemPrompt, prompt } = translated;
  const completionId = `chatcmpl-${randomUUID().replaceAll("-", "")}`;
  const created = Math.floor(Date.now() / 1000);

  const abortController = new AbortController();
  req.on("close", () => {
    if (!res.writableEnded) {
      abortController.abort();
    }
  });

  if (request.stream) {
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });

    const includeUsage = request.stream_options?.include_usage === true;
    const writeChunk = (delta: Record<string, unknown>, finishReason: string | null, usage?: Usage) => {
      const chunk: Record<string, unknown> = {
        id: completionId,
        object: "chat.completion.chunk",
        created,
        model,
        choices: [{ index: 0, delta, finish_reason: finishReason }],
      };
      if (includeUsage) {
        if (usage) {
          // Usage-only final frame per stream_options.include_usage.
          chunk.choices = [];
          chunk.usage = usage;
        } else {
          chunk.usage = null;
        }
      }
      res.write(`data: ${JSON.stringify(chunk)}\n\n`);
    };

    try {
      writeChunk({ role: "assistant", content: "" }, null);
      const result = await runChat({
        model,
        systemPrompt,
        prompt,
        reasoningEffort: request.reasoning_effort,
        streaming: true,
        timeoutMs: REQUEST_TIMEOUT_MS,
        signal: abortController.signal,
        onContentDelta:
          requestedTools.length === 0
            ? (text) => {
                writeChunk({ content: text }, null);
              }
            : undefined,
        onReasoningDelta: (text) => writeChunk({ reasoning_content: text }, null),
      });
      const parsedToolMode = requestedTools.length > 0 ? parseToolModeResponse(result.content) : undefined;
      if (parsedToolMode?.toolCalls) {
        writeChunk(
          {
            tool_calls: parsedToolMode.toolCalls.map((toolCall, index) => ({
              index,
              id: toolCall.id,
              type: "function",
              function: {
                name: toolCall.function.name,
                arguments: toolCall.function.arguments,
              },
            })),
          },
          "tool_calls",
        );
      } else if (parsedToolMode?.finalContent) {
        writeChunk({ content: parsedToolMode.finalContent }, null);
      }
      writeChunk({}, parsedToolMode?.toolCalls ? "tool_calls" : mapFinishReason(result.finishReason));
      if (includeUsage) {
        writeChunk({}, null, {
          prompt_tokens: result.usage.promptTokens,
          completion_tokens: result.usage.completionTokens,
          total_tokens: result.usage.promptTokens + result.usage.completionTokens,
        });
      }
      res.write("data: [DONE]\n\n");
    } catch (error) {
      if (!(error instanceof AbortError)) {
        const message = error instanceof Error ? error.message : String(error);
        res.write(`data: ${JSON.stringify(openAIError(message, "server_error", null))}\n\n`);
      }
    } finally {
      res.end();
    }
    return;
  }

  try {
    const result = await runChat({
      model,
      systemPrompt,
      prompt,
      reasoningEffort: request.reasoning_effort,
      streaming: false,
      timeoutMs: REQUEST_TIMEOUT_MS,
      signal: abortController.signal,
    });
    const parsedToolMode = requestedTools.length > 0 ? parseToolModeResponse(result.content) : undefined;
    const message: Record<string, unknown> = { role: "assistant" };
    if (parsedToolMode?.toolCalls) {
      message.content = null;
      message.tool_calls = parsedToolMode.toolCalls;
    } else {
      message.content = parsedToolMode?.finalContent ?? result.content;
      if (result.reasoning) {
        message.reasoning_content = result.reasoning;
      }
    }
    const finishReason = parsedToolMode?.toolCalls ? "tool_calls" : mapFinishReason(result.finishReason);
    sendJson(res, 200, {
      id: completionId,
      object: "chat.completion",
      created,
      model,
      choices: [
        {
          index: 0,
          message,
          finish_reason: finishReason,
        },
      ],
      usage: {
        prompt_tokens: result.usage.promptTokens,
        completion_tokens: result.usage.completionTokens,
        total_tokens: result.usage.promptTokens + result.usage.completionTokens,
      } satisfies Usage,
    });
  } catch (error) {
    if (error instanceof AbortError) {
      res.destroy();
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    sendJson(res, 500, openAIError(message, "server_error", null));
  }
}

const server = http.createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");

  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
  const route = `${req.method} ${url.pathname}`;

  try {
    if (req.method === "OPTIONS") {
      res.writeHead(204).end();
    } else if (route === "GET /health") {
      sendJson(res, 200, { status: "ok" });
    } else if (route === "GET /v1/models" || route === "GET /models") {
      await handleModels(res);
    } else if (route === "POST /v1/chat/completions" || route === "POST /chat/completions") {
      await handleChatCompletions(req, res);
    } else {
      sendJson(res, 404, openAIError(`Unknown route: ${route}`, "invalid_request_error", null));
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!res.headersSent) {
      sendJson(res, 500, openAIError(message, "server_error", null));
    } else {
      res.end();
    }
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Wingman (OpenAI-compatible Copilot proxy) listening on http://${HOST}:${PORT}/v1`);
});

async function shutdown(): Promise<void> {
  console.log("Shutting down...");
  server.close();
  await stopClient();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
