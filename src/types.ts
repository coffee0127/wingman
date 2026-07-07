/** OpenAI wire-format types (the subset this proxy supports). */

export type Role = "system" | "developer" | "user" | "assistant" | "tool";

export interface TextPart {
  type: "text";
  text: string;
}

export interface OtherPart {
  type: string;
  [key: string]: unknown;
}

export type ContentPart = TextPart | OtherPart;

export interface ChatMessage {
  role: Role;
  content: string | ContentPart[] | null;
  name?: string;
  tool_call_id?: string;
  tool_calls?: AssistantToolCall[];
}

export interface OpenAIFunctionTool {
  type: "function";
  function: {
    name: string;
    description?: string;
    parameters?: Record<string, unknown>;
  };
}

export interface AssistantToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}

export interface ChatCompletionRequest {
  model: string;
  messages: ChatMessage[];
  stream?: boolean;
  stream_options?: { include_usage?: boolean };
  reasoning_effort?: "low" | "medium" | "high" | "xhigh";
  tools?: OpenAIFunctionTool[];
  [key: string]: unknown;
}

export interface ResponsesFunctionTool {
  type: "function";
  name: string;
  description?: string;
  parameters?: Record<string, unknown>;
}

export interface ResponsesMessageInput {
  type: "message";
  role: "system" | "developer" | "user" | "assistant";
  content?: string | Array<{ type?: string; text?: string; [key: string]: unknown }>;
}

export interface ResponsesFunctionCallInput {
  type: "function_call";
  call_id?: string;
  name: string;
  arguments?: string;
}

export interface ResponsesFunctionCallOutputInput {
  type: "function_call_output";
  call_id?: string;
  output?: string;
}

export type ResponsesInputItem = ResponsesMessageInput | ResponsesFunctionCallInput | ResponsesFunctionCallOutputInput;

export interface ResponsesRequest {
  model: string;
  input: string | ResponsesInputItem[];
  instructions?: string;
  stream?: boolean;
  reasoning?: { effort?: "low" | "medium" | "high" | "xhigh"; [key: string]: unknown };
  max_output_tokens?: number;
  tools?: ResponsesFunctionTool[];
  [key: string]: unknown;
}

export interface Usage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
}

export interface OpenAIError {
  error: {
    message: string;
    type: string;
    param: string | null;
    code: string | null;
  };
}
