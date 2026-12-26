import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { PoolClient } from 'pg'
import { enforceOrderBudget, readCart, summarizeCart, validateCart, type CartItem } from './cart'
import { ApiError, uuid } from './http'
import { loadProfile } from './profiles'
import { transaction } from './transaction'

const highTotal = 2000

type Preview = {
  id: string
  cart_version: string
  items: CartItem[]
  total: string
  expired: boolean
  mcp_approval_challenge: string | null
  high_total_approved_at: Date | null
  consumed_at: Date | null
}

function expiredConfirmation(): never {
  throw new ApiError(409, 'confirmation_expired', 'This confirmation has expired. Preview the cart again.')
}

async function loadPreview(client: PoolClient, userId: string, confirmationId: string): Promise<Preview> {
  const { rows: [preview] } = await client.query<Preview>(
    `SELECT id, cart_version, items, total, high_total_approved_at, consumed_at, mcp_approval_challenge, expires_at <= clock_timestamp() AS expired
     FROM checkout_previews WHERE user_id = $1 AND id = $2`,
    [userId, confirmationId],
  )
  if (!preview) throw new ApiError(404, 'confirmation_not_found', 'Confirmation not found.')
  if (preview.consumed_at) throw new ApiError(409, 'confirmation_used', 'This confirmation has already been used.')
  if (preview.expired) expiredConfirmation()
  return preview
}

async function checkoutCart(client: PoolClient, userId: string, profile: Awaited<ReturnType<typeof loadProfile>>) {
  const lines = await readCart(client, userId, true)
  if (!lines.length) throw new ApiError(409, 'cart_empty', 'The cart is empty.')
  validateCart(lines, profile, true)
  return enforceOrderBudget(summarizeCart(lines, profile))
}

async function confirmCurrentCart(client: PoolClient, userId: string, id: string) {
  const profile = await loadProfile(client, userId, true)
  const preview = await loadPreview(client, userId, id)
  if (profile.cart_version !== preview.cart_version) {
    throw new ApiError(409, 'confirmation_stale', 'The cart or profile changed. Preview the cart again.')
  }

  const cart = await checkoutCart(client, userId, profile)
  if (String(cart.total) !== preview.total || !isDeepStrictEqual(cart.items, preview.items)) {
    throw new ApiError(409, 'confirmation_stale', 'The cart or pricing changed. Preview the cart again.')
  }
  return { profile, preview, cart }
}

export async function previewCart(userId: string) {
  return transaction(async (client) => {
    const profile = await loadProfile(client, userId, true)
    const cart = await checkoutCart(client, userId, profile)
    const { rows: [preview] } = await client.query<{ id: string; expires_at: Date }>(
      `INSERT INTO checkout_previews (user_id, cart_version, items, total) VALUES ($1, $2, $3::jsonb, $4)
       RETURNING id, expires_at`,
      [userId, profile.cart_version, JSON.stringify(cart.items), cart.total],
    )
    return {
      confirmation_id: preview.id,
      expires_at: preview.expires_at,
      requires_additional_approval: cart.total > highTotal,
      ...cart,
    }
  })
}

export async function approveHighTotal(userId: string, rawId: unknown, approve: unknown) {
  if (approve !== true) throw new ApiError(400, 'approval_required', 'Explicit approval is required.')
  const id = uuid(rawId, 'Confirmation ID')
  return transaction(async (client) => {
    const { cart } = await confirmCurrentCart(client, userId, id)
    if (cart.total <= highTotal) {
      throw new ApiError(409, 'approval_not_required', 'This total does not require additional approval.')
    }
    await recordHighTotalApproval(client, userId, id)
    return { confirmation_id: id, approved: true }
  })
}

async function recordHighTotalApproval(client: PoolClient, userId: string, id: string) {
  const result = await client.query(
    `UPDATE checkout_previews SET high_total_approved_at = COALESCE(high_total_approved_at, clock_timestamp())
     WHERE user_id = $1 AND id = $2 AND expires_at > clock_timestamp()`,
    [userId, id],
  )
  if (!result.rowCount) expiredConfirmation()
}

type ConfirmedCart = Awaited<ReturnType<typeof confirmCurrentCart>>

async function placeConfirmedCart(client: PoolClient, userId: string, id: string, { cart, profile }: ConfirmedCart) {
  const consumed = await client.query(
    `UPDATE checkout_previews SET consumed_at = clock_timestamp(), mcp_approval_challenge = NULL
     WHERE user_id = $1 AND id = $2 AND consumed_at IS NULL AND expires_at > clock_timestamp()`,
    [userId, id],
  )
  if (!consumed.rowCount) expiredConfirmation()

  const { rows: [order] } = await client.query<{
    id: string; status: 'PLACED'; placed_at: Date; cancelled_at: Date | null; city: string; address: string | null
  }>(
    `INSERT INTO orders (user_id, confirmation_id, total, city, address) VALUES ($1, $2, $3, $4, $5)
     RETURNING id, status, placed_at, cancelled_at, city, address`,
    [userId, id, cart.total, profile.city, profile.address],
  )
  await client.query(
    `INSERT INTO order_items (order_id, dish_id, dish_name, restaurant_id, restaurant_name, quantity, unit_price)
     SELECT $1, dish_id, dish_name, restaurant_id, restaurant_name, quantity, unit_price
     FROM jsonb_to_recordset($2::jsonb) AS item (
       dish_id text, dish_name text, restaurant_id text, restaurant_name text, quantity integer, unit_price integer
     )`,
    [order.id, JSON.stringify(cart.items)],
  )
  await client.query('DELETE FROM group_links WHERE owner = $1', [userId])
  await client.query('DELETE FROM cart_items WHERE user_id = $1', [userId])
  await client.query('UPDATE profiles SET order_budget = NULL, cart_version = cart_version + 1 WHERE user_id = $1', [userId])
  return { ...order, items: cart.items, total: cart.total }
}

export async function placeOrder(userId: string, rawId: unknown) {
  const id = uuid(rawId, 'Confirmation ID')
  return transaction(async (client) => {
    const current = await confirmCurrentCart(client, userId, id)
    if (current.cart.total > highTotal && !current.preview.high_total_approved_at) {
      throw new ApiError(409, 'additional_approval_required', 'Approve the total above ₹2,000 before placing the order.')
    }
    return placeConfirmedCart(client, userId, id, current)
  })
}

export async function placeMcpOrder(
  userId: string,
  rawId: unknown,
  { challenge, approve }: { challenge?: string; approve?: boolean },
) {
  const id = uuid(rawId, 'Confirmation ID')
  return transaction(async (client) => {
    const current = await confirmCurrentCart(client, userId, id)
    const { cart, preview } = current
    const initialAttempt = challenge === undefined && approve === undefined
    if (cart.total > highTotal) {
      if (initialAttempt) {
        const { rows: [pending] } = await client.query<{ challenge: string; expires_at: Date }>(
          `UPDATE checkout_previews SET mcp_approval_challenge = COALESCE(mcp_approval_challenge, $3)
           WHERE user_id = $1 AND id = $2 AND expires_at > clock_timestamp()
           RETURNING mcp_approval_challenge AS challenge, expires_at`,
          [userId, id, randomUUID()],
        )
        if (!pending) expiredConfirmation()
        return { status: 'additional_approval_required' as const, confirmation_id: preview.id, total: cart.total, ...pending }
      }
      if (approve !== true || !challenge || challenge.toLowerCase() !== preview.mcp_approval_challenge) {
        throw new ApiError(409, 'invalid_approval_challenge', 'A valid challenge and explicit second approval are required.')
      }
      await recordHighTotalApproval(client, userId, id)
    } else if (!initialAttempt) {
      throw new ApiError(409, 'approval_not_required', 'Use only the confirmation ID for this total.')
    }
    const order = await placeConfirmedCart(client, userId, id, current)
    return { status: 'placed' as const, confirmation_id: preview.id, total: order.total, order }
  })
}
