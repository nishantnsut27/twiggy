import { setTimeout as delay } from 'node:timers/promises'
import { ModelUnavailableError, type Model, type ModelMessage, type ModelReply, type ToolCall } from './model'

type Request = Parameters<Model['respond']>[0]
type Config = { keys: string[]; baseUrl: string; models: string[] }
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
const mainModel = 'openai/gpt-oss-120b'
// Groq counts each model's limits separately, so this one can still answer when the main model is used up on every key.
const spareModel = 'openai/gpt-oss-20b'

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
    models: [...new Set([env.GROQ_MODEL || mainModel, spareModel])],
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

async function requestReply(baseUrl: string, key: string, model: string, request: Request): Promise<Omit<ModelReply, 'waited_ms'>> {
  const response = await fetch(baseUrl + '/chat/completions', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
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
    model,
    text,
    toolCalls: calls.filter(Boolean),
    usage: {
      prompt_tokens: usage.prompt_tokens ?? 0,
      completion_tokens: usage.completion_tokens ?? 0,
      cached_tokens: usage.prompt_tokens_details?.cached_tokens ?? 0,
    },
  }
}

export function createGroqModel({ keys, baseUrl, models }: Config): Model {
  const routes = models.flatMap((model) => keys.map((key, index) => ({ model, key, index, pausedUntil: 0, limited: false })))
  const current = new Map(models.map((model) => [model, 0]))

  function pause(route: typeof routes[number], { status, retryAfter }: GroqError) {
    route.limited = status === 429
    if (route.limited) route.pausedUntil = Date.now() + Math.max(retryAfter, 1) * 1000
    // A rejected key fails for every model.
    if (status === 401 || status === 403) {
      for (const other of routes) if (other.key === route.key) other.pausedUntil = Date.now() + rejectedKeyPause
    }
  }

  // Every key for the main model comes first, starting with the one that worked last.
  function inOrder() {
    return models.flatMap((model) => {
      const own = routes.filter((route) => route.model === model)
      const first = current.get(model)!
      return [...own.slice(first), ...own.slice(0, first)]
    })
  }

  return {
    async respond(request) {
      let streamed = false
      const tracked = { ...request, onText: (delta: string) => { streamed = true; request.onText(delta) } }
      let wait = 0
      let waited = 0

      for (let round = 0; round < 2; round++) {
        for (const route of inOrder()) {
          if (route.pausedUntil > Date.now()) continue
          try {
            const reply = await requestReply(baseUrl, route.key, route.model, tracked)
            current.set(route.model, route.index)
            return { ...reply, waited_ms: waited }
          } catch (error) {
            // Text already shown cannot be replaced, so the customer retries instead of seeing it twice.
            if (request.signal.aborted || streamed) throw error
            const problem = error instanceof GroqError ? error : new GroqError(0)
            console.warn(`Groq key ${route.index + 1} of ${keys.length} failed with status ${problem.status || 'network error'} on ${route.model}.`)
            pause(route, problem)
          }
        }
        wait = Math.min(...routes.map(({ pausedUntil }) => pausedUntil)) - Date.now()
        if (round > 0 || wait > longestWait) break
        const pauseStart = Date.now()
        await delay(Math.max(wait, 500), undefined, { signal: request.signal })
        waited += Date.now() - pauseStart
      }
      const limited = routes.some((route) => route.limited && route.pausedUntil > Date.now())
      throw new ModelUnavailableError(limited, Math.ceil(Math.max(wait, 0) / 1000))
    },
  }
}
