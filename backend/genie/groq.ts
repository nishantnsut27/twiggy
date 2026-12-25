import { setTimeout as delay } from 'node:timers/promises'
import { ModelUnavailableError, type Model, type ModelMessage, type ModelReply, type ToolCall } from './model'

type Request = Parameters<Model['respond']>[0]
type Config = { keys: string[]; baseUrl: string; model: string }
type Chunk = {
  choices?: {
    delta?: {
      content?: string | null
      tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[]
    }
    finish_reason?: string | null
  }[]
  usage?: GroqUsage | null
  x_groq?: { usage?: GroqUsage }
  error?: unknown
}
type GroqUsage = {
  prompt_tokens?: number
  completion_tokens?: number
  prompt_tokens_details?: { cached_tokens?: number }
}

const attemptTimeout = 30_000
const longestWait = 25_000
const rejectedKeyPause = 10 * 60_000
const minimumKeys = 3

class GroqError extends Error {
  constructor(readonly status: number, readonly retryAfter = 0) {
    super(`Groq request failed (${status || 'network'}).`)
  }
}

export function groqConfig(env: NodeJS.ProcessEnv): Config | undefined {
  const names = Object.keys(env).filter((name) => /^GROQ_API_KEY_\d+$/.test(name))
    .sort((a, b) => Number(a.slice(13)) - Number(b.slice(13)))
  const keys = [...new Set(names.map((name) => env[name]?.trim() ?? '').filter(Boolean))]
  if (!keys.length) return undefined
  if (keys.length < minimumKeys) {
    console.warn(`Found ${keys.length} different Groq API key(s). Set at least ${minimumKeys} (GROQ_API_KEY_1 to GROQ_API_KEY_${minimumKeys}) so Genie can switch when one fails.`)
  }
  return {
    keys,
    baseUrl: env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1',
    model: env.GROQ_MODEL || 'openai/gpt-oss-120b',
  }
}

function toGroqMessage(message: ModelMessage) {
  if (message.role === 'tool') {
    return { role: 'tool', tool_call_id: message.callId, name: message.name, content: message.text }
  }
  if (message.role === 'assistant') {
    return {
      role: 'assistant',
      content: message.text || null,
      ...(message.toolCalls.length && {
        tool_calls: message.toolCalls.map((call) => ({
          id: call.id, type: 'function', function: { name: call.name, arguments: call.arguments },
        })),
      }),
    }
  }
  return { role: message.role, content: message.text }
}

async function* readChunks(body: ReadableStream<Uint8Array>): AsyncGenerator<Chunk> {
  const decoder = new TextDecoder()
  let buffer = ''
  for await (const bytes of body) {
    buffer += decoder.decode(bytes, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      const data = line.startsWith('data:') ? line.slice(5).trim() : ''
      if (data && data !== '[DONE]') yield JSON.parse(data)
    }
  }
}

async function requestReply(config: Config, key: string, request: Request): Promise<ModelReply> {
  const response = await fetch(config.baseUrl + '/chat/completions', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: config.model,
      messages: request.messages.map(toGroqMessage),
      tools: request.tools.map((tool) => ({ type: 'function', function: tool })),
      stream: true,
      stream_options: { include_usage: true },
      temperature: 0.3,
      max_completion_tokens: 1024,
      reasoning_effort: 'low',
      include_reasoning: false,
    }),
    signal: AbortSignal.any([request.signal, AbortSignal.timeout(attemptTimeout)]),
  })
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    throw new GroqError(response.status, Number(response.headers.get('retry-after')) || 0)
  }

  let text = ''
  let usage: GroqUsage = {}
  let finished = false
  const calls: ToolCall[] = []
  for await (const chunk of readChunks(response.body)) {
    if (chunk.error) throw new GroqError(502)
    usage = chunk.usage ?? chunk.x_groq?.usage ?? usage
    const choice = chunk.choices?.[0]
    if (choice?.delta?.content) {
      text += choice.delta.content
      request.onText(choice.delta.content)
    }
    // Arguments can arrive whole or in fragments, so build each call up by its index.
    for (const part of choice?.delta?.tool_calls ?? []) {
      const call = calls[part.index ?? calls.length] ??= { id: '', name: '', arguments: '' }
      call.id ||= part.id ?? ''
      call.name ||= part.function?.name ?? ''
      call.arguments += part.function?.arguments ?? ''
    }
    if (choice?.finish_reason) finished = true
  }
  if (!finished) throw new GroqError(502)
  return {
    text,
    toolCalls: calls.filter(Boolean),
    usage: {
      prompt_tokens: usage.prompt_tokens ?? 0,
      completion_tokens: usage.completion_tokens ?? 0,
      cached_tokens: usage.prompt_tokens_details?.cached_tokens ?? 0,
    },
  }
}

export function createGroqModel(config: Config): Model {
  const { keys } = config
  const pausedUntil = keys.map(() => 0)
  let current = 0

  return {
    async respond(request) {
      let streamed = false
      const tracked = { ...request, onText: (delta: string) => { streamed = true; request.onText(delta) } }
      let rateLimited = false

      for (let round = 0; round < 2; round++) {
        const first = current
        for (let offset = 0; offset < keys.length; offset++) {
          const index = (first + offset) % keys.length
          if (pausedUntil[index] > Date.now()) continue
          try {
            const reply = await requestReply(config, keys[index], tracked)
            current = index
            return reply
          } catch (error) {
            // Text already shown cannot be replaced, so the customer retries instead of seeing it twice.
            if (request.signal.aborted || streamed) throw error
            const { status, retryAfter } = error instanceof GroqError ? error : new GroqError(0)
            console.warn(`Groq key ${index + 1} of ${keys.length} failed with status ${status || 'network error'}.`)
            if (status === 429) {
              rateLimited = true
              pausedUntil[index] = Date.now() + Math.max(retryAfter, 1) * 1000
            }
            if (status === 401 || status === 403) pausedUntil[index] = Date.now() + rejectedKeyPause
          }
        }
        const wait = Math.min(...pausedUntil) - Date.now()
        if (round > 0 || wait > longestWait) break
        await delay(Math.max(wait, 500), undefined, { signal: request.signal })
      }
      throw new ModelUnavailableError(rateLimited)
    },
  }
}
