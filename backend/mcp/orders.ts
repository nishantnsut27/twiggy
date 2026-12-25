import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { placeMcpOrder, previewCart } from '../checkout'
import { cancelOrder, trackOrder } from '../orders'
import { toolResult } from './result'
import { budgetAdvice, cart, cartItems, emptyInput } from './schemas'

const id = z.guid()
const orderInput = z.strictObject({ order_id: id })
const order = z.object({
  id,
  status: z.enum(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED']),
  city: z.string(),
  address: z.string().nullable(),
  placed_at: z.iso.datetime(),
  cancelled_at: z.iso.datetime().nullable(),
  items: cartItems,
  total: z.number().int().nonnegative(),
})

function serializeOrder(value: Awaited<ReturnType<typeof trackOrder>>) {
  return { ...value, placed_at: value.placed_at.toISOString(), cancelled_at: value.cancelled_at?.toISOString() ?? null }
}

export function registerOrderTools(server: McpServer, userId: string) {
  server.registerTool('preview_order', {
    description: `Quote the exact cart and return a five-minute confirmation ID. Show the items and total and wait for explicit consent before calling place_order. ${budgetAdvice}`,
    inputSchema: emptyInput,
    outputSchema: cart.extend({
      confirmation_id: id, expires_at: z.iso.datetime(), requires_additional_approval: z.boolean(),
    }),
  }, () => toolResult(async () => {
    const preview = await previewCart(userId)
    return { ...preview, expires_at: preview.expires_at.toISOString() }
  }))

  server.registerTool('place_order', {
    description: 'After the first explicit yes to the preview, send only confirmation_id. If additional_approval_required is returned, show the actual total and ask a second question. After a separate yes, send the same confirmation_id plus the returned challenge and approve: true. A refusal ends checkout.',
    inputSchema: z.strictObject({ confirmation_id: id, challenge: id.optional(), approve: z.boolean().optional() }),
    outputSchema: z.object({
      status: z.enum(['additional_approval_required', 'placed']),
      total: z.number().int().nonnegative(),
      confirmation_id: id,
      challenge: id.optional(),
      expires_at: z.iso.datetime().optional(),
      order: order.optional(),
    }),
  }, ({ confirmation_id, challenge, approve }) => toolResult(async () => {
    const result = await placeMcpOrder(userId, confirmation_id, { challenge, approve })
    if (result.status === 'additional_approval_required') {
      return { ...result, expires_at: result.expires_at.toISOString() }
    }
    return { ...result, order: serializeOrder(result.order) }
  }))

  server.registerTool('track_order', {
    description: 'Read the current status and original items of an order owned by the customer.',
    inputSchema: orderInput,
    outputSchema: order,
  }, ({ order_id }) => toolResult(async () => serializeOrder(await trackOrder(userId, order_id))))

  server.registerTool('cancel_order', {
    description: 'Cancel the customer’s order before dispatch. Repeating a successful cancellation returns the cancelled order.',
    inputSchema: orderInput,
    outputSchema: order,
  }, ({ order_id }) => toolResult(async () => serializeOrder(await cancelOrder(userId, order_id))))
}
