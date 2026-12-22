import type { PoolClient } from 'pg'
import type { CartItem } from './cart'
import { ApiError, uuid } from './http'
import { transaction } from './transaction'

type Status = 'PLACED' | 'ACCEPTED' | 'PREPARING' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED'
type OrderRow = {
  id: string
  status: Status
  total: string
  city: string
  address: string | null
  placed_at: Date
  cancelled_at: Date | null
}

const stages = [
  { seconds: 12, status: 'DELIVERED' },
  { seconds: 9, status: 'OUT_FOR_DELIVERY' },
  { seconds: 6, status: 'PREPARING' },
  { seconds: 3, status: 'ACCEPTED' },
  { seconds: 0, status: 'PLACED' },
] as const

async function loadOrder(client: PoolClient, userId: string, id: string) {
  const { rows: [order] } = await client.query<OrderRow>(
    `SELECT id, status, total, city, address, placed_at, cancelled_at
     FROM orders WHERE user_id = $1 AND id = $2 FOR UPDATE`,
    [userId, id],
  )
  if (!order) throw new ApiError(404, 'order_not_found', 'Order not found.')
  return order
}

async function simulateStatus(client: PoolClient, order: OrderRow): Promise<Status> {
  if (order.status === 'CANCELLED' || order.status === 'DELIVERED') return order.status
  const { rows: [{ now }] } = await client.query<{ now: Date }>('SELECT clock_timestamp() AS now')
  const elapsed = (now.getTime() - order.placed_at.getTime()) / 1000
  const currentStage = stages.findIndex(({ status }) => status === order.status)
  const elapsedStage = stages.findIndex(({ seconds }) => elapsed >= seconds)
  return elapsedStage >= 0 && elapsedStage < currentStage ? stages[elapsedStage].status : order.status
}

async function orderResponse(client: PoolClient, order: OrderRow) {
  const { rows } = await client.query<Omit<CartItem, 'subtotal'>>(
    `SELECT dish_id, dish_name, restaurant_id, restaurant_name, quantity, unit_price
     FROM order_items WHERE order_id = $1 ORDER BY dish_id`,
    [order.id],
  )
  return {
    ...order,
    total: Number(order.total),
    items: rows.map((item) => ({ ...item, subtotal: item.quantity * item.unit_price })),
  }
}

export async function trackOrder(userId: string, rawId: unknown) {
  const id = uuid(rawId, 'Order ID')
  return transaction(async (client) => {
    const order = await loadOrder(client, userId, id)
    const status = await simulateStatus(client, order)
    if (status !== order.status) {
      await client.query('UPDATE orders SET status = $1 WHERE user_id = $2 AND id = $3', [status, userId, id])
    }
    return orderResponse(client, { ...order, status })
  })
}

export async function cancelOrder(userId: string, rawId: unknown) {
  const id = uuid(rawId, 'Order ID')
  return transaction(async (client) => {
    const order = await loadOrder(client, userId, id)
    const status = await simulateStatus(client, order)
    if (status === 'OUT_FOR_DELIVERY' || status === 'DELIVERED') {
      throw new ApiError(409, 'cancellation_closed', 'Orders can be cancelled only before they are out for delivery.')
    }
    if (status === 'CANCELLED') return orderResponse(client, order)

    const { rows: [updated] } = await client.query<OrderRow>(
      `UPDATE orders SET status = 'CANCELLED', cancelled_at = clock_timestamp() WHERE user_id = $1 AND id = $2
       RETURNING id, status, total, city, address, placed_at, cancelled_at`,
      [userId, id],
    )
    return orderResponse(client, updated)
  })
}
