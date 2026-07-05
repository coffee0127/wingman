/** Translates OpenAI chat messages into a Copilot system prompt + user prompt. */
import type {
  AssistantToolCall,
  ChatCompletionRequest,
  ChatMessage,
  ContentPart,
  OpenAIFunctionTool,
} from "./types.js";

const DEFAULT_SYSTEM_PROMPT = "You are a helpful assistant.";

function contentToText(content: string | ContentPart[] | null): string {
  if (content === null) {
    return "";
  }
  if (typeof content === "string") {
    return content;
  }
  return content
    .filter(
      (part): part is { type: "text"; text: string } =>
        part.type === "text" && typeof (part as { text?: unknown }).text === "string",
    )
    .map((part) => part.text)
    .join("\n");
}

export interface TranslatedPrompt {
  systemPrompt: string;
  prompt: string;
}

export interface ToolModePrompt {
  systemPrompt: string;
  prompt: string;
}

/**
 * The OpenAI API is stateless (full history in every request) while a Copilot
 * session is turn-based. A single trailing user message maps directly to one
 * turn; multi-turn history is serialized into a transcript the model can read.
 */
export function translateMessages(messages: ChatMessage[]): TranslatedPrompt {
  const systemParts: string[] = [];
  const conversation: ChatMessage[] = [];

  for (const message of messages) {
    if (message.role === "system" || message.role === "developer") {
      systemParts.push(contentToText(message.content));
    } else {
      conversation.push(message);
    }
  }

  let systemPrompt: string;
  if (systemParts.length > 0) {
    systemPrompt = systemParts.join("\n\n");
  } else {
    systemPrompt = DEFAULT_SYSTEM_PROMPT;
  }

  const [singleMessage] = conversation;
  if (conversation.length === 1 && singleMessage?.role === "user") {
    return { systemPrompt, prompt: contentToText(singleMessage.content) };
  }

  const transcript = conversation
    .map((message) => {
      const label = message.role === "assistant" ? "Assistant" : "User";
      return `${label}: ${contentToText(message.content)}`;
    })
    .join("\n\n");

  const prompt = [
    "The following is the conversation so far. Reply to the last user message.",
    "Respond with the assistant reply only, without any role prefix.",
    "",
    transcript,
  ].join("\n");

  return { systemPrompt, prompt };
}

export function validateRequest(body: unknown): { request: ChatCompletionRequest } | { errorMessage: string } {
  if (typeof body !== "object" || body === null) {
    return { errorMessage: "Request body must be a JSON object" };
  }
  const request = body as ChatCompletionRequest;
  if (typeof request.model !== "string" || request.model.length === 0) {
    return { errorMessage: "'model' is required and must be a string" };
  }
  if (!Array.isArray(request.messages) || request.messages.length === 0) {
    return { errorMessage: "'messages' is required and must be a non-empty array" };
  }
  return { request };
}

function toolCallToLine(toolCall: AssistantToolCall): string {
  return `{"id":"${toolCall.id}","name":"${toolCall.function.name}","arguments":${toolCall.function.arguments}}`;
}

function formatToolList(tools: OpenAIFunctionTool[]): string {
  return tools
    .map((tool) =>
      JSON.stringify({
        name: tool.function.name,
        description: tool.function.description ?? "",
        parameters: tool.function.parameters ?? { type: "object", properties: {} },
      }),
    )
    .join("\n");
}

function messageToConversationLine(message: ChatMessage): string {
  if (message.role === "user") {
    return `User: ${contentToText(message.content)}`;
  }
  if (message.role === "assistant") {
    if (Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
      const toolCalls = message.tool_calls.map((toolCall) => toolCallToLine(toolCall)).join(", ");
      return `Assistant(tool_calls): [${toolCalls}]`;
    }
    return `Assistant: ${contentToText(message.content)}`;
  }
  if (message.role === "tool") {
    return `Tool(${message.tool_call_id ?? "unknown"}): ${contentToText(message.content)}`;
  }
  return `${message.role}: ${contentToText(message.content)}`;
}

export function validateTools(tools: unknown): { tools: OpenAIFunctionTool[] } | { errorMessage: string } {
  if (tools === undefined) {
    return { tools: [] };
  }
  if (!Array.isArray(tools)) {
    return { errorMessage: "'tools' must be an array" };
  }
  const normalized: OpenAIFunctionTool[] = [];
  for (const tool of tools) {
    if (typeof tool !== "object" || tool === null) {
      return { errorMessage: "Each item in 'tools' must be an object" };
    }
    const candidate = tool as {
      type?: unknown;
      function?: { name?: unknown; description?: unknown; parameters?: unknown };
    };
    if (candidate.type !== "function") {
      return { errorMessage: "Only 'function' tool type is supported" };
    }
    if (typeof candidate.function?.name !== "string" || candidate.function.name.length === 0) {
      return { errorMessage: "Each function tool must include a non-empty function.name" };
    }
    if (candidate.function.description !== undefined && typeof candidate.function.description !== "string") {
      return { errorMessage: "function.description must be a string when provided" };
    }
    if (
      candidate.function.parameters !== undefined &&
      (typeof candidate.function.parameters !== "object" || candidate.function.parameters === null)
    ) {
      return { errorMessage: "function.parameters must be a JSON object when provided" };
    }
    normalized.push({
      type: "function",
      function: {
        name: candidate.function.name,
        ...(typeof candidate.function.description === "string" ? { description: candidate.function.description } : {}),
        ...(candidate.function.parameters && typeof candidate.function.parameters === "object"
          ? { parameters: candidate.function.parameters as Record<string, unknown> }
          : {}),
      },
    });
  }
  return { tools: normalized };
}

export function translateMessagesWithTools(messages: ChatMessage[], tools: OpenAIFunctionTool[]): ToolModePrompt {
  const systemParts: string[] = [];
  const conversationLines: string[] = [];

  for (const message of messages) {
    if (message.role === "system" || message.role === "developer") {
      systemParts.push(contentToText(message.content));
      continue;
    }
    conversationLines.push(messageToConversationLine(message));
  }

  const baseSystemPrompt = systemParts.length > 0 ? systemParts.join("\n\n") : DEFAULT_SYSTEM_PROMPT;
  const systemPrompt = [
    baseSystemPrompt,
    "",
    "You can call tools. You must follow this output contract:",
    '1) If a tool call is needed, output JSON only: {"type":"tool_call","tool_calls":[{"name":"tool_name","arguments":{...}}]}',
    '2) If you can answer now, output JSON only: {"type":"final","content":"..."}',
    "3) Never output markdown fences, prose, or extra keys.",
    "4) Tool call arguments must be valid JSON objects.",
  ].join("\n");

  const prompt = [
    "Available tools (JSON):",
    formatToolList(tools),
    "",
    "Conversation transcript:",
    conversationLines.join("\n"),
    "",
    "Return JSON only according to the contract.",
  ].join("\n");

  return { systemPrompt, prompt };
}
