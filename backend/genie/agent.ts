import { randomUUID } from 'node:crypto'
import { getCart, readCart, type Cart } from '../cart'
import { pool } from '../db'
import { conflictsWithAllergens, matchesDiet } from '../diet'
import { ApiError } from '../http'
import { diets, getProfile, knownAllergens, parseDiet, tightenProfile, type Profile } from '../profiles'
import { buildMessages } from './context'
import {
  finishTurn, saveSteps, type StartedTurn, type ToolStep, type TurnStatus,
} from './conversation'
import { toolProblem } from './guards'
import { ModelUnavailableError, type Model, type ToolCall, type ToolDefinition } from './model'
import { summarizeCart, summarizeMenu, summarizeOrder, summarizeSearch } from './results'
import { connectTools, type ToolResult, type Tools } from './tools'

const maxModelCalls = 8
const maxToolCalls = 12
const turnTimeout = 90_000
const withheldTools = new Set(['preview_order', 'place_order'])

export type Emit = (event: string, data: unknown) => void

const restrictProfile: ToolDefinition = {
  name: 'restrict_profile',
  description: 'Save an allergy or a stricter diet that the customer states about themselves. It can only add restrictions, never remove them.',
  parameters: {
    type: 'object',
    properties: {
      allergens: { type: 'array', items: { type: 'string', enum: knownAllergens } },
      diet: { type: 'string', enum: diets },
    },
    additionalProperties: false,
  },
}

type TurnInput = {
  userId: string
  port: number
  authorization: string
  model: Model
  started: StartedTurn
  disconnected: AbortSignal
  emit: Emit
}

function parseArguments(call: ToolCall): Record<string, unknown> | undefined {
  try {
    const value = JSON.parse(call.arguments || '{}')
    return value && typeof value === 'object' && !Array.isArray(value) ? value : undefined
  } catch {
    return undefined
  }
}

class TurnRunner {
  private readonly startedAt = Date.now()
  private readonly signal: AbortSignal
  private readonly interrupted: ToolStep[]
  private readonly metrics = { model_calls: 0, tool_calls: 0, prompt_tokens: 0, completion_tokens: 0, cached_tokens: 0 }
  private tools!: Tools
  private profile!: Profile
  private cart!: Cart

  constructor(private readonly input: TurnInput) {
    this.signal = AbortSignal.any([input.disconnected, AbortSignal.timeout(turnTimeout)])
    const { steps } = input.started.turn
    // A resumed turn keeps its finished tool calls and rewrites the reply that was cut off.
    while (steps.at(-1)?.type === 'text') steps.pop()
    this.interrupted = steps.filter((step) => step.type === 'tool')
  }

  async run() {
    const { userId, started: { turn }, disconnected, emit } = this.input
    let status: TurnStatus = 'completed'
    let failure: { code: string; message: string } | undefined
    try {
      this.tools = await connectTools(this.input.port, this.input.authorization)
      try {
        await this.answer()
      } finally {
        await this.tools.close()
      }
    } catch (error) {
      status = disconnected.aborted ? 'stopped' : 'failed'
      if (status === 'failed') failure = this.describeFailure(error)
    }

    const metrics = { ...this.metrics, latency_ms: Date.now() - this.startedAt }
    await finishTurn(userId, turn, { status, metrics, pending: null, lastOrderId: this.input.started.lastOrderId })
    console.log('genie_turn', JSON.stringify({ status, ...metrics }))
    if (failure) emit('error', failure)
    emit('done', { status, metrics })
  }

  private describeFailure(error: unknown) {
    if (error instanceof ModelUnavailableError) {
      return error.rateLimited
        ? { code: 'model_rate_limited', message: 'Genie is getting too many requests. Wait a minute and retry.' }
        : { code: 'model_unavailable', message: 'Genie cannot reach its language model right now. Retry in a moment.' }
    }
    if (this.signal.aborted) return { code: 'turn_timeout', message: 'That took too long. Retry to continue where it stopped.' }
    console.error('Genie turn failed:', error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error')
    return { code: 'genie_failed', message: 'Something went wrong. Retry to continue where it stopped.' }
  }

  private async answer() {
    this.cart = await getCart(this.input.userId)
    this.profile = await getProfile(this.input.userId)
    await this.converse()
  }

  private async converse() {
    const { started: { turn, history, pending, lastOrderId }, model } = this.input
    const available = [...(await this.tools.list()).filter(({ name }) => !withheldTools.has(name)), restrictProfile]
    const messages = await buildMessages({
      history, turn, profile: this.profile, cart: this.cart, lastOrderId, checkoutCleared: Boolean(pending),
    })

    while (this.metrics.model_calls < maxModelCalls) {
      this.signal.throwIfAborted()
      this.metrics.model_calls++
      const reply = await model.respond({ messages, tools: available, signal: this.signal, onText: (delta) => this.addText(delta) })
      this.metrics.prompt_tokens += reply.usage.prompt_tokens
      this.metrics.completion_tokens += reply.usage.completion_tokens
      this.metrics.cached_tokens += reply.usage.cached_tokens
      if (!reply.toolCalls.length) {
        if (reply.text.trim()) return
        continue
      }

      const calls = reply.toolCalls.map((call) => ({ ...call, id: call.id || randomUUID() }))
      messages.push({ role: 'assistant', text: reply.text, toolCalls: calls })
      for (const call of calls) {
        this.signal.throwIfAborted()
        if (this.metrics.tool_calls >= maxToolCalls) return this.stopAtLimit()
        const seen = messages.filter(({ role, text }) => role !== 'assistant' && !text.startsWith('dish_not_seen'))
          .map(({ text }) => text).join('\n')
        const result = await this.useTool(call, available, seen)
        messages.push({ role: 'tool', callId: call.id, name: call.name, text: result })
      }
    }
    this.stopAtLimit()
  }

  private stopAtLimit() {
    this.say('That needed more steps than I can take in one message. The cart shows what has changed so far. What should I do next?')
  }

  private async useTool(call: ToolCall, available: ToolDefinition[], seen: string) {
    const args = parseArguments(call)
    return this.traced(call.id, call.name, args ?? {}, async () => {
      if (!args) return { ok: false, code: 'invalid_arguments', message: 'Arguments must be a JSON object.' }
      if (!available.some(({ name }) => name === call.name)) {
        return { ok: false, code: 'unknown_tool', message: 'This tool is not available.' }
      }
      const problem = toolProblem({
        name: call.name, args, message: this.input.started.turn.message, cart: this.cart, profile: this.profile, seen,
        interrupted: this.interrupted,
      })
      if (problem) return { ok: false, ...problem }
      return call.name === 'restrict_profile' ? this.restrictProfile(args) : this.tools.call(call.name, args)
    })
  }

  private async traced(id: string, name: string, args: Record<string, unknown>, run: () => Promise<ToolResult>) {
    const { userId, started: { turn }, emit } = this.input
    this.metrics.tool_calls++
    emit('tool', { type: 'tool', id, name, args, status: 'running' })
    const start = Date.now()
    let result: ToolResult
    try {
      result = await run()
    } catch (error) {
      console.error(`Genie tool ${name} failed:`, error instanceof Error ? error.message : 'unknown error')
      result = { ok: false, code: 'tool_failed', message: 'The tool did not respond.' }
    }
    const step: ToolStep = {
      type: 'tool', id, name, args,
      status: result.ok ? 'done' : 'error',
      duration_ms: Date.now() - start,
      result: result.ok ? await this.applyResult(name, args, result.data) : `${result.code}: ${result.message}`,
    }
    turn.steps.push(step)
    await saveSteps(userId, turn)
    emit('tool', step)
    return step.result
  }

  private async applyResult(name: string, args: Record<string, unknown>, data: Record<string, unknown>): Promise<string> {
    const { emit } = this.input
    switch (name) {
      case 'search_restaurants': return summarizeSearch(data, args, this.profile)
      case 'get_menu': return summarizeMenu(data, args, this.profile)
      case 'add_to_cart':
      case 'update_cart':
      case 'view_cart':
        this.cart = data as Cart
        emit('cart', data)
        return summarizeCart(this.cart)
      case 'track_order':
      case 'cancel_order':
        emit('order', data)
        return summarizeOrder(data)
      default:
        return String(data.summary)
    }
  }

  private async restrictProfile(args: Record<string, unknown>): Promise<ToolResult> {
    const { userId, emit } = this.input
    const allergens = args.allergens as string[] | undefined
    try {
      const diet = args.diet === undefined ? undefined : parseDiet(args.diet)
      this.profile = await tightenProfile(userId, { allergens, diet })
    } catch (error) {
      if (error instanceof ApiError) return { ok: false, code: error.code, message: error.message }
      throw error
    }
    emit('profile', this.profile)
    const conflicts = (await readCart(pool, userId)).filter((line) =>
      !matchesDiet(line, this.profile.diet) || conflictsWithAllergens(line, this.profile.allergens))
    return {
      ok: true,
      data: {
        summary: `Saved. Diet ${this.profile.diet}; allergies ${this.profile.allergens.join(', ') || 'none'}.` +
          (conflicts.length ? ` These cart dishes now conflict and must be removed: ${conflicts.map(({ dish_id }) => dish_id).join(', ')}.` : ''),
      },
    }
  }

  private say(text: string) {
    const afterText = this.input.started.turn.steps.at(-1)?.type === 'text'
    this.addText(afterText ? '\n\n' + text : text)
  }

  private addText(delta: string) {
    const { started: { turn }, emit } = this.input
    const last = turn.steps.at(-1)
    if (last?.type === 'text') last.text += delta
    else turn.steps.push({ type: 'text', text: delta })
    emit('text', { delta })
  }
}

export function runTurn(input: TurnInput) {
  return new TurnRunner(input).run()
}
