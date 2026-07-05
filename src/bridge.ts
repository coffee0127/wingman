/**
 * Bridge between the OpenAI-style HTTP layer and the Copilot SDK.
 * Owns a single shared CopilotClient; each chat completion request runs in
 * its own short-lived session (the OpenAI API is stateless).
 */

import type { ModelInfo } from "@github/copilot-sdk";
import { CopilotClient } from "@github/copilot-sdk";

let client: CopilotClient | undefined;

export async function getClient(): Promise<CopilotClient> {
  if (!client) {
    client = new CopilotClient();
    await client.start();
  }
  return client;
}

export async function stopClient(): Promise<void> {
  if (client) {
    await client.stop();
    client = undefined;
  }
}

const MODEL_CACHE_TTL_MS = 60_000;
let modelCache: { models: ModelInfo[]; fetchedAt: number } | undefined;

export async function listModels(): Promise<ModelInfo[]> {
  const now = Date.now();
  if (modelCache && now - modelCache.fetchedAt < MODEL_CACHE_TTL_MS) {
    return modelCache.models;
  }
  const models = await (await getClient()).listModels();
  modelCache = { models, fetchedAt: now };
  return models;
}

export class AbortError extends Error {
  constructor() {
    super("Request aborted by client");
    this.name = "AbortError";
  }
}

export interface RunChatOptions {
  model: string;
  systemPrompt: string;
  prompt: string;
  reasoningEffort?: "low" | "medium" | "high" | "xhigh";
  streaming: boolean;
  timeoutMs: number;
  signal?: AbortSignal;
  onContentDelta?: (text: string) => void;
  onReasoningDelta?: (text: string) => void;
}

export interface RunChatResult {
  content: string;
  reasoning: string;
  finishReason: string;
  usage: { promptTokens: number; completionTokens: number };
}

export async function runChat(options: RunChatOptions): Promise<RunChatResult> {
  const copilot = await getClient();
  const session = await copilot.createSession({
    model: options.model,
    streaming: options.streaming,
    availableTools: [],
    systemMessage: { mode: "replace", content: options.systemPrompt },
    ...(options.reasoningEffort ? { reasoningEffort: options.reasoningEffort } : {}),
  });

  try {
    return await new Promise<RunChatResult>((resolve, reject) => {
      const messageParts: string[] = [];
      const reasoningParts: string[] = [];
      let finishReason = "stop";
      let promptTokens = 0;
      let completionTokens = 0;
      let settled = false;

      const timer = setTimeout(() => {
        fail(new Error(`Request timed out after ${options.timeoutMs}ms`), true);
      }, options.timeoutMs);

      const cleanup = () => {
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", onAbort);
      };
      const fail = (error: Error, abortSession: boolean) => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        if (abortSession) {
          session.abort().catch(() => {});
        }
        reject(error);
      };
      const onAbort = () => {
        fail(new AbortError(), true);
      };
      if (options.signal) {
        if (options.signal.aborted) {
          onAbort();
          return;
        }
        options.signal.addEventListener("abort", onAbort, { once: true });
      }

      session.on("assistant.message_delta", (event) => {
        options.onContentDelta?.(event.data.deltaContent);
      });
      session.on("assistant.reasoning_delta", (event) => {
        options.onReasoningDelta?.(event.data.deltaContent);
      });
      session.on("assistant.message", (event) => {
        if (event.data.content) {
          messageParts.push(event.data.content);
        }
      });
      session.on("assistant.reasoning", (event) => {
        if (event.data.content) {
          reasoningParts.push(event.data.content);
        }
      });
      session.on("assistant.usage", (event) => {
        promptTokens += event.data.inputTokens ?? 0;
        completionTokens += event.data.outputTokens ?? 0;
        if (event.data.finishReason) {
          finishReason = event.data.finishReason;
        }
      });
      session.on("session.error", (event) => {
        fail(new Error(event.data.message ?? "Copilot session error"), false);
      });
      session.on("session.idle", () => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        resolve({
          content: messageParts.join("\n\n"),
          reasoning: reasoningParts.join("\n\n"),
          finishReason,
          usage: { promptTokens, completionTokens },
        });
      });

      session.send({ prompt: options.prompt }).catch((error) => {
        fail(error instanceof Error ? error : new Error(String(error)), false);
      });
    });
  } finally {
    await session.disconnect().catch(() => {});
  }
}
