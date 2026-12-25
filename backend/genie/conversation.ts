import type { PoolClient } from 'pg'
import type { CartItem } from '../cart'
import { pool } from '../db'
import { ApiError } from '../http'
import { transaction } from '../transaction'

export type ToolStep = {
  type: 'tool'
  id: string
  name: string
  args: Record<string, unknown>
  status: 'done' | 'error'
  duration_ms: number
  result: string
}
export type CheckoutStep = {
  type: 'checkout'
  stage: 'first' | 'second'
  items: CartItem[]
  total: number
  order_budget?: number
  expires_at: string
  question: string
}
export type Step = { type: 'text'; text: string } | ToolStep | CheckoutStep | { type: 'order'; order: Record<string, unknown> }

export type PendingCheckout = CheckoutStep & { confirmation_id: string; challenge?: string }
export type TurnStatus = 'running' | 'completed' | 'stopped' | 'failed'
export type Turn = { id: string; message: string; status: TurnStatus; steps: Step[] }

export const leaseSeconds = 120
const visibleTurns = 100

async function lockConversation(client: PoolClient, userId: string) {
  await client.query('INSERT INTO genie_conversations (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [userId])
  const { rows: [row] } = await client.query<{
    pending_checkout: PendingCheckout | null; last_order_id: string | null; busy: boolean
  }>(
    `SELECT pending_checkout, last_order_id, COALESCE(active_until > clock_timestamp(), false) AS busy
     FROM genie_conversations WHERE user_id = $1 FOR UPDATE`,
    [userId],
  )
  if (row.busy) throw new ApiError(409, 'turn_in_progress', 'Genie is still working on the previous message.')
  return row
}

export type StartedTurn = {
  turn: Turn
  history: Turn[]
  pending: PendingCheckout | null
  lastOrderId: string | null
  resumed: boolean
}

// Reusing a message ID resumes an unfinished turn. A finished one returns undefined and never runs again.
export function startTurn(userId: string, id: string, message: string): Promise<StartedTurn | undefined> {
  return transaction(async (client) => {
    const conversation = await lockConversation(client, userId)
    const { rows } = await client.query<Turn>(
      'SELECT id, message, status, steps FROM genie_turns WHERE user_id = $1 ORDER BY position DESC LIMIT 9',
      [userId],
    )
    const existing = (await client.query<Turn>(
      'SELECT id, message, status, steps FROM genie_turns WHERE user_id = $1 AND id = $2',
      [userId, id],
    )).rows[0]
    if (existing?.status === 'completed') return undefined
    if (existing && existing.id !== rows[0].id) {
      throw new ApiError(409, 'turn_outdated', 'The conversation has moved on. Send a new message.')
    }

    if (existing) {
      await client.query("UPDATE genie_turns SET status = 'running' WHERE user_id = $1 AND id = $2", [userId, id])
    } else {
      await client.query("INSERT INTO genie_turns (user_id, id, message, status) VALUES ($1, $2, $3, 'running')", [userId, id, message])
    }
    // Clearing the pending checkout here means only the very next message can ever approve it.
    await client.query(
      `UPDATE genie_conversations SET pending_checkout = NULL, active_turn = $2,
         active_until = clock_timestamp() + make_interval(secs => $3) WHERE user_id = $1`,
      [userId, id, leaseSeconds],
    )
    return {
      turn: existing ?? { id, message, status: 'running', steps: [] },
      history: rows.filter((turn) => turn.id !== id).reverse(),
      pending: conversation.pending_checkout,
      lastOrderId: conversation.last_order_id,
      resumed: Boolean(existing),
    }
  })
}

export async function saveSteps(userId: string, turn: Turn) {
  await pool.query('UPDATE genie_turns SET steps = $3 WHERE user_id = $1 AND id = $2', [userId, turn.id, JSON.stringify(turn.steps)])
}

export function finishTurn(userId: string, turn: Turn, result: {
  status: TurnStatus
  metrics: Record<string, unknown>
  pending: PendingCheckout | null
  lastOrderId: string | null
}) {
  return transaction(async (client) => {
    await client.query(
      'UPDATE genie_turns SET status = $3, steps = $4, metrics = $5 WHERE user_id = $1 AND id = $2',
      [userId, turn.id, result.status, JSON.stringify(turn.steps), JSON.stringify(result.metrics)],
    )
    await client.query(
      `UPDATE genie_conversations SET pending_checkout = $3, last_order_id = $4, active_turn = NULL, active_until = NULL
       WHERE user_id = $1 AND active_turn = $2`,
      [userId, turn.id, result.pending && JSON.stringify(result.pending), result.lastOrderId],
    )
  })
}

export function publicCheckout({ challenge: _challenge, ...checkout }: PendingCheckout) {
  return checkout
}

export async function readConversation(userId: string) {
  // A cart or profile change outside the chat leaves the stored checkout unusable, so it is not offered again.
  const { rows: [conversation] } = await pool.query<{ pending_checkout: PendingCheckout | null; busy: boolean }>(
    `SELECT CASE WHEN v.cart_version = p.cart_version THEN c.pending_checkout END AS pending_checkout,
       COALESCE(c.active_until > clock_timestamp(), false) AS busy
     FROM genie_conversations c JOIN profiles p ON p.user_id = c.user_id
     LEFT JOIN checkout_previews v ON v.user_id = c.user_id AND v.id = (c.pending_checkout->>'confirmation_id')::uuid
     WHERE c.user_id = $1`,
    [userId],
  )
  const { rows } = await pool.query<Turn>(
    'SELECT id, message, status, steps FROM genie_turns WHERE user_id = $1 ORDER BY position DESC LIMIT $2',
    [userId, visibleTurns],
  )
  const pending = conversation?.pending_checkout
  return {
    busy: conversation?.busy ?? false,
    pending_checkout: pending ? publicCheckout(pending) : null,
    turns: rows.reverse(),
  }
}

export function resetConversation(userId: string) {
  return transaction(async (client) => {
    await lockConversation(client, userId)
    await client.query('DELETE FROM genie_turns WHERE user_id = $1', [userId])
    await client.query('UPDATE genie_conversations SET pending_checkout = NULL WHERE user_id = $1', [userId])
  })
}
