export type ToolCall = { id: string; name: string; arguments: string }

export type ModelMessage =
  | { role: 'system' | 'user'; text: string }
  | { role: 'assistant'; text: string; toolCalls: ToolCall[] }
  | { role: 'tool'; callId: string; name: string; text: string }

export type ToolDefinition = { name: string; description: string; parameters: Record<string, unknown> }

export type Usage = { prompt_tokens: number; completion_tokens: number; cached_tokens: number }

// `waited_ms` is the time spent waiting for a rate limit to pass.
export type ModelReply = { text: string; toolCalls: ToolCall[]; usage: Usage; model: string; waited_ms: number }

export type Model = {
  respond(request: {
    messages: ModelMessage[]
    tools: ToolDefinition[]
    signal: AbortSignal
    onText: (delta: string) => void
  }): Promise<ModelReply>
}

export class ModelUnavailableError extends Error {
  constructor(readonly rateLimited: boolean, readonly retrySeconds = 0) {
    super('The language model is unavailable.')
  }
}
